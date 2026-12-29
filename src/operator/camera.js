import { FilesetResolver, HandLandmarker, PoseLandmarker, GestureRecognizer, FaceDetector, ObjectDetector, ImageSegmenter } from '@mediapipe/tasks-vision';
import { MODELS, MODEL_BY_ID, modelInfo, isHandModel } from '../shared/models.js';
import { modelChips } from './models.js';
import { SCENES } from '../shared/scenes.js';
import { h } from './ui.js';
import { HandLock } from './handlock.js';
import { PersonTracker } from './persontrack.js';

/**
 * Live camera + MediaPipe detection, running in the operator page: one camera, SEVERAL models
 * per scene sharing the same frames. Scheduling: smooth weighted round-robin, one inference per
 * camera frame (two if the first was cheap); the torch model gets double weight. This keeps the
 * operator UI smooth and gives every model a fair, predictable rate on an iGPU.
 * Offline: wasm from public/mediapipe/, models from public/models/ (see shared/models.js).
 *
 * Emits
 *   'result'  { torch, points: [{u, v, s, open, track?}], hold, lock, mask, byModel: { id: {kind, points, landmarks, connections, boxes, mask, gestures, lock?} } }
 *             in RAW camera coordinates (0..1 of the image, not mirrored). `points` come from the torch
 *             model only; TorchFeed maps them to the stage. In one-hand scenes (hands = 1) the hand
 *             models run with numHands = 2 and a HandLock (handlock.js) keeps following ONE hand;
 *             `hold` (ms) tells TorchFeed how long to keep the light while that hand is lost.
 *   'gesture' { name, score }   a stable gesture was recognised (gesture recognizer only)
 *   'status'                    camera / model state changed
 */
const CAM_KEY = 'minde-stage:camera';
const DETECT_INTERVAL_MS = 33; // ~30 fps max
const PALM = [0, 5, 9, 13, 17];
const TIPS = [8, 12, 16, 20];
const MASK_W = 192; // segmenter mask is downsampled to this width for preview + stage
const GESTURE_FRAMES = 4; // frames a gesture must hold before it fires
const GESTURE_MIN_SCORE = 0.6;
const FAST_MS = 12; // if an inference took less than this, a second model may run in the same frame
const TORCH_WEIGHT = 2; // torch model gets 2 turns for every 1 turn of each other model
const MIN_LOCK_HOLD_MS = 600; // one-hand lock: lost time before release = max(calibration hold, this)
export const CAM_RES = {
  480: { w: 640, h: 480, th: '480p', en: '640×480' },
  720: { w: 1280, h: 720, th: '720p', en: 'ไกล · FPS↓ · 1280×720' },
};

const KINDS = {
  hand: { Klass: HandLandmarker, opts: { numHands: 2, minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.35, minTrackingConfidence: 0.35 } },
  gesture: { Klass: GestureRecognizer, opts: { numHands: 2, minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.35, minTrackingConfidence: 0.35 } },
  pose: { Klass: PoseLandmarker, opts: { numPoses: 2, minPoseDetectionConfidence: 0.5, minTrackingConfidence: 0.5 } },
  gemhand: { Klass: HandLandmarker, opts: { numHands: 2, minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.35, minTrackingConfidence: 0.35 } },
  posehand: { Klass: PoseLandmarker, opts: { numPoses: 2, minPoseDetectionConfidence: 0.5, minTrackingConfidence: 0.5 } }, // same task as 'pose' (shared when both run)
  posespot: { Klass: PoseLandmarker, opts: { numPoses: 2, minPoseDetectionConfidence: 0.5, minTrackingConfidence: 0.5 } }, // person spotlight, same task
  face: { Klass: FaceDetector, opts: { minDetectionConfidence: 0.5 } },
  object: { Klass: ObjectDetector, opts: { scoreThreshold: 0.4, maxResults: 6 } },
  segment: { Klass: ImageSegmenter, opts: { outputConfidenceMasks: true, outputCategoryMask: false } },
};

let visionPromise = null;
function vision() {
  if (!visionPromise) visionPromise = FilesetResolver.forVisionTasks(new URL('./mediapipe', location.href).href.replace(/\/$/, ''));
  return visionPromise;
}

async function createTask(Klass, file, extra, delegates = ['GPU', 'CPU']) {
  const fileset = await vision();
  let lastErr;
  for (const delegate of delegates) {
    try {
      const task = await Klass.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: new URL(`./models/${file}`, location.href).href, delegate },
        runningMode: 'VIDEO',
        ...extra,
      });
      return { task, delegate };
    } catch (err) {
      lastErr = err;
      console.info(`[camera] ${file}: ${delegate} delegate unavailable, trying fallback`, err?.message || err);
    }
  }
  throw lastErr;
}

export class CameraDetector extends EventTarget {
  constructor(video) {
    super();
    this.video = video;
    this.stream = null;
    this.cfg = { models: [], torch: 'none', hands: 2 };
    this.tasks = new Map(); // id -> { task, delegate, busy }
    this.loadingIds = new Set();
    this.pool = new Map(); // model file -> Promise<{task, delegate, busy}>: loaded once, kept for the whole session
    this.results = {}; // id -> latest output of that model
    this.status = 'off'; // off | starting | live | error
    this.error = '';
    this.count = 0;
    this.gesture = '';
    // per-model bookkeeping (Models tab / stats)
    this.models = Object.fromEntries(MODELS.map((m) => [m.id, { state: 'idle', fps: 0, ms: 0, runs: 0, delegate: '', error: '', numHands: 0, _n: 0, _ms: 0, _t0: 0 }]));
    this._last = 0;
    this._lastVideoTime = -1;
    this._raf = 0;
    this._credit = {}; // weighted round-robin credits
    this._g = { name: '', n: 0, fired: '' };
    this.locks = new Map(); // model id -> HandLock (one-hand scenes)
    this.people = new PersonTracker({ holdMs: 800 }); // person spotlight identities
    this.lockHoldMs = 800;
    this.res = '480'; // camera resolution key (CAM_RES)
  }

  get running() {
    return !!this.stream;
  }
  get activeIds() {
    return [...this.tasks.keys()];
  }
  get loading() {
    return this.loadingIds.size ? [...this.loadingIds][0] : null;
  }
  get deviceId() {
    return this.stream?.getVideoTracks()[0]?.getSettings?.().deviceId || '';
  }

