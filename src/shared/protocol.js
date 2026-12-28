/**
 * Operator <-> output message protocol.
 *
 * Transports (both run at once; receivers drop duplicates):
 *   1. BroadcastChannel('minde-stage') — fast path, same browser profile only
 *   2. HTTP relay on the dev/preview server (scripts/vite-relay.mjs) — POST + Server-Sent Events,
 *      reaches outputs in ANOTHER browser or on another machine on the LAN
 * Every message carries _sid (sender instance) and _n (sender counter); a receiver keeps the last
 * _n per sender + type and drops anything not newer, so a message arriving over both transports is
 * applied once, and a late/old one never overwrites a newer one.
 * Persistence: localStorage['minde-stage:state'] holds the last full show state so a
 * reopened output window resumes the current cue immediately.
 *
 * ONE active operator (round 7): operator messages carry _op (operator page id, per tab) and _act
 * (when that page became active). Only the active operator posts at all (operator/oplock.js);
 * outputs follow the most recently activated operator and ignore older / unknown ones; the relay
 * server accepts operator posts only from its current owner (409 otherwise).
 *
 * Test isolation (URL flags on operator.html and stage.html):
 *   ?norelay=1  no HTTP relay, and a private scope ('test') for BroadcastChannel, the saved state
 *               and the operator lock -> automated tests never reach the user's real windows
 *   ?solo=NAME  private scope NAME (BroadcastChannel / storage / lock), relay still on unless norelay
 *
 * Messages
 *   operator -> outputs   { type: 'state', state }            full show state (idempotent)
 *   operator -> outputs   { type: 'mask', w, h, data: Uint8Array|null }  segmenter silhouette, stage space (row 0 = top)
 *   operator -> outputs   { type: 'spots', spots: [{id,x,y,w,h,s}], soft, bright }  person spotlights (stage coords, w/h = full size)
 *   output   -> operator  { type: 'gem', ev: 'grab', screen, preview }   a gem was grabbed (optional gem sound)
 *   operator -> outputs   { type: 'hands', hands: [{x,y,s,open}], src, model }  ~30 Hz torch points in STAGE
 *                         coordinates (0..1, origin top-left), already calibrated + smoothed. Not persisted.
 *   output   -> operator  { type: 'hello', screen, id, preview } output just opened, wants state
 *   output   -> operator  { type: 'hb', screen, id, fps }      heartbeat every HEARTBEAT_MS
 *   output   -> operator  { type: 'bye', screen, id }          window closing
 *
 * Show state (see makeInitialState) is the ONLY thing outputs render from, so any
 * output can be closed/reopened at any time. One-shot effects use "pulses":
 * { n, t } counters — an output fires the effect when n increases (and t is recent).
 */
import { FX_DEFAULTS, SCENES } from './scenes.js';
import { BASE_COUNT, syncCustomScenes } from './custom.js';
import { makeGemState, mergeGemState } from './gems.js';

const URLP = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
export const NO_RELAY = URLP.get('norelay') === '1';
/** private scope for tests ('' = the real show) */
export const SCOPE = URLP.get('solo') || (NO_RELAY ? 'test' : '');
export const scoped = (name) => (SCOPE ? `${name}:solo:${SCOPE}` : name);
/** query string that keeps a page in the same scope (passed on to stage / preview links) */
export const SCOPE_QUERY = `${NO_RELAY ? '&norelay=1' : ''}${URLP.get('solo') ? `&solo=${encodeURIComponent(URLP.get('solo'))}` : ''}`;

export const CHANNEL_NAME = scoped('minde-stage');
export const STORAGE_KEY = scoped('minde-stage:state');
export const HEARTBEAT_MS = 1000;
export const HEARTBEAT_TIMEOUT_MS = 3500;
export const SCREENS = [
  { id: 'backdrop', th: 'ฉากหลัง', en: 'Backdrop' },
  { id: 'floor', th: 'พื้น', en: 'Floor' },
  { id: 'holo', th: 'โฮโลแกรม', en: 'Holo' },
];

export const PULSES = ['miracle', 'dig', 'hit', 'flash'];

