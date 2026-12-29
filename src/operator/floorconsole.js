/**
 * Interactive floor console: floor effects (manual), safe spots, and camera 2 looking at the floor.
 * Camera 2 finds people and maps them through a 4-corner calibration into floor coordinates 0..1.
 */
import { FilesetResolver, ObjectDetector, PoseLandmarker } from '@mediapipe/tasks-vision';
import { h } from './ui.js';
import { CameraDetector } from './camera.js';
import { SCOPE_QUERY } from '../shared/protocol.js';
import { MotionDetector } from './overhead.js';
import { PersonTracker } from './persontrack.js';

const CAL_KEY = 'minde-floorcam';
export const FLOOR_MODES = [
  { id: 'off', th: 'ปกติ' },
  { id: 'dust', th: 'ฝุ่นเปิดทาง' },
  { id: 'collapse', th: 'พื้นถล่ม' },
  { id: 'trail', th: 'รอยเลือดตามเดิน' },
  { id: 'hands', th: 'มือจากเงา' },
];
const CORNERS = ['ซ้ายบน (ชิดฉาก)', 'ขวาบน (ชิดฉาก)', 'ขวาล่าง (ฝั่งคนดู)', 'ซ้ายล่าง (ฝั่งคนดู)'];
const DEFAULT_QUAD = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

/** homography taking the 4 camera points to the unit square (Gaussian elimination on 8 unknowns) */
function homography(src) {
  const dst = DEFAULT_QUAD;
  const m = [];
  src.forEach((s, i) => {
    const d = dst[i];
    m.push([s.x, s.y, 1, 0, 0, 0, -d.x * s.x, -d.x * s.y, d.x]);
    m.push([0, 0, 0, s.x, s.y, 1, -d.y * s.x, -d.y * s.y, d.y]);
  });
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-9) return null;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let k = c; k < 9; k++) m[r][k] -= f * m[c][k];
    }
  }
  const v = m.map((row, i) => row[8] / row[i]);
  return (x, y) => {
    const w = v[6] * x + v[7] * y + 1;
    return { x: (v[0] * x + v[1] * y + v[2]) / w, y: (v[3] * x + v[4] * y + v[5]) / w };
  };
}

