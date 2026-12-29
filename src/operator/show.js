import { SCENES, FX_DEFAULTS, cueAt } from '../shared/scenes.js';
import { makeInitialState, loadState, saveState } from '../shared/protocol.js';
import { mergeGemState } from '../shared/gems.js';
import { BASE_COUNT, syncCustomScenes, sceneOrder } from '../shared/custom.js';

const PREFS_KEY = 'minde-stage:operator-prefs';
const SWITCH_DEBOUNCE_MS = 250; // guards against accidental double clicks / key repeats
const DIG_STEP = 4;

/**
 * Show controller — owns the show state, applies cues, and broadcasts state.
 * Events (EventTarget):
 *   'change'  { reason }                     any state change (UI refresh)
 *   'cue'     { scene, cue, prevScene, source } a cue fired (audio + log)
 *   'log'     { kind, text }                   something worth logging
 */
// every action that changes what the audience sees: refused while this page is on standby
const GUARDED = ['fire', 'switchScene', 'fireCue', 'stepCue', 'resetShow', 'setFx', 'resetSceneFx', 'toggleBlackout', 'pulse', 'dig', 'undig', 'vote', 'resetVote', 'setCaptions', 'setTorchTest', 'setGems', 'gemReset', 'gemDrop', 'setPerf', 'setSelfCam', 'setVideoLoop', 'addScene', 'moveScene', 'removeScene', 'restoreScene', 'setCover', 'moveSceneTo', 'setLabel', 'setFloor', 'setScan'];

