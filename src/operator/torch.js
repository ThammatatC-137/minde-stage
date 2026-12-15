/**
 * Torch feed — turns camera detections (or mouse drags) into torch points on the stage.
 *
 *   camera (raw, 0..1 in the camera image) --calibration--> stage (0..1, origin top-left)
 *   --one-euro filter (no jitter, low lag)--> BroadcastChannel { type: 'hands' } at ~30 Hz
 *
 * Calibration is saved in localStorage and edited in the operator's "ปรับเทียบ" tab.
 */
const CAL_KEY = 'minde-stage:torch-calibration';
const SEND_MS = 33;
const STALE_MS = 350;
const MASK_OUT_W = 64; // silhouette sent to the stage, already in stage space
const MASK_OUT_H = 36;

// reach: the middle part of the camera image covers the whole stage, so the light reaches the stage
// edges without the hand leaving the frame (detection fails near the image border).
// hold: seconds a torch stays at its last spot when the model briefly loses the hand.
export const CAL_DEFAULTS = { mirror: true, offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, cropTop: 0, reach: 1.4, hold: 0.8 };
export const CAL_SPEC = [
  { key: 'offsetX', th: 'เลื่อนแนวนอน', en: 'Offset X', min: -0.5, max: 0.5, step: 0.005 },
  { key: 'offsetY', th: 'เลื่อนแนวตั้ง', en: 'Offset Y', min: -0.5, max: 0.5, step: 0.005 },
  { key: 'scaleX', th: 'ขยายแนวนอน', en: 'Scale X', min: 0.4, max: 2.5, step: 0.01 },
  { key: 'scaleY', th: 'ขยายแนวตั้ง', en: 'Scale Y', min: 0.4, max: 2.5, step: 0.01 },
  { key: 'cropTop', th: 'ตัดขอบบน', en: 'Crop top', min: 0, max: 0.6, step: 0.005 },
  { key: 'reach', th: 'ระยะเอื้อม (ไปถึงขอบฉาก)', en: 'Reach to edges', min: 1, max: 2.2, step: 0.01 },
  { key: 'hold', th: 'ค้างไฟเมื่อหลุดมือ', en: 'Hold on loss (s)', min: 0, max: 3, step: 0.05 },
];

/** person spotlight shape (operator preference, sent with every 'spots' message) */
const SPOT_KEY = 'minde-stage:spot-shape';
export const SPOT_DEFAULTS = { w: 1, h: 1, soft: 0.5, bright: 1 };
export const SPOT_SPEC = [
  { key: 'w', th: 'ความกว้างสปอต', en: 'Width scale', min: 0.5, max: 2.5, step: 0.05 },
  { key: 'h', th: 'ความสูงสปอต', en: 'Height scale', min: 0.5, max: 2, step: 0.05 },
  { key: 'soft', th: 'ความนุ่มขอบ', en: 'Softness', min: 0, max: 1, step: 0.01 },
  { key: 'bright', th: 'ความสว่าง', en: 'Brightness', min: 0.2, max: 2, step: 0.05 },
];

/** One-euro filter (Casiez et al.): smooth when still, responsive when moving fast. */
class OneEuro {
  constructor(minCutoff = 1.4, beta = 0.9, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.x = null;
    this.dx = 0;
    this.t = 0;
  }
  static alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  reset() {
    this.x = null;
  }
  filter(x, t) {
    if (this.x === null) {
      this.x = x;
      this.t = t;
      return x;
    }
    const dt = Math.max(1e-3, (t - this.t) / 1000);
    this.t = t;
    const dx = (x - this.x) / dt;
    this.dx += OneEuro.alpha(this.dCutoff, dt) * (dx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += OneEuro.alpha(cutoff, dt) * (x - this.x);
    return this.x;
  }
}

export class TorchFeed extends EventTarget {
  constructor(channel) {
    super();
    this.channel = channel;
    this.cal = { ...CAL_DEFAULTS };
    try {
      Object.assign(this.cal, JSON.parse(localStorage.getItem(CAL_KEY) || '{}'));
    } catch {
      /* ignore */
    }
    this.camPoints = []; // raw camera points [{u, v, s, open}]
    this.camAt = 0;
    this.mouse = null; // stage point while dragging
    this.slots = [0, 1].map(() => ({ fx: new OneEuro(), fy: new OneEuro(), x: 0.5, y: 0.5, live: false }));
    this.out = []; // last sent stage points (for UI)
    this.src = 'none';
    this._emptySent = 0;
    this.mask = null; // latest segmenter mask (camera space)
    this.maskAt = 0;
    this._maskSent = false;
    this.model = ''; // torch model id (stage picks the gem grab mode from it)
    // person spotlights: raw tracks from the detector + per-id smoothing
    this.spotTracks = null;
    this.spotAt = 0;
    this.spotSmooth = new Map(); // id -> { fx, fy, w, h }
    this.spotsOut = [];
    this._spotsSent = false;
    this.spot = { ...SPOT_DEFAULTS };
    try {
      Object.assign(this.spot, JSON.parse(localStorage.getItem(SPOT_KEY) || '{}'));
    } catch {
      /* ignore */
    }
    setInterval(() => this.tick(), SEND_MS);
  }

