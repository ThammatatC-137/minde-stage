// Visual "look" per scene (index matches SCENES in src/shared/scenes.js).
//
// style:   procedural background used when no image exists
//          0 city · 1 capital · 2 tunnel · 3–7 cave variants · 8 floor · 9 black
// params:  [veins, crystals, central ore cluster, tunnel speed]
// glows:   ore / crystal glow sprites placed at different depths (parallax)
// overlays: additive images from public/scenes/overlays/ (black background)
// oreUv:   where the ore sits on screen, GL uv (y up). Forced hot in thermal view and used as
//          the centre of the healing burst. s05–s07 images share a cavern with the ore pedestal
//          at image (0.5, 0.55 from top) => uv (0.5, 0.45).
// overlays: { occluder: true } = dark rock on black, keyed by luminance and normal-blended in front

const AMBER = '#e8a33c';
const AMBER_HI = '#ffb347';
const VIOLET = '#6c4bd8';
const DEEP_BLUE = '#2b3a8c';

export const LOOKS = [
  // 1 Fallen City (new video set): plain black, the video is the picture
  {
    style: 9,
    colA: '#000000',
    colB: '#000000',
    accent: AMBER,
    accent2: '#4f8dff',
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
  },
  // 2 Mine Entrance (new video set): plain black, the video is the picture
  {
    style: 9,
    colA: '#000000',
    colB: '#000000',
    accent: AMBER,
    accent2: '#4f8dff',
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
  },
  // 3 Into the Mine — tension / teamwork
  {
    style: 2,
    colA: '#0a0807',
    colB: '#4a3424',
    accent: AMBER,
    accent2: VIOLET,
    params: [0.6, 0.7, 0, 1],
    lamp: [0, 0],
    fogCol: '#4a3a2c',
    shafts: { color: '#e0a868', strength: 0.15, slope: 0.2, freq: 4 },
    frame: true,
    glows: { ore: 3, crystal: 5 },
    overlays: [
      { name: 'rocks_fg', occluder: true, z: -3.2, amt: 0.8 },
      { name: 'crystals_fg', z: -5, amt: 0.8 },
      { name: 'dust_light', z: -7, amt: 0.5 },
    ],
    oreUv: [0.5, 0.5],
    embers: 0.1,
    dust: 1,
  },
  // 4 Dangers — fear
  {
    style: 3,
    colA: '#060304',
    colB: '#3a1714',
    accent: '#c2552a',
    accent2: '#5a2f9a',
    params: [0.3, 0.6, 0, 0],
    lamp: [-0.35, 0.25],
    fogCol: '#2e1a1a',
    shafts: { color: '#b0503a', strength: 0.1, slope: 0.35, freq: 3 },
    frame: true,
    glows: { ore: 1, crystal: 4, crystalColor: '#7a3fd0' },
    overlays: [
      { name: 'rocks_fg', occluder: true, z: -3.2, amt: 0.6 },
      { name: 'dust_light', z: -7, amt: 0.35 },
    ],
    oreUv: [0.3, 0.6],
    embers: 0,
    dust: 0.9,
  },
  // 5 The Ore & the Miracle — turning point
  {
    style: 4,
    colA: '#07050d',
    colB: '#2a1d45',
    accent: AMBER_HI,
    accent2: VIOLET,
    params: [0.9, 1, 1, 0],
    lamp: [0, -0.05],
    fogCol: '#3d2b4a',
    shafts: { color: '#ffc477', strength: 0.32, slope: -0.1, freq: 4.5 },
    frame: true,
    glows: { ore: 6, crystal: 8, oreCenter: true },
    overlays: [
      { name: 'ore_glow', z: -6, amt: 1, ore: true },
      { name: 'crystals_fg', z: -4.5, amt: 1 },
      { name: 'rocks_fg', occluder: true, z: -3.2, amt: 0.6 },
      { name: 'dust_light', z: -7.5, amt: 0.5 },
    ],
    oreUv: [0.5, 0.45],
    embers: 0.45,
    dust: 0.9,
  },
  // 6 Divided — conflict
  {
    style: 5,
    colA: '#070509',
    colB: '#33233f',
    accent: AMBER,
    accent2: '#7d55e8',
    params: [0.7, 0.9, 0.55, 0],
    lamp: [0, 0.15],
    fogCol: '#2c2238',
    shafts: { color: '#d39a5c', strength: 0.18, slope: 0.15, freq: 3.5 },
    frame: true,
    glows: { ore: 4, crystal: 6, oreCenter: true },
    overlays: [
      { name: 'ore_glow', z: -6, amt: 0.8, ore: true },
      { name: 'crystals_fg', z: -4.5, amt: 0.8 },
      { name: 'rocks_fg', occluder: true, z: -3.2, amt: 0.6 },
    ],
    oreUv: [0.5, 0.45],
    embers: 0.25,
    dust: 0.8,
  },
  // 7 Dig & Fight — climax
  {
    style: 6,
    colA: '#0a0604',
    colB: '#4d2c17',
    accent: '#ff9a3c',
    accent2: DEEP_BLUE,
    params: [1, 0.5, 0.35, 0],
    lamp: [0.1, -0.1],
    fogCol: '#4a3220',
    shafts: { color: '#ff9f55', strength: 0.2, slope: -0.3, freq: 4 },
    frame: true,
    glows: { ore: 7, crystal: 3 },
    overlays: [
      { name: 'ore_glow', z: -6, amt: 0.9, ore: true },
      { name: 'rocks_fg', occluder: true, z: -3.2, amt: 0.7 },
      { name: 'dust_light', z: -7, amt: 0.6 },
    ],
    oreUv: [0.5, 0.45],
    embers: 0.6,
    dust: 1,
  },
  // 8 Collapse & Ending — loss
  {
    style: 7,
    colA: '#050506',
    colB: '#3a3532',
    accent: '#b07a3a',
    accent2: '#3c3f7a',
    params: [0.2, 0.3, 0, 0],
    lamp: [0, 0.3],
    fogCol: '#5a534c',
    shafts: { color: '#d8c8b0', strength: 0.2, slope: 0.05, freq: 2.5 },
    frame: true,
    glows: { ore: 1, crystal: 2 },
    overlays: [
      { name: 'rocks_fg', occluder: true, z: -3.2, amt: 0.5 },
      { name: 'dust_light', z: -7, amt: 0.7 },
    ],
    oreUv: [0.5, 0.5],
    embers: 0.05,
    dust: 1.2,
  },
  // 9 Scene 1.1 (new video set): plain black, the video is the picture
  {
    style: 9,
    colA: '#000000',
    colB: '#000000',
    accent: '#c9a45c',
    accent2: '#c9a45c',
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
  },
  // 10 Scene 2.1 Spider Nest (video set): plain black, the video is the picture
  {
    style: 9,
    colA: '#000000',
    colB: '#000000',
    accent: '#c9a45c',
    accent2: '#c9a45c',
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
  },
  // 11 Scene 2.2 Giant Spider (video set): plain black, the video is the picture
  {
    style: 9,
    colA: '#000000',
    colB: '#000000',
    accent: '#c9a45c',
    accent2: '#c9a45c',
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
  },
  // 12 Scene 2.3 Mineral Scan: plain black, the phone's live picture is laid over it (scanlayer.js)
  {
    style: 9,
    colA: '#000000',
    colB: '#000000',
    accent: '#39ff6a',
    accent2: '#39ff6a',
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
  },
];

