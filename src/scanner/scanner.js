/**
 * MIN(D)E — phone IR mineral scanner (scanner.html).
 *
 * Rear camera -> luminance -> infrared-camera colours (dark blue, purple, red, orange, yellow, white)
 * + HUD (reticle, scan line, colour bar, clock, SCANNING...), all drawn on ONE canvas. That canvas is
 * what the phone shows AND what is streamed to the stage computer (captureStream over WebRTC), so
 * the backdrop shows exactly the phone's picture. Tap the rock: reticle turns green and
 * "MINERAL DETECTED" blinks; tap again to reset.
 */
import './scanner.css';
import { ScanSender, normRoom } from '../shared/scanlink.js';

const W = 1280;
const H = 720;
const SW = 320; // working resolution of the colour mapping (upscaled smoothly = soft thermal look)
const SH = 180;
const FRAME_MS = 1000 / 30;

const $ = (id) => document.getElementById(id);
const view = $('view');
const ctx = view.getContext('2d');
const startEl = $('start');
const hudEl = $('hud');
const linkEl = $('link');
const recBtn = $('rec');
const msgEl = $('msg');
const roomEl = $('room');

const params = new URLSearchParams(location.search);
roomEl.value = normRoom(params.get('room') || localStorage.getItem('minde-scanner-room') || '');

/* ---------------- infrared palette ---------------- */
const STOPS = [
  [0.0, [3, 0, 24]],
  [0.14, [10, 12, 120]], // deep blue
  [0.3, [96, 18, 168]], // purple
  [0.48, [208, 24, 42]], // red
  [0.64, [255, 122, 18]], // orange
  [0.8, [255, 226, 26]], // yellow
  [1.0, [255, 255, 255]], // white
];
const LUT = new Uint8ClampedArray(256 * 3);
(function buildLut() {
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 1;
    while (k < STOPS.length - 1 && t > STOPS[k][0]) k++;
    const [t0, c0] = STOPS[k - 1];
    const [t1, c1] = STOPS[k];
    const f = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
    for (let c = 0; c < 3; c++) LUT[i * 3 + c] = c0[c] + (c1[c] - c0[c]) * f;
  }
})();

/* ---------------- state ---------------- */
const small = document.createElement('canvas');
small.width = SW;
small.height = SH;
const sctx = small.getContext('2d', { willReadFrequently: true });
const lum = new Uint8Array(SW * SH);
const hist = new Uint32Array(256);
let lo = 20;
let hi = 220;
let video = null;
let camStream = null;
let outStream = null;
let sender = null;
let wakeLock = null;
let lastDraw = 0;
let running = false;
const det = { on: false, x: 0.5, y: 0.5, since: 0 };

const scan = document.createElement('canvas'); // scanline texture
scan.width = 4;
scan.height = 4;
{
  const c = scan.getContext('2d');
  c.fillStyle = 'rgba(0,0,0,0.16)';
  c.fillRect(0, 0, 4, 1);
}
const scanPattern = ctx.createPattern(scan, 'repeat');

/* ---------------- camera + colour mapping ---------------- */
function drawCover(c, src, dw, dh) {
  const vw = src.videoWidth || dw;
  const vh = src.videoHeight || dh;
  const s = Math.max(dw / vw, dh / vh);
  const w = vw * s;
  const h = vh * s;
  c.drawImage(src, (dw - w) / 2, (dh - h) / 2, w, h);
}

function mapFrame() {
  drawCover(sctx, video, SW, SH);
  const img = sctx.getImageData(0, 0, SW, SH);
  const d = img.data;
  hist.fill(0);
  for (let i = 0, j = 0; j < lum.length; i += 4, j++) {
    const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
    lum[j] = y;
    hist[y]++;
  }
  // auto-levels: stretch the 3rd..97th percentile over the whole palette (smoothed, so it does not flicker)
  const n = lum.length;
  let acc = 0;
  let p3 = 0;
  let p97 = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= n * 0.03) {
      p3 = v;
      break;
    }
  }
  acc = 0;
  for (let v = 255; v >= 0; v--) {
    acc += hist[v];
    if (acc >= n * 0.03) {
      p97 = v;
      break;
    }
  }
  if (p97 - p3 < 24) p97 = p3 + 24;
  lo += (p3 - lo) * 0.08;
  hi += (p97 - hi) * 0.08;
  const k = 255 / (hi - lo);
  for (let i = 0, j = 0; j < lum.length; i += 4, j++) {
    let t = (lum[j] - lo) * k;
    t = t < 0 ? 0 : t > 255 ? 255 : t;
    const o = (t | 0) * 3;
    d[i] = LUT[o];
    d[i + 1] = LUT[o + 1];
    d[i + 2] = LUT[o + 2];
  }
  sctx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(small, 0, 0, W, H);
  ctx.fillStyle = scanPattern;
  ctx.fillRect(0, 0, W, H);
}

