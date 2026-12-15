import { mergeGemState, GEM_SPOTS, GEM_FLOOR, HOVER_MODELS } from '../shared/gems.js';

/**
 * Interactive gems on the stage (round 8): glowing amber / violet crystals the performer can grab
 * with the torch hand, carry and throw. Physics runs here, locally, from the hand stream the stage
 * already receives (engine.hands); settings come from state.gems. Drawn on a 2D canvas over the
 * WebGL output (dimmer / blackout applied), and each gem also feeds a light into the post shader.
 *
 * Units: positions in stage coords (x, y 0..1, origin top-left); physics in "screen heights"
 * (X = x * aspect, Y = y) so it is isotropic.
 */
const G = 2.4; // gravity, screen heights / s²
const BOUNCE = 0.42; // restitution at the edges and the floor
const FLOOR_FRICTION = 4; // 1/s, horizontal damping while sliding on the floor
const AIR_DRAG = 0.35; // 1/s
const MAX_THROW = 3.2; // screen heights / s
const REST_SPEED = 0.05; // below this on the floor -> at rest
const GEM_R = 0.035; // gem radius at size 1 (screen heights)
const FIST_CLOSED = 0.35; // open < this = closed hand
const FIST_OPEN = 0.55; // open > this = open again (hysteresis)
const FIST_TIME = 0.08; // s a hand must stay closed / open before it counts (~3 frames at 30 Hz)
const HOVER_TIME = 0.6; // s still over a gem -> grab (hover mode); still again while carrying -> release
const HOVER_STILL = 0.25; // screen heights / s: "still"
const HOVER_FLING = 2.0; // screen heights / s: moving this fast while carrying -> throw
const MAX_LIGHTS = 3;

const COLORS = [
  { core: '#fff2c4', mid: '#ffb347', edge: '#a8521a', glow: [255, 168, 64] }, // amber
  { core: '#f3e6ff', mid: '#b48cff', edge: '#4d2a8f', glow: [178, 124, 255] }, // violet
];

export class Gems {
  constructor(engine, { onGrab } = {}) {
    this.engine = engine;
    this.onGrab = onGrab;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'gems-layer';
    document.body.insertBefore(this.canvas, document.getElementById('captions'));
    this.ctx = this.canvas.getContext('2d');
    this.cfg = mergeGemState(null);
    this.scene = -1;
    this.list = []; // { x, y, vx, vy, held, rest, phase, hue, scale, glow, alpha, rot, vr, born }
    this.sparks = [];
    this.hands = [0, 1].map(() => ({ closedT: 0, openT: 0, hold: -1, cool: -1, hoverT: 0, hoverGem: -1, stillT: 0, path: 0, hist: [], vx: 0, vy: 0, speed: 0 }));
    this.vis = 0; // fade of the whole layer (scene has gems on / off)
    this.lastReset = null;
    this.lastDrop = null;
    this.stats = { grabs: 0, throws: 0, bounces: 0, landings: 0 };
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    this.W = Math.max(2, Math.round(window.innerWidth * dpr));
    this.H = Math.max(2, Math.round(window.innerHeight * dpr));
    this.canvas.width = this.W;
    this.canvas.height = this.H;
  }

  get enabled() {
    return this.scene >= 0 && !!this.cfg.scenes[this.scene];
  }

  /** settings + scene from the show state */
  setState(state, initial) {
    const prevCount = this.cfg.count;
    const prevOn = this.enabled;
    const prevScene = this.scene;
    this.cfg = mergeGemState(state.gems);
    this.scene = state.scene;
    const g = this.cfg;
    if (this.lastReset === null) this.lastReset = g.reset;
    if (this.lastDrop === null) this.lastDrop = g.drop?.t || 0;
    if (this.scene !== prevScene || (this.enabled && !prevOn)) this.spawn();
    else if (g.reset !== this.lastReset) this.spawn();
    else if (g.count !== prevCount) this.fitCount();
    this.lastReset = g.reset;
    if (g.drop && g.drop.t !== this.lastDrop) {
      this.lastDrop = g.drop.t;
      if (!initial && this.enabled) this.dropAt(g.drop.x, g.drop.y);
    }
  }

