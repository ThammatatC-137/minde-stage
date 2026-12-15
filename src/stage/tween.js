// Small eased parameter store used by the outputs.
// set(key, target, ms) eases from the current value to target over ms.

const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);

export class Params {
  constructor(initial = {}) {
    this.v = {};
    this.tw = {};
    for (const k in initial) this.v[k] = initial[k];
  }
  get(k) {
    return this.v[k] ?? 0;
  }
  target(k) {
    return this.tw[k] ? this.tw[k].to : this.get(k);
  }
  set(k, to, ms = 0, now = performance.now()) {
    if (this.target(k) === to && (this.tw[k] || this.v[k] === to)) return;
    if (!ms || ms <= 0) {
      this.v[k] = to;
      delete this.tw[k];
      return;
    }
    this.tw[k] = { from: this.get(k), to, t0: now, ms };
  }
  update(now = performance.now()) {
    for (const k in this.tw) {
      const tw = this.tw[k];
      const x = Math.min(1, (now - tw.t0) / tw.ms);
      this.v[k] = tw.from + (tw.to - tw.from) * ease(x);
      if (x >= 1) delete this.tw[k];
    }
  }
}
