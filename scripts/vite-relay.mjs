/**
 * MIN(D)E cross-browser relay — a tiny Vite plugin (dev AND preview server), no extra deps.
 *
 * BroadcastChannel only reaches windows of the SAME browser profile. This relay lets an output
 * run in another browser (Edge/Firefox) or on another machine on the LAN:
 *
 *   operator  --POST /__relay/down-->  server  --SSE /__relay/down/events-->  stage pages
 *   stage     --POST /__relay/up---->  server  --SSE /__relay/up/events---->  operator
 *
 * Bodies are JSON arrays of protocol messages (see src/shared/protocol.js). The server keeps the
 * latest state / hands / mask and replays them to every new stage connection, so an output opened
 * late (or reconnecting after a server restart) shows the current cue immediately.
 *
 *   GET /__relay/info  -> { ips: [LAN IPv4...], port, clients: { down, up }, operators, owner }
 *   (operators = distinct operator pages that posted in the last 5 s — more than 1 means a stray
 *   operator tab is open somewhere and would fight over the outputs)
 *
 * ONE OWNER (round 7, safety net across browsers / machines): operator messages carry `_op`
 * (operator page id). The server accepts /down posts only from its current owner = the operator
 * that posted in the last OWNER_MS. Anyone else gets 409 { owner } and goes standby. The owner
 * changes only when it has been silent for OWNER_MS, or explicitly:
 *   POST /__relay/takeover { op }   -> that operator becomes the owner (the "Take over" button)
 *   POST /__relay/release  { op }   -> the owner page closed (sendBeacon on pagehide): no owner
 *   GET  /__relay/state             -> the last accepted show state (a page taking over continues from it)
 * Posts without `_op` (pages still running pre-round-7 code) are refused while an owner is active.
 */
import os from 'node:os';
import fs from 'node:fs';
import nodePath from 'node:path';

const MAX_BODY = 2 * 1024 * 1024;
const MEDIA_EXT = ['.mp4', '.webm', '.mov', '.jpg', '.jpeg', '.png', '.webp'];
const MEDIA_MAX = 600 * 1024 * 1024; // one uploaded picture / video
const REPLAY_TYPES = ['state', 'hands', 'mask'];
const OWNER_MS = 30000; // owner kept this long after its last post (survives a model warm-up freeze; closing frees it at once)

function lanIPs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if ((a.family === 'IPv4' || a.family === 4) && !a.internal) out.push(a.address);
  }
  return out;
}