export class FloorConsole {
  constructor(show, channel, root, topbar, camera, plan) {
    this.plan = plan; // the "คนมุมบน" chip of the live scene turns tracking on/off
    this.camera = camera; // the main (top) camera: the only camera the show needs; camera 2 below is optional
    this.show = show;
    this.channel = channel;
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(CAL_KEY)) || {};
    } catch {
      /* first run */
    }
    this.quad = saved.quad?.length === 4 ? saved.quad : DEFAULT_QUAD;
    this.feet = saved.feet !== false;
    this.deviceId = saved.deviceId || ''; // camera 2 choice; '' = the laptop's own
    this.picking = null; // calibration points clicked so far
    this.people = [];
    this.mouse = null;
    this.editing = false;
    this.stream = null;
    this.detector = null;
    // overhead camera: 'person' = side-view person detector (needs a tilted camera), 'motion' = blobs that differ from the empty floor (works straight from above)
    this.method = saved.method || 'pose';
    if (!localStorage.getItem('minde-floor-pose')) { localStorage.setItem('minde-floor-pose', '1'); this.method = 'pose'; } // one-time: the front-camera pose finder becomes the default
    this.followWho = 'all'; // all | 1 | 2 | 3 | chair
    this.motion = new MotionDetector();
    this.gcv = document.createElement('canvas');
    this.gcv.width = this.motion.w;
    this.gcv.height = this.motion.h;
    this.tracker = new PersonTracker({ holdMs: 900, max: 3 });
    this.hadWalkers = false;
    this.note = '';
    this.modeButtons = [];
    this.build(root, topbar);
    this.listDevices();
    show.addEventListener('change', () => this.render());
    setInterval(() => this.tick(), 70);
    // the earlier corner-crop defaults (50% x 28%, 50% x 50%) are replaced once by full screen; later changes by the operator stay
    setTimeout(() => {
      const f = this.fx;
      if (!localStorage.getItem('minde-floor-full') && this.show.active !== false) {
        localStorage.setItem('minde-floor-full', '1');
        if (f.winW !== 1 || f.winH !== 1) this.show.setFloor({ winW: 1, winH: 1 });
      }
    }, 1500);
    this.render();
  }

  saveCal() {
    localStorage.setItem(CAL_KEY, JSON.stringify({ quad: this.quad, feet: this.feet, deviceId: this.deviceId, method: this.method }));
  }

  get fx() {
    return this.show.state.floorFx;
  }

  modeRow() {
    return FLOOR_MODES.map((m) => {
      const b = h('button', { class: 'mini floor-mode', onclick: () => this.show.setFloor({ mode: m.id }) }, m.th);
      this.modeButtons.push({ b, id: m.id });
      return b;
    });
  }

  /** everything sits on the main page: floor picture and camera 2 side by side, the set-up folded away below */
  build(root, topbar) {
    const frame = h('iframe', { title: 'Floor monitor', tabindex: '-1' });
    const load = () => (frame.src = `./stage.html?screen=floor&preview=1&op=${encodeURIComponent(this.show.lock?.id || '')}${SCOPE_QUERY}`);
    frame.addEventListener('load', () => setTimeout(() => this.show.broadcast(), 300));
    load();
    const badge = h('span', { class: 'badge' }, 'จอยังไม่เปิด');
    setInterval(() => {
      const ok = topbar.pills.floor?.pill.classList.contains('ok');
      badge.textContent = ok ? 'จอเชื่อมต่อแล้ว' : 'จอยังไม่เปิด';
      badge.classList.toggle('floor-ok', !!ok);
    }, 500);

    this.pad = h('div', { class: 'fc-pad' });
    this.marks = h('div', { class: 'fc-marks' });
    this.rotBtn = h('button', { class: 'mini', title: 'หมุนภาพฉากบนพื้น ทีละ 90°', onclick: () => this.show.setFloor({ rot: ((this.fx.rot || 0) + 1) % 4 }) });
    this.sim = h('input', { type: 'checkbox', class: 'switch' }); // off: hovering the page must not move the real floor
    this.editBtn = h('button', { class: 'mini', onclick: () => ((this.editing = !this.editing), this.render()) }, 'วางจุดยืน');
    this.radius = h('input', { type: 'range', min: '0.05', max: '0.22', step: '0.005', oninput: (e) => this.show.setFloor({ radius: +e.target.value }) });
    this.winW = h('input', { type: 'range', min: '0.2', max: '1', step: '0.01', oninput: (e) => this.show.setFloor({ winW: +e.target.value }) });
    this.winH = h('input', { type: 'range', min: '0.2', max: '1', step: '0.01', oninput: (e) => this.show.setFloor({ winH: +e.target.value }) });
    this.refill = h('input', { type: 'range', min: '0', max: '12', step: '0.5', oninput: (e) => this.show.setFloor({ refill: +e.target.value }) });
    const pos = (e) => {
      const r = this.pad.getBoundingClientRect();
      return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
    };
    this.pad.addEventListener('pointermove', (e) => (this.mouse = this.sim.checked && !this.editing ? pos(e) : null));
    this.pad.addEventListener('pointerleave', () => (this.mouse = null));
    this.pad.addEventListener('pointerdown', (e) => {
      if (this.editing) this.show.setFloor({ spots: [...this.fx.spots, pos(e)].slice(-8) });
    });

    this.video = h('video', { muted: true, playsinline: true, autoplay: true });
    this.video.muted = true;
    this.overlay = h('canvas', { width: '640', height: '360' });
    this.overlay.addEventListener('pointerdown', (e) => this.pickCorner(e));
    this.device = h('select', { class: 'sel cam-dev', title: 'เลือกกล้อง 2' });
    this.device.addEventListener('change', () => {
      this.deviceId = this.device.value;
      this.saveCal();
      if (this.stream) this.openCamera();
    });
    navigator.mediaDevices?.addEventListener?.('devicechange', () => this.listDevices());
    this.camBtn = h('button', { class: 'mini', onclick: () => (this.stream ? this.closeCamera() : this.openCamera()) }, '▶ เปิดกล้อง 2');
    this.mapCv = h('canvas', { class: 'fc-map', width: 480, height: 270, title: 'แผนที่พื้นแบบ 3 มิติ: เห็นว่าระบบคิดว่าคุณยืนตรงไหนของพื้นที่ฉาย' });
    this.mapNote = h('p', { class: 'fc-status' }, '');
    this.mapTrail = new Map();
    this.status = h('p', { class: 'fc-status' }, 'ยังไม่ได้เปิดกล้องหลัก — กด "เปิดกล้อง" ที่กล่อง CAM ด้านบน');
    const feet = h('input', { type: 'checkbox', class: 'switch' });
    feet.checked = this.feet;
    feet.addEventListener('change', () => ((this.feet = feet.checked), this.saveCal()));

    this.methodSel = h('select', { class: 'sel', title: 'วิธีหาคนจากกล้อง 2' },
      h('option', { value: 'pose' }, 'กล้องด้านหน้า/เอียง: หาเท้า (แนะนำ)'),
      h('option', { value: 'person' }, 'กล้องเอียง: จับกรอบคน'),
      h('option', { value: 'motion' }, 'กล้องมุมบน: จับการเคลื่อนไหว'));
    this.methodSel.value = this.method;
    this.methodSel.addEventListener('change', () => ((this.method = this.methodSel.value), this.tracker.reset(), this.saveCal(), this.render()));
    this.whoSel = h('select', { class: 'sel', title: 'ให้เอฟเฟกต์ตามใคร' },
      h('option', { value: 'all' }, 'ตามทุกคน'),
      h('option', { value: '1' }, 'ตามคนที่ 1'),
      h('option', { value: '2' }, 'ตามคนที่ 2'),
      h('option', { value: '3' }, 'ตามคนที่ 3'),
      h('option', { value: 'chair' }, 'ตามคนที่ใกล้เก้าอี้สุด'));
    this.whoSel.addEventListener('change', () => (this.followWho = this.whoSel.value));
    this.learnBtn = h('button', { class: 'mini', title: 'ให้ทุกคนออกจากพื้นก่อน แล้วกด — จำภาพพื้นว่างเพื่อแยกคนออกจากพื้น', onclick: () => ((this.learnNext = true), (this.status.textContent = 'กำลังจำภาพพื้นว่าง…')) }, '📸 จำพื้นว่าง');
    const slider = (label, input) => h('label', { class: 'fc-slider' }, h('span', {}, label), input);
    const toggle = (input, label) => h('label', { class: 'toggle small inline' }, input, h('span', {}, h('b', {}, label)));
    const more = h(
      'div',
      { class: 'fc-more', hidden: true },
      h(
        'div',
        {},
        h('div', { class: 'fc-row' }, this.editBtn, h('button', { class: 'mini', onclick: () => this.show.setFloor({ spots: [] }) }, 'ลบจุดยืน'), toggle(this.sim, 'ลองด้วยเมาส์')),
        slider('กว้างมุมบน (ฉายพื้น)', this.winW),
        slider('สูงมุมบน (ฉายพื้น)', this.winH),
        slider('วงรอบตัว', this.radius),
        slider('ฝุ่นปิดกลับ / รอยเลือดจาง (วิ)', this.refill),
      ),
      h(
        'div',
        {},
        h('div', { class: 'fc-row' }, h('button', { class: 'mini', onclick: () => ((this.picking = []), this.render()) }, 'ปรับ 4 มุมพื้น'), h('button', { class: 'mini', onclick: () => ((this.quad = DEFAULT_QUAD), (this.picking = null), this.saveCal(), this.render()) }, 'รีเซ็ตมุม')),
        h('div', { class: 'fc-row' }, toggle(feet, 'จับที่เท้า')),
        h('div', { class: 'fc-row' }, h('small', {}, 'กล้อง 2 แยก (ไม่ใช้แล้ว)'), this.device, h('button', { class: 'mini', onclick: () => this.listDevices() }, '⟳'), this.camBtn),
      ),
    );
    const moreBtn = h('button', { class: 'mini', onclick: () => {
      more.hidden = !more.hidden;
      if (more.hidden) this.editing = false;
      moreBtn.classList.toggle('on', !more.hidden);
      this.render();
    } }, '⚙ ตั้งค่าพื้น');

    // the floor effects + people-finder live with the other effects / models (right-hand tabs), not in the floor monitor
    this.controls = h('div', { class: 'floor-controls' },
      h('div', { class: 'sub-head' }, h('b', {}, 'เอฟเฟกต์พื้น + คนมุมบน'), h('small', {}, 'FLOOR · ใช้กล้องหลักด้านบน')),
      h('div', { class: 'fc-row' }, ...this.modeRow(), h('button', { class: 'mini', onclick: () => this.show.setFloor({ reset: true }) }, 'ซ่อม / ล้าง'), this.rotBtn),
      h('div', { class: 'fc-row' }, h('small', {}, 'วิธีจับคน'), this.methodSel, this.learnBtn),
      h('div', { class: 'fc-row' }, this.whoSel),
      this.status,
      this.mapCv,
      this.mapNote,
    );
    root.append(
      h('div', { class: 'pane-head' }, h('span', { class: 'mon-tag floor' }, 'FLOOR'), h('span', { class: 'prog-label' }, 'โปรเจกเตอร์ 2 + กล้อง 2'), badge,
        h('button', { class: 'mini', title: 'โหลดจอพรีวิวใหม่', onclick: load }, '⟳')),
      h(
        'div',
        { class: 'fc-body' },
        h(
          'div',
          { class: 'fc-pair' },
          h('div', { class: 'fc-screen' }, frame, this.marks, this.pad),
          h('div', { class: 'fc-cam' }, this.video, this.overlay),
        ),
        h('div', { class: 'fc-row' }, h('button', { class: 'mini fc-open', title: 'เปิดจอพื้นบนโปรเจกเตอร์ตัวที่ 2 แล้วคลิกหนึ่งครั้งที่หน้านั้นเพื่อเต็มจอ', onclick: () => topbar.openOnProjector('floor') }, '⛶ เปิดบนโปรเจกเตอร์ 2'), moreBtn),
        more,
      ),
    );
  }

  async listDevices() {
    const cams = await navigator.mediaDevices?.enumerateDevices().then((all) => all.filter((d) => d.kind === 'videoinput')).catch(() => []) || [];
    this.cams = cams;
    this.device.replaceChildren(
      h('option', { value: '' }, 'กล้องในเครื่อง (อัตโนมัติ) · Built-in'),
      // before camera permission the browser hides names and ids: nothing to choose from yet
      ...cams.filter((c) => c.deviceId).map((c, i) => h('option', { value: c.deviceId }, c.label || `กล้อง ${i + 1}`)),
    );
    this.device.value = cams.some((c) => c.deviceId === this.deviceId) ? this.deviceId : '';
  }

  async grab(id) {
    const video = { width: { ideal: 640 }, height: { ideal: 360 }, ...(id ? { deviceId: { exact: id } } : {}) };
    return navigator.mediaDevices.getUserMedia({ video, audio: false });
  }

  /** open the chosen camera; if it cannot be opened, say why and use the laptop's own instead */
  async openCamera() {
    this.release();
    this.camBtn.textContent = 'กำลังเปิด…';
    try {
      await this.listDevices();
      const builtIn = CameraDetector.pickBuiltIn(this.cams)?.deviceId || '';
      let fallback = '';
      try {
        this.stream = await this.grab(this.device.value || builtIn);
      } catch (err) {
        if (err?.name === 'NotAllowedError' || !this.device.value) throw err;
        fallback = `เปิด ${this.device.selectedOptions[0]?.textContent} ไม่ได้ จึงใช้กล้องในเครื่องแทน`;
        this.stream = await this.grab(builtIn);
      }
      this.stream.getVideoTracks()[0].addEventListener('ended', () => {
        this.closeCamera();
        this.status.textContent = 'กล้อง 2 หลุด (สายหลุด?) เสียบแล้วกดเปิดใหม่';
      });
      this.video.srcObject = this.stream;
      await this.video.play();
      await this.listDevices(); // names are readable now
      const label = this.stream.getVideoTracks()[0].label || 'กล้อง';
      this.note = fallback || `ใช้ ${label}`;
      this.status.textContent = this.note;
      if (fallback) this.show.log('sys', `⚠ ${fallback}`);
      if (!this.detector && this.method === 'person') {
        this.status.textContent = 'กำลังโหลดตัวจับคน…';
        const fileset = await FilesetResolver.forVisionTasks(new URL('./mediapipe', location.href).href.replace(/\/$/, ''));
        const make = (delegate) =>
          ObjectDetector.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: new URL('./models/efficientdet_lite0.tflite', location.href).href, delegate },
            runningMode: 'VIDEO',
            scoreThreshold: 0.35,
            maxResults: 8,
            categoryAllowlist: ['person'],
          });
        this.detector = await make('GPU').catch(() => make('CPU'));
      }
      this.show.log('sys', `เปิดกล้อง 2 (พื้น): ${label}`);
    } catch (err) {
      this.closeCamera();
      const why = {
        NotAllowedError: 'เบราว์เซอร์ยังไม่ได้รับอนุญาตให้ใช้กล้อง (กดรูปกล้องที่แถบที่อยู่แล้วเลือก "อนุญาต")',
        NotFoundError: 'ไม่พบกล้อง',
        NotReadableError: 'โปรแกรมอื่นกำลังใช้กล้องอยู่ (Zoom, Line, กล้อง Windows)',
      }[err?.name] || err?.message || String(err);
      this.status.textContent = `เปิดกล้อง 2 ไม่สำเร็จ: ${why}`;
      this.show.log('sys', `เปิดกล้อง 2 ไม่สำเร็จ: ${why}`);
    }
    this.render();
  }

  release() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.people = [];
  }

  closeCamera() {
    this.release();
    this.status.textContent = 'ยังไม่ได้เปิดกล้องหลัก — กด "เปิดกล้อง" ที่กล่อง CAM ด้านบน';
    this.render();
  }

  pickCorner(e) {
    if (!this.picking) return;
    const r = this.overlay.getBoundingClientRect();
    this.picking.push({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
    if (this.picking.length === 4) {
      if (homography(this.picking)) {
        this.quad = this.picking;
        this.saveCal();
        this.show.log('sys', 'บันทึก 4 มุมพื้นของกล้อง 2 แล้ว');
      }
      this.picking = null;
    }
    this.render();
  }

  /** load the model the chosen method needs (once, in the background); the shared main camera never goes through openCamera */
  async ensureModel() {
    const kind = this.method;
    if (kind === 'motion' || this.loadingModel || this.detectors?.[kind]) return;
    this.loadingModel = true;
    this.status.textContent = 'กำลังโหลดโมเดลจับคน…';
    try {
      const fileset = await FilesetResolver.forVisionTasks(new URL('./mediapipe', location.href).href.replace(/\/$/, ''));
      const make = (delegate) => kind === 'pose'
        ? PoseLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: new URL('./models/pose_landmarker_lite.task', location.href).href, delegate }, runningMode: 'VIDEO', numPoses: 3, minPoseDetectionConfidence: 0.4, minTrackingConfidence: 0.4 })
        : ObjectDetector.createFromOptions(fileset, { baseOptions: { modelAssetPath: new URL('./models/efficientdet_lite0.tflite', location.href).href, delegate }, runningMode: 'VIDEO', scoreThreshold: 0.35, maxResults: 8, categoryAllowlist: ['person'] });
      (this.detectors ||= {})[kind] = await make('GPU').catch(() => make('CPU'));
    } catch (err) {
      this.status.textContent = `โหลดโมเดลจับคนไม่สำเร็จ: ${err?.message || err}`;
    }
    this.loadingModel = false;
  }

  /** where each pose's feet are: the ankles, else the foot tips, else estimated from hips and shoulders */
  poseFeet(l) {
    const ok = (i) => l[i] && (l[i].visibility ?? 1) > 0.35;
    const pts = [27, 28].filter(ok).map((i) => l[i]);
    const tips = [29, 30, 31, 32].filter(ok).map((i) => l[i]);
    let u;
    let v;
    if (pts.length) {
      u = pts.reduce((a, p) => a + p.x, 0) / pts.length;
      v = Math.max(...pts.map((p) => p.y)) + 0.01;
    } else if (tips.length) {
      u = tips.reduce((a, p) => a + p.x, 0) / tips.length;
      v = Math.max(...tips.map((p) => p.y));
    } else {
      const hip = [23, 24].filter(ok).map((i) => l[i]);
      const sh = [11, 12].filter(ok).map((i) => l[i]);
      if (!hip.length || !sh.length) return null;
      const hy = hip.reduce((a, p) => a + p.y, 0) / hip.length;
      const sy = sh.reduce((a, p) => a + p.y, 0) / sh.length;
      u = hip.reduce((a, p) => a + p.x, 0) / hip.length;
      v = hy + Math.max(0.05, hy - sy) * 1.9; // legs are about twice the torso: a guess when the feet are out of view
    }
    return { u, v };
  }

  /** people from the active method, then given stable numbers (1-3) so "follow person 2" keeps meaning the same person */
  detect() {
    const wanted = !this.plan || this.plan.config().models.includes('overhead');
    const shared = wanted && !this.stream && this.camera?.running ? this.camera.stream : null;
    if (shared && this.video.srcObject !== shared) { this.video.srcObject = shared; this.video.play().catch(() => {}); this.note = 'ใช้กล้องหลัก'; }
    if (!shared && !this.stream && this.video.srcObject) this.video.srcObject = null;
    const v = this.video;
    if (!wanted && !this.stream) this.people = [];
    if (!wanted || (!this.stream && !shared) || v.readyState < 2 || !v.videoWidth || v.currentTime === this.lastFrame) return;
    let found = []; // [{ u, v, w, h }] camera 0..1 (v = where the person touches the floor)
    if (this.method === 'motion') {
      const g = this.gcv.getContext('2d', { willReadFrequently: true });
      g.drawImage(v, 0, 0, this.gcv.width, this.gcv.height);
      const px = g.getImageData(0, 0, this.gcv.width, this.gcv.height).data;
      const gray = new Uint8Array(this.gcv.width * this.gcv.height);
      for (let i = 0; i < gray.length; i++) gray[i] = (px[i * 4] * 77 + px[i * 4 + 1] * 150 + px[i * 4 + 2] * 29) >> 8;
      if (this.learnNext) {
        this.motion.learn(gray);
        this.learnNext = false;
      }
      found = this.motion.update(gray).map((b) => ({ u: b.x, v: b.y, w: b.w, h: b.h }));
    } else if (this.method === 'pose') {
      const det = this.detectors?.pose;
      if (!det) return this.ensureModel();
      const res = det.detectForVideo(v, performance.now());
      for (const l of res.landmarks || []) {
        const f = this.poseFeet(l);
        if (!f) continue;
        const xs = l.map((p) => p.x);
        const ys = l.map((p) => p.y);
        const top = Math.min(...ys);
        found.push({ u: f.u, v: Math.min(1.2, f.v), w: Math.max(...xs) - Math.min(...xs), h: Math.max(0.05, f.v - top) });
      }
    } else {
      const det = this.detectors?.person || this.detector;
      if (!det) return this.ensureModel();
      const res = det.detectForVideo(v, performance.now());
      found = res.detections.map(({ boundingBox: b }) => ({
        u: (b.originX + b.width / 2) / v.videoWidth,
        v: (b.originY + b.height * (this.feet ? 0.97 : 0.5)) / v.videoHeight,
        w: b.width / v.videoWidth,
        h: b.height / v.videoHeight,
      }));
    }
    this.lastFrame = v.currentTime;
    const map = homography(this.quad);
    const sm = (this.smooth ||= {});
    const seen = new Set();
    this.people = this.tracker.update(found, performance.now()).filter((t) => !t.lost).map((t) => {
      seen.add(t.n);
      const o = sm[t.n];
      const k = this.method === 'pose' ? 0.45 : 0.7; // pose feet jitter: smooth them, keep it quick enough for walking
      const u = o ? o.u + (t.u - o.u) * k : t.u;
      const vv = o ? o.v + (t.v - o.v) * k : t.v;
      sm[t.n] = { u, v: vv };
      return { n: t.n, cam: { x: u, y: vv }, box: { x: u - t.w / 2, y: this.method === 'motion' ? vv - t.h / 2 : vv - t.h, w: t.w, h: t.h }, floor: map(u, vv) };
    });
    for (const n of Object.keys(sm)) if (!seen.has(Number(n))) delete sm[n];
    const inside = this.people.filter((p) => this.onFloor(p.floor)).length;
    const how = { motion: 'จับการเคลื่อนไหว', pose: 'หาเท้า', person: 'จับกรอบคน' }[this.method];
    this.status.textContent = `${this.note} · ${how} · พบ ${this.people.length} คน · อยู่ในพื้นที่เล่น ${inside} คน`;
  }

  /** the people the effect should follow, per the "follow who" choice */
  followed() {
    const on = this.people.filter((p) => this.onFloor(p.floor));
    if (this.followWho === 'all') return on;
    if (this.followWho === 'chair') {
      const c = this.fx.spots?.[0] || { x: 0.25, y: 0.65 };
      return on.length ? [on.reduce((a, b) => (Math.hypot(a.floor.x - c.x, a.floor.y - c.y) <= Math.hypot(b.floor.x - c.x, b.floor.y - c.y) ? a : b))] : [];
    }
    return on.filter((p) => String(p.n) === this.followWho);
  }

  onFloor(p) {
    return p.x > -0.05 && p.x < 1.05 && p.y > -0.05 && p.y < 1.05;
  }

  tick() {
    this.detect();
    const points = this.followed().map((p) => p.floor);
    if (this.mouse) points.push(this.mouse);
    if (this.show.active && (points.length || this.hadWalkers)) this.channel.post({ type: 'walkers', points });
    this.hadWalkers = points.length > 0;
    if (points.length) this.sentAt = performance.now();
    this.drawCam();
    this.drawMap(points);
  }

  /** a small 3D-looking view of the projected floor: where the system thinks each person stands, plus the walked line the effect follows */
  drawMap(points) {
    const cv = this.mapCv;
    if (!cv.offsetParent) return;
    const g = cv.getContext('2d');
    const W = cv.width;
    const H = cv.height;
    g.clearRect(0, 0, W, H);
    // perspective: the back edge (y=0, next to the set) is narrower and higher; the audience edge (y=1) is wide and low
    const proj = (x, y) => {
      const k = 0.55 + 0.45 * y; // width scale at depth y
      return { x: W / 2 + (x - 0.5) * W * 0.86 * k, y: H * 0.2 + y * H * 0.68, k };
    };
    const quad = [proj(0, 0), proj(1, 0), proj(1, 1), proj(0, 1)];
    g.fillStyle = 'rgba(120,28,28,0.35)';
    g.strokeStyle = '#4fb3c8';
    g.lineWidth = 2;
    g.beginPath();
    quad.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)));
    g.closePath();
    g.fill();
    g.stroke();
    g.strokeStyle = 'rgba(79,179,200,0.25)';
    g.lineWidth = 1;
    for (let i = 1; i < 8; i++) {
      const a = proj(i / 8, 0);
      const b = proj(i / 8, 1);
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
      const l = proj(0, i / 8);
      const r = proj(1, i / 8);
      g.beginPath(); g.moveTo(l.x, l.y); g.lineTo(r.x, r.y); g.stroke();
    }
    const chair = this.fx.spots?.[0];
    if (chair) {
      const c = proj(chair.x, chair.y);
      g.fillStyle = '#ffb36b';
      g.fillRect(c.x - 6, c.y - 6, 12, 12);
    }
    g.fillStyle = '#9fb0bf';
    g.font = '12px sans-serif';
    g.fillText('ชิดฉาก', W / 2 - 22, H * 0.15);
    g.fillText('ฝั่งคนดู', W / 2 - 24, H * 0.95);
    const now = performance.now();
    points.forEach((p, i) => {
      const t = this.mapTrail.get(i) || [];
      t.push({ x: p.x, y: p.y, at: now });
      while (t.length && now - t[0].at > 4000) t.shift();
      this.mapTrail.set(i, t);
      g.strokeStyle = '#b3121f'; // the blood line
      g.lineCap = 'round';
      for (let j = 1; j < t.length; j++) {
        const a = proj(t[j - 1].x, t[j - 1].y);
        const b = proj(t[j].x, t[j].y);
        g.globalAlpha = Math.max(0.1, 1 - (now - t[j].at) / 4000);
        g.lineWidth = 6 * b.k;
        g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
      }
      g.globalAlpha = 1;
      const q = proj(p.x, p.y);
      const sc = q.k * 1.0; // a standing figure: closer = bigger
      g.fillStyle = 'rgba(0,0,0,0.4)';
      g.beginPath(); g.ellipse(q.x, q.y, 16 * sc, 6 * sc, 0, 0, 7); g.fill();
      g.strokeStyle = '#7fe3a0';
      g.fillStyle = '#7fe3a0';
      g.lineWidth = 5 * sc;
      g.beginPath(); g.moveTo(q.x, q.y); g.lineTo(q.x, q.y - 34 * sc); g.stroke();
      g.beginPath(); g.arc(q.x, q.y - 44 * sc, 8 * sc, 0, 7); g.fill();
    });
    for (const k of [...this.mapTrail.keys()]) if (k >= points.length) this.mapTrail.delete(k);
    const live = this.sentAt && now - this.sentAt < 500;
    this.mapNote.textContent = points.length
      ? `พบ ${points.length} คน · ส่งตำแหน่งไปจอพื้นแล้ว · เอฟเฟกต์ตอนนี้: ${(FLOOR_MODES.find((m) => m.id === this.fx.mode) || {}).th || '-'}${this.fx.mode === 'trail' || this.fx.mode === 'hands' ? '' : ' ⚠ เลือก "รอยเลือดตามเดิน" ก่อน จึงจะเห็นรอย'}`
      : live ? '' : 'ยังไม่เจอคนในพื้นที่เล่น (ยืนให้เห็นเท้า และเช็กกรอบฟ้าในกล่อง CAM)';
  }

  drawCam() {
    const g = this.overlay.getContext('2d');
    const { width: w, height: ht } = this.overlay;
    g.clearRect(0, 0, w, ht);
    const quad = this.picking || this.quad;
    g.strokeStyle = '#4fb3c8';
    g.fillStyle = '#4fb3c8';
    g.lineWidth = 2;
    g.beginPath();
    quad.forEach((p, i) => (i ? g.lineTo(p.x * w, p.y * ht) : g.moveTo(p.x * w, p.y * ht)));
    if (!this.picking) g.closePath();
    g.stroke();
    quad.forEach((p, i) => {
      g.beginPath();
      g.arc(p.x * w, p.y * ht, 6, 0, Math.PI * 2);
      g.fill();
      g.font = '16px sans-serif';
      g.fillText(String(i + 1), Math.min(w - 12, p.x * w + 8), Math.max(16, p.y * ht - 6));
    });
    for (const p of this.people) {
      g.strokeStyle = this.onFloor(p.floor) ? '#7fe3a0' : '#e0782a';
      g.strokeRect(p.box.x * w, p.box.y * ht, p.box.w * w, p.box.h * ht);
      g.fillStyle = g.strokeStyle;
      g.font = '16px sans-serif';
      g.fillText(String(p.n), p.box.x * w + 4, p.box.y * ht + 16);
      g.beginPath();
      g.arc(p.cam.x * w, p.cam.y * ht, 5, 0, Math.PI * 2);
      g.stroke();
    }
    if (this.picking) {
      g.fillStyle = '#fff';
      g.font = '18px sans-serif';
      g.fillText(`คลิกมุม ${this.picking.length + 1}: ${CORNERS[this.picking.length]}`, 12, 24);
    }
  }

  render() {
    const fx = this.fx;
    this.modeButtons.forEach(({ b, id }) => b.classList.toggle('on', fx.mode === id));
    this.editBtn.classList.toggle('on', this.editing);
    this.rotBtn.textContent = `⤾ หมุนภาพพื้น ${(fx.rot || 0) * 90}°`;
    if (document.activeElement !== this.winW) this.winW.value = fx.winW ?? 1;
    if (document.activeElement !== this.winH) this.winH.value = fx.winH ?? 1;
    if (document.activeElement !== this.radius) this.radius.value = fx.radius;
    if (document.activeElement !== this.refill) this.refill.value = fx.refill;
    this.camBtn.textContent = this.stream ? '■ ปิดกล้อง 2' : '▶ เปิดกล้อง 2';
    this.marks.replaceChildren(
      ...(this.editing ? fx.spots.map((s, i) => h('i', { style: { left: `${s.x * 100}%`, top: `${s.y * 100}%` } }, String(i + 1))) : []),
    );
  }
}