/* ---------------- HUD ---------------- */
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const GREEN = '#39ff6a';

function textBox(text, x, y, size, color, { align = 'left', pad = 14 } = {}) {
  ctx.font = `800 ${size}px ${MONO}`;
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width;
  const bx = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  ctx.fillStyle = 'rgba(0,0,0,0.58)';
  ctx.fillRect(bx - pad, y - size * 0.72, w + pad * 2, size * 1.44);
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.fillText(text, bx, y);
}

function reticle(t) {
  const cx = det.on ? det.x * W : W / 2;
  const cy = det.on ? det.y * H : H / 2;
  const pulse = det.on ? 1 + Math.sin(t * 9) * 0.04 : 1 + Math.sin(t * 2.2) * 0.025;
  const half = 150 * pulse;
  const L = 62;
  const col = det.on ? GREEN : '#ffffff';
  ctx.save();
  ctx.lineWidth = 7;
  ctx.lineCap = 'square';
  ctx.strokeStyle = col;
  ctx.shadowColor = det.on ? 'rgba(57,255,106,0.9)' : 'rgba(255,255,255,0.5)';
  ctx.shadowBlur = det.on ? 22 : 8;
  if (det.on) {
    ctx.fillStyle = 'rgba(57,255,106,0.14)';
    ctx.fillRect(cx - half, cy - half, half * 2, half * 2);
  }
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    ctx.beginPath();
    ctx.moveTo(cx + sx * half, cy + sy * (half - L));
    ctx.lineTo(cx + sx * half, cy + sy * half);
    ctx.lineTo(cx + sx * (half - L), cy + sy * half);
    ctx.stroke();
  }
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx - 22, cy);
  ctx.lineTo(cx + 22, cy);
  ctx.moveTo(cx, cy - 22);
  ctx.lineTo(cx, cy + 22);
  ctx.stroke();
  ctx.restore();
}