export class Show extends EventTarget {
  constructor(channel, lock = null) {
    super();
    this.channel = channel;
    this.lock = lock; // OperatorLock: standby pages change nothing (round 7)
    this._guardLog = 0;
    for (const m of GUARDED) {
      const f = this[m].bind(this);
      this[m] = (...args) => (this.guard() ? f(...args) : false);
    }
    this.state = loadState() || makeInitialState();
    this.lastSwitch = 0;
    // Sounds are fully manual by default: nothing plays unless the operator presses play
    // (autoAudio ON is an opt-in switch in the audio panel). The v2 flag resets older saved "ON".
    this.prefs = { useCueFades: true, autoAudio: false, audioManualV2: false };
    try {
      Object.assign(this.prefs, JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'));
    } catch {
      /* ignore */
    }
    if (!this.prefs.audioManualV2) {
      this.prefs.autoAudio = false;
      this.prefs.audioManualV2 = true;
      localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs));
    }
    this._saveTimer = 0;
  }

  get active() {
    return !this.lock || this.lock.active;
  }

  guard() {
    if (this.active) return true;
    const now = performance.now();
    if (now - this._guardLog > 2000) {
      this._guardLog = now;
      this.log('sys', 'หน้านี้เป็นหน้าสำรอง — ไม่ส่งคำสั่ง (กด "ใช้หน้านี้เป็นหน้าหลัก" ก่อน)');
    }
    return false;
  }

  /** a page that takes over continues from what the outputs show now (no cue, no audio) */
  adopt(state) {
    if (!state || state.v !== 1) return;
    const keepSeq = Math.max(this.state.seq || 0, state.seq || 0);
    syncCustomScenes(state.custom);
    this.state = { ...this.state, ...state, seq: keepSeq };
    saveState(this.state);
    this.dispatchEvent(new CustomEvent('change', { detail: { reason: 'adopt' } }));
  }

  get pos() {
    return this.state.scene < 0 ? null : { scene: this.state.scene, cue: this.state.cue };
  }
  get scene() {
    return SCENES[this.state.scene] || null;
  }
  get cue() {
    return cueAt(this.state.scene, this.state.cue);
  }

  savePrefs() {
    localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs));
  }

  /** broadcast + persist (persist throttled for slider drags) */
  commit(reason = 'update', { immediateSave = false } = {}) {
    if (!this.active) return; // (guarded above; defence in depth)
    this.state.seq++;
    this.channel.post({ type: 'state', state: this.state });
    clearTimeout(this._saveTimer);
    if (immediateSave) saveState(this.state);
    else this._saveTimer = setTimeout(() => saveState(this.state), 120);
    this.dispatchEvent(new CustomEvent('change', { detail: { reason } }));
  }

  broadcast() {
    if (!this.active) return;
    this.channel.post({ type: 'state', state: this.state });
  }

  log(kind, text) {
    this.dispatchEvent(new CustomEvent('log', { detail: { kind, text } }));
  }

  /* ------------------------------ cues ------------------------------ */

  fire(pos, source = 'go') {
    if (!pos) return;
    const scene = SCENES[pos.scene];
    const cue = scene && scene.cues[pos.cue];
    if (!cue) return;
    const s = this.state;
    const prevScene = s.scene;
    const now = Date.now();
    if (pos.scene !== s.scene) {
      s.sceneStartedAt = now;
      if (pos.scene === 5 && prevScene !== 5) s.vote = { one: 0, more: 0 };
    }
    // Moving forward inside a scene keeps live tweaks and layers the new cue(s) on top.
    // Entering a scene / going back rebuilds fx from scene defaults + cues up to this one.
    const from = pos.scene !== prevScene || pos.cue < s.cue ? 0 : Math.min(pos.cue, s.cue + 1);
    const prevCrack = s.fx.crack || 0;
    const forward = prevScene >= 0 && (pos.scene > prevScene || (pos.scene === prevScene && pos.cue >= s.cue));
    if (from === 0) s.fx = { ...FX_DEFAULTS, ...scene.fx };
    for (let i = from; i <= pos.cue; i++) Object.assign(s.fx, scene.cues[i].fx || {});
    // cracks only grow while the show moves forward (digs in scene 7 carry into the collapse);
    // a scene whose default is 0 (no cracks) still starts clean
    if (forward && (scene.fx.crack || 0) > 0) s.fx.crack = Math.max(s.fx.crack || 0, prevCrack);

    const fadeSec = this.prefs.useCueFades && cue.fxFade != null ? cue.fxFade : s.fx.fadeTime;
    s.fxFadeMs = Math.round(fadeSec * 1000);
    s.scene = pos.scene;
    s.cue = pos.cue;
    s.cueStartedAt = now;
    s.videoLoop = s.loopPrefs?.[`${scene.id}:${cue.id}`] ?? null; // the operator's saved loop choice for this cue (else the cue's own)
    this.commit('cue', { immediateSave: true });
    this.log('cue', `${cue.id} ${cue.th} · ${cue.en}  (${source}, fade ${fadeSec.toFixed(1)}s)`);
    this.dispatchEvent(new CustomEvent('cue', { detail: { scene: pos.scene, cue: pos.cue, prevScene, source } }));
  }

  /** One click on a scene button: that scene goes live now (cue 1, with its fade). */
  switchScene(index, source = 'scene button') {
    if (!SCENES[index]) return false;
    const now = performance.now();
    if (now - this.lastSwitch < SWITCH_DEBOUNCE_MS) return false;
    this.lastSwitch = now;
    this.state.cueManual = false;
    this.fire({ scene: index, cue: 0 }, source);
    return true;
  }

  /** One click on a sub-cue button of the live scene. */
  fireCue(cueIndex, source = 'cue button') {
    const scene = this.scene;
    if (!scene || !scene.cues[cueIndex]) return false;
    const now = performance.now();
    if (now - this.lastSwitch < SWITCH_DEBOUNCE_MS) return false;
    this.lastSwitch = now;
    this.state.cueManual = true;
    this.fire({ scene: this.state.scene, cue: cueIndex }, source);
    return true;
  }

  /** ←/→ : previous / next sub-cue inside the live scene (never leaves the scene). */
  stepCue(dir) {
    if (this.state.scene < 0) return false;
    const n = this.state.cue + dir;
    if (n < 0 || n >= this.scene.cues.length) {
      this.log('sys', dir > 0 ? 'คิวสุดท้ายของฉากนี้แล้ว · last sub-cue' : 'คิวแรกของฉากนี้แล้ว · first sub-cue');
      return false;
    }
    return this.fireCue(n, dir > 0 ? '→' : '←');
  }

  resetShow() {
    const keep = this.state.seq;
    const { gems, order, custom, covers, loopPrefs, labels, floorFx } = this.state;
    this.state = makeInitialState();
    this.state.order = order;
    this.state.custom = custom;
    this.state.covers = covers || {};
    this.state.loopPrefs = loopPrefs || {};
    if (floorFx) this.state.floorFx = { ...floorFx, mode: 'off' }; // spots and sizes are set-up, the effect is not
    this.state.labels = labels || {};
    this.state.seq = keep;
    if (gems) this.state.gems = { ...gems, drop: null }; // gem settings are operator preferences, not show progress
    this.state.fxFadeMs = 2000;
    this.commit('reset', { immediateSave: true });
    this.log('sys', 'รีเซ็ตการแสดง → Pre-show (จอดำ)');
  }

  /* ------------------------------ fx ------------------------------ */

  setFx(key, value, { log = false, fadeMs = 250 } = {}) {
    this.state.fx[key] = value;
    if (key !== 'fadeTime') this.state.fxFadeMs = fadeMs;
    this.commit('fx');
    if (log) this.log('fx', `${key} = ${typeof value === 'boolean' ? (value ? 'ON' : 'OFF') : value}`);
  }

  resetSceneFx() {
    const scene = this.scene;
    if (!scene) return;
    const fx = { ...FX_DEFAULTS, ...scene.fx };
    for (let i = 0; i <= this.state.cue; i++) Object.assign(fx, scene.cues[i].fx || {});
    this.state.fx = fx;
    this.state.fxFadeMs = 800;
    this.commit('fx');
    this.log('fx', `รีเซ็ตเอฟเฟกต์เป็นค่าของคิว ${this.cue?.id}`);
  }

  toggleBlackout() {
    const s = this.state;
    s.blackout = !s.blackout;
    s.blackoutFadeMs = Math.round(Math.min(5, Math.max(0.3, s.fx.fadeTime)) * 1000);
    this.commit('blackout', { immediateSave: true });
    this.log('cue', s.blackout ? `BLACKOUT ON (fade ${(s.blackoutFadeMs / 1000).toFixed(1)}s)` : 'BLACKOUT OFF');
  }

  pulse(name) {
    const p = this.state.pulses[name] || { n: 0, t: 0 };
    this.state.pulses[name] = { n: p.n + 1, t: Date.now() };
    this.commit('pulse');
  }

  dig(source = 'manual') {
    const c = Math.min(100, (this.state.fx.crack || 0) + DIG_STEP);
    this.state.fx.crack = c;
    this.state.fxFadeMs = 400;
    const p = this.state.pulses.dig;
    this.state.pulses.dig = { n: p.n + 1, t: Date.now() };
    this.commit('fx');
    this.log('det', `+ ขุด (${source}) → crack ${c}%`);
  }

  /** take cracks back (operator mistake / replaying the scene): −DIG_STEP per press, never below 0 */
  undig(source = 'manual') {
    const c = Math.max(0, Math.round((this.state.fx.crack || 0) - DIG_STEP));
    this.state.fx.crack = c;
    this.state.fxFadeMs = 600;
    this.commit('fx');
    this.log('det', `− ลดรอยร้าว (${source}) → crack ${c}%`);
  }

  vote(side, delta = 1) {
    const v = this.state.vote;
    v[side] = Math.max(0, (v[side] || 0) + delta);
    this.commit('vote');
    this.log('det', `โหวต ${side === 'one' ? 'หนึ่งก้อน' : 'ขุดเพิ่ม'} ${delta > 0 ? '+' : ''}${delta} → ${v.one} : ${v.more}`);
  }

  resetVote() {
    this.state.vote = { one: 0, more: 0 };
    this.commit('vote');
    this.log('det', 'รีเซ็ตคะแนนโหวต');
  }

  setCaptions(on) {
    this.state.captions = on;
    this.commit('captions');
    this.log('sys', `ข้อความบนจอ ${on ? 'ON' : 'OFF'}`);
  }

  /* ------------------------------ gems (visual toy, never a cue) ------------------------------ */

  setGems(patch, logText) {
    this.state.gems = mergeGemState({ ...this.state.gems, ...patch });
    this.commit('gems');
    if (logText) this.log('fx', `อัญมณี · ${logText}`);
  }

  gemReset() {
    const g = mergeGemState(this.state.gems);
    this.setGems({ reset: (g.reset || 0) + 1, drop: null }, 'วางใหม่ (respawn)');
  }

  gemDrop(x, y) {
    const g = mergeGemState(this.state.gems);
    this.setGems({ drop: { n: (g.drop?.n || 0) + 1, t: Date.now(), x: +x.toFixed(3), y: +y.toFixed(3) } }, `วางที่ x ${x.toFixed(2)} y ${y.toFixed(2)}`);
  }

  /** โหมดประสิทธิภาพ: does not touch scenes, cues, sounds or the saved per-scene model plan */
  setPerf(on) {
    this.state.perf = !!on;
    this.commit('perf', { immediateSave: true });
    this.log('sys', on ? 'โหมดประสิทธิภาพ ON — ภาพฉายเบาลง · กล้อง 480p · โมเดลเดียวต่อฉาก' : 'โหมดประสิทธิภาพ OFF');
  }

  /* ------------------------------ interactive floor ------------------------------ */

  /** floor effect mode / size / safe spots; `reset` repairs the ground and lays fresh dust */
  setFloor({ reset, ...patch }) {
    const prev = this.state.floorFx;
    const next = { ...prev, ...patch };
    if (reset) Object.assign(next, { mode: 'off', nonce: prev.nonce + 1 });
    if (patch.mode === 'collapse') next.at = Date.now();
    if (patch.mode === 'dust') next.nonce = prev.nonce + 1;
    this.state.floorFx = next;
    this.commit('floor');
    if (reset || patch.mode) this.log('sys', `พื้นโต้ตอบ → ${next.mode === 'dust' ? 'ฝุ่นเปิดทาง' : next.mode === 'collapse' ? 'พื้นถล่ม' : next.mode === 'hands' ? 'มือจากเงา' : next.mode === 'trail' ? 'รอยเลือดตามเดิน' : 'ปกติ'}`);
  }

  /* ------------------------------ mineral scan (phone link) ------------------------------ */

  /** pairing room / beep switch / test beep for the Mineral Scan scene (never changes scene, cue or sound by itself) */
  setScan(patch) {
    const prev = { room: '', beep: true, test: 0, ...(this.state.scan || {}) };
    this.state.scan = { ...prev, ...patch };
    this.commit('scan', { immediateSave: true });
    if ('room' in patch && patch.room !== prev.room) this.log('sys', `สแกนแร่ · รหัสห้องใหม่ ${patch.room || '(ไม่มี)'}`);
    else if ('beep' in patch) this.log('sys', `สแกนแร่ · เสียงบี๊ป ${patch.beep ? 'ON' : 'OFF'}`);
    else if ('test' in patch) this.log('sys', 'สแกนแร่ · ทดสอบเสียงบี๊ป');
  }

  /* ------------------------------ video loop / scene list ------------------------------ */

  setVideoLoop(on) {
    this.state.videoLoop = !!on;
    const key = `${this.scene?.id}:${this.cue?.id}`;
    this.state.loopPrefs = { ...(this.state.loopPrefs || {}), [key]: !!on }; // remembered for next time
    this.commit('loop', { immediateSave: true });
    this.log('sys', `วิดีโอ ${on ? 'วนซ้ำ' : 'เล่นครั้งเดียว'}`);
  }

  /** add a scene (name, colour, optional picture / video already uploaded) at the end of the running order */
  addScene({ th, color, media }) {
    const s = this.state;
    const order = sceneOrder(s);
    s.custom = [...(s.custom || []), { id: `c${Date.now().toString(36)}`, th: th || '', en: '', color: color || '#8a93a6', media: media || null }];
    syncCustomScenes(s.custom);
    s.order = [...order, BASE_COUNT + s.custom.length - 1];
    this.commit('scenes', { immediateSave: true });
    this.log('sys', `เพิ่มฉาก "${th || 'ฉากใหม่'}"`);
    return true;
  }

  moveScene(index, dir) {
    const order = sceneOrder(this.state);
    const at = order.indexOf(index);
    const to = at + dir;
    if (at < 0 || to < 0 || to >= order.length) return false;
    [order[at], order[to]] = [order[to], order[at]];
    this.state.order = order;
    this.commit('scenes', { immediateSave: true });
    return true;
  }

  /** rename a scene / change the number on its button (empty = back to the default) */
  setLabel(index, { th, num }) {
    const labels = { ...(this.state.labels || {}) };
    const cur = { ...(labels[index] || {}) };
    if (th !== undefined) (th ? (cur.th = th) : delete cur.th);
    if (num !== undefined) (num ? (cur.num = num) : delete cur.num);
    if (Object.keys(cur).length) labels[index] = cur;
    else delete labels[index];
    this.state.labels = labels;
    this.commit('scenes', { immediateSave: true });
    return true;
  }

  /** drag & drop: put scene `index` where scene `target` is now */
  moveSceneTo(index, target) {
    const order = sceneOrder(this.state);
    const from = order.indexOf(index);
    const to = order.indexOf(target);
    if (from < 0 || to < 0 || from === to) return false;
    order.splice(from, 1);
    order.splice(to, 0, index);
    this.state.order = order;
    this.commit('scenes', { immediateSave: true });
    return true;
  }

  /** take a scene out of the running order (it can be put back) */
  removeScene(index) {
    if (index >= BASE_COUNT) {
      // a scene the operator added: delete it for good
      const custom = (this.state.custom || []).map((c, i) => (BASE_COUNT + i === index ? { ...c, deleted: true } : c));
      this.state.custom = custom;
      syncCustomScenes(custom);
    }
    this.state.order = sceneOrder(this.state).filter((i) => i !== index);
    this.commit('scenes', { immediateSave: true });
    return true;
  }

  /** cover picture of a scene button (file = 'user/x.jpg', or null = back to the default) */
  setCover(index, file) {
    const covers = { ...(this.state.covers || {}) };
    if (file) covers[index] = file;
    else delete covers[index];
    this.state.covers = covers;
    this.commit('scenes', { immediateSave: true });
    return true;
  }

  restoreScene(index) {
    const order = sceneOrder(this.state);
    if (!order.includes(index)) order.push(index);
    this.state.order = order;
    this.commit('scenes', { immediateSave: true });
    return true;
  }

  setSelfCam(on) {
    this.state.selfCam = !!on;
    this.commit('self');
    this.log('sys', `ตัวเราในฉาก ${on ? 'ON' : 'OFF'}`);
  }

  setTorchTest(on) {
    this.state.torchTest = on;
    this.commit('torch');
    this.log('sys', `จุดทดสอบไฟฉายบนจอ ${on ? 'ON' : 'OFF'}`);
  }
}