export function makeInitialState() {
  const pulses = {};
  PULSES.forEach((p) => (pulses[p] = { n: 0, t: 0 }));
  return {
    v: 1,
    baseCount: BASE_COUNT, // built-in scene count this state was saved with (see migrateBase)
    seq: 0,
    scene: -1, // -1 = pre-show (black)
    cue: 0,
    cueStartedAt: 0,
    cueManual: false, // true when the live cue was pressed itself (not via a scene button)
    sceneStartedAt: 0,
    blackout: false,
    fx: { ...FX_DEFAULTS },
    fxFadeMs: 300, // how long outputs take to ease to new fx values
    pulses,
    vote: { one: 0, more: 0 },
    captions: true, // outputs may show hologram text overlays
    perf: false, // performance mode: lighter output rendering, one camera model, 480p
    selfCam: false, // the performer's camera cut-out stands in the backdrop scene
    torchTest: false, // outputs draw a crosshair where each torch point maps
    gems: makeGemState(), // interactive gems settings (shared/gems.js)
    // interactive floor (projector 2): only the operator starts an effect
    floorFx: { winW: 0.5, winH: 0.5, mode: 'off', radius: 0.11, refill: 4, spots: [{ x: 0.25, y: 0.65 }, { x: 0.52, y: 0.35 }, { x: 0.76, y: 0.68 }], at: 0, nonce: 0 },
    scan: { room: '', beep: true, test: 0 }, // Mineral Scan scene: phone pairing room, computer beep on/off, test-beep counter
    videoLoop: null, // null = the cue's own setting; true / false = operator override for the live video
    order: null, // running order: scene indexes (null = natural order)
    loopPrefs: {}, // 'sceneId:cueId' -> the operator's own loop choice for that cue video (kept)
    labels: {}, // scene index -> { th, num } typed by the operator
    covers: {}, // scene index -> uploaded cover picture (operator scene button)
    custom: [], // scenes added by the operator (shared/custom.js)
  };
}

/** built-in scene count of the first saved states (before baseCount was stored: 8 + scene 1.1) */
const LEGACY_BASE = 9;

/**
 * Built-in scenes were added after a state was saved: scenes the operator added (index >= the old
 * count) and everything keyed by their index move up, and the new built-in scenes join a saved
 * running order at their default place, so nothing the operator made shifts or goes missing.
 */
function migrateBase(s) {
  const old = Number.isInteger(s.baseCount) ? s.baseCount : LEGACY_BASE;
  const delta = BASE_COUNT - old;
  if (delta <= 0) return s;
  const mv = (i) => (Number.isInteger(i) && i >= old ? i + delta : i);
  const mvKeys = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [/^\d+$/.test(k) ? mv(+k) : k, v]));
  const out = { ...s, baseCount: BASE_COUNT, scene: mv(s.scene), covers: mvKeys(s.covers), labels: mvKeys(s.labels) };
  if (Array.isArray(s.order)) {
    const order = s.order.map(mv);
    for (let n = old; n < BASE_COUNT; n++) {
      if (order.includes(n)) continue;
      const at = order.indexOf(SCENES[n]?.after);
      order.splice(at >= 0 ? at + 1 : order.length, 0, n);
    }
    out.order = order;
  }
  return out;
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    let s = JSON.parse(raw);
    if (!s || s.v !== 1) return null;
    s = migrateBase(s);
    const base = makeInitialState();
    syncCustomScenes(s.custom);
    return { ...base, ...s, fx: { ...base.fx, ...s.fx }, pulses: { ...base.pulses, ...s.pulses }, vote: { ...base.vote, ...s.vote }, gems: mergeGemState(s.gems) };
  } catch {
    return null;
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* storage full / disabled: sync still works over the channel */
  }
}

/* ---------------- relay transport (HTTP POST out, SSE in) ---------------- */
const relayUrl = (path) => new URL(`./__relay/${path}`, location.href).href;
const coalesceKey = (m) => `${m.type}:${m.id || m.screen || ''}`;