function colourBar() {
  const x = W - 86;
  const y0 = 150;
  const y1 = H - 150;
  const g = ctx.createLinearGradient(0, y1, 0, y0);
  for (const [t, c] of STOPS) g.addColorStop(t, `rgb(${c[0]},${c[1]},${c[2]})`);
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(x - 12, y0 - 52, 76, y1 - y0 + 104);
  ctx.fillStyle = g;
  ctx.fillRect(x, y0, 40, y1 - y0);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 3;
  ctx.strokeRect(x, y0, 40, y1 - y0);
  ctx.fillStyle = '#fff';
  ctx.font = `800 24px ${MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('HOT', x + 20, y0 - 26);
  ctx.fillText('COLD', x + 20, y1 + 28);
}

function scanLine(t) {
  const y = ((t / 2.6) % 1) * H;
  const g = ctx.createLinearGradient(0, y - 180, 0, y);
  g.addColorStop(0, 'rgba(120,255,255,0)');
  g.addColorStop(1, 'rgba(120,255,255,0.28)');
  ctx.fillStyle = g;
  ctx.fillRect(0, y - 180, W, 180);
  ctx.save();
  ctx.shadowColor = 'rgba(160,255,255,0.95)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = 'rgba(210,255,255,0.95)';
  ctx.fillRect(0, y - 2, W, 4);
  ctx.restore();
}

function frameCorners() {
  const m = 18;
  const L = 44;
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 3;
  for (const [sx, sy] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
    const x = sx ? W - m : m;
    const y = sy ? H - m : m;
    const dx = sx ? -L : L;
    const dy = sy ? -L : L;
    ctx.beginPath();
    ctx.moveTo(x, y + dy);
    ctx.lineTo(x, y);
    ctx.lineTo(x + dx, y);
    ctx.stroke();
  }
}

function hud(t) {
  scanLine(t);
  frameCorners();
  colourBar();
  reticle(t);
  const clock = new Date().toLocaleTimeString('en-GB');
  textBox(`IR SCAN  ${clock}`, 44, 64, 40, '#ffffff');
  if (det.on) {
    if (Math.floor((t - det.since) * 2.6) % 2 === 0) textBox('MINERAL DETECTED', W / 2 - 40, H - 74, 68, GREEN, { align: 'center', pad: 22 });
  } else {
    const dots = '.'.repeat(1 + (Math.floor(t * 2.4) % 3));
    textBox(`SCANNING${dots}`, 44, H - 74, 52, '#ffb347');
  }
}

/* ---------------- main loop ---------------- */
function frame(now) {
  if (!running) return;
  requestAnimationFrame(frame);
  if (now - lastDraw < FRAME_MS || !video || video.readyState < 2) return;
  lastDraw = now;
  mapFrame();
  hud(now / 1000);
}

/* ---------------- tap = detect / reset ---------------- */
function tapToCanvas(e) {
  const r = view.getBoundingClientRect();
  const s = Math.min(r.width / W, r.height / H);
  const w = W * s;
  const h = H * s;
  const x = (e.clientX - r.left - (r.width - w) / 2) / w;
  const y = (e.clientY - r.top - (r.height - h) / 2) / h;
  return { x: Math.min(0.9, Math.max(0.1, x)), y: Math.min(0.88, Math.max(0.14, y)) };
}
function setDetected(on, x = 0.5, y = 0.5) {
  det.on = on;
  det.x = x;
  det.y = y;
  det.since = performance.now() / 1000;
  sender?.send({ t: 'mineral', on, x, y, at: Date.now() });
}
view.addEventListener('pointerdown', (e) => {
  if (!running) return;
  if (det.on) setDetected(false);
  else {
    const p = tapToCanvas(e);
    setDetected(true, p.x, p.y);
  }
});
$('reset').addEventListener('click', () => setDetected(false));

/* ---------------- link chip ---------------- */
function showLink(s) {
  const map = { live: ['LINK: LIVE', 'ok'], searching: ['LINK: SEARCHING...', 'warn'], broker: ['LINK: CONNECTING...', 'warn'], idle: ['LINK: OFF', ''] };
  const [text, cls] = map[s.state] || ['LINK: ...', 'warn'];
  linkEl.textContent = text;
  linkEl.className = `chip ${cls}`;
}

/* ---------------- keep the screen awake ---------------- */
async function keepAwake() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible') wakeLock = await navigator.wakeLock.request('screen');
  } catch {
    /* not supported / refused: the phone may dim, raise its auto-lock time instead */
  }
}
document.addEventListener('visibilitychange', () => running && keepAwake());

/* ---------------- record a backup clip ---------------- */
let rec = null;
let recChunks = [];
recBtn.addEventListener('click', () => {
  if (rec) return rec.stop();
  if (!outStream || typeof MediaRecorder === 'undefined') return;
  const type = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  rec = new MediaRecorder(outStream, type ? { mimeType: type, videoBitsPerSecond: 6e6 } : undefined);
  recChunks = [];
  rec.ondataavailable = (e) => e.data.size && recChunks.push(e.data);
  rec.onstop = () => {
    const blob = new Blob(recChunks, { type: rec.mimeType || 'video/webm' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `mineral_scan_backup.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`;
    document.body.append(a);
    a.click();
    setTimeout(() => (URL.revokeObjectURL(a.href), a.remove()), 4000);
    rec = null;
    recBtn.textContent = 'REC CLIP';
    recBtn.classList.remove('rec');
  };
  rec.start(1000);
  recBtn.textContent = 'STOP + SAVE';
  recBtn.classList.add('rec');
});

/* ---------------- start ---------------- */
async function start() {
  msgEl.textContent = '';
  if (!navigator.mediaDevices?.getUserMedia) {
    msgEl.textContent = window.isSecureContext ? 'This browser has no camera access.' : 'Camera needs HTTPS. Open the https:// link.';
    return;
  }
  $('go').disabled = true;
  try {
    camStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    });
  } catch (err) {
    $('go').disabled = false;
    msgEl.textContent = err?.name === 'NotAllowedError' ? 'Camera blocked. Allow camera access for this site, then try again.' : `Camera error: ${err?.name || err}`;
    return;
  }
  video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.srcObject = camStream;
  await video.play().catch(() => {});
  const room = normRoom(roomEl.value);
  if (room) localStorage.setItem('minde-scanner-room', room);
  startEl.hidden = true;
  view.hidden = false;
  hudEl.hidden = false;
  outStream = view.captureStream(30);
  outStream.getVideoTracks()[0].contentHint = 'motion';
  running = true;
  requestAnimationFrame(frame);
  keepAwake();
  if (room) sender = new ScanSender(room, outStream, { onStatus: showLink });
  else {
    linkEl.textContent = 'LINK: OFF (no room code)';
    linkEl.className = 'chip warn';
  }
}
$('go').addEventListener('click', start);
roomEl.addEventListener('input', () => (roomEl.value = normRoom(roomEl.value)));

window.mindeScanner = { det, get sender() { return sender; }, setDetected };
