/**
 * Operator UI size (S / M / L, default S). The whole console is zoomed; the zoom is capped so the
 * layout always fits the window (an effective area of at least MIN_W × MIN_H CSS px), so on a
 * 1366×768 laptop "L" becomes as big as fits. Breakpoint classes (bp-1680, bp-1440, bp-h820) are
 * set from the EFFECTIVE size, because CSS media queries would only see the physical window.
 */
const KEY = 'minde-stage:ui-size-v2'; // v2: everyone starts again at S (the user found L too zoomed)
export const UI_SIZES = [
  { id: 'S', th: 'เล็ก', zoom: 1.0 },
  { id: 'M', th: 'กลาง', zoom: 1.15 },
  { id: 'L', th: 'ใหญ่', zoom: 1.3 },
];
const MIN_W = 1180;
const MIN_H = 660;

let level = localStorage.getItem(KEY);
if (!UI_SIZES.some((s) => s.id === level)) level = 'S';

export function uiSize() {
  return level;
}

export function setUiSize(id) {
  if (!UI_SIZES.some((s) => s.id === id)) return;
  level = id;
  localStorage.setItem(KEY, id);
  applyUiScale();
}

export function applyUiScale() {
  const b = document.body;
  const W = window.innerWidth;
  const H = window.innerHeight;
  const want = UI_SIZES.find((s) => s.id === level).zoom;
  const fit = Math.min(W / MIN_W, H / MIN_H);
  // phones / upright tablets: no zoom, the panels stack and the page scrolls
  const narrow = W < 900;
  const z = narrow ? 1 : fit < 1 ? Math.max(0.7, fit) : Math.min(want, fit);
  const ew = W / z;
  const eh = H / z;
  b.style.zoom = String(z);
  b.style.width = narrow ? '' : `${ew}px`;
  b.style.height = narrow ? '' : `${eh}px`;
  b.classList.toggle('narrow', narrow);
  document.documentElement.classList.toggle('narrow', narrow);
  b.classList.toggle('bp-1680', ew <= 1680);
  b.classList.toggle('bp-1440', ew <= 1440);
  b.classList.toggle('bp-1200', ew <= 1200);
  b.classList.toggle('bp-h820', eh <= 820);
  b.classList.toggle('bp-h700', eh <= 700);
  b.dataset.uiSize = level;
  b.dataset.zoom = z.toFixed(2);
  window.dispatchEvent(new CustomEvent('minde-uiscale', { detail: { level, zoom: z, width: ew, height: eh } }));
}

let raf = 0;
window.addEventListener('resize', () => {
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(applyUiScale);
});
