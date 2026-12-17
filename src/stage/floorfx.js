/**
 * Interactive floor effects, drawn on a 2D layer over the floor output only.
 *   state.floorFx  { mode: 'off'|'dust'|'collapse', radius, refill, spots: [{x,y}], at, nonce }  (operator, manual)
 *   walkers        [{x,y}] in floor coordinates 0..1, from camera 2 or the operator's mouse
 * Both play on the scene that is on the floor right now: dust drifts over it, and the collapse
 * breaks that very picture into falling slabs (copied from the WebGL canvas underneath).
 * The effects never start by themselves; walkers only shape the dust and light up safe spots.
 */
const W = 960;
const H = 540;
const STALE_MS = 700;
const COLLAPSE_MS = 2500;
const COLS = 9;
const ROWS = 6;
const GRAINS = 7000; // loose dust that flees from feet
const GRAIN_COLOURS = ['#e8d3a8', '#b3946a', '#5c4830'];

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
  g.fillStyle = 'rgba(141,115,82,0.3)'; // thin enough that the scene still shows through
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

/** the floor cut into jagged slabs that share their corners, so they tile exactly until they fall */
function makeSlabs() {
  const corner = (i, j) => [
    (i + (i && i < COLS ? rnd(i * 13 + j * 57) - 0.5 : 0) * 0.6) * (W / COLS),
    (j + (j && j < ROWS ? rnd(i * 71 + j * 19) - 0.5 : 0) * 0.6) * (H / ROWS),
  ];
  const slabs = [];
  for (let i = 0; i < COLS; i++) {
    for (let j = 0; j < ROWS; j++) {
      const pts = [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)];
      const cx = pts.reduce((a, q) => a + q[0], 0) / 4;
      const cy = pts.reduce((a, q) => a + q[1], 0) / 4;
      // the middle gives way first, the edges last
      const delay = Math.min(0.55, Math.hypot(cx / W - 0.5, cy / H - 0.5) * 0.6 + rnd(i * 7 + j) * 0.15);
      slabs.push({ pts, cx, cy, delay, spin: (rnd(i * 3 + j * 11) - 0.5) * 1.2 });
    }
  }
  return slabs;
}

/** grains as flat arrays: home (hx, hy), position, velocity */
function makeGrains() {
  const g = { hx: new Float32Array(GRAINS), hy: new Float32Array(GRAINS), x: new Float32Array(GRAINS), y: new Float32Array(GRAINS), vx: new Float32Array(GRAINS), vy: new Float32Array(GRAINS), size: new Float32Array(GRAINS) };
  for (let i = 0; i < GRAINS; i++) {
    g.hx[i] = g.x[i] = rnd(i + 0.31) * W;
    g.hy[i] = g.y[i] = rnd(i + 0.77) * H;
    g.size[i] = 1.4 + rnd(i + 0.13) ** 3 * 4;
  }
  return g;
}