function encodeMsg(m) {
  if (m.data instanceof Uint8Array) {
    let bin = '';
    for (let i = 0; i < m.data.length; i++) bin += String.fromCharCode(m.data[i]);
    return { ...m, data: { b64: btoa(bin) } };
  }
  return m;
}
function decodeMsg(m) {
  if (m && m.data && typeof m.data === 'object' && typeof m.data.b64 === 'string') {
    const bin = atob(m.data.b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return { ...m, data: arr };
  }
  return m;
}

/**
 * role 'operator': posts to /down, listens to /up.  role 'stage': posts to /up, listens to /down.
 * Outgoing messages are coalesced per type (only the latest state / hands / mask is sent) with at
 * most one request in flight, so 30 Hz hands never pile up.
 */
class Relay {
  constructor(role, deliver, onStatus, onReject) {
    this.onReject = onReject;
    this.out = role === 'operator' ? 'down' : 'up';
    this.in = role === 'operator' ? 'up' : 'down';
    this.deliver = deliver;
    this.onStatus = onStatus;
    this.pending = new Map();
    this.busy = false;
    this.ok = false; // relay endpoint reachable
    this.phase = 'probing'; // probing | ok | none (no relay on this server)
    this.accepted = false; // the server accepted one of our posts (operator: we are its owner)
    this.onAccepted = null;
    this.bornAt = Date.now();
    this.live = false; // SSE stream open
    this.es = null;
    this.probe();
  }

  status() {
    this.onStatus?.({ ok: this.ok, live: this.live });
  }

  async probe() {
    try {
      const r = await fetch(relayUrl('info'), { cache: 'no-store' });
      if (!r.ok) {
        // static hosting without the relay: stay on BroadcastChannel only (no retry spam)
        console.info('[minde] relay not available on this server — same-browser sync only');
        this.phase = 'none';
        this.onAccepted?.();
        return;
      }
      this.info = await r.json();
      this.ok = true;
      this.phase = 'ok';
      this.status();
      this.listen();
      this.flush();
    } catch {
      setTimeout(() => this.probe(), 3000); // server down / restarting
    }
  }

  listen() {
    this.es?.close();
    const es = new EventSource(relayUrl(`${this.in}/events`));
    this.es = es;
    es.onopen = () => {
      this.live = true;
      this.status();
      this.flush();
    };
    es.onmessage = (e) => {
      let list;
      try {
        list = JSON.parse(e.data);
      } catch {
        return;
      }
      for (const m of Array.isArray(list) ? list : [list]) this.deliver(decodeMsg(m));
    };
    es.onerror = () => {
      this.live = false;
      this.status();
      // EventSource retries by itself; if it gave up (CLOSED), start over
      if (es.readyState === 2) {
        es.close();
        this.ok = false;
        setTimeout(() => this.probe(), 2000);
      }
    };
  }

  post(msg) {
    this.pending.set(coalesceKey(msg), msg);
    this.flush();
  }

  async flush() {
    if (this.busy || !this.ok || !this.pending.size) return;
    this.busy = true;
    const batch = [...this.pending.values()];
    this.pending.clear();
    try {
      const r = await fetch(relayUrl(this.out), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(batch.map(encodeMsg)),
        cache: 'no-store',
      });
      if (r.status === 409) {
        // another operator owns this server: drop everything, the operator page goes standby
        this.pending.clear();
        this.accepted = false;
        let info = null;
        try {
          info = await r.json();
        } catch {
          /* ignore */
        }
        this.onReject?.(info);
        return;
      }
      if (!r.ok && r.status >= 500) throw new Error(`relay ${r.status}`);
      if (r.ok && !this.accepted) {
        this.accepted = true;
        this.onAccepted?.();
      }
    } catch {
      // server unreachable: keep the newest copy of each message for when it is back
      for (const m of batch) if (!this.pending.has(coalesceKey(m))) this.pending.set(coalesceKey(m), m);
      this.ok = false;
      this.live = false;
      this.status();
      this.es?.close();
      setTimeout(() => this.probe(), 2000);
    } finally {
      this.busy = false;
    }
    if (this.pending.size && this.ok) this.flush();
  }
}

/** the relay server's last accepted show state (or null: no relay / nothing posted yet) */
export async function relayState() {
  if (NO_RELAY) return null;
  try {
    const r = await fetch(relayUrl('state'), { cache: 'no-store' });
    return r.ok ? (await r.json())?.state || null : null;
  } catch {
    return null;
  }
}

/** the active operator page is closing: free the server owner at once (a reload re-takes it) */
export function relayRelease(opId) {
  if (NO_RELAY || typeof navigator === 'undefined' || !navigator.sendBeacon) return;
  try {
    navigator.sendBeacon(relayUrl('release'), new Blob([JSON.stringify({ op: opId })], { type: 'application/json' }));
  } catch {
    /* ignore */
  }
}

