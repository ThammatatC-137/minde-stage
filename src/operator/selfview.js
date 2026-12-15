/**
 * "ตัวเราในฉาก" + "อัญมณีบนมือ": composed in the operator page (it owns the camera) and sent to the
 * outputs as { type: 'self', img, aspect, gems }.
 *   img   cut-out of the performer (webp with alpha, already mirrored) or null
 *   gems  img set  -> x, y, r relative to the cut-out (r in image heights)
 *         img null -> x, y in stage coords, r in stage heights
 * Visual only: it never changes a scene, a cue or a sound.
 */
const SEND_MS = 70; // ~14 fps
const OUT_W = 400;
const OPEN_MIN = 0.45; // a gem sits on an open (flat / raised) hand only
const PALM = [0, 5, 9, 13, 17];
const STALE_MS = 500;

/** gems above the open palms of one hand result (camera coords, not mirrored) */
function palmGems(out, vw, vh) {
  const list = [];
  (out?.landmarks || []).forEach((l, i) => {
    const p = out.points?.[i];
    if (!p || p.open < OPEN_MIN) return;
    let u = 0;
    let v = 0;
    for (const k of PALM) {
      u += l[k].x / PALM.length;
      v += l[k].y / PALM.length;
    }
    const size = Math.hypot((l[9].x - l[0].x) * vw, (l[9].y - l[0].y) * vh) / vh; // palm length, image heights
    list.push({ u, v: v - size * 0.85, r: Math.min(0.12, Math.max(0.02, size * 0.45)) });
  });
  return list.slice(0, 2);
}

export class SelfView {
  constructor({ video, detector, torch, show, channel }) {
    Object.assign(this, { video, detector, torch, show, channel });
    this.last = null;
    this.at = 0;
    this.sent = false;
    this.canvas = document.createElement('canvas');
    this.maskCanvas = document.createElement('canvas');
    detector.addEventListener('result', (e) => {
      this.last = e.detail;
      this.at = performance.now();
    });
    setInterval(() => this.tick(), SEND_MS);
  }

  tick() {
    const d = this.detector;
    const fresh = d.running && this.last && performance.now() - this.at < STALE_MS;
    const vw = this.video.videoWidth || 640;
    const vh = this.video.videoHeight || 480;
    const by = fresh ? this.last.byModel : {};
    const img = this.show.state.selfCam && fresh && by.segment?.mask && d.tasks.has('segment') ? this.cutout(by.segment.mask, vw, vh) : null;
    let gems = [];
    if (d.tasks.has('gem_hand')) {
      const c = this.torch.cal;
      gems = palmGems(by.gem_hand, vw, vh).map((g) => {
        if (img) return { x: c.mirror ? 1 - g.u : g.u, y: g.v, r: g.r };
        const m = this.torch.mapCam(g.u, g.v);
        return { x: m.x, y: m.y, r: g.r * c.scaleY * (c.reach ?? 1) };
      });
    }
    const on = !!img || gems.length > 0;
    if (!on && !this.sent) return;
    this.sent = on;
    this.channel.post({ type: 'self', img, aspect: vw / vh, gems });
  }

  /** video x person mask -> mirrored webp with a transparent background */
  cutout(m, vw, vh) {
    const mc = this.maskCanvas;
    if (mc.width !== m.w || mc.height !== m.h) {
      mc.width = m.w;
      mc.height = m.h;
    }
    const mg = mc.getContext('2d');
    const px = mg.createImageData(m.w, m.h);
    for (let i = 0; i < m.data.length; i++) {
      const t = Math.min(1, Math.max(0, (m.data[i] / 255 - 0.3) / 0.4)); // firmer edge than the raw confidence
      px.data[i * 4 + 3] = t * t * (3 - 2 * t) * 255;
    }
    mg.putImageData(px, 0, 0);
    const c = this.canvas;
    const hh = Math.round((OUT_W * vh) / vw);
    if (c.width !== OUT_W || c.height !== hh) {
      c.width = OUT_W;
      c.height = hh;
    }
    const g = c.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, OUT_W, hh);
    if (this.torch.cal.mirror) g.setTransform(-1, 0, 0, 1, OUT_W, 0);
    g.drawImage(mc, 0, 0, OUT_W, hh);
    g.globalCompositeOperation = 'source-in';
    g.drawImage(this.video, 0, 0, OUT_W, hh);
    return c.toDataURL('image/webp', 0.75);
  }
}