export class FloorFx {
  constructor(under) {
    this.src = under; // the scene itself
    this.canvas = layer();
    Object.assign(this.canvas.style, { position: 'fixed', left: 0, top: 0, width: '100%', height: '100%', pointerEvents: 'none' });
    under.after(this.canvas);
    this.g = this.canvas.getContext('2d');
    this.tex = dustTexture();
    this.dust = layer();
    this.holes = layer(); // where feet have cleared the dust
    this.pit = layer();
    this.grains = makeGrains();
    this.slabs = makeSlabs();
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
      this.holes.getContext('2d').clearRect(0, 0, W, H);
      const p = this.grains;
      p.x.set(p.hx);
      p.y.set(p.hy);
      p.vx.fill(0);
      p.vy.fill(0);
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
    const h = this.holes.getContext('2d');
    const { radius = 0.11, refill = 4 } = this.fx;
    if (refill > 0) {
      this.refillAcc += dt / refill;
      if (this.refillAcc >= 0.02) {
        h.globalCompositeOperation = 'destination-out'; // the dust closes again
        h.fillStyle = `rgba(0,0,0,${Math.min(1, this.refillAcc)})`;
        h.fillRect(0, 0, W, H);
        this.refillAcc = 0;
      }
    }
    h.globalCompositeOperation = 'source-over';
    const r = radius * W;
    for (const p of walkers) {
      const x = p.x * W;
      const y = p.y * H;
      const grad = h.createRadialGradient(x, y, r * 0.35, x, y, r);
      grad.addColorStop(0, 'rgba(0,0,0,1)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      h.fillStyle = grad;
      h.beginPath();
      h.arc(x, y, r, 0, Math.PI * 2);
      h.fill();
    }
    // a fresh sheet every frame, so it never piles up into a solid cover over the scene
    const d = this.dust.getContext('2d');
    d.globalCompositeOperation = 'source-over';
    d.clearRect(0, 0, W, H);
    d.drawImage(this.tex, 0, 0);
    d.globalCompositeOperation = 'destination-out';
    d.drawImage(this.holes, 0, 0);
    this.g.globalAlpha = 0.7;
    this.g.drawImage(this.dust, 0, 0);
    this.g.globalAlpha = 1;
    this.drawGrains(dt, walkers, r, refill);
  }

  /** every grain is blown away from the feet, tumbles, and drifts back home over `refill` seconds (0 = stays) */
  drawGrains(dt, walkers, r, refill) {
    const p = this.grains;
    const reach = r * 1.15;
    const feet = walkers.map((w) => ({ x: w.x * W, y: w.y * H }));
    const spring = refill > 0 ? 9 / (refill * refill + 1) : 0;
    const drag = Math.exp(-3.2 * dt);
    for (let i = 0; i < GRAINS; i++) {
      let ax = (p.hx[i] - p.x[i]) * spring;
      let ay = (p.hy[i] - p.y[i]) * spring;
      for (const f of feet) {
        const dx = p.x[i] - f.x;
        const dy = p.y[i] - f.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= reach * reach) continue;
        const d = Math.sqrt(d2) || 1;
        const push = (1 - d / reach) * 4200;
        const swirl = (rnd(i) - 0.5) * 1.1; // not a perfect ring: each grain veers its own way
        ax += ((dx - dy * swirl) / d) * push;
        ay += ((dy + dx * swirl) / d) * push;
      }
      p.vx[i] = (p.vx[i] + ax * dt) * drag;
      p.vy[i] = (p.vy[i] + ay * dt) * drag;
      p.x[i] += p.vx[i] * dt;
      p.y[i] += p.vy[i] * dt;
    }
    const g = this.g;
    g.lineCap = 'round';
    GRAIN_COLOURS.forEach((colour, c) => {
      g.strokeStyle = colour;
      // two thicknesses per colour, so grains batch into few strokes
      for (const big of [false, true]) {
        g.lineWidth = big ? 4 : 2;
        g.beginPath();
        for (let i = c; i < GRAINS; i += GRAIN_COLOURS.length) {
          if (p.size[i] > 2.6 !== big) continue;
          const x = p.x[i];
          const y = p.y[i];
          g.moveTo(x, y);
          g.lineTo(x - p.vx[i] * 0.035 + 0.1, y - p.vy[i] * 0.035); // a short streak while it flies
        }
        g.stroke();
      }
    });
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

  /** pieces of the live floor picture breaking off and dropping into the pit */
  drawSlabs(p, q) {
    const sw = this.src.width / W;
    const sh = this.src.height / H;
    for (const s of this.slabs) {
      const t = Math.min(1, Math.max(0, (q - s.delay) / 0.45));
      if (t >= 1) continue;
      const fall = t * t;
      const xs = s.pts.map((v) => v[0]);
      const ys = s.pts.map((v) => v[1]);
      const x0 = Math.min(...xs);
      const y0 = Math.min(...ys);
      const w = Math.max(...xs) - x0;
      const h = Math.max(...ys) - y0;
      p.save();
      p.translate(s.cx + (W / 2 - s.cx) * fall * 0.3, s.cy + (H / 2 - s.cy) * fall * 0.3);
      p.rotate(s.spin * fall);
      p.scale(1 - fall * 0.75, 1 - fall * 0.75);
      p.translate(-s.cx, -s.cy);
      p.globalAlpha = 1 - fall;
      p.beginPath();
      s.pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
      p.closePath();
      p.clip();
      p.drawImage(this.src, x0 * sw, y0 * sh, w * sw, h * sh, x0, y0, w, h);
      p.restore();
    }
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
    p.fillStyle = '#030201';
    p.fillRect(0, 0, W, H);
    // far below: the same ground, small and dim
    p.globalAlpha = 0.4;
    p.drawImage(this.src, W * 0.2, H * 0.2, W * 0.6, H * 0.6);
    p.globalAlpha = 1;
    this.drawSlabs(p, q);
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
