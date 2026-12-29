import '@fontsource/ibm-plex-sans-thai/400.css';
import '@fontsource/ibm-plex-sans-thai/500.css';
import '@fontsource/ibm-plex-sans-thai/600.css';
import '@fontsource/ibm-plex-sans-thai/700.css';
import '@fontsource/cinzel/600.css';
import '@fontsource/cinzel/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import './operator.css';

import { SCENES } from '../shared/scenes.js';
import { sceneOrder } from '../shared/custom.js';
import { openChannel, relayState, loadState, SCOPE, NO_RELAY } from '../shared/protocol.js';
import { OperatorLock } from './oplock.js';
import { hotkeysOn } from './hotkeys.js';
import { h } from './ui.js';
import { Show } from './show.js';
import { AudioDeck } from './audio.js';
import { detection } from './detection.js';
import { SceneSwitcher } from './switcher.js';
import { ScanPanel } from './scanpanel.js';
import { FxSound } from './fxsound.js';
import { FloorConsole } from './floorconsole.js';
import { TopBar, Monitors, EffectsPanel, TriggerPanel, AudioPanel, EventLog } from './panels.js';
import { TorchFeed } from './torch.js';
import { CameraDetector, CamPanel } from './camera.js';
import { SelfView } from './selfview.js';
import { ModelPlan, ModelsPanel } from './models.js';
import { fmtClock } from './ui.js';
import { applyUiScale } from './uiscale.js';

import { applyMode } from './mode.js';
applyMode();
applyUiScale(); // S/M/L zoom before the panels measure themselves

/* ---------------- single active operator ---------------- */
// Decided BEFORE anything is posted: a standby page never sends a single message.
const lock = new OperatorLock();
window.mindeLock = lock;

/* ---------------- channel + output status ---------------- */
const outputs = new Map(); // screen -> Map(id -> { t, fps })
let show;
const channel = openChannel((msg) => {
  if (!msg || typeof msg !== 'object' || !show) return;
  if (msg.type === 'hello') {
    show.broadcast(); // only the ACTIVE operator answers (broadcast() / post() are no-ops on standby)
    if (!msg.preview) {
      markAlive(msg);
      show.log('sys', `จอ ${msg.screen} เชื่อมต่อ (${msg.id})`);
    }
  } else if (msg.type === 'gem' && msg.ev === 'grab') onGemGrab();
  else if (msg.type === 'hb') markAlive(msg);
  else if (msg.type === 'bye') {
    outputs.get(msg.screen)?.delete(msg.id);
    show.log('sys', `จอ ${msg.screen} ปิดแล้ว (${msg.id})`);
  }
}, {
  role: 'operator',
  onStatus: (st) => window.dispatchEvent(new CustomEvent('minde-relay', { detail: st })),
  canPost: () => lock.active,
  stamp: () => ({ _op: lock.id, _act: lock.actAt }),
  onReject: (info) => lock.serverRejected(info),
});
function markAlive(msg) {
  if (!outputs.has(msg.screen)) outputs.set(msg.screen, new Map());
  outputs.get(msg.screen).set(msg.id, { t: Date.now(), fps: msg.fps ?? 0 });
  if (msg.scan) window.mindeScanStatus = { ...msg.scan, t: Date.now() }; // backdrop's phone-link status (scan panel)
}

show = new Show(channel, lock);
const deck = new AudioDeck();
// sound only ever starts from a click (or the opt-in "อัตโนมัติ" switch) on the ACTIVE page
const deckPlay = deck.play.bind(deck);
// gem sound: ONLY when the operator switched "เสียงตอนหยิบ" on (default OFF); one sound per grab even
// when several outputs (stage + PGM preview) report the same grab
let gemSoundAt = 0;
window.mindeGemSounds = 0; // test counter
function onGemGrab() {
  if (!lock.active || !show.state.gems?.sound) return;
  const now = performance.now();
  if (now - gemSoundAt < 800) return;
  gemSoundAt = now;
  window.mindeGemSounds++;
  deck.play('sfx_miracle');
}
deck.playCalls = 0; // test counter
deck.play = (...args) => {
  deck.playCalls++;
  return lock.active ? deckPlay(...args) : false;
};