  saveCal() {
    localStorage.setItem(CAL_KEY, JSON.stringify(this.cal));
    this.dispatchEvent(new Event('calibration'));
  }
  setCal(key, value) {
    this.cal[key] = value;
    this.saveCal();
  }
  resetCal() {
    this.cal = { ...CAL_DEFAULTS };
    this.saveCal();
  }

  /** raw camera coords (0..1 of the camera image, un-mirrored) -> stage coords */
  mapCam(u, v) {
    const c = this.cal;
    const uu = c.mirror ? 1 - u : u;
    const vv = (v - c.cropTop) / Math.max(0.05, 1 - c.cropTop);
    const r = c.reach ?? 1;
    return { x: (uu - 0.5) * c.scaleX * r + 0.5 + c.offsetX, y: (vv - 0.5) * c.scaleY * r + 0.5 + c.offsetY };
  }

  /** points from the camera detector, raw camera coordinates */
  setCameraPoints(points, holdMs = null) {
    this.camPoints = points.slice(0, 2);
    this.camHold = holdMs; // one-hand lock: hold for as long as the lock stays on the lost hand
    this.camAt = performance.now();
  }

  setSpot(key, value) {
    this.spot[key] = value;
    localStorage.setItem(SPOT_KEY, JSON.stringify(this.spot));
    this.dispatchEvent(new Event('spot'));
  }

  /** person tracks from the detector (camera coords) or null when the spotlight model is off */
  setSpots(tracks) {
    this.spotTracks = tracks;
    this.spotAt = performance.now();
  }

  /** person tracks -> stage ellipses (centre through the calibration, size through scale + reach) */
  spotTick(now) {
    const tr = this.spotTracks && now - this.spotAt < STALE_MS ? this.spotTracks : [];
    const c = this.cal;
    const live = new Set();
    const out = [];
    for (const t of tr.slice(0, 2)) {
      const m = this.mapCam(t.u, t.v);
      const r = c.reach ?? 1;
      const vScale = 1 / Math.max(0.05, 1 - c.cropTop);
      const w = t.w * c.scaleX * r * this.spot.w * 1.15;
      const h = t.h * c.scaleY * r * vScale * this.spot.h * 1.08;
      let S = this.spotSmooth.get(t.id);
      if (!S) this.spotSmooth.set(t.id, (S = { fx: new OneEuro(0.8, 0.4), fy: new OneEuro(0.8, 0.4), w, h }));
      live.add(t.id);
      const k = 0.18; // a little extra lag on the size: reads as a follow-spot, not a tracker
      S.w += (w - S.w) * k;
      S.h += (h - S.h) * k;
      out.push({ id: t.id, n: t.n, x: +S.fx.filter(m.x, now).toFixed(4), y: +S.fy.filter(m.y, now).toFixed(4), w: +S.w.toFixed(4), h: +S.h.toFixed(4), s: 1, lost: !!t.lost });
    }
    for (const id of this.spotSmooth.keys()) if (!live.has(id)) this.spotSmooth.delete(id);
    this.spotsOut = out;
    const shape = { soft: this.spot.soft, bright: this.spot.bright };
    if (out.length) {
      this.channel.post({ type: 'spots', spots: out, ...shape });
      this._spotsSent = now;
    } else if (this._spotsSent && now - this._spotsSent > 500) {
      this.channel.post({ type: 'spots', spots: [], ...shape });
      this._spotsSent = this.spotTracks ? now : 0; // keep clearing while the model runs, then stop
    }
  }

  /** mouse fallback, already in stage coords (null = released) */
  setMouse(p) {
    this.mouse = p;
    if (!p) this.slots.forEach((s) => (s.live = false));
  }

  /** segmenter silhouette (camera space, {w, h, data}) or null */
  setMask(m) {
    if (!m) return;
    this.mask = m;
    this.maskAt = performance.now();
  }