  /** the laptop's built-in webcam: label match first, otherwise the first video input */
  static pickBuiltIn(list) {
    return list.find((d) => /integrated|built-?in|hd camera|webcam|facetime/i.test(d.label)) || list[0] || null;
  }

  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  emitResult() {
    const torch = this.tasks.has(this.cfg.torch) ? this.cfg.torch : null;
    const out = torch ? this.results[torch] : null;
    let points = out?.points || [];
    let lock = null;
    if (torch && this.oneHand(torch)) {
      lock = out?.lock || null;
      const L = this.locks.get(torch);
      points = out?.pick && L?.track ? [{ ...out.pick, track: L.track.id }] : [];
    }
    // person spotlight: its own light source (works next to the hand torch); as the torch model it
    // replaces the hand pools (the spotlights ARE the light then)
    const spots = this.tasks.has('spot_person') ? this.results.spot_person?.tracks || [] : null;
    if (torch === 'spot_person') points = [];
    this.count = torch === 'spot_person' ? spots?.length || 0 : points.length;
    const seg = this.tasks.has('segment') ? this.results.segment : null;
    this.emit('result', { torch, points, hold: lock ? this.lockHoldMs : null, lock, spots, mask: seg?.mask || null, byModel: { ...this.results } });
  }

  async listDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'videoinput');
  }

  /** one-hand lock applies to this model in the current scene */
  oneHand(id) {
    return this.cfg.hands === 1 && isHandModel(id);
  }

  lockFor(id) {
    let L = this.locks.get(id);
    if (!L) this.locks.set(id, (L = new HandLock({ holdMs: this.lockHoldMs })));
    return L;
  }

  /** calibration 'hold' (seconds) -> lock lost time (never below MIN_LOCK_HOLD_MS) */
  setLockHold(sec) {
    this.lockHoldMs = Math.max(MIN_LOCK_HOLD_MS, Math.round((sec || 0) * 1000));
    for (const L of this.locks.values()) L.o.holdMs = this.lockHoldMs;
    this.people.holdMs = this.lockHoldMs;
  }

  async start(deviceId) {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      this.status = 'error';
      this.error = 'เบราว์เซอร์ไม่รองรับกล้อง';
      this.emit('status');
      return false;
    }
    this.status = 'starting';
    this.emit('status');
    try {
      const r = CAM_RES[this.res] || CAM_RES[480];
      const video = { width: { ideal: r.w }, height: { ideal: r.h }, frameRate: { ideal: 30, max: 30 } };
      if (deviceId) video.deviceId = { exact: deviceId };
      this.stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
      this.video.srcObject = this.stream;
      await this.video.play().catch(() => {});
      this.status = 'live';
      this.error = '';
      this.emit('status');
      this.loop();
      return true;
    } catch (err) {
      this.stream = null;
      this.status = 'error';
      this.error = err?.name === 'NotAllowedError' ? 'ไม่ได้รับอนุญาตให้ใช้กล้อง' : err?.name === 'NotFoundError' ? 'ไม่พบกล้อง' : err?.message || String(err);
      this.emit('status');
      return false;
    }
  }

  stop() {
    cancelAnimationFrame(this._raf);
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    this.video.srcObject = null;
    this.status = 'off';
    this.count = 0;
    this.results = {};
    for (const L of this.locks.values()) L.reset();
    this.emitResult();
    this.emit('status');
  }

  unload(id) {
    const r = this.tasks.get(id);
    if (!r) return;
    this.tasks.delete(id);
    // the task stays in the pool (not closed), so going back to this model is instant
    this.locks.delete(id);
    if (id === 'spot_person') this.people.reset();
    delete this.results[id];
    const st = this.models[id];
    if (st.state === 'ready') st.state = 'idle';
  }

  /**
   * Apply a scene's camera plan { models, torch, hands }. Models no longer needed are closed,
   * models still needed stay loaded (no reload), missing ones load lazily (torch model first).
   * numHands changes go through setOptions on the running task.
   */
  async configure(cfg) {
    const prev = this.cfg;
    this.cfg = { models: [...cfg.models], torch: cfg.torch, hands: cfg.hands || 2 };
    for (const id of this.activeIds) if (!this.cfg.models.includes(id)) this.unload(id);
    if (!this.cfg.models.includes('gesture')) this._g = { name: '', n: 0, fired: '' };
    // same torch model + same hand count (e.g. cue change inside a scene): keep following the same hand
    if (prev.torch !== this.cfg.torch || prev.hands !== this.cfg.hands) for (const L of this.locks.values()) L.reset();
    this._credit = {};
    this.emitResult();
    this.emit('status');
    await this.applyHands();
    if (!this.running) return;
    // torch model first, the gem model last (it reuses a hand model's task when there is one)
    const rank = (id) => (id === this.cfg.torch ? 0 : id === 'gem_hand' ? 2 : 1);
    const order = [...this.cfg.models].sort((a, b) => rank(a) - rank(b));
    for (const id of order) if (!MODEL_BY_ID[id]?.virtual && !this.tasks.has(id) && !this.loadingIds.has(id)) await this.load(id);
  }

  async load(id) {
    const info = modelInfo(id);
    const st = this.models[id];
    this.loadingIds.add(id);
    st.state = 'loading';
    this.emit('status');
    try {
      // a loaded task with the same file (pose lite for 'pose' + 'pose_hand') is shared, not loaded twice
      // hand models always run with numHands 2 (k.opts): one-hand scenes pick the hand in software (HandLock)
      // gems reuse the gesture task when the scene has it; everything else comes from the pool
      const r = (id === 'gem_hand' && this.tasks.get('gesture')) || (await this.pooled(id));
      if (!this.cfg.models.includes(id) || !this.running) {
        st.state = 'idle';
        return;
      }
      this.tasks.set(id, r);
      Object.assign(st, { state: 'ready', delegate: r.delegate, error: '', numHands: isHandModel(id) ? this.cfg.hands : 0, runs: 0, warm: 0, fps: 0, ms: 0, _n: 0, _ms: 0, _t0: 0 });
      this.error = '';
      if (isHandModel(id)) await this.applyHands();
    } catch (err) {
      console.warn(`[camera] model load failed: ${info.file}`, err);
      st.state = 'error';
      st.error = err?.message || String(err);
      this.error = `โหลดโมเดลไม่สำเร็จ (public/models/${info.file})`;
    } finally {
      this.loadingIds.delete(id);
      this.emit('status');
    }
  }

  /** the loaded task for a model's file, creating and warming it up the first time */
  pooled(id) {
    const info = modelInfo(id);
    let p = this.pool.get(info.file);
    if (!p) {
      const k = KINDS[info.kind];
      p = createTask(k.Klass, info.file, k.opts, this.delegatesFor(id)).then((made) => {
        this.warmUp(made.task);
        return { ...made, busy: false };
      });
      this.pool.set(info.file, p);
      p.catch(() => this.pool.delete(info.file)); // retry next time
    }
    return p;
  }

  /** the first inference compiles the GPU programs (seconds): do it now, not when the scene opens */
  warmUp(task) {
    const v = this.video;
    if (!this.running || v.readyState < 2) return;
    try {
      const t = performance.now();
      if (task.recognizeForVideo) task.recognizeForVideo(v, t);
      else if (task.segmentForVideo) task.segmentForVideo(v, t, () => {});
      else task.detectForVideo(v, t);
    } catch (err) {
      console.warn('[camera] warm-up failed', err);
    }
  }

  /** load models ahead of time (they stay idle until a scene uses them); returns how many are ready */
  async preload(ids) {
    let n = 0;
    for (const id of ids) {
      if (!this.running) break;
      if (MODEL_BY_ID[id]?.virtual) continue;
      try {
        await this.pooled(id);
        n++;
      } catch (err) {
        console.warn(`[camera] preload ${id} failed`, err);
      }
      await new Promise((r) => setTimeout(r, 50)); // let the page breathe between models
    }
    return n;
  }

  /** delegate order for a model (debug override: window.mindeCamera.forceDelegate = 'CPU'|'GPU') */
  delegatesFor(id) {
    if (this.forceDelegate) return [this.forceDelegate, this.forceDelegate === 'GPU' ? 'CPU' : 'GPU'];
    return modelInfo(id).delegate === 'CPU' ? ['CPU', 'GPU'] : ['GPU', 'CPU'];
  }

  /**
   * Scene hand count. MediaPipe always runs with numHands = 2 (round 6): with 1 hand it used to pick
   * a different hand per frame; now HandLock follows one hand in software. Nothing to reload.
   */
  async applyHands() {
    for (const id of this.tasks.keys()) if (isHandModel(id)) this.models[id].numHands = this.cfg.hands;
    this.emit('status');
  }

  loop() {
    const step = () => {
      if (!this.stream) return;
      this._raf = requestAnimationFrame(step);
      const now = performance.now();
      const v = this.video;
      if (!this.tasks.size || v.readyState < 2) return;
      if (now - this._last < DETECT_INTERVAL_MS || v.currentTime === this._lastVideoTime) return;
      this._last = now;
      this._lastVideoTime = v.currentTime;

      // one entry per TASK (models sharing a task run together)
      const seen = new Set();
      const ready = this.activeIds.filter((id) => {
        const r = this.tasks.get(id);
        if (r.busy || seen.has(r)) return false;
        seen.add(r);
        return true;
      });
      if (!ready.length) return;
      const torchTask = this.tasks.get(this.cfg.torch);
      const torch = ready.find((id) => this.tasks.get(id) === torchTask) || null;
      const weight = (id) => (id === torch && ready.length > 1 ? TORCH_WEIGHT : 1);
      let total = 0;
      for (const id of ready) {
        this._credit[id] = (this._credit[id] || 0) + weight(id);
        total += weight(id);
      }
      const next = (skip) => {
        let best = null;
        for (const id of ready) if (id !== skip && (best === null || this._credit[id] > this._credit[best])) best = id;
        if (best) this._credit[best] -= total;
        return best;
      };
      const first = next(null);
      this.runModel(first, v);
      if (ready.length > 1 && performance.now() - now < FAST_MS) this.runModel(next(first), v);
      this.emitResult();
    };
    this._raf = requestAnimationFrame(step);
  }

  runModel(id, v) {
    const r = this.tasks.get(id);
    const sibs = this.activeIds.filter((x) => this.tasks.get(x) === r);
    const t0 = performance.now();
    let outs;
    try {
      if (sibs.length > 1 && sibs.includes('gem_hand')) {
        // gems reuse the hand / gesture inference
        const main = sibs.find((x) => x !== 'gem_hand');
        const out = this.run(modelInfo(main).kind, r.task, v, t0);
        outs = sibs.map((x) => (x === main ? out : { points: out.points, landmarks: out.landmarks, boxes: [], mask: null, gestures: [] }));
      } else if (sibs.length > 1) {
        // shared pose task: one inference, each model derives its own points
        const res = r.task.detectForVideo(v, t0);
        outs = sibs.map((x) => this.poseOut(modelInfo(x).kind, res));
      } else outs = [this.run(modelInfo(id).kind, r.task, v, t0)];
    } catch (err) {
      console.warn(`[camera] ${id} detect failed`, err);
      return;
    }
    const t1 = performance.now();
    sibs.forEach((x, i) => this.storeResult(x, outs[i], t0, t1));
  }

  /** post-process one model's output (hand lock, gestures) and update its stats */
  storeResult(id, out, t0, t1) {
    const kind = modelInfo(id).kind;
    out.kind = kind;
    out.t = t1;
    if (this.oneHand(id)) {
      const L = this.lockFor(id);
      // a second hand model (e.g. gestures next to the torch model) acquires near the torch hand
      const hint = id !== this.cfg.torch ? this.locks.get(this.cfg.torch)?.pos : null;
      out.pick = L.update(out.points, t1, hint);
      out.lock = { ...L.snapshot(t1), cands: out.points };
    }
    if (kind === 'posespot') out.tracks = this.people.update(out.people, t1).map((t) => ({ ...t }));
    if (kind === 'gesture') {
      // one-hand scenes: gestures come from the locked hand only
      const g = out.lock ? (out.lock.index >= 0 ? [out.gestures[out.lock.index]].filter(Boolean) : []) : out.gestures;
      this.trackGesture(g);
    }
    this.results[id] = out;
    const st = this.models[id];
    st.runs++;
    if (st.runs === 1) {
      // first inference compiles GPU programs (can take seconds): report it separately
      st.warm = Math.round(t1 - t0);
      st._t0 = t1;
      return;
    }
    st._n++;
    st._ms += t1 - t0;
    if (!st._t0) st._t0 = t1;
    if (t1 - st._t0 > 1000) {
      st.fps = Math.round((st._n * 1000) / (t1 - st._t0));
      st.ms = +(st._ms / st._n).toFixed(1);
      st._n = 0;
      st._ms = 0;
      st._t0 = t1;
    }
  }

  run(kind, task, v, now) {
    const vw = v.videoWidth || 640;
    const vh = v.videoHeight || 480;
    switch (kind) {
      case 'hand':
        return this.handPoints(task.detectForVideo(v, now));
      case 'gesture': {
        const res = task.recognizeForVideo(v, now);
        const out = this.handPoints(res);
        out.gestures = (res.gestures || []).map((g) => g?.[0] || { categoryName: 'None', score: 0 });
        return out;
      }
      case 'gemhand':
        return this.handPoints(task.recognizeForVideo ? task.recognizeForVideo(v, now) : task.detectForVideo(v, now));
      case 'pose':
      case 'posehand':
      case 'posespot':
        return this.poseOut(kind, task.detectForVideo(v, now));
      case 'face': {
        const res = task.detectForVideo(v, now);
        const boxes = (res.detections || []).map((d) => this.box(d, vw, vh, 'face'));
        const points = boxes.slice(0, 2).map((b) => ({ u: b.x + b.w / 2, v: b.y + b.h / 2, s: Math.min(1, 0.4 + b.score), open: 1 }));
        return { points, landmarks: [], boxes, mask: null, gestures: [] };
      }
      case 'object': {
        const res = task.detectForVideo(v, now);
        const boxes = (res.detections || []).map((d) => this.box(d, vw, vh));
        // torch on people: centre of the upper body (40% down the box)
        const points = boxes
          .filter((b) => b.label === 'person')
          .slice(0, 2)
          .map((b) => ({ u: b.x + b.w / 2, v: b.y + b.h * 0.4, s: Math.min(1, 0.4 + b.score), open: 1 }));
        return { points, landmarks: [], boxes, mask: null, gestures: [] };
      }
      case 'segment': {
        let mask = null;
        task.segmentForVideo(v, now, (res) => {
          const m = res.confidenceMasks?.[0];
          if (m) mask = this.downsampleMask(m.getAsFloat32Array(), m.width, m.height, vw, vh);
        });
        return { points: [], landmarks: [], boxes: [], mask, gestures: [] };
      }
      default:
        return { points: [], landmarks: [], boxes: [], mask: null, gestures: [] };
    }
  }

  box(d, vw, vh, fallback = '') {
    const b = d.boundingBox || { originX: 0, originY: 0, width: 0, height: 0 };
    const c = d.categories?.[0];
    return { x: b.originX / vw, y: b.originY / vh, w: b.width / vw, h: b.height / vh, label: c?.categoryName || fallback, score: c?.score ?? 1 };
  }

  /** confidence mask (any size) -> MASK_W x (aspect) Uint8 (0..255), row 0 = top */
  downsampleMask(src, mw, mh, vw, vh) {
    const w = MASK_W;
    const hh = Math.max(2, Math.round((MASK_W * vh) / vw));
    const data = new Uint8ClampedArray(w * hh);
    for (let y = 0; y < hh; y++) {
      const sy = Math.min(mh - 1, Math.floor(((y + 0.5) / hh) * mh)) * mw;
      for (let x = 0; x < w; x++) data[y * w + x] = src[sy + Math.min(mw - 1, Math.floor(((x + 0.5) / w) * mw))] * 255;
    }
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i];
    return { w, h: hh, data, coverage: sum / (255 * data.length) };
  }

  /** debounce gestures: fire once when one holds for a few frames; re-arm after it changes */
  trackGesture(list) {
    let best = null;
    for (const g of list) if (g.categoryName !== 'None' && g.score >= GESTURE_MIN_SCORE && (!best || g.score > best.score)) best = g;
    const name = best ? best.categoryName : '';
    const g = this._g;
    if (name === g.name) g.n++;
    else {
      g.name = name;
      g.n = 1;
    }
    this.gesture = name;
    if (g.n >= GESTURE_FRAMES) {
      if (name && name !== g.fired) {
        g.fired = name;
        this.emit('gesture', { name, score: best.score });
      } else if (!name) g.fired = '';
    }
  }

  handPoints(res) {
    const lms = res.landmarks || [];
    const hd = res.handedness || res.handednesses || [];
    const points = lms.map((l, i) => {
      let u = 0;
      let v = 0;
      for (const k of PALM) {
        u += l[k].x;
        v += l[k].y;
      }
      u /= PALM.length;
      v /= PALM.length;
      const size = Math.hypot(l[9].x - l[0].x, l[9].y - l[0].y) || 1e-3;
      const reach = TIPS.reduce((a, k) => a + Math.hypot(l[k].x - l[0].x, l[k].y - l[0].y), 0) / TIPS.length / size;
      const open = Math.max(0, Math.min(1, (reach - 1.1) / 0.9));
      const score = hd[i]?.[0]?.score ?? 1;
      const label = hd[i]?.[0]?.categoryName || '';
      return { u, v, s: Math.min(1, 0.4 + score), open, label, raise: l[0].y, li: i };
    });
    return { points, landmarks: lms, connections: HandLandmarker.HAND_CONNECTIONS, boxes: [], mask: null, gestures: [] };
  }

  poseOut(kind, res) {
    return kind === 'posehand' ? this.armPoints(res) : kind === 'posespot' ? this.personBoxes(res) : this.bodyPoints(res);
  }

  /**
   * Person spotlight: per person a body box (head to feet, or what is visible) and a stable centre
   * (torso/hips blended with the box centre). Size follows distance (far person = small box).
   */
  personBoxes(res) {
    const lms = res.landmarks || [];
    const vis = (p) => p?.visibility ?? 1;
    const people = [];
    lms.forEach((l, li) => {
      if ((vis(l[11]) + vis(l[12])) / 2 < 0.4) return;
      const pts = l.filter((p) => vis(p) > 0.5 && p.x > -0.2 && p.x < 1.2 && p.y > -0.2 && p.y < 1.2);
      if (pts.length < 6) return;
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (const p of pts) {
        x0 = Math.min(x0, p.x);
        x1 = Math.max(x1, p.x);
        y0 = Math.min(y0, p.y);
        y1 = Math.max(y1, p.y);
      }
      const shW = Math.abs(l[11].x - l[12].x) || 0.05;
      y0 -= shW * 0.45; // nose/eyes -> top of the head
      y1 += vis(l[27]) > 0.5 || vis(l[28]) > 0.5 ? shW * 0.15 : shW * 0.3;
      const w = Math.max(x1 - x0, shW * 1.5);
      const cxBox = (x0 + x1) / 2;
      const hipsOk = vis(l[23]) > 0.4 && vis(l[24]) > 0.4;
      const torsoX = hipsOk ? (l[11].x + l[12].x + l[23].x + l[24].x) / 4 : (l[11].x + l[12].x) / 2;
      const u = torsoX * 0.6 + cxBox * 0.4;
      const box = { x: u - w / 2, y: y0, w, h: y1 - y0 };
      people.push({ u, v: (y0 + y1) / 2, w, h: y1 - y0, box, s: 1, open: 1, li });
    });
    return { points: people.map((p) => ({ u: p.u, v: p.v, s: 1, open: 1 })), people, landmarks: lms, connections: PoseLandmarker.POSE_CONNECTIONS, boxes: [], mask: null, gestures: [] };
  }

  /**
   * Long-range body torch: follows the performer's BODY, not the hand. The point is (torso x, the
   * lowest part of the person in view) so the beam from above lands at their feet. In one-person
   * scenes it stays on the person nearest the last one; otherwise up to two people.
   */
  armPoints(res) {
    const points = this.personBoxes(res).people.map((p) => ({ u: p.u, v: Math.min(1, Math.max(0, p.box.y + p.box.h)), s: 1, open: 1, size: p.h }));
    let out = points.slice(0, 2);
    if (this.cfg.hands === 1 && points.length) {
      const last = this.beamAt && performance.now() - this.beamAt.t < 1500 ? this.beamAt : null;
      const pick = [...points].sort((a, b) => (last ? Math.abs(a.u - last.u) - Math.abs(b.u - last.u) : b.size - a.size))[0];
      this.beamAt = { u: pick.u, t: performance.now() };
      out = [pick];
    }
    return { points: out, landmarks: res.landmarks || [], connections: PoseLandmarker.POSE_CONNECTIONS, boxes: [], mask: null, gestures: [] };
  }

  bodyPoints(res) {
    const lms = res.landmarks || [];
    const points = [];
    for (const l of lms) {
      const torso = [11, 12, 23, 24].map((k) => l[k]);
      const vis = torso.reduce((a, p) => a + (p.visibility ?? 1), 0) / 4;
      if (vis < 0.35) continue;
      points.push({ u: torso.reduce((a, p) => a + p.x, 0) / 4, v: torso.reduce((a, p) => a + p.y, 0) / 4, s: 1, open: 1 });
    }
    return { points: points.slice(0, 2), landmarks: lms, connections: PoseLandmarker.POSE_CONNECTIONS, boxes: [], mask: null, gestures: [] };
  }
}