/* ---------------- UI ---------------- */
const fxSound = new FxSound(show, deck);
const stopDeck = deck.stopAll.bind(deck);
deck.stopAll = (...args) => (fxSound.stopAll(), stopDeck(...args)); // Esc / "stop all" silences effects too
const topbar = new TopBar(show, outputs);
const log = new EventLog(document.getElementById('log'), () => fmtClock(topbar.elapsed()));
show.addEventListener('log', (e) => log.add(e.detail.kind, e.detail.text));
const torch = new TorchFeed(channel);
new SceneSwitcher(document.getElementById('scene-grid'), document.getElementById('subcues'), document.getElementById('transport'), show);
new Monitors(show, torch);
const camPanelEl = document.getElementById('cam-panel');
const camera = new CameraDetector(camPanelEl.querySelector('.cam-video'));
const plan = new ModelPlan(show);
const floorConsole = new FloorConsole(show, channel, document.getElementById('floor-mon'), topbar, camera, plan);
floorConsole.render();
const camPanel = new CamPanel(camPanelEl, camera, torch, show, plan);
camPanel.overhead = floorConsole;
window.mindeFloorConsole = floorConsole;
const effects = new EffectsPanel(document.getElementById('effects'), show, torch, plan, fxSound);
new ModelsPanel(effects.bodies.models, plan, camera, show);
effects.bodies.models.prepend(floorConsole.controls);
new TriggerPanel(document.getElementById('triggers'), show, detection);
new AudioPanel(document.getElementById('audio'), show, deck);
new ScanPanel(document.getElementById('scan-mon'), show);
initBottomTabs();
// debug / test handles (DevTools): mindeTorch.setMouse({x:.5,y:.5}), mindeCamera.activeIds, mindeCamera.models, mindePlan.config()
window.mindeTorch = torch;
window.mindeCamera = camera;
new SelfView({ video: camPanelEl.querySelector('.cam-video'), detector: camera, torch, show, channel });
window.mindeShow = show;
window.mindePlan = plan;
window.mindeDeck = deck;

/* ---------------- bottom area: one thing at a time ---------------- */
function initBottomTabs() {
  const row = document.querySelector('.bottom-row');
  const tabs = [['floor-mon', 'ตั้งค่าพื้น (จอพรีวิว)'], ['scan-mon', 'สแกนแร่ · มือถือ'], ['log', 'บันทึกเหตุการณ์']];
  const buttons = tabs.map(([id, label]) => h('button', { class: 'mini', onclick: () => select(on === id ? '' : id) }, label)); // click again = hide
  let on = '';
  const select = (id) => (on = id, tabs.forEach(([tab], i) => {
    document.getElementById(tab).classList.toggle('tab-on', tab === id);
    buttons[i].classList.toggle('on', tab === id);
  }));
  row.prepend(h('div', { class: 'bottom-tabs' }, ...buttons));
  select('log');
}

/* ---------------- standby banner + takeover ---------------- */
const banner = h('div', { class: 'standby-banner', hidden: true });
document.body.prepend(banner);
function renderStandby() {
  document.body.classList.toggle('standby', !lock.active);
  banner.hidden = lock.active;
  if (lock.active) return;
  const server = lock.reason === 'server';
  banner.replaceChildren(
    h('b', {}, '⛔ หน้าคุมนี้เป็นหน้าสำรอง — ไม่ส่งคำสั่งใด ๆ'),
    h('span', {}, ' / This operator page is standby'),
    h('small', {}, server ? 'มีหน้าคุมอื่นบนเซิร์ฟเวอร์นี้ทำงานอยู่ (เบราว์เซอร์หรือเครื่องอื่น) · another operator on this server is active' : 'มีหน้าคุมอีกแท็บ/หน้าต่างในเบราว์เซอร์นี้ทำงานอยู่ · another tab is the active operator'),
    h(
      'button',
      {
        class: 'takeover',
        onclick: async (e) => {
          e.currentTarget.disabled = true;
          await lock.takeOver();
        },
      },
      'ใช้หน้านี้เป็นหน้าหลัก (Take over)',
    ),
  );
}
lock.addEventListener('change', async (e) => {
  renderStandby();
  if (!e.detail.active) {
    // standby: silence this page completely (the active page owns sound, camera and cues)
    const n = deck.stopAll();
    if (n) log.add('audio', `หยุดเสียงในหน้านี้ (${n}) — หน้าอื่นเป็นหน้าหลักแล้ว`);
    camPanel.standby(true);
    log.add('sys', `หน้านี้เป็นหน้าสำรอง (${e.detail.reason === 'server' ? 'มีหน้าคุมอื่นบนเซิร์ฟเวอร์' : 'มีอีกแท็บเป็นหน้าหลัก'}) — ไม่ส่งคำสั่งใด ๆ`);
    return;
  }
  if (e.detail.initial) return;
  // took over: continue from what the outputs show right now (no cue fired, no audio started)
  show.adopt((await relayState()) || loadState());
  show.broadcast();
  camPanel.standby(false);
  log.add('sys', `หน้านี้เป็นหน้าหลักแล้ว · อยู่ที่${show.pos ? `คิว ${show.cue.id}` : ' Pre-show'}`);
});
renderStandby();