/** ask the relay server to make this operator page its owner (the "Take over" button) */
export async function relayTakeover(opId) {
  if (NO_RELAY) return true;
  try {
    const r = await fetch(relayUrl('takeover'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: opId }), cache: 'no-store' });
    return r.ok || r.status === 404; // 404: static hosting without the relay
  } catch {
    return false;
  }
}

/**
 * openChannel(onMessage, { role: 'operator' | 'stage', onStatus, canPost, stamp, onReject, relay })
 *   canPost()  -> false: post() sends nothing (standby operator)
 *   stamp()    -> extra fields added to every outgoing message (operator id / activation time)
 *   onReject(info) relay server answered 409 (another operator owns it)
 *   relay      false: BroadcastChannel only (also forced by ?norelay=1)
 * Returns { post(msg), close(), relay }.
 */
export function openChannel(onMessage, { role = 'stage', onStatus, canPost, stamp, onReject, relay: useRelay = true } = {}) {
  const sid = randomId();
  let n = 0;
  const seen = new Map(); // sender sid -> { key: last _n }
  const stats = { bc: 0, relay: 0, delivered: 0, dropped: 0 }; // debug counters
  const deliver = (msg, via) => {
    // (via is passed on: outputs trust the relay's owner check, see stage/main.js)
    if (!msg || typeof msg !== 'object') return;
    stats[via]++;
    if (msg._sid) {
      if (msg._sid === sid) return; // own message
      let last = seen.get(msg._sid);
      if (!last) seen.set(msg._sid, (last = {}));
      const key = coalesceKey(msg);
      if ((last[key] ?? -1) >= msg._n) {
        stats.dropped++; // duplicate (arrived over the other transport too) or out of date
        return;
      }
      last[key] = msg._n;
    }
    stats.delivered++;
    onMessage(msg, via);
  };

  let ch = null;
  let storageListener = null;
  if (typeof BroadcastChannel !== 'undefined') {
    ch = new BroadcastChannel(CHANNEL_NAME);
    ch.onmessage = (e) => deliver(e.data, 'bc');
  } else {
    storageListener = (e) => {
      if (e.key === STORAGE_KEY && e.newValue) {
        try {
          deliver({ type: 'state', state: JSON.parse(e.newValue) }, 'bc');
        } catch {
          /* ignore */
        }
      }
    };
    window.addEventListener('storage', storageListener);
  }
  const relay =
    useRelay && !NO_RELAY && typeof EventSource !== 'undefined' && typeof fetch !== 'undefined' ? new Relay(role, (m) => deliver(m, 'relay'), onStatus, onReject) : null;
  if (!relay) onStatus?.({ ok: false, live: false, off: true });

  // Operator: hold BroadcastChannel posts until the relay server has accepted us as its owner, so a
  // page opened while another browser / machine is the active operator never flashes its own
  // (old) state onto this browser's outputs before it is told to stand by. No relay (static
  // hosting / norelay) or relay unreachable for 3 s: post directly.
  const bcHeld = new Map();
  const bcOpen = () => role !== 'operator' || !relay || relay.accepted || relay.phase === 'none' || (relay.phase === 'probing' && Date.now() - relay.bornAt > 3000);
  const bcSend = (m) => {
    try {
      ch.postMessage(m);
    } catch (err) {
      console.warn('[minde] post failed', err);
    }
  };
  if (relay) {
    relay.onAccepted = () => {
      if (ch) for (const m of bcHeld.values()) bcSend(m);
      bcHeld.clear();
    };
    const origReject = relay.onReject;
    relay.onReject = (info) => {
      bcHeld.clear();
      origReject?.(info);
    };
  }

  return {
    relay,
    stats,
    post(msg) {
      if (canPost && !canPost()) return false;
      const out = { ...msg, ...(stamp ? stamp() : null), _sid: sid, _n: ++n };
      if (ch) {
        if (bcOpen()) {
          if (bcHeld.size) relay.onAccepted();
          bcSend(out);
        } else bcHeld.set(coalesceKey(out), out);
      }
      relay?.post(out);
      return true;
    },
    close() {
      ch?.close();
      relay?.es?.close();
      if (storageListener) window.removeEventListener('storage', storageListener);
    },
  };
}

export function randomId() {
  return Math.random().toString(36).slice(2, 9);
}