  newGem(x, y, i) {
    return { x, y, vx: 0, vy: 0, held: -1, rest: false, phase: Math.random() * 6.28, hue: i % 2, scale: 1, glow: 1, alpha: 0, rot: 0, vr: 0 };
  }

  /** a gem resting at its home spot (fades in, idle bob) */
  homeGem(p, i) {
    const g = this.newGem(p[0], p[1], i);
    g.rest = true;
    return g;
  }

  spawn() {
    for (const h of this.hands) (h.hold = -1), (h.cool = -1), (h.hoverGem = -1);
    this.list = [];
    if (!this.enabled) return;
    const spots = GEM_SPOTS[this.scene] || [];
    const n = this.cfg.count;
    for (let i = 0; i < n; i++) {
      this.list.push(this.homeGem(spots[i] || [0.18 + (0.64 * i) / Math.max(1, n - 1), 0.84], i));
    }
  }

  fitCount() {
    const n = this.cfg.count;
    while (this.list.length > n) {
      const i = this.list.findIndex((g) => g.held < 0);
      this.removeGem(i < 0 ? this.list.length - 1 : i);
    }
    const spots = GEM_SPOTS[this.scene] || [];
    while (this.list.length < n) {
      const i = this.list.length;
      this.list.push(this.homeGem(spots[i] || [0.18 + (0.64 * i) / Math.max(1, n - 1), 0.84], i));
    }
  }

  removeGem(i) {
    this.list.splice(i, 1);
    for (const h of this.hands) {
      if (h.hold === i) h.hold = -1;
      else if (h.hold > i) h.hold--;
      h.cool = -1;
      h.hoverGem = -1;
    }
  }

  dropAt(x, y) {
    if (this.list.length >= this.cfg.count) {
      const i = this.list.findIndex((g) => g.held < 0);
      if (i >= 0) this.removeGem(i);
    }
    const g = this.newGem(x, y, this.list.length);
    this.list.push(g);
    this.burst(g, 14);
  }

  /** grab mode for this frame: 'press' (mouse), 'fist' or 'hover' */
  mode() {
    const meta = this.engine.handsMeta || {};
    if (meta.src === 'mouse') return 'press';
    if (this.cfg.mode === 'fist' || this.cfg.mode === 'hover') return this.cfg.mode;
    return HOVER_MODELS.includes(meta.model) ? 'hover' : 'fist';
  }

