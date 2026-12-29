import { SCENES } from '../shared/scenes.js';
import { CAMERA_MODELS, MODEL_BY_ID, GESTURE_ACTIONS, modelInfo, isPointModel, isHandModel } from '../shared/models.js';
import { h } from './ui.js';

const PLAN_KEY = 'minde-stage:scene-models-v2';
const OLD_PLAN_KEY = 'minde-stage:scene-models'; // round 3: { sceneIndex: modelId }
const ACTIONS_KEY = 'minde-stage:gesture-actions-v2'; // v2 (round 7): all OFF by default; older saved ONs are dropped
const OLD_ACTIONS_KEY = 'minde-stage:gesture-actions';
const ACTION_COOLDOWN_MS = 1200;
const PRE = 'pre'; // pseudo-scene key for pre-show

/**
 * Camera plan per scene: which models run together, which one drives the torch, and the max
 * number of hands. Defaults come from scenes.js (`models`, `hands`); operator overrides are kept
 * in localStorage as { [sceneIndex|'pre']: { models?, torch?, hands? } }. Emits 'change'.
 */
export class ModelPlan extends EventTarget {
  constructor(show) {
    super();
    this.show = show;
    this.overrides = {};
    this.actions = Object.fromEntries(GESTURE_ACTIONS.map((a) => [a.id, a.on]));
    try {
      const raw = localStorage.getItem(PLAN_KEY);
      if (raw) Object.assign(this.overrides, JSON.parse(raw));
      else {
        // migrate round-3 single-model overrides
        const old = JSON.parse(localStorage.getItem(OLD_PLAN_KEY) || '{}');
        for (const [k, id] of Object.entries(old)) if (MODEL_BY_ID[id]) this.overrides[k] = { models: id === 'off' ? [] : [id] };
        // and the round-2/3 pre-show camera mode
        const cam = JSON.parse(localStorage.getItem('minde-stage:camera') || '{}');
        if (cam.mode) {
          const id = cam.mode === 'body' ? 'pose' : cam.mode;
          if (MODEL_BY_ID[id]) this.overrides[PRE] = { models: id === 'off' ? [] : [id] };
        }
        if (Object.keys(this.overrides).length) this.save();
        localStorage.removeItem(OLD_PLAN_KEY);
      }
      Object.assign(this.actions, JSON.parse(localStorage.getItem(ACTIONS_KEY) || '{}'));
      localStorage.removeItem(OLD_ACTIONS_KEY);
    } catch {
      /* ignore */
    }
    for (const o of Object.values(this.overrides)) if (o.models) o.models = o.models.filter((id) => MODEL_BY_ID[id]?.kind);
    this.lastFired = {};
  }

  save() {
    localStorage.setItem(PLAN_KEY, JSON.stringify(this.overrides));
  }

  /** key for the live scene (pre-show has its own entry) */
  get currentKey() {
    return this.show.state.scene >= 0 ? this.show.state.scene : PRE;
  }

  defaults(k) {
    if (k === PRE) return { models: ['gesture'], hands: 2 };
    const sc = SCENES[k];
    return { models: sc?.models || [], hands: sc?.hands || 1 };
  }

  /** resolved config { models, torch, hands } for a scene index or 'pre' */
  config(k = this.currentKey) {
    const d = this.defaults(k);
    const o = this.overrides[k] || {};
    const models = CAMERA_MODELS.map((m) => m.id).filter((id) => (o.models || d.models).includes(id));
    const points = models.filter(isPointModel);
    const torch = o.torch === 'none' ? 'none' : points.includes(o.torch) ? o.torch : points[0] || 'none';
    return { models, torch, hands: o.hands || d.hands };
  }

  isOverride(k) {
    const o = this.overrides[k];
    return !!o && Object.keys(o).length > 0;
  }

  patch(k, change, logText) {
    const o = { ...(this.overrides[k] || {}), ...change };
    const d = this.defaults(k);
    if (o.models && o.models.length === d.models.length && o.models.every((id) => d.models.includes(id))) delete o.models;
    if (o.hands === d.hands) delete o.hands;
    if (Object.keys(o).length) this.overrides[k] = o;
    else delete this.overrides[k];
    this.save();
    if (logText) this.show.log('det', `${k === PRE ? 'ก่อนแสดง' : `ฉาก ${k + 1}`} · ${logText}`);
    this.dispatchEvent(new Event('change'));
  }

  toggleModel(k, id) {
    const cur = this.config(k).models;
    const on = !cur.includes(id);
    const models = on ? [...cur, id] : cur.filter((x) => x !== id);
    this.patch(k, { models }, `${on ? 'เพิ่ม' : 'เอาออก'}โมเดล ${modelInfo(id).th} · ${modelInfo(id).en}`);
  }

  setTorch(k, id) {
    this.patch(k, { torch: id }, `ไฟฉายตาม → ${id === 'none' ? 'ไม่มี' : modelInfo(id).th}`);
  }

