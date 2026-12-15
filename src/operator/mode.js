/**
 * "แสดง / ตั้งค่า" — Show mode keeps only what is used while performing (big scene + blackout buttons,
 * monitors, torch, effects, audio, triggers); Setup mode shows everything (camera choice, calibration,
 * model tables). Pure view switch: it never changes a scene, a cue, a sound or any setting.
 */
const KEY = 'minde-stage:mode';
export const MODES = [
  { id: 'show', th: 'แสดง', en: 'Show' },
  { id: 'setup', th: 'ตั้งค่า', en: 'Setup' },
];

export function getMode() {
  return localStorage.getItem(KEY) === 'show' ? 'show' : 'setup'; // default: everything visible, as before
}

export function applyMode(id = getMode()) {
  document.body.classList.toggle('mode-show', id === 'show');
  window.dispatchEvent(new CustomEvent('minde-mode', { detail: id }));
}

export function setMode(id) {
  localStorage.setItem(KEY, id === 'show' ? 'show' : 'setup');
  applyMode(id);
}
