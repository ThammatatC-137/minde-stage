/**
 * Interactive gems (round 8) — a visual toy on the stage: glowing crystals the performer's hand
 * can grab, carry and throw. Settings live in the show state (`state.gems`) so every output (and a
 * reloaded one, and one on the relay) gets them; the stage runs the physics locally from the hand
 * stream. Nothing here can change a scene, a cue or a sound by itself.
 *
 * state.gems = {
 *   scenes: [bool x8]   gems shown in that scene (default: scene 5 only)
 *   count 1..5, size 0.5..2, glow 0..2,
 *   mode 'auto' | 'fist' | 'hover'   auto = fist for hand/gesture models, hover for body models
 *   sound bool          operator plays sfx_miracle on a grab (default OFF — sounds are manual)
 *   reset n             respawn counter (stage respawns when it changes)
 *   drop { n, x, y }    "drop a gem here" (stage coords) counter
 * }
 */
export const GEM_MODES = [
  { id: 'auto', th: 'อัตโนมัติ', en: 'Auto' },
  { id: 'fist', th: 'กำมือ', en: 'Fist' },
  { id: 'hover', th: 'ค้างมือ', en: 'Hover' },
];

export function makeGemState() {
  return { scenes: [false, false, false, false, true, false, false, false], count: 3, size: 1, glow: 1, mode: 'auto', sound: false, reset: 0, drop: null };
}

export function mergeGemState(g) {
  const base = makeGemState();
  if (!g || typeof g !== 'object') return base;
  const out = { ...base, ...g };
  out.scenes = base.scenes.map((d, i) => (Array.isArray(g.scenes) && typeof g.scenes[i] === 'boolean' ? g.scenes[i] : d));
  return out;
}

/** resting spots per scene (stage coords, origin top-left); gems beyond these are spread along the floor */
export const GEM_SPOTS = {
  3: [[0.3, 0.8], [0.62, 0.83], [0.78, 0.78]],
  4: [[0.36, 0.8], [0.52, 0.84], [0.67, 0.79], [0.25, 0.86], [0.8, 0.86]],
  6: [[0.4, 0.82], [0.6, 0.8], [0.22, 0.85]],
};
/** the floor line (stage y) where thrown gems land */
export const GEM_FLOOR = 0.88;

/** point models without a real open/closed hand -> hover grab in 'auto' mode */
export const HOVER_MODELS = ['pose_hand', 'pose', 'pose_full', 'spot_person', 'face', 'object'];
