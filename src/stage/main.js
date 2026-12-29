import '@fontsource/ibm-plex-sans-thai/400.css';
import '@fontsource/ibm-plex-sans-thai/600.css';
import '@fontsource/cinzel/600.css';
import '@fontsource/jetbrains-mono/400.css';
import './stage.css';

import { syncCustomScenes } from '../shared/custom.js';
import { openChannel, loadState, randomId, HEARTBEAT_MS, SCREENS, PULSES } from '../shared/protocol.js';
import { SCREEN_PROFILES } from './looks.js';
import { Engine } from './engine.js';
import { Overlays } from './overlays.js';
import { SelfLayer } from './selflayer.js';
import { FloorFx } from './floorfx.js';
import { ScanLayer } from './scanlayer.js';

const params = new URLSearchParams(location.search);
const screen = SCREEN_PROFILES[params.get('screen')] ? params.get('screen') : 'backdrop';
const preview = params.get('preview') === '1';
const renderScale = parseFloat(params.get('scale') || '1') || 1;
// PGM preview inside an operator page: follow ONLY that operator tab (its id), same-browser channel only
const previewOp = preview ? params.get('op') || '' : '';
const instanceId = randomId();
const screenInfo = SCREENS.find((s) => s.id === screen);

document.title = `MIN(D)E — ${screenInfo.en}${preview ? ' (preview)' : ''}`;
document.body.classList.toggle('preview', preview);
document.body.dataset.screen = screen;

/* ---------------- renderer ---------------- */
const canvas = document.getElementById('gl');
let engine;
try {
  // a gem grab is reported to the operator (it plays the gem sound only if the operator enabled it)
  let lastGemPost = 0;
  engine = new Engine(canvas, {
    screen,
    preview,
    renderScale,
    onGemGrab: () => {
      const now = performance.now();
      if (now - lastGemPost < 500 || !window.__mindeChannel) return;
      lastGemPost = now;
      window.__mindeChannel.post({ type: 'gem', ev: 'grab', screen, preview });
    },
  });
} catch (err) {
  console.error(err);
  document.getElementById('fatal').hidden = false;
  document.getElementById('fatal').textContent = 'WebGL ไม่พร้อมใช้งาน — ' + err.message;
  throw err;
}
const overlays = new Overlays({ ...SCREEN_PROFILES[screen], id: screen });
const selfLayer = screen === 'backdrop' ? new SelfLayer(engine) : null;
const floorFx = screen === 'floor' ? new FloorFx(canvas) : null;
window.mindeFloorFx = floorFx; // debug handle
// ?demo=walk[&mode=trail|hands|dust]: a pretend person strolls round the floor (no camera needed) to preview an effect
if (floorFx && params.get('demo') === 'walk') {
  const t0 = performance.now();
  setInterval(() => {
    const s = (performance.now() - t0) / 1000;
    const a = s * 0.22; // about one lap in 28 s: a slow walk
    floorFx.fx = { ...(floorFx.fx || {}), mode: params.get('mode') || 'trail' };
    floorFx.setWalkers([{ x: 0.5 + 0.34 * Math.cos(a), y: 0.52 + 0.3 * Math.sin(a * 1.4) }]);
  }, 33);
}
// Mineral Scan scene: the real backdrop owns the phone link; the PGM preview only shows small frames it sends
const scanLayer = screen === 'backdrop' ? new ScanLayer({ preview }) : null;

/* ---------------- state sync ---------------- */
let lastPulse = {};
let current = null;

let applied = 0; // state messages applied (debug: proves duplicates are dropped)
function applyState(state, initial = false) {
  applied++;
  syncCustomScenes(state.custom);
  engine.setPerf(!!state.perf);
  current = state;
  engine.applyState(state, { initial });
  overlays.update(state);
  floorFx?.setState(state);
  if (screen === 'floor') {
    // the floor projector only covers the top-left corner of this window: shrink the picture into it, rest stays black
    const fw = Math.min(1, Math.max(0.1, state.floorFx?.winW ?? 1));
    const fh = Math.min(1, Math.max(0.1, state.floorFx?.winH ?? 1));
    for (const el of [canvas, floorFx?.canvas]) if (el) Object.assign(el.style, { transformOrigin: '0 0', transform: `scale(${fw}, ${fh})` });
  }
  scanLayer?.setState(state);
  // one-shot pulses: fire only if the counter advanced and the pulse is recent
  for (const p of PULSES) {
    const ps = state.pulses?.[p];
    if (!ps) continue;
    if (initial) lastPulse[p] = ps.n;
    else if (ps.n !== lastPulse[p]) {
      lastPulse[p] = ps.n;
      if (Date.now() - ps.t < 3000) engine.pulse(p);
    }
  }
}