export function relayPlugin() {
  const senders = new Map(); // operator instance (_sid) -> last post time
  let owner = null; // { op, since, t }  t = last accepted post
  const ownerNow = () => (owner && Date.now() - owner.t < OWNER_MS ? owner : null);
  const ownerInfo = () => {
    const o = ownerNow();
    return o ? { op: o.op, since: o.since, idleMs: Date.now() - o.t } : null;
  };
  const chan = {
    down: { clients: new Set(), cache: new Map() },
    up: { clients: new Set(), cache: new Map() },
  };
  const write = (res, text) => {
    try {
      res.write(text);
    } catch {
      /* client gone */
    }
  };
  const broadcast = (c, msgs) => {
    const frame = `data: ${JSON.stringify(msgs)}\n\n`;
    for (const res of c.clients) write(res, frame);
  };
  const keepAlive = setInterval(() => {
    for (const c of Object.values(chan)) for (const res of c.clients) write(res, ': ka\n\n');
  }, 15000);
  keepAlive.unref?.();

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(new Error('too large'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  async function handler(req, res, next) {
    const path = (req.url || '').split('?')[0];
    const i = path.indexOf('/__relay/');
    if (i < 0) return next();
    const route = path.slice(i + '/__relay/'.length);
    res.setHeader('Cache-Control', 'no-store');

    if (route === 'info' && req.method === 'GET') {
      res.setHeader('Content-Type', 'application/json');
      const now = Date.now();
      for (const [sid, t] of senders) if (now - t > 5000) senders.delete(sid);
      res.end(JSON.stringify({ ips: lanIPs(), port: req.socket.localPort, clients: { down: chan.down.clients.size, up: chan.up.clients.size }, operators: senders.size, owner: ownerInfo() }));
      return;
    }

    if (route === 'state' && req.method === 'GET') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(chan.down.cache.get('state') || null));
      return;
    }

    if (route === 'release' && req.method === 'POST') {
      try {
        const { op } = JSON.parse(await readBody(req));
        if (owner && owner.op === op) owner = null;
      } catch {
        /* ignore */
      }
      res.statusCode = 204;
      res.end();
      return;
    }

    if (route === 'takeover' && req.method === 'POST') {
      try {
        const { op } = JSON.parse(await readBody(req));
        if (!op || typeof op !== 'string') throw new Error('no op');
        const now = Date.now();
        owner = { op, since: now, t: now };
        chan.down.cache.delete('hands'); // the old owner's torch / silhouette must not be replayed
        chan.down.cache.delete('mask');
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ owner: ownerInfo() }));
      } catch {
        res.statusCode = 400;
        res.end('bad takeover');
      }
      return;
    }

    const m = /^(down|up)(\/events)?$/.exec(route);
    if (!m) {
      res.statusCode = 404;
      res.end('unknown relay route');
      return;
    }
    const c = chan[m[1]];

    if (m[2] && req.method === 'GET') {
      // Server-Sent Events stream
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      write(res, 'retry: 1500\n\n');
      if (c.cache.size) write(res, `data: ${JSON.stringify([...c.cache.values()])}\n\n`);
      c.clients.add(res);
      req.on('close', () => c.clients.delete(res));
      return;
    }

    if (!m[2] && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req));
        const msgs = (Array.isArray(body) ? body : [body]).filter((x) => x && typeof x === 'object' && typeof x.type === 'string');
        if (m[1] === 'down' && msgs.length) {
          const op = msgs.find((x) => typeof x._op === 'string')?._op || null;
          const cur = ownerNow();
          if (cur && op !== cur.op) {
            res.statusCode = 409;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'another operator owns this server', owner: ownerInfo() }));
            return;
          }
          const now = Date.now();
          if (op) owner = cur ? { ...cur, t: now } : { op, since: now, t: now };
        }
        for (const msg of msgs) if (REPLAY_TYPES.includes(msg.type)) c.cache.set(msg.type, msg);
        if (m[1] === 'down') for (const msg of msgs) if (msg._sid) senders.set(msg._sid, Date.now());
        if (msgs.length) broadcast(c, msgs);
        res.statusCode = 204;
        res.end();
      } catch {
        res.statusCode = 400;
        res.end('bad relay message');
      }
      return;
    }

    // scene media (dev server only): GET list / POST raw file -> public/scenes/user/
    if (route === 'media') {
      const dir = nodePath.join(process.cwd(), 'public', 'scenes', 'user');
      if (req.method === 'GET') {
        res.setHeader('Content-Type', 'application/json');
        let files = [];
        try {
          files = fs.readdirSync(dir).filter((f) => MEDIA_EXT.includes(nodePath.extname(f).toLowerCase()));
        } catch {
          /* no folder yet */
        }
        res.end(JSON.stringify(files));
        return;
      }
      if (req.method === 'POST') {
        try {
          const raw = new URL(req.url, 'http://x').searchParams.get('name') || 'media';
          const ext = nodePath.extname(raw).toLowerCase();
          if (!MEDIA_EXT.includes(ext)) throw new Error('file type not allowed');
          const base = nodePath.basename(raw, ext).replace(/[^\w\u0E00-\u0E7F.\- ]/g, '_').slice(0, 60) || 'media';
          fs.mkdirSync(dir, { recursive: true });
          let name = base + ext;
          for (let n = 2; fs.existsSync(nodePath.join(dir, name)); n++) name = `${base}_${n}${ext}`;
          const out = fs.createWriteStream(nodePath.join(dir, name));
          let size = 0;
          let failed = false;
          req.on('data', (c) => {
            size += c.length;
            if (size > MEDIA_MAX && !failed) {
              failed = true;
              out.destroy();
              fs.rmSync(nodePath.join(dir, name), { force: true });
              res.statusCode = 413;
              res.end('too large');
              req.destroy();
            }
          });
          req.pipe(out);
          out.on('finish', () => {
            if (failed) return;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ file: name }));
          });
          out.on('error', () => {
            res.statusCode = 500;
            res.end('write failed');
          });
        } catch (err) {
          res.statusCode = 400;
          res.end(String(err.message || 'bad upload'));
        }
        return;
      }
    }

    res.statusCode = 405;
    res.end();
  }

  return {
    name: 'minde-relay',
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}