/* ---------------- cue side effects: audio + clock ---------------- */
show.addEventListener('cue', (e) => {
  const { scene, cue, prevScene } = e.detail;
  const c = SCENES[scene].cues[cue];
  if (!show.prefs.autoAudio) return;
  // leaving a scene: fade out that scene's loops
  if (prevScene >= 0 && prevScene !== scene) {
    for (const a of SCENES[prevScene].audio) if (a.loop && deck.stop(a.id, 1500)) log.add('audio', `fade out ${a.file}`);
  }
  if (c.manualOnly && !show.state.cueManual) return; // waits for the cue itself
  for (const id of c.stopAudio || []) if (deck.stop(id, 1200)) log.add('audio', `fade out ${id}`);
  for (const id of c.audio || []) {
    const it = deck.get(id);
    if (!it) continue;
    if (it.status !== 'ready') log.add('audio', `ข้าม ${it.file}.mp3 (ยังไม่มีไฟล์)`);
    else if (it.loop && deck.isPlaying(id)) continue;
    else if (deck.play(id)) log.add('audio', `▶ ${it.file}`);
  }
});

/* ---------------- detection events -> show actions ---------------- */
detection.addEventListener('detect', (e) => {
  const d = e.detail;
  switch (d.type) {
    case 'dig':
      show.dig(d.source);
      break;
    case 'vote':
      show.vote(d.side === 'more' ? 'more' : 'one', 1);
      break;
    case 'hand':
    case 'body':
      show.log('det', `ตรวจพบ ${d.type} (${d.source})`);
      break;
    case 'heat':
      show.log('det', `heat ${Math.round((d.level ?? 0) * 100)}%`);
      break;
  }
});

/* ---------------- keyboard ---------------- */
const isTyping = (el) => el && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && !['range', 'checkbox', 'button'].includes(el.type)));

window.addEventListener(
  'keydown',
  (e) => {
    if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    // Space does nothing (no GO workflow) — and must never "click" a focused button
    if (k === ' ' || e.code === 'Space') {
      e.preventDefault();
      return;
    }
    if (e.repeat) return;
    // "คีย์ลัด OFF": no key changes the show; standby page: show actions are refused anyway
    if (!hotkeysOn()) {
      if (/^[1-8]$/.test(k) || ['ArrowLeft', 'ArrowRight', 'b', 'B', 't', 'T', 'x', 'X', 'z', 'Z', 'Escape'].includes(k)) {
        if (k.startsWith('Arrow') && e.target.type !== 'range') e.preventDefault();
        if (!e.target.closest?.('input,select,textarea')) show.log('sys', `คีย์ลัดปิดอยู่ — ไม่ทำงาน (${k})`);
      }
      return;
    }
    if (!lock.active && k !== 'Escape') return void show.guard();
    if (/^[1-9]$/.test(k)) {
      const target = sceneOrder(show.state)[parseInt(k, 10) - 1];
      if (target !== undefined) show.switchScene(target, `key ${k}`);
    }
    else if ((k === 'ArrowRight' || k === 'ArrowLeft') && e.target.type !== 'range') {
      e.preventDefault();
      show.stepCue(k === 'ArrowRight' ? 1 : -1);
    } else if (k === 'b' || k === 'B') show.toggleBlackout();
    else if (k === 't' || k === 'T') show.setFx('thermal', !show.state.fx.thermal, { log: true, fadeMs: 600 });
    else if (k === 'x' || k === 'X') detection.emit('dig', {}, 'keyboard');
    else if (k === 'z' || k === 'Z') show.undig('keyboard');
    else if (k === 'Escape') log.add('audio', `หยุดเสียงทั้งหมด (${deck.stopAll()})`);
  },
  true,
);
window.addEventListener('keyup', (e) => {
  if ((e.key === ' ' || e.code === 'Space') && !isTyping(e.target)) e.preventDefault();
}, true);
// buttons never keep keyboard focus after a mouse click
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) b.blur();
});

window.addEventListener('beforeunload', (e) => {
  if (show.state.scene >= 0) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// reload / HMR: restore the saved state SILENTLY — re-send it as it is (no cue, no audio, no scene change)
show.dispatchEvent(new CustomEvent('change', { detail: { reason: 'init' } }));
show.broadcast();
log.add('sys', `Operator พร้อม · ${show.pos ? `อยู่ที่คิว ${show.cue.id}` : 'Pre-show'}${lock.active ? '' : ' · หน้าสำรอง'}${SCOPE ? ` · ทดสอบ (${SCOPE}${NO_RELAY ? ', norelay' : ''})` : ''}`);
