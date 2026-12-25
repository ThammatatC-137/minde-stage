import { SCENES } from './scenes.js';
import { LOOKS } from '../stage/looks.js';

/**
 * Scenes the operator adds (name, colour, one picture or video). They live in the show state
 * (state.custom), so every output builds the same list, and are appended after the 8 built-in
 * scenes: a scene's index never changes, only its place in the running order (state.order).
 */
export const BASE_COUNT = SCENES.length;

const BLACK_LOOK = (color) => ({
  style: 9,
  colA: '#000000',
  colB: '#000000',
  accent: color,
  accent2: color,
  params: [0, 0, 0, 0],
  lamp: [0, 0],
  fogCol: '#101010',
  shafts: { color: '#000000', strength: 0, slope: 0, freq: 1 },
  frame: false,
  glows: { ore: 0, crystal: 0 },
  overlays: [],
  oreUv: null,
  embers: 0,
  dust: 0,
});

export function customSceneDef(c, index) {
  const m = c.media || null;
  const isVideo = m?.type === 'video';
  return {
    id: c.id,
    custom: true,
    models: [],
    hands: 1,
    num: index + 1,
    th: c.th || `ฉากใหม่ ${index - BASE_COUNT + 1}`,
    en: c.en || 'Custom scene',
    mood: 'custom',
    moodTh: 'ฉากที่เพิ่มเอง',
    color: c.color || '#8a93a6',
    image: null,
    media: m,
    detection: 'none',
    fx: { dimmer: 100, intensity: 60, fadeTime: 2, crack: 0, tremor: 0, thermal: false, oreGlow: 0, fog: 0 },
    audio: [],
    cues: [
      {
        id: `${index + 1}.1`,
        th: isVideo ? 'เล่นวิดีโอ' : 'แสดงภาพ',
        en: isVideo ? 'Play video' : 'Show picture',
        note: isVideo ? 'วนซ้ำ — สลับ วนซ้ำ/เล่นครั้งเดียว ได้ที่ปุ่มด้านล่าง' : 'ภาพนิ่ง',
        fxFade: 2,
        fx: {},
        stage: isVideo ? { drift: 0, video: m.file, loop: true } : { drift: 0 },
        audio: [],
      },
    ],
  };
}

/** make SCENES / LOOKS match `list` (idempotent; deleted entries keep their slot so indexes stay put) */
export function syncCustomScenes(list = []) {
  list.forEach((c, i) => {
    const index = BASE_COUNT + i;
    const key = JSON.stringify([c.id, c.th, c.en, c.color, c.media, !!c.deleted]);
    if (SCENES[index]?._key === key) return;
    const def = customSceneDef(c, index);
    def._key = key;
    def.deleted = !!c.deleted;
    SCENES[index] = def;
    LOOKS[index] = BLACK_LOOK(def.color);
  });
}

/** scene indexes in running order: state.order (valid, not deleted) or all scenes in natural order */
export function sceneOrder(state) {
  const ok = (i) => Number.isInteger(i) && SCENES[i] && !SCENES[i].deleted;
  if (Array.isArray(state?.order)) {
    const seen = new Set();
    return state.order.filter((i) => ok(i) && !seen.has(i) && seen.add(i));
  }
  // natural order; a scene with `after: n` is placed right after scene n.
  // The old MIN(D)E mine scenes are archived (not in the running order, restorable from the hidden list):
  // only the "Her Mind, My Mine" scenes (show: 'hmm') and scenes the operator added start in the list.
  const all = SCENES.map((_, i) => i).filter((i) => ok(i) && (SCENES[i].custom || SCENES[i].show === 'hmm'));
  const out = all.filter((i) => SCENES[i].after === undefined);
  all.filter((i) => SCENES[i].after !== undefined).forEach((i) => {
    const at = out.indexOf(SCENES[i].after);
    out.splice(at >= 0 ? at + 1 : out.length, 0, i);
  });
  return out;
}

/** scenes taken out of the running order (can be put back) */
export function hiddenScenes(state) {
  const inOrder = new Set(sceneOrder(state));
  return SCENES.map((_, i) => i).filter((i) => !SCENES[i].deleted && !inOrder.has(i));
}

/** name / number on a scene button: the operator's own label, else the built-in one */
export function labelOf(state, i) {
  const sc = SCENES[i];
  const l = state?.labels?.[i] || {};
  return { th: l.th || sc.th, num: l.num ?? null };
}