  update(dt, now) {
    const e = this.engine;
    const target = this.enabled ? 1 : 0;
    this.vis += (target - this.vis) * (1 - Math.exp(-dt * (target ? 2.5 : 4)));
    if (this.vis < 0.002 && !target) {
      this.list = [];
      this.sparks = [];
      return;
    }
    const asp = e.aspect || 16 / 9;
    const size = this.cfg.size;
    const R = GEM_R * size;
    const mode = this.mode();
    const floorY = GEM_FLOOR - R * 0.4;

    // ---- hands: presence, velocity, open / closed
    e.hands.forEach((slot, hi) => {
      const H = this.hands[hi];
      const present = slot.ts > 0.25 && slot.s > 0.15;
      if (!present) {
        if (H.hold >= 0) (this.why = 'hand lost'), this.release(hi, true);
        H.hist = [];
        H.closedT = H.openT = H.hoverT = H.stillT = H.path = 0;
        H.hoverGem = -1;
        return;
      }
      H.hist.push({ t: now, X: slot.tx * asp, Y: slot.ty });
      while (H.hist.length > 2 && now - H.hist[0].t > 120) H.hist.shift();
      const a = H.hist[0];
      const b = H.hist[H.hist.length - 1];
      const span = (b.t - a.t) / 1000;
      if (span > 0.02) {
        H.vx = (b.X - a.X) / span;
        H.vy = (b.Y - a.Y) / span;
      }
      H.speed = Math.hypot(H.vx, H.vy);
      const open = slot.open ?? 1;
      if (open < FIST_CLOSED) (H.closedT += dt), (H.openT = 0);
      else if (open > FIST_OPEN) (H.openT += dt), (H.closedT = 0);
      const hx = slot.x;
      const hy = slot.y;

      if (H.hold >= 0) {
        const g = this.list[H.hold];
        if (!g) {
          H.hold = -1;
          return;
        }
        H.path += H.speed * dt;
        let release = false;
        let throwIt = true;
        if (mode === 'fist') release = H.openT >= FIST_TIME;
        else if (mode === 'hover') {
          if (H.speed > HOVER_FLING) release = true; // fling = throw
          else if (H.speed < HOVER_STILL && H.path > 0.1) {
            H.stillT += dt;
            if (H.stillT >= HOVER_TIME) (release = true), (throwIt = false); // put down where it is
          } else H.stillT = 0;
        }
        if (release) (this.why = `${mode} ${throwIt ? 'throw' : 'put down'}`), this.release(hi, throwIt);
        return;
      }

      // nearest free gem under the hand
      let best = -1;
      let bd = Infinity;
      this.list.forEach((g, i) => {
        if (g.held >= 0) return;
        const d = Math.hypot((g.x - hx) * asp, g.y - hy);
        if (d < bd) (bd = d), (best = i);
      });
      const reach = R * 1.6 + 0.03;
      // hysteresis: keep the gem we are already hovering while still over it (no flip between neighbours)
      const hg = this.list[H.hoverGem];
      if (hg && hg.held < 0 && Math.hypot((hg.x - hx) * asp, hg.y - hy) < reach) best = H.hoverGem;
      const over = best >= 0 && (best === H.hoverGem || bd < reach);
      if (mode === 'press' || mode === 'fist') {
        if (over && (mode === 'press' || H.closedT >= FIST_TIME)) this.grab(hi, best);
      } else {
        // a gem just put down is not picked up again until the hand has left it
        if (H.cool >= 0 && !(over && best === H.cool)) H.cool = -1;
        if (over && best === H.cool) {
          H.hoverT = 0;
        } else if (over && H.speed < HOVER_STILL && (H.hoverGem === best || H.hoverGem < 0)) {
          H.hoverGem = best;
          H.hoverT += dt;
          if (H.hoverT >= HOVER_TIME) this.grab(hi, best);
        } else {
          H.hoverGem = over ? best : -1;
          H.hoverT = 0;
        }
      }
    });

    // ---- gems: carried ones follow the hand, free ones fall / bounce / settle
    const k = 1 - Math.exp(-dt * 20);
    for (const g of this.list) {
      g.alpha = Math.min(1, g.alpha + dt * 1.4);
      g.phase += dt;
      if (g.held >= 0) {
        const slot = e.hands[g.held];
        g.x += (slot.x - g.x) * k;
        g.y += (slot.y - g.y) * k;
        g.scale += (1.18 - g.scale) * (1 - Math.exp(-dt * 10));
        g.glow += (1.7 - g.glow) * (1 - Math.exp(-dt * 8));
        g.rot += Math.sin(g.phase * 2) * dt * 0.4;
        if (Math.random() < dt * 14) this.spark(g, 1);
        continue;
      }
      g.scale += (1 - g.scale) * (1 - Math.exp(-dt * 6));
      g.glow += (1 - g.glow) * (1 - Math.exp(-dt * 3));
      if (g.rest) continue;
      let X = g.x * asp;
      let Y = g.y;
      g.vy += G * dt;
      const drag = Math.exp(-dt * AIR_DRAG);
      g.vx *= drag;
      g.vy *= drag;
      X += g.vx * dt;
      Y += g.vy * dt;
      g.rot += g.vr * dt;
      g.vr *= Math.exp(-dt * 1.5);
      // edges
      if (X < R) (X = R), (g.vx = Math.abs(g.vx) * BOUNCE), this.bounced(g);
      if (X > asp - R) (X = asp - R), (g.vx = -Math.abs(g.vx) * BOUNCE), this.bounced(g);
      if (Y < R) (Y = R), (g.vy = Math.abs(g.vy) * BOUNCE), this.bounced(g);
      if (Y >= floorY) {
        Y = floorY;
        if (g.vy > 0.35) {
          g.vy = -g.vy * BOUNCE;
          this.bounced(g);
        } else g.vy = 0;
        g.vx *= Math.exp(-dt * FLOOR_FRICTION);
        g.vr *= Math.exp(-dt * 6);
        if (Math.abs(g.vy) < REST_SPEED && Math.abs(g.vx) < REST_SPEED) {
          g.vx = g.vy = 0;
          if (!g.rest) {
            g.rest = true;
            this.stats.landings++;
            this.burst(g, 6);
          }
        }
      }
      g.x = X / asp;
      g.y = Y;
    }

    // ---- sparkles
    for (const p of this.sparks) {
      p.life += dt;
      p.vy += 0.25 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    this.sparks = this.sparks.filter((p) => p.life < p.max);
  }

  grab(hi, gi) {
    const g = this.list[gi];
    const H = this.hands[hi];
    g.held = hi;
    g.rest = false;
    H.hold = gi;
    H.path = 0;
    H.stillT = 0;
    H.hoverT = 0;
    this.stats.grabs++;
    this.burst(g, 22);
    this.onGrab?.();
  }

  release(hi, throwIt) {
    const H = this.hands[hi];
    const g = this.list[H.hold];
    H.cool = H.hold;
    H.hold = -1;
    H.hoverT = 0;
    H.hoverGem = -1;
    if (!g) return;
    g.held = -1;
    g.rest = false;
    const asp = this.engine.aspect || 16 / 9;
    let vx = throwIt ? H.vx * 0.9 : 0;
    let vy = throwIt ? H.vy * 0.9 : 0;
    const sp = Math.hypot(vx, vy);
    if (sp > MAX_THROW) (vx *= MAX_THROW / sp), (vy *= MAX_THROW / sp);
    g.vx = vx; // X units (already aspect-scaled)
    g.vy = vy;
    g.vr = vx * 2.5;
    if (sp > 0.4) this.stats.throws++;
    this.stats.lastRelease = `${this.why || '?'} @${Math.round(performance.now())} v=${sp.toFixed(2)}`;
    this.burst(g, 8);
    void asp;
  }

  bounced(g) {
    this.stats.bounces++;
    if (Math.hypot(g.vx, g.vy) > 0.3) this.burst(g, 4);
  }

  spark(g, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 0.03 + Math.random() * 0.12;
      this.sparks.push({ x: g.x + Math.cos(a) * 0.01, y: g.y + Math.sin(a) * 0.015, vx: Math.cos(a) * v * 0.6, vy: Math.sin(a) * v - 0.05, life: 0, max: 0.5 + Math.random() * 0.7, hue: g.hue, size: 0.5 + Math.random() });
    }
  }

