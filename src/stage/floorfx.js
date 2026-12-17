/**
 * Interactive floor effects, drawn on a 2D layer over the floor output only.
 *   state.floorFx  { mode: 'off'|'dust'|'collapse', radius, refill, spots: [{x,y}], at, nonce }  (operator, manual)
 *   walkers        [{x,y}] in floor coordinates 0..1, from camera 2 or the operator's mouse
 * The effects never start by themselves; walkers only shape the dust and light up safe spots.
 */
const W = 960;
const H = 540;
const STALE_MS = 700;
const COLLAPSE_MS = 2500;

const rnd = (i) => {
  const v = Math.sin(i * 91.73) * 43758.5453;
  return v - Math.floor(v);
};
const layer = () => {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  return c;
};

function dustTexture() {
  const c = layer();
  const g = c.getContext('2d');
  g.fillStyle = '#8d7352';
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 260; i++) {
    const r = 30 + rnd(i) * 90;
    const x = rnd(i + 1) * W;
    const y = rnd(i + 2) * H;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, i % 2 ? 'rgba(190,164,124,0.5)' : 'rgba(92,72,48,0.5)');
    grad.addColorStop(1, 'rgba(140,115,82,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = i % 3 ? 'rgba(212,188,148,0.55)' : 'rgba(58,44,28,0.6)';
    g.fillRect(rnd(i + 7) * W, rnd(i + 13) * H, 1 + rnd(i + 3) * 2.5, 1 + rnd(i + 5) * 2.5);
  }
  return c;
}

export class FloorFx {
  constructor(under) {
    this.canvas = layer();
    Object.assign(this.canvas.style, { position: 'fixed', left: 0, top: 0, width: '100%', height: '100%', pointerEvents: 'none' });
    under.after(this.canvas);
    this.g = this.canvas.getContext('2d');
    this.tex = dustTexture();
    this.dust = layer();
    this.pit = layer();
    this.fx = null;
    this.walkers = [];
    this.walkersAt = 0;
    this.refillAcc = 0;
    this.blackout = false;
    this.last = performance.now();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  setState(state) {
    const fx = state.floorFx || { mode: 'off' };
    const restart = fx.nonce !== this.fx?.nonce || (fx.mode === 'dust' && this.fx?.mode !== 'dust');
    this.fx = fx;
    this.blackout = !!state.blackout;
    if (restart) {
      const d = this.dust.getContext('2d');
      d.globalCompositeOperation = 'source-over';
      d.clearRect(0, 0, W, H);
      d.drawImage(this.tex, 0, 0);
    }
  }

  setWalkers(points) {
    this.walkers = (points || []).slice(0, 8);
    this.walkersAt = performance.now();
  }

  loop(now) {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const g = this.g;
    g.clearRect(0, 0, W, H);
    const fx = this.fx;
    if (fx && !this.blackout && fx.mode !== 'off') {
      const walkers = now - this.walkersAt < STALE_MS ? this.walkers : [];
      if (fx.mode === 'dust') this.drawDust(dt, walkers);
      else if (fx.mode === 'collapse') this.drawCollapse(walkers);
    }
    requestAnimationFrame(this.loop);
  }

  drawDust(dt, walkers) {
    const d = this.dust.getContext('2d');
    const { radius = 0.11, refill = 4 } = this.fx;
    if (refill > 0) {
      this.refillAcc += dt / refill;
      if (this.refillAcc >= 0.02) {
        d.globalCompositeOperation = 'source-over';
        d.globalAlpha = Math.min(1, this.refillAcc);
        d.drawImage(this.tex, 0, 0);
        d.globalAlpha = 1;
        this.refillAcc = 0;
      }
    }
    d.globalCompositeOperation = 'destination-out';
    const r = radius * W;
    for (const p of walkers) {
      const x = p.x * W;
      const y = p.y * H;
      const grad = d.createRadialGradient(x, y, r * 0.35, x, y, r);
      grad.addColorStop(0, 'rgba(0,0,0,1)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      d.fillStyle = grad;
      d.beginPath();
      d.arc(x, y, r, 0, Math.PI * 2);
      d.fill();
    }
    this.g.globalAlpha = 0.93;
    this.g.drawImage(this.dust, 0, 0);
    this.g.globalAlpha = 1;
  }

  /** jagged outline of safe spot i, grown by `k` */
  spotPath(c, spot, i, k = 1) {
    const r = (this.fx.radius ?? 0.11) * W * 0.8 * k;
    for (let a = 0; a < 11; a++) { // the caller begins the path (also used on a Path2D)
      const rr = r * (0.82 + rnd(i * 31 + a) * 0.3);
      const x = spot.x * W + Math.cos((a / 11) * Math.PI * 2) * rr;
      const y = spot.y * H + Math.sin((a / 11) * Math.PI * 2) * rr * 0.85;
      if (a) c.lineTo(x, y);
      else c.moveTo(x, y);
    }
    c.closePath();
  }

  drawCollapse(walkers) {
    const g = this.g;
    const spots = this.fx.spots || [];
    const q = Math.min(1, Math.max(0, (Date.now() - this.fx.at) / COLLAPSE_MS));
    const shake = q < 1 ? (1 - q) * 9 : 0;
    g.save();
    g.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    // the hole: ground falls away everywhere except the safe spots
    const p = this.pit.getContext('2d');
    p.globalCompositeOperation = 'source-over';
    p.clearRect(0, 0, W, H);
    p.fillStyle = `rgba(3,2,1,${Math.min(1, q * q * 1.15)})`;
    p.fillRect(-20, -20, W + 40, H + 40);
    p.globalCompositeOperation = 'destination-out';
    p.fillStyle = '#000';
    spots.forEach((s, i) => {
      p.beginPath();
      this.spotPath(p, s, i);
      p.fill();
    });
    g.drawImage(this.pit, 0, 0);
    // cracks race outwards from the middle
    g.strokeStyle = `rgba(232,122,42,${0.9 - q * 0.45})`;
    g.lineWidth = 2.5;
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2 + rnd(i) * 0.3;
      let x = W / 2;
      let y = H / 2;
      g.beginPath();
      g.moveTo(x, y);
      for (let j = 1; j <= 8 * Math.min(1, q * 1.7); j++) {
        x += Math.cos(ang) * 70 + (rnd(i * 9 + j) - 0.5) * 55;
        y += Math.sin(ang) * 45 + (rnd(i * 7 + j) - 0.5) * 40;
        g.lineTo(x, y);
      }
      // cracks never cross the ground the performer stands on
      g.save();
      const keep = new Path2D();
      keep.rect(-20, -20, W + 40, H + 40);
      spots.forEach((s, k) => {
        const path = new Path2D();
        this.spotPath(path, s, k);
        keep.addPath(path);
      });
      g.clip(keep, 'evenodd');
      g.stroke();
      g.restore();
    }
    spots.forEach((s, i) => {
      const on = walkers.some((w) => Math.hypot((w.x - s.x) * W, (w.y - s.y) * H) < (this.fx.radius ?? 0.11) * W * 0.75);
      g.beginPath();
      this.spotPath(g, s, i);
      g.lineWidth = on ? 6 : 3;
      g.strokeStyle = on ? '#7fe3a0' : `rgba(214,152,80,${0.4 + q * 0.5})`;
      g.stroke();
    });
    g.restore();
  }
}
