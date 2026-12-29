/**
 * Overhead (top-down) people finder for the floor camera (camera 2 hangs above the stage looking down).
 * A person seen from straight above is a head-and-shoulders blob, which the usual "person" detectors
 * (trained on side views) often miss. So the floor can use a MOTION detector instead: it remembers what the empty
 * floor looks like and reports every blob that differs from it (2-3 people = 2-3 blobs). Pure logic, no DOM:
 * feed it grey frames (Uint8 luminance, w*h) and it returns blobs in 0..1 camera coordinates.
 */
export class MotionDetector {
  constructor({ w = 96, h = 54, thresh = 26, minArea = 0.0035, maxArea = 0.4, adapt = 0.004 } = {}) {
    Object.assign(this, { w, h, thresh, minArea, maxArea, adapt });
    this.bg = null;
    this.mask = new Uint8Array(w * h);
    this.tmp = new Uint8Array(w * h);
    this.seen = new Uint8Array(w * h);
  }

  /** remember the current picture as the empty floor */
  learn(gray) {
    this.bg = Float32Array.from(gray);
  }

  reset() {
    this.bg = null;
  }

  /** gray: Uint8 luminance (w*h) -> [{ x, y, w, h, area }] camera 0..1, biggest first */
  update(gray) {
    const { w, h } = this;
    if (!this.bg) this.learn(gray);
    const { bg, mask, tmp, seen } = this;
    for (let i = 0; i < gray.length; i++) mask[i] = Math.abs(gray[i] - bg[i]) > this.thresh ? 1 : 0;
    // close small gaps (a dark shirt on a dark floor breaks into pieces): dilate then erode by 1 pixel
    const dil = (src, dst) => {
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          let v = 0;
          for (let dy = -1; dy <= 1 && !v; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx;
              const yy = y + dy;
              if (xx >= 0 && yy >= 0 && xx < w && yy < h && src[yy * w + xx]) { v = 1; break; }
            }
          dst[y * w + x] = v;
        }
    };
    dil(mask, tmp);
    for (let i = 0; i < mask.length; i++) mask[i] = tmp[i];
    // connected components (4-neighbour flood fill)
    seen.fill(0);
    const blobs = [];
    const stack = [];
    for (let s = 0; s < mask.length; s++) {
      if (!mask[s] || seen[s]) continue;
      let area = 0;
      let sx = 0;
      let sy = 0;
      let x0 = w;
      let y0 = h;
      let x1 = 0;
      let y1 = 0;
      stack.push(s);
      seen[s] = 1;
      while (stack.length) {
        const p = stack.pop();
        const x = p % w;
        const y = (p / w) | 0;
        area++;
        sx += x;
        sy += y;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        if (x > 0 && mask[p - 1] && !seen[p - 1]) (seen[p - 1] = 1), stack.push(p - 1);
        if (x < w - 1 && mask[p + 1] && !seen[p + 1]) (seen[p + 1] = 1), stack.push(p + 1);
        if (y > 0 && mask[p - w] && !seen[p - w]) (seen[p - w] = 1), stack.push(p - w);
        if (y < h - 1 && mask[p + w] && !seen[p + w]) (seen[p + w] = 1), stack.push(p + w);
      }
      const frac = area / (w * h);
      if (frac < this.minArea || frac > this.maxArea) continue; // specks, or the whole picture changed (light / projection switched)
      blobs.push({ x: (sx / area + 0.5) / w, y: (sy / area + 0.5) / h, w: (x1 - x0 + 1) / w, h: (y1 - y0 + 1) / h, area: frac });
    }
    // the empty floor slowly follows light changes, but only where nobody is
    for (let i = 0; i < gray.length; i++) if (!mask[i]) bg[i] += (gray[i] - bg[i]) * this.adapt;
    return blobs.sort((a, b) => b.area - a.area).slice(0, 6);
  }
}
