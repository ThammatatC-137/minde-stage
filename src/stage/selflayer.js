/** Draws the 'self' messages (operator/selfview.js): the performer's cut-out and the gems on the hands. */
const STALE_MS = 900;

export class SelfLayer {
  constructor(engine) {
    this.engine = engine;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'self-layer gems-layer';
    document.body.insertBefore(this.canvas, document.getElementById('captions'));
    this.ctx = this.canvas.getContext('2d');
    this.img = null;
    this.aspect = 4 / 3;
    this.targets = [];
    this.gems = [0, 1].map(() => ({ x: 0, y: 0, r: 0.04, a: 0 }));
    this.at = 0;
    this.seq = 0;
    this.raf = 0;
  }

  set(msg) {
    this.at = performance.now();
    this.aspect = msg.aspect || 4 / 3;
    this.targets = msg.gems || [];
    const seq = ++this.seq;
    if (!msg.img) this.img = null;
    else {
      const im = new Image();
      im.onload = () => {
        if (seq >= (this.imgSeq || 0)) (this.img = im), (this.imgSeq = seq);
      };
      im.src = msg.img;
    }
    this.imgSeq = msg.img ? this.imgSeq : seq; // a cleared picture is not brought back by a late decode
    if (!this.raf) this.raf = requestAnimationFrame(() => this.draw());
  }

  draw() {
    this.raf = 0;
    const W = window.innerWidth;
    const H = window.innerHeight;
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
    const c = this.ctx;
    c.clearRect(0, 0, W, H);
    const now = performance.now();
    const stale = now - this.at > STALE_MS;
    if (stale) (this.img = null), (this.targets = []);
    const fx = this.engine.fx;
    const master = fx.get('dimmer') * (1 - fx.get('black'));
    // cut-out box: full height, centred, standing on the bottom edge
    const box = this.img ? { x: (W - H * this.aspect) / 2, y: 0, w: H * this.aspect, h: H } : { x: 0, y: 0, w: W, h: H };
    c.globalAlpha = master;
    if (this.img) c.drawImage(this.img, box.x, box.y, box.w, box.h);
    let visible = !!this.img;
    this.gems.forEach((g, i) => {
      const t = this.targets[i];
      if (t) {
        if (g.a < 0.05) (g.x = t.x), (g.y = t.y), (g.r = t.r);
        g.x += (t.x - g.x) * 0.35;
        g.y += (t.y - g.y) * 0.35;
        g.r += (t.r - g.r) * 0.2;
      }
      g.a += ((t ? 1 : 0) - g.a) * (t ? 0.2 : 0.08);
      if (g.a < 0.02) return;
      visible = true;
      this.crystal(box.x + g.x * box.w, box.y + (g.y + Math.sin(now / 420 + i * 2) * 0.008) * box.h, g.r * box.h, g.a * master, i);
    });
    c.globalAlpha = 1;
    if (visible || !stale) this.raf = requestAnimationFrame(() => this.draw());
  }

  crystal(x, y, R, alpha, hue) {
    const c = this.ctx;
    const [core, mid, edge, glow] = hue ? ['#f3e6ff', '#b48cff', '#4d2a8f', '178,124,255'] : ['#fff2c4', '#ffb347', '#a8521a', '255,168,64'];
    c.save();
    c.globalAlpha = alpha;
    c.globalCompositeOperation = 'lighter';
    const halo = c.createRadialGradient(x, y, R * 0.2, x, y, R * 4);
    halo.addColorStop(0, `rgba(${glow},0.55)`);
    halo.addColorStop(1, `rgba(${glow},0)`);
    c.fillStyle = halo;
    c.fillRect(x - R * 4, y - R * 4, R * 8, R * 8);
    c.globalCompositeOperation = 'source-over';
    const pts = [[0, -1.45], [0.62, -0.6], [0.8, 0.12], [0.38, 0.95], [-0.38, 0.95], [-0.8, 0.12], [-0.62, -0.6]];
    const grad = c.createLinearGradient(x - R, y - R * 1.4, x + R, y + R);
    grad.addColorStop(0, core);
    grad.addColorStop(0.45, mid);
    grad.addColorStop(1, edge);
    c.fillStyle = grad;
    c.beginPath();
    pts.forEach(([a, b], i) => (i ? c.lineTo(x + a * R, y + b * R) : c.moveTo(x + a * R, y + b * R)));
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.4)';
    c.lineWidth = Math.max(1, R * 0.05);
    c.beginPath();
    for (const [a, b] of pts) (c.moveTo(x, y - 0.2 * R), c.lineTo(x + a * R, y + b * R));
    c.stroke();
    c.restore();
  }
}