// 13–19 "Her Mind, My Mine" scenes (h01…h07): plain black, the cue video is the picture
for (let i = 0; i < 7; i++) LOOKS.push({ ...LOOKS[LOOKS.length - 1], accent: '#b3121f', accent2: '#b3121f' });

/**
 * Screen profiles — the same engine renders different outputs.
 *  backdrop: full cinematic look (images, parallax, particles)
 *  floor:    floor projector: the backdrop's video seen as ground from above, with drifting haze and dust
 *  holo:     black background + hologram rings/text only (Pepper's-ghost / gauze)
 */
/**
 * Floor = the backdrop's own video, its ground unfolded to a view from above (BG_FRAG uFloor), so dust,
 * smoke and lamp light move exactly as on the wall. Per scene id: vanishing point of the ground in that
 * picture [x, y from the top], 0..1. A list of points picks by cue; a scene not listed has no floor picture.
 */
export const FLOOR_VIEWS = {
  s01: [[0.5, 0.5]],
  s01b: [[0.5, 0.5]],
  s02: [[0.5, 0.52], [0.5, 0.49]],
  s03sp: [[0.5, 0.5], [0.505, 0.61]],
  s03sp2: [[0.5, 0.46]],
};

export const SCREEN_PROFILES = {
  backdrop: { images: true, parallax: true, particles: true, shafts: true, frame: true, styleOverride: null, holoRing: false, crackOrigin: [0.5, 0.12], captions: true },
  floor: { images: true, floorView: true, parallax: false, particles: true, shafts: false, frame: false, styleOverride: 8, holoRing: false, crackOrigin: [0.5, 0.5], captions: false },
  holo: { images: false, parallax: false, particles: false, shafts: false, frame: false, styleOverride: 9, holoRing: true, crackOrigin: [0.5, 0.5], captions: true },
};

export const SCENE_IMAGE_EXTS = ['jpg', 'png'];
export const OVERLAY_EXTS = ['jpg', 'png'];