const saved = loadState();
if (saved) applyState(saved, true);
else engine.applyState({ scene: -1, cue: 0, fx: {}, blackout: false }, { initial: true });

// BroadcastChannel (same browser) + HTTP relay (other browser / other machine); duplicates are
// dropped inside openChannel. A page opened directly (no window.opener) works the same way.
let gotState = !!saved;
let torchOwner = { sid: null, t: 0 };
const syncEl = document.getElementById('hint-sync');
let relayStatus = { ok: false, live: false };
const renderSync = () => {
  if (!syncEl) return;
  syncEl.textContent = `${relayStatus.off ? '○ Relay ปิด (เบราว์เซอร์นี้เท่านั้น)' : relayStatus.live ? '● Relay เชื่อมต่อ' : relayStatus.ok ? '◌ Relay กำลังเชื่อมต่อ…' : '○ Relay ไม่พร้อม'} · ${gotState ? 'รับคิวแล้ว' : 'รอคิวจาก operator…'}`;
  syncEl.classList.toggle('ok', relayStatus.live && gotState);
};
/**
 * Which operator do we follow? (round 7) Operator messages carry _op (page id) and _act (when it
 * became active). We follow the most recently ACTIVATED operator and ignore everyone else, so a
 * stale second operator page (or one still running older code) can never flip the scene:
 *   - preview with ?op=…  -> only that operator
 *   - relay messages      -> the server already accepted them from its single owner
 *   - BroadcastChannel    -> accepted if from the current operator or a NEWER activation (takeover)
 *   - no _op (old code)   -> only while no round-7 operator has been seen
 */
let opCur = null; // { op, act }
const seenOps = new Set(); // debug: every operator id that reached this page (accepted or not)
function fromActiveOperator(msg, via) {
  if (msg._op) seenOps.add(msg._op);
  if (previewOp) return msg._op === previewOp;
  if (!msg._op) return !opCur;
  const act = msg._act || 0;
  if (!opCur || msg._op === opCur.op || via === 'relay' || act > opCur.act) {
    if (opCur && msg._op !== opCur.op) console.info(`[stage] following operator ${msg._op} (was ${opCur.op})`);
    opCur = { op: msg._op, act: Math.max(act, msg._op === opCur?.op ? opCur.act : 0) };
    return true;
  }
  ignored++;
  return false;
}
let ignored = 0;

const channel = openChannel(
  (msg, via) => {
    if (!msg || typeof msg !== 'object') return;
    if ((msg.type === 'state' || msg.type === 'hands' || msg.type === 'mask' || msg.type === 'spots' || msg.type === 'self' || msg.type === 'walkers') && !fromActiveOperator(msg, via)) return;
    if (msg.type === 'state' && msg.state) {
      applyState(msg.state, current === null);
      if (!gotState) {
        gotState = true;
        renderSync();
      }
    } else if (msg.type === 'hands' && Array.isArray(msg.hands)) {
      // if a stray second operator is open, its idle "no hands" must not switch off the live torch
      const now = performance.now();
      if (msg.hands.length) {
        torchOwner = { sid: msg._sid, t: now };
        engine.setHands(msg.hands, msg);
      } else if (!torchOwner.sid || msg._sid === torchOwner.sid || now - torchOwner.t > 700) engine.setHands([], msg);
    } else if (msg.type === 'spots' && Array.isArray(msg.spots)) engine.setSpots(msg.spots, msg);
    else if (msg.type === 'walkers') floorFx?.setWalkers(msg.points);
    else if (msg.type === 'mask') engine.setMask(msg);
    else if (msg.type === 'self') selfLayer?.set(msg);
  },
  {
    role: 'stage',
    relay: !previewOp, // the preview sits in its own operator's browser: BroadcastChannel is enough
    onStatus: (st) => {
      relayStatus = st;
      renderSync();
    },
  },
);
renderSync();
window.__mindeChannel = channel;
window.mindeScan = scanLayer; // debug handle (DevTools): phone-link status / receiver
channel.post({ type: 'hello', screen, id: instanceId, preview });

if (!preview) {
  const beat = () => channel.post({ type: 'hb', screen, id: instanceId, fps: Math.round(engine.fps), ...(scanLayer ? { scan: scanLayer.status() } : {}) });
  beat();
  setInterval(beat, HEARTBEAT_MS);
  window.addEventListener('pagehide', () => channel.post({ type: 'bye', screen, id: instanceId }));
}