  burst(g, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 0.12 + Math.random() * 0.35;
      this.sparks.push({ x: g.x, y: g.y, vx: Math.cos(a) * v * 0.6, vy: Math.sin(a) * v - 0.08, life: 0, max: 0.4 + Math.random() * 0.6, hue: g.hue, size: 0.7 + Math.random() * 1.2 });
    }
    if (this.sparks.length > 260) this.sparks.splice(0, this.sparks.length - 260);
  }

  /** light pools for the post shader: up to MAX_LIGHTS, carried gems first. [{x, y, r, s}] */
  lights() {
    const out = [];
    if (this.vis < 0.01) return out;
    const glow = this.cfg.glow;
    const size = this.cfg.size;
    const sorted = [...this.list].sort((a, b) => (b.held >= 0) - (a.held >= 0) || b.glow - a.glow);
    for (const g of sorted.slice(0, MAX_LIGHTS)) {
      const held = g.held >= 0;
      out.push({ x: g.x, y: g.y, r: (held ? 0.13 : 0.07) * Math.sqrt(size), s: this.vis * g.alpha * Math.min(1.5, glow) * (held ? 1 : 0.45) * (0.9 + 0.1 * Math.sin(g.phase * 2.2)), hue: g.hue });
    }
    return out;
  }

  draw() {
    const c = this.ctx;
    c.clearRect(0, 0, this.W, this.H);
    if (this.vis < 0.01 || (!this.list.length && !this.sparks.length)) return;
    const e = this.engine;
    const fx = e.fx;
    const master = this.vis * fx.get('dimmer') * (1 - fx.get('black'));
    if (master < 0.005) return;
    const W = this.W;
    const H = this.H;
    const glow = this.cfg.glow;
    const size = this.cfg.size;
    c.save();
    c.globalCompositeOperation = 'lighter';
    // glow halos
    for (const g of this.list) {
      const col = COLORS[g.hue].glow;
      const bob = g.held < 0 && g.rest ? Math.sin(g.phase * 1.9) * 0.004 : 0;
      const px = g.x * W;
      const py = (g.y + bob) * H;
      const R = GEM_R * size * g.scale * H;
      const pulse = 0.85 + 0.15 * Math.sin(g.phase * 2.2);
      const gr = R * (2.6 + 1.6 * glow) * (g.held >= 0 ? 1.4 : 1);
      const grad = c.createRadialGradient(px, py, R * 0.2, px, py, gr);
      const a = Math.min(1, 0.32 * glow * g.glow * pulse) * g.alpha * master;
      grad.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${a})`);
      grad.addColorStop(0.35, `rgba(${col[0]},${col[1]},${col[2]},${a * 0.35})`);
      grad.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
      c.fillStyle = grad;
      c.fillRect(px - gr, py - gr, gr * 2, gr * 2);
    }
    c.restore();
    // crystals
    for (const g of this.list) {
      const bob = g.held < 0 && g.rest ? Math.sin(g.phase * 1.9) * 0.004 : 0;
      this.drawCrystal(g.x * W, (g.y + bob) * H, GEM_R * size * g.scale * H, g, master);
    }
    // sparkles
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (const p of this.sparks) {
      const k = 1 - p.life / p.max;
      const col = COLORS[p.hue].glow;
      const s = (0.004 + 0.006 * p.size) * H * k;
      const x = p.x * W;
      const y = p.y * H;
      c.fillStyle = `rgba(${Math.min(255, col[0] + 60)},${Math.min(255, col[1] + 60)},${Math.min(255, col[2] + 40)},${0.9 * k * master})`;
      c.beginPath();
      c.moveTo(x, y - s);
      c.lineTo(x + s * 0.22, y - s * 0.22);
      c.lineTo(x + s, y);
      c.lineTo(x + s * 0.22, y + s * 0.22);
      c.lineTo(x, y + s);
      c.lineTo(x - s * 0.22, y + s * 0.22);
      c.lineTo(x - s, y);
      c.lineTo(x - s * 0.22, y - s * 0.22);
      c.closePath();
      c.fill();
    }
    c.restore();
  }

  drawCrystal(px, py, R, g, master) {
    const c = this.ctx;
    const col = COLORS[g.hue];
    const pts = [
      [0, -1.45],
      [0.62, -0.6],
      [0.8, 0.12],
      [0.38, 0.95],
      [-0.38, 0.95],
      [-0.8, 0.12],
      [-0.62, -0.6],
    ];
    c.save();
    c.translate(px, py);
    c.rotate(g.rot + Math.sin(g.phase * 0.9) * 0.05);
    c.globalAlpha = g.alpha * master;
    const grad = c.createLinearGradient(-R, -R * 1.4, R, R);
    grad.addColorStop(0, col.core);
    grad.addColorStop(0.45, col.mid);
    grad.addColorStop(1, col.edge);
    c.fillStyle = grad;
    c.beginPath();
    pts.forEach(([x, y], i) => (i ? c.lineTo(x * R, y * R) : c.moveTo(x * R, y * R)));
    c.closePath();
    c.fill();
    // facets
    c.strokeStyle = 'rgba(255,255,255,0.35)';
    c.lineWidth = Math.max(1, R * 0.05);
    c.beginPath();
    for (const [x, y] of pts) {
      c.moveTo(0, -0.2 * R);
      c.lineTo(x * R, y * R);
    }
    c.stroke();
    // highlight
    c.fillStyle = `rgba(255,255,255,${0.45 * g.glow * 0.6})`;
    c.beginPath();
    c.moveTo(0, -1.45 * R);
    c.lineTo(-0.62 * R, -0.6 * R);
    c.lineTo(-0.2 * R, -0.25 * R);
    c.closePath();
    c.fill();
    c.restore();
  }

  snapshot() {
    return {
      enabled: this.enabled,
      vis: +this.vis.toFixed(2),
      mode: this.mode(),
      gems: this.list.map((g) => ({ x: +g.x.toFixed(3), y: +g.y.toFixed(3), held: g.held, rest: g.rest, vx: +g.vx.toFixed(2), vy: +g.vy.toFixed(2) })),
      hands: this.hands.map((h) => ({ hold: h.hold, hoverT: +h.hoverT.toFixed(2), speed: +h.speed.toFixed(2) })),
      stats: { ...this.stats },
    };
  }
}