  setHands(k, n) {
    this.patch(k, { hands: n }, `จำนวนมือ → ${n}`);
  }

  reset() {
    this.overrides = {};
    this.save();
    this.show.log('det', 'รีเซ็ตโมเดลทุกฉากเป็นค่าเริ่มต้น');
    this.dispatchEvent(new Event('change'));
  }

  setAction(id, on) {
    this.actions[id] = on;
    localStorage.setItem(ACTIONS_KEY, JSON.stringify(this.actions));
    const a = GESTURE_ACTIONS.find((x) => x.id === id);
    this.show.log('det', `ท่ามือ ${a.th} ${on ? 'ON' : 'OFF'}`);
    this.dispatchEvent(new Event('change'));
  }

  /** a stable gesture from the recognizer -> mapped actions (if enabled for this scene) */
  handleGesture(name) {
    const s = this.show;
    const scene = s.state.scene;
    let used = false;
    for (const a of GESTURE_ACTIONS) {
      if (a.gesture !== name || !this.actions[a.id] || scene < 0) continue;
      if (a.scenes.length && !a.scenes.includes(scene)) continue;
      const now = performance.now();
      if (now - (this.lastFired[a.id] || 0) < ACTION_COOLDOWN_MS) continue;
      this.lastFired[a.id] = now;
      used = true;
      if (a.action === 'dig') s.dig(`ท่ามือ ${name}`);
      else {
        s.pulse(a.action);
        s.log('det', `ท่ามือ ${name} → ${a.action}`);
      }
    }
    if (!used) s.log('det', `ท่ามือ ${name} (ไม่มีการสั่งงาน)`);
  }
}

/** chip strip of all camera models; `get()` -> config, `toggle(id)` */
export function modelChips({ get, toggle, det, className = '' }) {
  const chips = {};
  const el = h(
    'div',
    { class: `mchips ${className}` },
    CAMERA_MODELS.map((m) => {
      const b = h('button', { class: 'mchip', style: { '--mc': m.color }, title: `${m.th} · ${m.en} — ${m.detects} → ${m.drives}`, onclick: () => toggle(m.id) }, h('i'), m.short);
      chips[m.id] = b;
      return b;
    }),
  );
  const refresh = () => {
    const cfg = get();
    for (const [id, b] of Object.entries(chips)) {
      const on = cfg.models.includes(id);
      b.classList.toggle('on', on);
      b.classList.toggle('torch', on && cfg.torch === id);
      const st = det?.models[id]?.state;
      b.dataset.state = on ? st || 'idle' : '';
    }
  };
  return { el, refresh };
}

const SPEED = ['', 'เร็ว · fast', 'กลาง · medium', 'หนัก · heavy'];
const STATE_TXT = { idle: 'ยังไม่โหลด', loading: 'กำลังโหลด…', ready: 'ใช้งานอยู่', error: 'ผิดพลาด' };