/* ======================================================================= */
/* CAM monitor panel                                                         */
/* ======================================================================= */
export class CamPanel {
  constructor(root, detector, torch, show, plan) {
    this.det = detector;
    this.torch = torch;
    this.show = show;
    this.plan = plan;
    // The camera opens automatically on page load unless the operator pressed stop last time (userStopped).
    this.prefs = { deviceId: '', on: false, userStopped: false, res: '480' };
    try {
      Object.assign(this.prefs, JSON.parse(localStorage.getItem(CAM_KEY) || '{}'));
    } catch {
      /* ignore */
    }
    delete this.prefs.mode; // round 2/3: migrated into the model plan ('pre' entry)
    if (!CAM_RES[this.prefs.res]) this.prefs.res = '480';
    detector.res = show.state.perf ? '480' : this.prefs.res;
    detector.setLockHold(torch.cal.hold);
    this.last = { points: [], byModel: {} };
    this.maskCanvas = document.createElement('canvas');

    this.wrap = root.querySelector('.cam-wrap');
    this.canvas = root.querySelector('.cam-overlay');
    this.ctx = this.canvas.getContext('2d');
    this.placeholder = root.querySelector('.cam-placeholder');
    this.badge = root.querySelector('.cam-badge');
    this.stats = root.querySelector('.cam-stats');

    const bar = root.querySelector('.cam-bar');
    this.devSel = h('select', { class: 'sel cam-dev', title: 'เลือกกล้อง' }, h('option', { value: '' }, 'กล้องเริ่มต้น'));
    this.devSel.addEventListener('change', () => {
      this.prefs.deviceId = this.devSel.value;
      this.save();
      if (this.det.running) this.startCam();
    });
    this.startBtn = h('button', { class: 'mini cam-start', onclick: () => (this.det.running ? this.stopCam() : this.startCam()) }, '▶ เปิดกล้อง');
    this.refreshBtn = h('button', { class: 'mini', title: 'ค้นหากล้องใหม่', onclick: () => this.refreshDevices(true) }, '⟳');
    // far stage: 720p makes small (far) hands / bodies easier to detect, at the cost of FPS
    this.resSel = h(
      'select',
      { class: 'sel cam-res', title: 'ความละเอียดกล้อง — 1280×720 ช่วยจับมือ/ตัวคนที่อยู่ไกล แต่ FPS ของโมเดลจะลดลง' },
      ...Object.entries(CAM_RES).map(([k, r]) => h('option', { value: k }, `${r.th} · ${r.en}`)),
    );
    this.resSel.value = this.prefs.res;
    this.resSel.addEventListener('change', () => {
      this.prefs.res = this.resSel.value;
      this.det.res = this.wantedRes();
      this.save();
      this.show.log('sys', `ความละเอียดกล้อง → ${CAM_RES[this.prefs.res].th}${this.prefs.res === '720' ? ' (ไกลขึ้น · FPS ลด)' : ''}`);
      if (this.det.running) this.startCam();
    });
    this.mirror = h('input', { type: 'checkbox', class: 'switch' });
    this.mirror.addEventListener('change', () => torch.setCal('mirror', this.mirror.checked));
    // model chips for the live scene (= editing that scene in the Models tab); pre-show has its own set
    this.chips = modelChips({ get: () => plan.config(), toggle: (id) => plan.toggleModel(plan.currentKey, id), det: detector, className: 'cam-chips' });
    bar.append(
      h('div', { class: 'cam-row' }, this.devSel, this.refreshBtn, this.startBtn),
      h('div', { class: 'cam-row' }, this.resSel, h('label', { class: 'toggle small inline', title: 'กลับซ้าย-ขวา (ใช้กับการแมปไปที่จอด้วย)' }, this.mirror, h('span', {}, h('b', {}, 'กระจก'), h('small', {}, 'Mirror')))),
      // (model chips live in the Models tab only)
    );

    // mouse fallback on the camera image (camera coords -> calibration -> stage)
    const toCam = (e) => {
      const r = this.wrap.getBoundingClientRect();
      const dx = (e.clientX - r.left) / r.width;
      const dy = (e.clientY - r.top) / r.height;
      return { u: torch.cal.mirror ? 1 - dx : dx, v: dy };
    };
    this.wrap.addEventListener('pointerdown', (e) => {
      if (this.det.running && this.det.count > 0) return; // live hands win
      this.wrap.setPointerCapture(e.pointerId);
      this.dragging = true;
      const c = toCam(e);
      torch.setMouse(torch.mapCam(c.u, c.v));
      this.mouseCam = c;
    });
    this.wrap.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const c = toCam(e);
      torch.setMouse(torch.mapCam(c.u, c.v));
      this.mouseCam = c;
    });
    const up = () => {
      if (!this.dragging) return;
      this.dragging = false;
      this.mouseCam = null;
      torch.setMouse(null);
    };
    this.wrap.addEventListener('pointerup', up);
    this.wrap.addEventListener('pointercancel', up);

    detector.addEventListener('result', (e) => {
      this.last = e.detail;
      torch.setCameraPoints(e.detail.points, e.detail.hold);
      torch.model = e.detail.torch || '';
      torch.setSpots(e.detail.spots);
      // the body-shaped light only when the SCENE uses it (the segmenter also runs for "ตัวเราในฉาก")
      torch.setMask(this.plan.config().models.includes('segment') ? e.detail.mask : null);
      if (e.detail.mask) this.paintMask(e.detail.mask);
    });
    detector.addEventListener('gesture', (e) => plan.handleGesture(e.detail.name));
    detector.addEventListener('status', () => this.refresh());
    // scene switch -> that scene's models; table / chip edits -> re-apply
    show.addEventListener('change', (e) => {
      const r = e.detail.reason;
      if (r === 'cue' || r === 'reset' || r === 'perf' || r === 'self') this.applyModel();
      if (r === 'perf') this.applyRes();
    });
    plan.addEventListener('change', () => this.applyModel());
    torch.addEventListener('calibration', () => {
      detector.setLockHold(torch.cal.hold);
      this.refresh();
    });
    navigator.mediaDevices?.addEventListener?.('devicechange', () => this.refreshDevices(false));

    this.refreshDevices(false);
    this.det.cfg = this.runConfig(); // models load lazily once the camera is running
    if (!this.prefs.userStopped && show.active) this.autoStart(); // a standby operator page leaves the camera alone
    this.refresh();
    this.draw();
    setInterval(() => this.refreshStats(), 250);
  }

  save() {
    localStorage.setItem(CAM_KEY, JSON.stringify(this.prefs));
  }

  /** standby operator page: release the camera (not remembered as "stopped by the operator") */
  standby(on) {
    if (on) {
      if (this.det.running) this.det.stop();
    } else if (!this.prefs.userStopped && !this.det.running) this.autoStart();
    this.refresh();
  }

  async refreshDevices(log) {
    const list = await this.det.listDevices().catch(() => []);
    const cur = this.prefs.deviceId;
    this.devSel.replaceChildren(
      h('option', { value: '' }, 'กล้องในเครื่อง (อัตโนมัติ) · Built-in'),
      ...list.map((d, i) => h('option', { value: d.deviceId }, d.label || `Camera ${i + 1}`)),
    );
    this.devSel.value = list.some((d) => d.deviceId === cur) ? cur : '';
    if (log) this.show.log('sys', `พบกล้อง ${list.length} ตัว`);
  }

  // page-load start: retry a few times (camera may still be held by a closing tab/app)
  async autoStart(tries = 3) {
    for (let i = 0; i < tries; i++) {
      if (this.det.running) return;
      if (await this.startCam({ auto: true })) return;
      if (this.det.error === 'ไม่ได้รับอนุญาตให้ใช้กล้อง') return; // retrying won't help
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  async startCam({ auto = false } = {}) {
    let ok = await this.det.start(this.prefs.deviceId || undefined);
    if (!ok && this.prefs.deviceId) {
      // chosen camera could not open (unplugged / held by another app) -> say so, then fall back to the built-in one
      const wanted = [...this.devSel.options].find((x) => x.value === this.prefs.deviceId)?.textContent || 'กล้องที่เลือก';
      this.show.log('sys', `⚠ เปิด ${wanted} ไม่ได้ (${this.det.error}) — ปิดโปรแกรมอื่นที่ใช้กล้องอยู่ แล้วเลือกใหม่ · กลับไปใช้กล้องในเครื่อง`);
      this.prefs.deviceId = '';
      ok = await this.det.start(undefined);
    }
    if (ok && !this.prefs.deviceId) {
      // first run: labels are only readable after permission, so pick the built-in webcam now
      const list = await this.det.listDevices().catch(() => []);
      const pick = CameraDetector.pickBuiltIn(list);
      if (pick && pick.deviceId && pick.deviceId !== this.det.deviceId) ok = await this.det.start(pick.deviceId);
      this.prefs.deviceId = (pick && pick.deviceId) || this.det.deviceId;
    }
    this.prefs.on = ok;
    if (ok) this.prefs.userStopped = false;
    this.save();
    this.show.log('sys', ok ? `เปิดกล้องแล้ว${auto ? 'อัตโนมัติ' : ''} (${this.devLabel()})` : `เปิดกล้องไม่สำเร็จ: ${this.det.error}`);
    if (ok) {
      this.refreshDevices(false);
      await this.applyModel();
      this.preloadAll(); // the other scenes' models, in the background
    }
    return ok;
  }

  async preloadAll() {
    // every model any scene (or pre-show) uses, plus the two the operator can switch on live
    const ids = new Set(['segment', 'gem_hand']);
    for (let i = 0; i < SCENES.length; i++) for (const id of this.plan.config(i).models) ids.add(id);
    for (const id of this.plan.config('pre').models) ids.add(id);
    const n = await this.det.preload([...ids]);
    if (n) this.show.log('det', `โหลดโมเดลรอไว้แล้ว ${n}/${ids.size} ตัว — เปลี่ยนฉากได้ไม่ต้องรอ`);
  }

  devLabel() {
    const o = [...this.devSel.options].find((x) => x.value === this.prefs.deviceId);
    return o && o.value ? o.textContent : 'built-in';
  }

  stopCam() {
    this.det.stop();
    this.prefs.on = false;
    this.prefs.userStopped = true; // operator chose to stop: don't auto-open on next load
    this.save();
    this.show.log('sys', 'ปิดกล้อง');
  }

  /** apply the live scene's plan (no-op when nothing changed and everything is loaded) */
  /** the scene's plan; in performance mode only the torch model (or the first one) runs */
  runConfig() {
    let cfg = this.plan.config();
    if (this.show.state.perf && cfg.models.length > 1) {
      const keep = cfg.torch !== 'none' ? cfg.torch : cfg.models[0];
      cfg = { ...cfg, models: cfg.models.filter((id) => id === keep || id === 'gem_hand') };
    }
    // "ตัวเราในฉาก" needs the person mask in any scene
    if (this.show.state.selfCam && !cfg.models.includes('segment')) cfg = { ...cfg, models: [...cfg.models, 'segment'] };
    return cfg;
  }

  wantedRes() {
    return this.show.state.perf ? '480' : this.prefs.res;
  }

  applyRes() {
    const res = this.wantedRes();
    if (this.det.res === res) return;
    this.det.res = res;
    if (this.det.running) this.startCam();
  }

  async applyModel() {
    const cfg = this.runConfig();
    const d = this.det;
    const same = cfg.torch === d.cfg.torch && cfg.hands === d.cfg.hands && cfg.models.length === d.cfg.models.length && cfg.models.every((id) => d.cfg.models.includes(id));
    const missing = d.running && cfg.models.some((id) => !MODEL_BY_ID[id]?.virtual && !d.tasks.has(id) && !d.loadingIds.has(id) && d.models[id].state !== 'error');
    if (same && !missing) return;
    if (!same) {
      const names = cfg.models.map((id) => modelInfo(id).short).join(' + ') || 'ปิด';
      this.show.log('det', `กล้องใช้โมเดล → ${names}${cfg.torch !== 'none' && cfg.models.length > 1 ? ` · ไฟฉายตาม ${modelInfo(cfg.torch).short}` : ''}${cfg.models.some(isHandModel) ? ` · ${cfg.hands}✋` : ''}`);
    }
    await d.configure(cfg);
  }

  paintMask(m) {
    const c = this.maskCanvas;
    if (c.width !== m.w || c.height !== m.h) {
      c.width = m.w;
      c.height = m.h;
      this.maskImg = c.getContext('2d').createImageData(m.w, m.h);
    }
    const px = this.maskImg.data;
    for (let i = 0; i < m.data.length; i++) {
      px[i * 4] = 90;
      px[i * 4 + 1] = 176;
      px[i * 4 + 2] = 255;
      px[i * 4 + 3] = m.data[i] * 0.5;
    }
    c.getContext('2d').putImageData(this.maskImg, 0, 0);
  }

  refresh() {
    const d = this.det;
    this.mirror.checked = !!this.torch.cal.mirror;
    this.wrap.classList.toggle('mirror', !!this.torch.cal.mirror);
    this.wrap.classList.toggle('live', d.running);
    this.chips.refresh();
    this.startBtn.textContent = d.running ? '■ ปิดกล้อง' : d.status === 'starting' ? '… กำลังเปิด' : '▶ เปิดกล้อง';
    this.startBtn.classList.toggle('on', d.running);
    const ids = d.cfg.models;
    const names = ids.map((id) => modelInfo(id).short).join('+');
    this.badge.textContent =
      d.status === 'live' ? (ids.length ? `${d.loadingIds.size ? '◌' : '●'} ${names}` : 'LIVE · NO MODEL') : d.status === 'error' ? 'ERROR' : d.status === 'starting' ? '…' : 'OFF';
    this.badge.title = ids.map((id) => `${modelInfo(id).th} · ${modelInfo(id).en}`).join('\n');
    this.badge.className = `badge cam-badge ${d.status === 'live' ? 'live-cam' : d.status === 'error' ? 'bo' : ''}`;
    this.placeholder.textContent =
      d.status === 'error'
        ? `${d.error} — ลากเมาส์บนจอนี้หรือจอ PGM เพื่อทดสอบไฟฉาย`
        : d.running
          ? ''
          : 'กล้องยังไม่เปิด · ลากเมาส์บนจอนี้หรือ PGM เพื่อเลื่อนไฟฉาย';
    this.placeholder.hidden = d.running && d.status !== 'error';
    this.refreshStats();
  }

  refreshStats() {
    const d = this.det;
    const parts = [];
    if (d.running && d.cfg.models.length) {
      for (const id of d.cfg.models) {
        const st = d.models[id];
        const m = modelInfo(id);
        if (st.state === 'loading') parts.push(`${m.short} โหลด…`);
        else if (st.state === 'error') parts.push(`${m.short} ✕`);
        else if (st.state === 'ready') parts.push(`${m.short} ${st.fps}fps ${st.ms}ms`);
      }
      if (d.cfg.torch !== 'none') {
        const lk = this.last.lock;
        const LK = { locked: '🔒', lost: '🔒?', acquiring: '…', none: '–' };
        parts.push(lk ? `ไฟฉาย ${modelInfo(d.cfg.torch).short} ${LK[lk.state]} ${lk.cands?.length || 0}✋` : `ไฟฉาย ${modelInfo(d.cfg.torch).short} ${d.count}`);
      }
      if (d.res === '720' && d.video.videoWidth) parts.push(`${d.video.videoWidth}×${d.video.videoHeight}`);
      if (d.tasks.has('gesture')) parts.push(d.gesture ? `✋ ${d.gesture}` : 'ท่า –');
      if (d.tasks.has('segment')) parts.push(`เงา ${Math.round((this.last.mask?.coverage || 0) * 100)}%`);
      const dl = [...new Set(d.activeIds.map((id) => d.models[id].delegate))].join('/');
      if (dl) parts.push(dl);
    } else if (d.running) parts.push('ตรวจจับปิด');
    if (this.torch.src === 'mouse') parts.push('🖱 mouse');
    this.stats.textContent = parts.join(' · ');
    this.stats.title = parts.join('\n');
  }

  /** the floor tracker's people on the camera picture: a box + number, a dot where they stand, and a line of where they just walked */
  drawOverhead(g, w, hgt, label) {
    const fc = this.overhead;
    if (!fc || !this.det.running || !this.plan.config().models.includes('overhead')) return;
    const col = '#7fe3a0';
    const trails = (this.otrail ||= new Map());
    const now = performance.now();
    g.lineWidth = 2;
    g.strokeStyle = 'rgba(79,179,200,0.8)'; // the play area the 4 corners mark
    g.setLineDash([6, 5]);
    g.beginPath();
    fc.quad.forEach((q, i) => (i ? g.lineTo(q.x * w, q.y * hgt) : g.moveTo(q.x * w, q.y * hgt)));
    g.closePath();
    g.stroke();
    g.setLineDash([]);
    for (const p of fc.people) {
      const t = trails.get(p.n) || [];
      t.push({ x: p.cam.x, y: p.cam.y, at: now });
      while (t.length && now - t[0].at > 2500) t.shift();
      trails.set(p.n, t);
      g.strokeStyle = col;
      g.lineWidth = 2;
      g.strokeRect(p.box.x * w, p.box.y * hgt, p.box.w * w, p.box.h * hgt);
      g.beginPath(); // the walked line, fading with age
      for (let i = 1; i < t.length; i++) {
        g.globalAlpha = Math.max(0.1, 1 - (now - t[i].at) / 2500);
        g.beginPath();
        g.moveTo(t[i - 1].x * w, t[i - 1].y * hgt);
        g.lineTo(t[i].x * w, t[i].y * hgt);
        g.stroke();
      }
      g.globalAlpha = 1;
      g.fillStyle = col;
      g.beginPath();
      g.arc(p.cam.x * w, p.cam.y * hgt, 6, 0, Math.PI * 2);
      g.fill();
      label(`คน ${p.n}${fc.onFloor(p.floor) ? '' : ' (นอกพื้นที่)'}`, (this.torch.cal.mirror ? p.box.x + p.box.w : p.box.x) * w + (this.torch.cal.mirror ? -3 : 3), p.box.y * hgt - 4, col);
    }
    for (const n of [...trails.keys()]) if (!fc.people.some((p) => p.n === n)) trails.delete(n);
    if (!fc.people.length) label('ยังไม่พบคน — ' + (fc.method === 'motion' ? 'กด "จำพื้นว่าง" แล้วเดินเข้า' : 'ยืนให้เห็นตัวเต็มในภาพ'), 8, hgt - 8, '#ffcf6b');
  }

  draw() {
    requestAnimationFrame(() => this.draw());
    const c = this.canvas;
    const r = this.wrap.getBoundingClientRect();
    const w = Math.max(2, Math.round(r.width));
    const hgt = Math.max(2, Math.round(r.height));
    if (c.width !== w || c.height !== hgt) {
      c.width = w;
      c.height = hgt;
    }
    const g = this.ctx;
    g.clearRect(0, 0, w, hgt);
    // crop-top guide (raw camera coords; canvas is mirrored by CSS together with the video)
    const crop = this.torch.cal.cropTop;
    if (crop > 0.001) {
      g.fillStyle = 'rgba(0,0,0,0.45)';
      g.fillRect(0, 0, w, crop * hgt);
      g.strokeStyle = 'rgba(125,255,176,0.7)';
      g.setLineDash([6, 5]);
      g.beginPath();
      g.moveTo(0, crop * hgt);
      g.lineTo(w, crop * hgt);
      g.stroke();
      g.setLineDash([]);
    }
    const mirrored = this.torch.cal.mirror;
    // text is pre-flipped because the canvas is mirrored by CSS together with the video
    const label = (txt, x, y, col) => {
      g.save();
      g.translate(x, y);
      if (mirrored) g.scale(-1, 1);
      g.font = '600 11px JetBrains Mono, monospace';
      g.fillStyle = col;
      g.textAlign = 'left';
      g.fillText(txt, 0, 0);
      g.restore();
    };
    this.drawOverhead(g, w, hgt, label);
    const res = this.last;
    const by = res.byModel || {};
    if (by.segment?.mask && this.det.tasks.has('segment')) g.drawImage(this.maskCanvas, 0, 0, w, hgt);
    for (const [id, out] of Object.entries(by)) {
      if (!this.det.tasks.has(id)) continue;
      const col = modelInfo(id).color;
      for (const b of out.boxes || []) {
        g.lineWidth = 2;
        g.strokeStyle = col;
        g.globalAlpha = b.label === 'person' || b.label === 'face' ? 1 : 0.6;
        g.strokeRect(b.x * w, b.y * hgt, b.w * w, b.h * hgt);
        g.globalAlpha = 1;
        label(`${b.label} ${Math.round(b.score * 100)}%`, (mirrored ? b.x + b.w : b.x) * w + (mirrored ? -3 : 3), b.y * hgt - 4, col);
      }
      if (out.landmarks?.length && out.connections) {
        g.lineWidth = 2;
        g.strokeStyle = col;
        g.globalAlpha = 0.85;
        const dimOthers = out.lock && (out.kind === 'hand' || out.kind === 'gesture');
        for (const [li, l] of out.landmarks.entries()) {
          g.globalAlpha = dimOthers ? (li === out.lock.index ? 1 : 0.22) : 0.85;
          g.beginPath();
          for (const { start, end } of out.connections) {
            const a = l[start];
            const b = l[end];
            if (!a || !b) continue;
            g.moveTo(a.x * w, a.y * hgt);
            g.lineTo(b.x * w, b.y * hgt);
          }
          g.stroke();
          g.fillStyle = col;
          for (const p of l) {
            g.beginPath();
            g.arc(p.x * w, p.y * hgt, 2, 0, Math.PI * 2);
            g.fill();
          }
        }
        g.globalAlpha = 1;
        // gesture names next to each hand
        (out.gestures || []).forEach((gs, i) => {
          const wrist = out.landmarks[i]?.[0];
          if (wrist && gs.categoryName !== 'None') label(gs.categoryName, wrist.x * w + (mirrored ? -10 : 10), wrist.y * hgt + 16, col);
        });
      }
    }
    // torch points (from the torch model only)
    const drawPoint = (u, v, txt) => {
      g.beginPath();
      g.arc(u * w, v * hgt, 14, 0, Math.PI * 2);
      g.fillStyle = 'rgba(255,179,71,0.25)';
      g.fill();
      g.lineWidth = 2.5;
      g.strokeStyle = '#ffb347';
      g.stroke();
      g.beginPath();
      g.arc(u * w, v * hgt, 3.5, 0, Math.PI * 2);
      g.fillStyle = '#ffb347';
      g.fill();
      if (txt) label(txt, u * w + (mirrored ? -18 : 18), v * hgt - 10, '#ffb347');
    };
    // person spotlights: body box + the spotlight ellipse, labelled #1 / #2 (stable per person)
    if (this.det.tasks.has('spot_person')) {
      for (const t of by.spot_person?.tracks || []) {
        const b = t.box;
        if (!b) continue;
        g.save();
        g.globalAlpha = t.lost ? 0.45 : 1;
        g.lineWidth = 2;
        g.strokeStyle = '#fff0a0';
        g.setLineDash(t.lost ? [5, 5] : []);
        g.strokeRect(b.x * w, b.y * hgt, b.w * w, b.h * hgt);
        g.beginPath();
        g.ellipse(t.u * w, t.v * hgt, (b.w / 2) * w * 1.15, (b.h / 2) * hgt * 1.08, 0, 0, Math.PI * 2);
        g.fillStyle = 'rgba(255,240,160,0.12)';
        g.fill();
        g.setLineDash([3, 4]);
        g.stroke();
        g.restore();
        label(`#${t.n}${t.lost ? ' ?' : ''}`, (mirrored ? b.x + b.w : b.x) * w + (mirrored ? -4 : 4), b.y * hgt - 5, '#fff0a0');
      }
    }
    if (res.lock) this.drawLock(res.lock, label);
    else (res.points || []).forEach((p, i) => drawPoint(p.u, p.v, `ไฟ ${i + 1}`));
    if (this.mouseCam) drawPoint(this.mouseCam.u, this.mouseCam.v, 'mouse');
  }

  /** one-hand lock: locked hand bright with a ring + LOCK, ignored hands dim, lost = dashed countdown */
  drawLock(lk, label) {
    const g = this.ctx;
    const w = this.canvas.width;
    const hgt = this.canvas.height;
    const mirrored = this.torch.cal.mirror;
    const tx = (u, dx) => u * w + (mirrored ? -dx : dx);
    (lk.cands || []).forEach((c, i) => {
      if (i === lk.index) return;
      g.beginPath();
      g.arc(c.u * w, c.v * hgt, 10, 0, Math.PI * 2);
      g.lineWidth = 1.5;
      g.strokeStyle = 'rgba(200,200,200,0.45)';
      g.setLineDash([3, 4]);
      g.stroke();
      g.setLineDash([]);
      label('ignore', tx(c.u, 14), c.v * hgt + 4, 'rgba(200,200,200,0.55)');
    });
    if (lk.u === undefined) return;
    const x = lk.u * w;
    const y = lk.v * hgt;
    const lost = lk.state === 'lost';
    g.beginPath();
    g.arc(x, y, 22, 0, Math.PI * 2);
    g.lineWidth = 3;
    g.strokeStyle = lost ? 'rgba(255,179,71,0.6)' : '#ffb347';
    if (lost) g.setLineDash([5, 5]);
    g.stroke();
    g.setLineDash([]);
    if (lost) {
      // remaining hold time as an arc
      const left = Math.max(0, 1 - lk.lostFor / lk.holdMs);
      g.beginPath();
      g.arc(x, y, 28, -Math.PI / 2, -Math.PI / 2 + left * Math.PI * 2);
      g.lineWidth = 2;
      g.strokeStyle = 'rgba(255,90,90,0.8)';
      g.stroke();
    } else {
      g.beginPath();
      g.arc(x, y, 14, 0, Math.PI * 2);
      g.fillStyle = 'rgba(255,179,71,0.3)';
      g.fill();
    }
    g.beginPath();
    g.arc(x, y, 4, 0, Math.PI * 2);
    g.fillStyle = '#ffb347';
    g.fill();
    label(lost ? `LOCK? ${(Math.max(0, lk.holdMs - lk.lostFor) / 1000).toFixed(1)}s` : `LOCK #${lk.id}`, tx(lk.u, 30), y - 14, lost ? '#ff8a6a' : '#ffd08a');
  }
}
