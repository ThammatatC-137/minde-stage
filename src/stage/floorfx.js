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

/** 16 shadow arms: anchored round the border of the floor, a third of them clustered at the chair (spot 0) */
const ARMS = 16;
function makeArms() {
  const arms = [];
  for (let i = 0; i < ARMS; i++) {
    const a = (i / ARMS) * Math.PI * 2 + rnd(i) * 0.3;
    arms.push({ a, ext: 0.05, grab: 0, ph: rnd(i + 40) * 6.28, len: 0.34 + rnd(i + 9) * 0.16, chair: i % 3 === 0 });
  }
  return arms;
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
    this.trailCv = layer(); // blood left behind by walkers; fades out over `refill` seconds
    this.trailState = [];
    this.bloodAtlas = { ready: false, meta: [], img: new Image() };
    fetch(new URL('./scenes/fx/blood_sprites.json?v=4', location.href)).then((r) => r.json()).then((m) => {
      this.bloodAtlas.meta = m;
      this.bloodAtlas.img.onload = () => (this.bloodAtlas.ready = true);
      this.bloodAtlas.img.src = new URL('./scenes/fx/blood_sprites.png?v=4', location.href).href;
    }).catch(() => {});
    this.trailFade = 0;
    this.arms = makeArms();
    this.track = []; // per walker: last position, speed, how long still
    this.rings = [];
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
      else if (fx.mode === 'hands') this.drawHands(dt, walkers, now);
      else if (fx.mode === 'trail') this.drawTrail(dt, walkers, now);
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

  /**
   * "Blood trail" (symbolic, themed to the set): splashes of blood are left where someone walks. The splashes are cut from
   * the floor picture itself (public/scenes/fx/blood_sprites.png), so they look exactly like the stains already on the floor.
   * They land one per stride, alternating left and right of the path, a bigger pool where the person stops, and fade after
   * a while so the plain floor comes back. Only a picture on the floor: no figures, nothing is drawn on the people.
   */
  drawTrail(dt, walkers, now) {
    const t = this.trailCv.getContext('2d');
    const g = this.g;
    const life = Math.max(2, (this.fx.refill || 4) * 4);
    this.trailFade += dt / life;
    if (this.trailFade >= 0.02) { // fade in small steps so 8-bit alpha never sticks
      t.globalCompositeOperation = 'destination-out';
      t.fillStyle = `rgba(0,0,0,${Math.min(1, this.trailFade * 1.0)})`;
      t.fillRect(0, 0, W, H);
      this.trailFade = 0;
    }
    t.globalCompositeOperation = 'source-over';
    const atlas = this.bloodAtlas;
    if (atlas?.ready) {
      const unit = (this.fx.radius ?? 0.11) * W; // the "size around a person" slider scales the splashes
      const stamp = (x, y, size, rot, stretch = 1, alpha = 0.95) => {
        const m = atlas.meta[(Math.random() * atlas.meta.length) | 0];
        const sc = size / Math.max(m.w, m.h);
        t.save();
        t.translate(x, y);
        t.rotate(rot);
        t.scale(sc * stretch, sc);
        t.globalAlpha = alpha;
        t.drawImage(atlas.img, m.x, m.y, m.w, m.h, -m.w / 2, -m.h / 2, m.w, m.h);
        t.restore();
      };
      // blood that RUNS: a thick bead creeps downhill (+y, a little sideways), stick-slip, thinning as it goes,
      // ending in a round bead. Unlike a stain, it keeps moving after the footstep lands.
      const rivs = (this.rivulets ||= []);
      const run = (x, y, power = 1) => {
        const n = 1 + (Math.random() < 0.5 ? 1 : 0);
        for (let k = 0; k < n; k++) rivs.push({ x: x + (Math.random() - 0.5) * unit * 0.5, y, vx: (Math.random() - 0.5) * 6, v: 0, w: unit * (0.05 + Math.random() * 0.05) * power, left: unit * (0.5 + Math.random() * 1.1) * power, wait: Math.random() * 0.5, pause: 0 });
      };
      this.runBlood = run;
      for (let k = rivs.length - 1; k >= 0; k--) {
        const r = rivs[k];
        if (r.wait > 0) { r.wait -= dt; continue; }
        if (r.pause > 0) { r.pause -= dt; if (r.pause > 0) continue; }
        r.v = Math.min(unit * 1.6, r.v + unit * 3.2 * dt); // gravity pulls, surface drag holds it back
        if (Math.random() < dt * 1.2) { r.v *= 0.15; r.pause = 0.15 + Math.random() * 0.45; } // sticks on a crack, then slips
        const step = r.v * dt;
        const nx = r.x + r.vx * dt * 0.5 + Math.sin(r.y * 0.07) * 0.25;
        const ny = r.y + step;
        t.globalAlpha = 0.96;
        t.strokeStyle = 'rgb(58,6,8)';
        t.fillStyle = 'rgb(58,6,8)';
        t.lineCap = 'round';
        t.lineWidth = Math.max(1.2, r.w);
        t.beginPath();
        t.moveTo(r.x, r.y);
        t.lineTo(nx, ny);
        t.stroke();
        r.x = nx;
        r.y = ny;
        r.left -= step;
        r.w *= 1 - dt * 0.35; // thins as it runs
        if (r.left <= 0 || ny > H + 5) {
          t.beginPath();
          t.arc(r.x, r.y, Math.max(1.6, r.w * 1.25), 0, 6.3); // the round bead where it stops
          t.fill();
          rivs.splice(k, 1);
        }
      }
      t.globalAlpha = 1;
      if (rivs.length > 160) rivs.splice(0, rivs.length - 160);
      walkers.forEach((w, i) => {
        const x = w.x * W;
        const y = w.y * H;
        const st = (this.trailState[i] ||= { x, y, acc: 0, side: 1, still: 0, at: now });
        if (now - st.at > 700) Object.assign(st, { x, y, acc: 0, still: 0 }); // reappeared: no streak across the floor
        st.at = now;
        const dx = x - st.x;
        const dy = y - st.y;
        const dist = Math.hypot(dx, dy);
        st.x = x;
        st.y = y;
        if (dist > 0.2) {
          st.still = 0;
          st.acc += dist;
          const stride = unit * 0.7; // one splash per step, not a continuous smear
          const dir = Math.atan2(dy, dx);
          while (st.acc >= stride) {
            st.acc -= stride;
            st.side *= -1;
            const off = unit * 0.28 * st.side;
            const speed = Math.min(1, dist / dt / (W * 0.5));
            stamp(x - Math.cos(dir) * st.acc - Math.sin(dir) * off, y - Math.sin(dir) * st.acc + Math.cos(dir) * off, unit * (0.75 + Math.random() * 0.5), dir + (Math.random() - 0.5) * 0.8, 1 + speed * 0.6, 0.97);
            if (Math.random() < 0.55) this.runBlood(x - Math.cos(dir) * st.acc - Math.sin(dir) * off, y - Math.sin(dir) * st.acc + Math.cos(dir) * off + unit * 0.15, 1);
            if (Math.random() < 0.22) stamp(x + (Math.random() - 0.5) * unit * 1.6, y + (Math.random() - 0.5) * unit * 1.6, unit * (0.12 + Math.random() * 0.14), Math.random() * 6.3, 1, 0.85); // flicked droplets
          }
        } else {
          // standing still: a pool spreads slowly under them, with one drip
          st.still += dt;
          if (st.still > 0.9) {
            st.still = 0.3;
            stamp(x + (Math.random() - 0.5) * unit * 0.4, y + (Math.random() - 0.5) * unit * 0.4, unit * (0.9 + Math.random() * 0.4), Math.random() * 6.3, 1, 0.97);
            for (let q = 0; q < 3; q++) this.runBlood(x, y + unit * 0.2, 1.3); // a pool sends several runs downhill
          }
        }
      });
      this.trailState.length = walkers.length;
    }
    g.drawImage(this.trailCv, 0, 0);
  }

  /**
   * "Hands from the shadow" (chair scene, symbolic): dark arms creep in from the edges and from the chair
   * towards whoever walks on the floor. Stand still and they close in and grab (red ring); move quickly and they
   * flinch back. Nobody is ever drawn being hurt: it is only the threat of being reached for.
   */
  drawHands(dt, walkers, now) {
    const g = this.g;
    // follow each walker's speed and how long they have stood still
    this.track = walkers.map((w, i) => {
      const t = this.track[i] || { x: w.x, y: w.y, v: 0, still: 0 };
      const v = Math.hypot((w.x - t.x) * W, (w.y - t.y) * H) / Math.max(dt, 0.001) / W; // screens per second
      t.v = t.v * 0.8 + v * 0.2;
      t.still = t.v < 0.06 ? t.still + dt : 0;
      t.x = w.x;
      t.y = w.y;
      return t;
    });
    const chair = this.fx.spots?.[0] || { x: 0.2, y: 0.6 };
    // dim the corners: the shadows are where the hands come from
    const vg = g.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.95);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(8,0,2,0.6)');
    g.fillStyle = vg;
    g.fillRect(0, 0, W, H);
    for (const arm of this.arms) {
      const ax = arm.chair ? chair.x * W : W / 2 + Math.cos(arm.a) * W * 0.62;
      const ay = arm.chair ? chair.y * H : H / 2 + Math.sin(arm.a) * H * 0.62;
      // the nearest walker is the target
      let target = null;
      let best = 1e9;
      walkers.forEach((w, i) => {
        const d = Math.hypot(w.x * W - ax, w.y * H - ay);
        if (d < best) { best = d; target = { x: w.x * W, y: w.y * H, t: this.track[i] }; }
      });
      let want = 0.06 + 0.04 * Math.sin(now / 1400 + arm.ph); // idle: breathing in the dark
      let grab = 0;
      if (target) {
        const reach = Math.min(1, best / (arm.len * W));
        want = Math.max(want, Math.min(1, best / (arm.len * W)) >= 1 ? 0.42 : 0.18 + (1 - reach) * 0.8);
        if (target.t.v > 0.35) want = 0.04; // moving fast: they flinch
        if (target.t.still > 1.2 && best < arm.len * W * 1.6) { want = Math.min(1, best / (arm.len * W) + 0.06); grab = 1; }
      }
      const k = want > arm.ext ? 1.3 : 3.2; // slow to reach, quick to pull back
      arm.ext += (want - arm.ext) * Math.min(1, dt * k);
      arm.grab += (grab - arm.grab) * Math.min(1, dt * 3);
      const dirx = target ? target.x - ax : W / 2 - ax;
      const diry = target ? target.y - ay : H / 2 - ay;
      const dist = Math.hypot(dirx, diry) || 1;
      const gap = W * (0.09 - 0.07 * arm.grab); // they stop short of the walker until they grab
      const reachPx = Math.max(0, Math.min(dist - gap, arm.len * W * 1.6)) * arm.ext * (target ? 1 : 0.4);
      const ux = dirx / dist;
      const uy = diry / dist;
      const wob = Math.sin(now / 600 + arm.ph) * 70 * (1 - arm.grab * 0.8);
      const tx = ax + ux * reachPx;
      const ty = ay + uy * reachPx;
      const cx = ax + ux * reachPx * 0.5 - uy * wob;
      const cy = ay + uy * reachPx * 0.5 + ux * wob;
      // the arm tapers from the shoulder to the wrist: short segments along the curve, each a little thinner
      const wd = 34 * (0.55 + arm.ext * 0.6);
      g.lineCap = 'round';
      const STEPS = 16;
      for (const halo of [true, false]) { // red rim first for the whole arm, then the dark arm over it (no seams)
        let px = ax;
        let py = ay;
        for (let k = 1; k <= STEPS; k++) {
          const u = k / STEPS;
          const qx = (1 - u) * (1 - u) * ax + 2 * (1 - u) * u * cx + u * u * tx;
          const qy = (1 - u) * (1 - u) * ay + 2 * (1 - u) * u * cy + u * u * ty;
          const w = wd * (1 - u * 0.68);
          g.strokeStyle = halo ? 'rgba(130,12,26,0.55)' : '#060103';
          g.lineWidth = halo ? w * 1.35 : w;
          g.beginPath(); g.moveTo(px, py); g.lineTo(qx, qy); g.stroke();
          px = qx;
          py = qy;
        }
      }
      if (arm.ext > 0.1) {
        const ang = Math.atan2(ty - cy, tx - cx);
        const open = (1 - arm.grab) * 0.95 + 0.1; // spread; closes when it grabs
        const hw = wd * 0.32;
        g.fillStyle = '#060103';
        g.beginPath();
        g.ellipse(tx, ty, hw * 1.7, hw * 1.35, ang, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = '#060103';
        g.lineCap = 'round';
        for (let f = -2; f <= 2; f++) {
          const base = ang + f * open * 0.36 + Math.sin(now / 280 + f * 1.7 + arm.ph) * 0.07;
          const fl = hw * (f === 0 ? 5 : 4.2) * (0.75 + open * 0.35);
          const jx = tx + Math.cos(base) * hw * 1.2;
          const jy = ty + Math.sin(base) * hw * 1.2;
          const bend = base + (1 - open) * 1.1 * Math.sign(f || 1); // knuckle curls in as the hand closes
          g.lineWidth = hw * 0.75;
          g.beginPath();
          g.moveTo(jx, jy);
          const mx = jx + Math.cos(base) * fl * 0.55;
          const my = jy + Math.sin(base) * fl * 0.55;
          g.lineTo(mx, my);
          g.lineTo(mx + Math.cos(bend) * fl * 0.5, my + Math.sin(bend) * fl * 0.5);
          g.stroke();
        }
      }
    }
    // a grab sends a red ring out from the walker (once per stand-still)
    this.track.forEach((t, i) => {
      if (t.still > 2.2 && !t.rang) { t.rang = true; this.rings.push({ x: t.x * W, y: t.y * H, at: now }); }
      if (t.still < 0.5) t.rang = false;
    });
    this.rings = this.rings.filter((r) => now - r.at < 1800);
    for (const r of this.rings) {
      const q = (now - r.at) / 1800;
      g.strokeStyle = `rgba(200,20,36,${0.85 * (1 - q)})`;
      g.lineWidth = 8 * (1 - q) + 2;
      g.beginPath();
      g.arc(r.x, r.y, 30 + q * W * 0.16, 0, Math.PI * 2);
      g.stroke();
    }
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