/** "โมเดล · MODELS" tab: per-scene model sets, torch source, max hands; gestures; model list */
export class ModelsPanel {
  constructor(body, plan, detector, show) {
    this.plan = plan;
    this.det = detector;
    this.show = show;

    this.rows = SCENES.map((sc, i) => {
      const chips = modelChips({ get: () => plan.config(i), toggle: (id) => plan.toggleModel(i, id), det: detector });
      const torchSel = h('select', { class: 'sel sm-torch', title: 'ไฟฉายตามโมเดลไหน · torch follows', onchange: () => plan.setTorch(i, torchSel.value) });
      const handBtns = [1, 2].map((n) => h('button', { class: 'seg-btn', title: `จับได้สูงสุด ${n} มือ (โมเดลมือ/ท่ามือ)`, onclick: () => plan.setHands(i, n) }, `${n}✋`));
      const row = h(
        'div',
        { class: 'sm-row', style: { '--sc': sc.color } },
        h(
          'div',
          { class: 'sm-line' },
          h('span', { class: 'sm-num' }, String(sc.num).padStart(2, '0')),
          h('span', { class: 'sm-name' }, h('b', {}, sc.th), h('small', {}, sc.en)),
          h('span', { class: 'sm-lab' }, 'ไฟฉาย'),
          torchSel,
          h('div', { class: 'seg sm-hands' }, handBtns),
          h('i', { class: 'sm-dot', title: 'ตั้งค่าเองต่างจากค่าเริ่มต้น' }),
        ),
        chips.el,
      );
      if (sc.deleted) row.hidden = true; // removed scenes stay out of the list: the show is the chair scene only
      return { row, chips, torchSel, handBtns, key: '' };
    });

    this.cards = {};
    const list = h(
      'div',
      { class: 'model-list' },
      CAMERA_MODELS.map((m) => {
        const state = h('span', { class: 'm-state' });
        const card = h(
          'div',
          { class: 'model-card', style: { '--mc': m.color } },
          h('div', { class: 'm-head' }, h('i', { class: 'm-swatch' }), h('b', {}, m.th), h('small', {}, m.en), h('span', { class: `m-speed s${m.speed}`, title: SPEED[m.speed] }, '●'.repeat(m.speed)), state),
          h('div', { class: 'm-desc' }, `${m.detects} → ${m.drives}`),
          m.hint ? h('div', { class: 'm-desc m-hint' }, `💡 ${m.hint}`) : null,
        );
        this.cards[m.id] = { card, state };
        return card;
      }),
    );

    this.actSw = {};
    const acts = h(
      'div',
      { class: 'toggles two first gesture-acts' },
      GESTURE_ACTIONS.map((a) => {
        const sw = h('input', { type: 'checkbox', class: 'switch' });
        sw.addEventListener('change', () => plan.setAction(a.id, sw.checked));
        this.actSw[a.id] = sw;
        return h('label', { class: 'toggle' }, sw, h('span', {}, h('b', {}, a.th), h('small', {}, a.en)));
      }),
    );

    body.append(
      h('div', { class: 'sub-head' }, h('b', {}, 'โมเดลต่อฉาก'), h('small', {}, 'MODELS PER SCENE · เลือกได้หลายตัว'), h('button', { class: 'mini', onclick: () => plan.reset() }, '↺ ค่าเริ่มต้น')),
      h('p', { class: 'tab-note' }, '📷 ตัวจับคนจากกล้อง 2 (มุมบน ฉายลงพื้น) ไม่อยู่ในรายการนี้ — อยู่ที่แท็บ "พื้น + กล้อง 2" ช่อง "วิธีจับคน" ตัวเลือก: จับการเคลื่อนไหว (มุมบน) หรือ จับคน (โมเดล EfficientDet)'),
      h('div', { class: 'sm-table' }, this.rows.map((r) => r.row)),
      h('div', { class: 'sub-head' }, h('b', {}, 'ท่ามือสั่งงาน'), h('small', {}, 'GESTURE ACTIONS · ใช้กับโมเดล "ท่ามือ"')),
      h('p', { class: 'tab-note gesture-note' }, '⚠ ปิดทั้งหมดเป็นค่าเริ่มต้น — ท่ามือจะสั่งเอฟเฟกต์บนจอได้ก็ต่อเมื่อเปิดสวิตช์ของท่านั้นเอง (opt-in) · OFF by default'),
      acts,
      h(
        'p',
        { class: 'tab-note' },
        'กดชิปเพื่อเปิด/ปิดโมเดลของฉาก (ขอบหนา = ใช้คุมไฟฉาย) · ✋ = จำนวนมือสูงสุด · เปลี่ยนฉากแล้วกล้องโหลดเฉพาะโมเดลที่ฉากนั้นใช้ ตัวที่ใช้ต่อจะไม่โหลดใหม่ · หลายโมเดลจะผลัดกันทำงาน โมเดลไฟฉายได้สิทธิ์ก่อน',
      ),
    );

    plan.addEventListener('change', () => this.refresh());
    detector.addEventListener('status', () => this.refresh());
    show.addEventListener('change', (e) => (e.detail.reason === 'cue' || e.detail.reason === 'reset') && this.refresh());
    setInterval(() => this.refreshCards(), 500);
    this.refresh();
  }

  refresh() {
    const live = this.show.state.scene;
    this.rows.forEach((r, i) => {
      const cfg = this.plan.config(i);
      const opts = [...cfg.models.filter(isPointModel), 'none'];
      const key = opts.join(',');
      if (key !== r.key) {
        r.key = key;
        r.torchSel.replaceChildren(...opts.map((id) => h('option', { value: id }, id === 'none' ? 'ไม่มี · none' : `${modelInfo(id).short} · ${modelInfo(id).en}`)));
      }
      r.torchSel.value = cfg.torch;
      r.torchSel.disabled = opts.length < 2;
      const handsUsed = cfg.models.some(isHandModel);
      r.handBtns.forEach((b, n) => {
        b.classList.toggle('on', cfg.hands === n + 1);
        b.disabled = !handsUsed;
      });
      r.chips.refresh();
      r.row.classList.toggle('live', i === live);
      r.row.classList.toggle('override', this.plan.isOverride(i));
    });
    for (const a of GESTURE_ACTIONS) this.actSw[a.id].checked = !!this.plan.actions[a.id];
    this.refreshCards();
  }

  refreshCards() {
    for (const [id, { card, state }] of Object.entries(this.cards)) {
      const st = this.det.models[id];
      const active = st.state === 'ready';
      const txt = `${STATE_TXT[st.state]}${active ? ` · ${st.fps} fps · ${st.ms} ms · ${st.delegate}${isHandModel(id) ? ` · ${st.numHands}✋` : ''}` : st.fps ? ` · เคย ${st.fps} fps` : ''}`;
      if (state.textContent !== txt) state.textContent = txt;
      state.className = `m-state ${st.state}`;
      card.classList.toggle('active', active);
      card.title = st.error ? `ผิดพลาด: ${st.error}` : `public/models/${modelInfo(id).file}`;
    }
  }
}