// torch calibration crosshair (state.torchTest)
const crosses = [document.getElementById('tx0'), document.getElementById('tx1')];
engine.afterFrame = (e) => {
  const on = !!current?.torchTest;
  e.hands.forEach((h, i) => {
    const show = on && h.s > 0.05;
    crosses[i].classList.toggle('on', show);
    if (show) crosses[i].style.transform = `translate(${(h.x * window.innerWidth).toFixed(1)}px, ${(h.y * window.innerHeight).toFixed(1)}px)`;
  });
};

engine.start();

// debug / test handle (DevTools)
window.mindeStage = {
  get state() {
    return current;
  },
  get applied() {
    return applied;
  },
  get relay() {
    return relayStatus;
  },
  get transport() {
    return channel.stats;
  },
  get operator() {
    return opCur;
  },
  get ignored() {
    return ignored;
  },
  get seenOps() {
    return [...seenOps];
  },
  get gems() {
    return engine.gems?.snapshot() || null;
  },
  get spots() {
    return engine.spots.map((s) => ({ id: s.id, x: +s.x.toFixed(3), y: +s.y.toFixed(3), w: +s.w.toFixed(3), h: +s.h.toFixed(3), s: +s.s.toFixed(2) }));
  },
  engine,
  hello() {
    channel.post({ type: 'hello', screen, id: instanceId, preview });
  },
  get hands() {
    return engine.hands.map((h) => ({ x: +h.x.toFixed(3), y: +h.y.toFixed(3), s: +h.s.toFixed(2) }));
  },
};

/* ---------------- fullscreen, hint, cursor ---------------- */
const hint = document.getElementById('hint');
document.getElementById('hint-screen').textContent = `${screenInfo.en} · ${screenInfo.th}`;
let idleTimer = 0;

function isFullscreen() {
  return !!document.fullscreenElement;
}
async function toggleFullscreen() {
  try {
    if (isFullscreen()) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch (err) {
    console.warn('fullscreen failed', err);
  }
}
function wake() {
  if (preview) return;
  document.body.classList.remove('idle');
  hint.classList.toggle('on', !isFullscreen());
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    document.body.classList.add('idle'); // hides the cursor
    hint.classList.remove('on');
  }, 2000);
}

if (!preview) {
  document.getElementById('hint-fs').addEventListener('click', (e) => {
    e.stopPropagation();
    toggleFullscreen();
  });
  window.addEventListener('dblclick', toggleFullscreen);
  // opened by the operator's "open on projector" button: the first click or key goes fullscreen
  if (new URLSearchParams(location.search).get('projector')) {
    const k = document.querySelector('.hint-keys');
    if (k) k.textContent = 'คลิกที่ไหนก็ได้ 1 ครั้ง หรือกดปุ่มใดก็ได้ เพื่อเต็มจอบนจอนี้';
    const go = () => {
      window.removeEventListener('pointerdown', go, true);
      window.removeEventListener('keydown', go, true);
      if (!isFullscreen()) toggleFullscreen();
    };
    window.addEventListener('pointerdown', go, true);
    window.addEventListener('keydown', go, true);
    // the window is already opened at full-screen size; also try real fullscreen right away (the browser may refuse without a click)
    try { Promise.resolve(toggleFullscreen()).catch(() => {}); } catch { /* needs a click */ }
    if (k && window.innerWidth >= screen.availWidth - 20) k.textContent = '';
  }
  window.addEventListener('mousemove', wake);
  document.addEventListener('fullscreenchange', wake);
  // entering / leaving fullscreen: some browsers report the new size late (or not at all) -> re-fit the canvas a few times
  const refit = () => [0, 120, 400, 1000].forEach((ms) => setTimeout(() => engine.resize(), ms));
  document.addEventListener('fullscreenchange', refit);
  if (window.ResizeObserver) new ResizeObserver(() => engine.resize()).observe(document.documentElement);
  wake();
}

/* ---------------- debug readout (D) ---------------- */
const debug = document.getElementById('debug');
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (k === 'f' && !preview) toggleFullscreen();
  if (k === 'd') debug.hidden = !debug.hidden;
  if (k === 'h' && !preview) hint.classList.toggle('on');
});

setInterval(() => {
  overlays.tick();
  if (debug.hidden) return;
  const i = engine.info();
  const s = current;
  debug.textContent =
    `${screen}${preview ? ' (preview)' : ''}  ${i.fps.toFixed(0)} fps\n` +
    `${i.w}×${i.h}  draw calls ${i.calls}\n` +
    `scene ${s ? s.scene + 1 : '-'} cue ${s ? s.cue + 1 : '-'}  fade ${(i.fade * 100).toFixed(0)}%\n` +
    `id ${instanceId}`;
}, 250);
