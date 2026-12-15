/** "คีย์ลัด ON/OFF" — keyboard shortcuts (1–8, ←/→, B, T, X, Esc) can be switched off entirely. */
const KEY = 'minde-stage:hotkeys';

export function hotkeysOn() {
  return localStorage.getItem(KEY) !== '0'; // default ON
}

export function setHotkeys(on) {
  localStorage.setItem(KEY, on ? '1' : '0');
  window.dispatchEvent(new CustomEvent('minde-hotkeys', { detail: on }));
}