  /** camera-space mask -> stage-space 64x36 bytes through the same calibration as the points */
  stageMask() {
    const m = this.mask;
    if (!this._src) {
      this._src = document.createElement('canvas');
      this._dst = document.createElement('canvas');
      this._dst.width = MASK_OUT_W;
      this._dst.height = MASK_OUT_H;
      this._dctx = this._dst.getContext('2d', { willReadFrequently: true });
    }
    const src = this._src;
    if (src.width !== m.w || src.height !== m.h) {
      src.width = m.w;
      src.height = m.h;
      this._img = src.getContext('2d').createImageData(m.w, m.h);
    }
    const px = this._img.data;
    for (let i = 0; i < m.data.length; i++) {
      px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = 255;
      px[i * 4 + 3] = m.data[i];
    }
    src.getContext('2d').putImageData(this._img, 0, 0);
    // affine form of mapCam(): x = ax*u + bx, y = ay*v + by
    const c = this.cal;
    const sx = c.scaleX * (c.reach ?? 1);
    const sy = c.scaleY * (c.reach ?? 1);
    const ax = c.mirror ? -sx : sx;
    const bx = (c.mirror ? 0.5 * sx : -0.5 * sx) + 0.5 + c.offsetX;
    const k = 1 / Math.max(0.05, 1 - c.cropTop);
    const ay = sy * k;
    const by = -c.cropTop * sy * k - 0.5 * sy + 0.5 + c.offsetY;
    const g = this._dctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, MASK_OUT_W, MASK_OUT_H);
    g.setTransform((ax * MASK_OUT_W) / m.w, 0, 0, (ay * MASK_OUT_H) / m.h, bx * MASK_OUT_W, by * MASK_OUT_H);
    g.imageSmoothingEnabled = true;
    g.drawImage(src, 0, 0);
    const rgba = g.getImageData(0, 0, MASK_OUT_W, MASK_OUT_H).data;
    const out = new Uint8Array(MASK_OUT_W * MASK_OUT_H);
    for (let i = 0; i < out.length; i++) out[i] = rgba[i * 4 + 3];
    return out;
  }

  tick() {
    const now = performance.now();
    let pts = [];
    let src = 'none';
    if (this.mouse) {
      pts = [{ x: this.mouse.x, y: this.mouse.y, s: 1, open: 0 }]; // pressed mouse = closed hand (grabs a gem under it)
      src = 'mouse';
    } else if (now - this.camAt < STALE_MS && this.camPoints.length) {
      const cl = (x) => Math.min(1, Math.max(0, x));
      pts = this.camPoints.map((p) => {
        const m = this.mapCam(p.u, p.v);
        return { x: cl(m.x), y: cl(m.y), s: p.s ?? 1, open: p.open ?? 1, track: p.track };
      });
      src = 'camera';
    }

    // keep each hand in the same slot (nearest previous position)
    const used = new Set();
    const assigned = [null, null];
    for (const p of pts) {
      let best = -1;
      let bd = Infinity;
      this.slots.forEach((s, i) => {
        if (used.has(i)) return;
        const d = s.live ? Math.hypot(s.x - p.x, s.y - p.y) : 10 + i;
        if (d < bd) {
          bd = d;
          best = i;
        }
      });
      if (best >= 0) {
        used.add(best);
        assigned[best] = p;
      }
    }
    const out = [];
    this.slots.forEach((s, i) => {
      const p = assigned[i];
      // camera briefly lost this hand: keep the light where it was for `hold` seconds
      const hold = src === 'camera' || src === 'none' ? (this.camHold ?? (this.cal.hold ?? 0) * 1000) : (this.cal.hold ?? 0) * 1000;
      if (!p && s.live && src !== 'mouse' && !this.mouse && now - (s.seenAt || 0) < hold) {
        out[i] = { x: +s.x.toFixed(4), y: +s.y.toFixed(4), s: s.lastS ?? 1, open: s.lastOpen ?? 1 };
        return;
      }
      if (!p) {
        s.live = false;
        s.fx.reset();
        s.fy.reset();
        out[i] = null;
        return;
      }
      // a NEW lock (another hand after a release) starts fresh: no smoothing sweep between hands
      if (p.track && s.track && p.track !== s.track) {
        s.fx.reset();
        s.fy.reset();
      }
      s.track = p.track || 0;
      s.x = src === 'mouse' ? p.x : s.fx.filter(p.x, now);
      s.y = src === 'mouse' ? p.y : s.fy.filter(p.y, now);
      s.live = true;
      s.seenAt = now;
      s.lastS = p.s;
      s.lastOpen = p.open;
      out[i] = { x: +s.x.toFixed(4), y: +s.y.toFixed(4), s: p.s, open: p.open };
    });
    // stage expects slot order; trailing nulls dropped
    while (out.length && !out[out.length - 1]) out.pop();
    this.out = out;
    this.src = src;
    if (out.length) {
      this.channel.post({ type: 'hands', hands: out, src, model: src === 'camera' ? this.model : '' });
      this._emptySent = 0;
    } else if (now - this._emptySent > 500) {
      this.channel.post({ type: 'hands', hands: [], src });
      this._emptySent = now;
    }
    this.spotTick(now);
    // silhouette (segmenter) -> stage
    if (this.mask && now - this.maskAt < STALE_MS) {
      this.channel.post({ type: 'mask', w: MASK_OUT_W, h: MASK_OUT_H, data: this.stageMask() });
      this._maskSent = true;
    } else if (this._maskSent) {
      this.mask = null;
      this.channel.post({ type: 'mask', data: null });
      this._maskSent = false;
    }
    this.dispatchEvent(new Event('tick'));
  }
}
