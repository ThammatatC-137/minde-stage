/**
 * MIN(D)E — show configuration (single source of truth).
 *
 * Every scene defines:
 *  - id / num / th / en / mood        labels shown on the operator console
 *  - color                            mood colour used for colour-coding the cue list
 *  - image                            background image base name in public/scenes/ (sNN_*.jpg|png)
 *  - detection                        default detection mode: none | hand | body | dig | thermal
 *  - fx                               effect defaults applied when the scene is entered
 *  - audio                            cue sounds (public/audio/<file>.mp3)
 *  - cues                             sub-cues, each fired with one click (or ←/→)
 *
 * Every cue may define:
 *  - note      operator note (what to wait for)
 *  - fx        partial fx overrides applied when the cue fires
 *  - fxFade    seconds over which the outputs ease to the cue's fx (default = fade time)
 *  - stage     look modifiers read by the outputs (see src/stage/looks.js)
 *  - audio     sound ids auto-played when the cue fires (if auto-audio is on)
 *  - stopAudio sound ids faded out when the cue fires
 */

export const DETECTION_MODES = [
  { id: 'none', th: 'ไม่ใช้', en: 'None' },
  { id: 'hand', th: 'มือ', en: 'Hand' },
  { id: 'body', th: 'ร่างกาย', en: 'Body' },
  { id: 'dig', th: 'ท่าขุด', en: 'Dig-motion' },
  { id: 'thermal', th: 'ความร้อน', en: 'Thermal' },
];

/** Default live effect values (also the shape of state.fx). */
export const FX_DEFAULTS = {
  dimmer: 100, // master dimmer 0–100 %
  intensity: 70, // global FX intensity 0–100 %
  fadeTime: 3, // seconds for crossfades / cue transitions
  crack: 0, // crack network 0–100 %
  tremor: 0, // shake 0–100 %
  thermal: false, // thermal camera post-process
  oreGlow: 40, // ore / crystal glow 0–100 %
  fog: 40, // fog / dust density 0–100 %
  // hand torch (camera / mouse driven light pools on the backdrop)
  torch: false, // torch effect on/off
  torchDark: 75, // how dark the rest of the frame gets 0–100 %
  torchRadius: 22, // light pool radius, % of frame height
  torchSoft: 60, // edge softness 0–100 %
  torchIntensity: 70, // brightness of the pool 0–100 %
};

export const TORCH_SPEC = [
  { key: 'torchDark', th: 'ความมืดรอบไฟ', en: 'Darkness of the rest', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'torchRadius', th: 'รัศมีไฟ', en: 'Light radius', min: 5, max: 60, step: 1, unit: '%' },
  { key: 'torchSoft', th: 'ความนุ่มขอบ', en: 'Softness', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'torchIntensity', th: 'ความสว่างไฟ', en: 'Intensity', min: 0, max: 100, step: 1, unit: '%' },
];

export const FX_SPEC = [
  { key: 'dimmer', th: 'มาสเตอร์ดิมเมอร์', en: 'Master dimmer', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'intensity', th: 'ความแรงเอฟเฟกต์', en: 'FX intensity', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'fadeTime', th: 'เวลาเฟด', en: 'Fade time', min: 0, max: 12, step: 0.1, unit: 's' },
  { key: 'crack', th: 'รอยร้าว', en: 'Crack level', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'tremor', th: 'แรงสั่น', en: 'Tremor / shake', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'oreGlow', th: 'แสงแร่', en: 'Ore glow', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'fog', th: 'หมอก / ฝุ่น', en: 'Fog / dust', min: 0, max: 100, step: 1, unit: '%' },
];

export const SCENES = [
  {
    id: 's01',
    models: [], // camera models running together in this scene (shared/models.js)
    hands: 1, // max hands for hand / gesture models
    num: 1,
    th: 'เมืองล่มสลาย',
    en: 'Fallen City',
    mood: 'despair',
    moodTh: 'สิ้นหวัง',
    color: '#8a93a6',
    image: null, // scene 1 is the new video set: no old city picture behind it
    cover: 'video/cue1_poster.jpg', // scene button picture (frame of the new map video)
    detection: 'none',
    fx: { dimmer: 100, intensity: 60, fadeTime: 4, crack: 0, tremor: 0, thermal: false, oreGlow: 0, fog: 0 },
    audio: [
      { id: 'amb_city', file: 'amb_city', th: 'บรรยากาศเมืองร้าง', en: 'Ruined city ambience', loop: true, vol: 0.7 },
      { id: 'wind', file: 'wind', th: 'ลมหอน', en: 'Howling wind', loop: true, vol: 0.5 },
      { id: 'music_gemini', file: 'music_gemini', th: 'เพลงใหม่ (เปิดเอง)', en: 'New music · manual', loop: false, vol: 0.8 },
    ],
    cues: [
      {
        id: '1.1',
        th: 'แผนที่ (วนซ้ำ)',
        en: 'Map hold',
        note: 'วิดีโอแผนที่ วนซ้ำไปเรื่อย ๆ จนกว่าจะกดคิวถัดไป · ปิดวนซ้ำได้ที่ปุ่มใต้คิว',
        fxFade: 6,
        fx: { dimmer: 100 },
        stage: { drift: 0, video: 'video/cue1_map_hold', loop: true },
        audio: ['amb_city'],
      },
      {
        id: '1.2',
        th: 'ซูมเข้า',
        en: 'Zoom',
        note: 'เล่นครั้งเดียวแล้วค้างภาพสุดท้าย · เปิดวนซ้ำได้ที่ปุ่มใต้คิว',
        fxFade: 1.5,
        fx: {},
        stage: { drift: 0, video: 'video/cue2_zoom', loop: false },
        audio: ['wind'],
      },
      {
        id: '1.3',
        th: 'เมือง (วนซ้ำ)',
        en: 'City loop',
        note: 'วิดีโอเมือง วนซ้ำ · ปิดวนซ้ำได้ที่ปุ่มใต้คิว',
        fxFade: 1.5,
        fx: {},
        stage: { drift: 0, video: 'video/cue3_city_loop', loop: true },
        audio: [],
      },
    ],
  },
  {
    id: 's02',
    models: [], // camera models running together in this scene (shared/models.js)
    hands: 1, // max hands for hand / gesture models
    num: 2,
    th: 'ปากทางเหมือง',
    en: 'Mine Entrance',
    mood: 'hope',
    moodTh: 'ความหวัง',
    color: '#4fa3ff',
    image: null, // new video set: no old picture behind it
    cover: 'video/s2_poster.jpg',
    detection: 'none',
    fx: { dimmer: 100, intensity: 60, fadeTime: 3, crack: 0, tremor: 0, thermal: false, oreGlow: 0, fog: 0 },
    audio: [],
    cues: [
      {
        id: '2.1',
        th: 'ปากทางเหมือง (ค้างภาพ)',
        en: 'Entrance hold',
        note: 'ภาพปากทางเหมืองค้างวนซ้ำ จนกว่าจะกดคิวถัดไป · ปิดวนซ้ำได้ที่ปุ่มใต้คิว',
        fxFade: 3,
        fx: {},
        stage: { drift: 0, video: 'video/s2_cue1_entrance_hold', loop: true },
        audio: [],
      },
      {
        id: '2.2',
        th: 'เดินเข้าเหมือง',
        en: 'Enter the mine',
        note: 'เล่นครั้งเดียวแล้วค้างภาพสุดท้าย · เปิดวนซ้ำได้ที่ปุ่มใต้คิว',
        fxFade: 1.5,
        fx: {},
        stage: { drift: 0, video: 'video/s2_cue2_enter_mine', loop: false },
        audio: [],
      },
      {
        id: '2.3',
        th: 'ภายในเหมือง (วนซ้ำ)',
        en: 'Mine interior loop',
        note: 'ภายในเหมือง วนซ้ำ · ปิดวนซ้ำได้ที่ปุ่มใต้คิว',
        fxFade: 1.5,
        fx: {},
        stage: { drift: 0, video: 'video/s2_cue3_interior_loop', loop: true },
        audio: [],
      },
    ],
  },
  {
    id: 's03',
    // far actor, whole body in frame: torch from the body pose (raised arm, locked on one hand).
    // 'hand' (hand landmarker) is still one click away in the chips / Models tab.
    models: ['pose_hand'], // camera models running together in this scene (shared/models.js)
    hands: 1, // max hands for hand / gesture models
    num: 3,
    th: 'เข้าเหมือง',
    en: 'Into the Mine',
    mood: 'tension',
    moodTh: 'ตึงเครียด / ร่วมมือ',
    color: '#c98a3a',
    image: 's03_mine_entrance',
    detection: 'thermal',
    fx: { dimmer: 80, intensity: 70, fadeTime: 4, crack: 0, tremor: 0, thermal: false, oreGlow: 22, fog: 35, torch: true, torchDark: 89, torchRadius: 25, torchSoft: 62, torchIntensity: 90 },
    audio: [
      { id: 'amb_mine', file: 'amb_mine', th: 'บรรยากาศในเหมือง', en: 'Mine ambience', loop: true, vol: 0.7 },
      { id: 'sfx_scan', file: 'sfx_scan', th: 'เสียงสแกนความร้อน', en: 'Thermal scan beep', loop: false, vol: 0.7 },
      { id: 'vo_capital_info', file: 'vo_capital_info', voice: true, th: 'ข้อมูลจาก Capital', en: 'Capital info VO', loop: false, vol: 1 },
    ],
    cues: [
      {
        id: '3.1',
        th: 'เดินเข้าอุโมงค์',
        en: 'Enter tunnel',
        note: 'รอทีมจับมือ/พยักหน้ากัน แล้วเริ่มเดิน → กดคิวนี้ กล้องจะค่อย ๆ เคลื่อนเข้าอุโมงค์',
        fxFade: 5,
        stage: { push: 2.2, drift: 1 },
        audio: ['amb_mine'],
        stopAudio: ['amb_hum'],
      },
      {
        id: '3.2',
        th: 'สแกนความร้อน',
        en: 'Thermal scan',
        note: 'รอนักแสดงยกเครื่องสแกน → กดคิวนี้ เปิดภาพความร้อน (พื้นที่เย็น = ฟ้า, แร่ = ร้อน)',
        fxFade: 1.2,
        fx: { thermal: true, oreGlow: 55 },
        stage: { scanHud: true },
        audio: ['sfx_scan'],
      },
      {
        id: '3.3',
        th: 'ข้อมูลจาก Capital',
        en: 'Capital info',
        note: 'กดพร้อมเสียง Capital แจ้งข้อมูลแร่ → ปิดภาพความร้อน ข้อความโฮโลขึ้น',
        fxFade: 2,
        fx: { thermal: false },
        stage: { holo: 'info', glitch: 0.2 },
        audio: ['vo_capital_info'],
      },
    ],
  },
  {
    id: 's04',
    models: ['hand'], // camera models running together in this scene (shared/models.js)
    hands: 2, // max hands for hand / gesture models
    num: 4,
    th: 'อันตรายในเหมือง',
    en: 'Dangers',
    mood: 'fear',
    moodTh: 'หวาดกลัว',
    color: '#d0473f',
    image: 's04_mine_danger',
    detection: 'body',
    fx: { dimmer: 75, intensity: 80, fadeTime: 3, crack: 0, tremor: 0, thermal: false, oreGlow: 25, fog: 55, torch: true, torchDark: 90, torchRadius: 20, torchSoft: 55, torchIntensity: 80 },
    audio: [
      { id: 'sfx_scorpions', file: 'sfx_scorpions', th: 'เสียงแมงป่อง', en: 'Scorpion skitter', loop: true, vol: 0.6 },
      { id: 'sfx_snake', file: 'sfx_snake', th: 'งูขู่ฟ่อ', en: 'Snake hiss', loop: false, vol: 0.8 },
      { id: 'sfx_bite', file: 'sfx_bite', th: 'งูฉก', en: 'Snake bite hit', loop: false, vol: 1 },
    ],
    cues: [
      {
        id: '4.1',
        th: 'แมงป่อง',
        en: 'Scorpions',
        note: 'รอนักแสดงคนแรกหยุดเดินและชี้ลงพื้น → กดคิวนี้ ดวงตาสีแดงกะพริบในความมืด',
        fxFade: 3,
        stage: { eyes: 1 },
        audio: ['sfx_scorpions'],
      },
      {
        id: '4.2',
        th: 'งูปรากฏ',
        en: 'Snake appears',
        note: 'รอทุกคนถอยหลังรวมกลุ่ม → กดคิวนี้ งูเลื้อยผ่านจอ',
        fxFade: 2,
        fx: { dimmer: 70 },
        stage: { eyes: 0.4, snake: true },
        audio: ['sfx_snake'],
        stopAudio: ['sfx_scorpions'],
      },
      {
        id: '4.3',
        th: 'งูฉก!',
        en: 'Snake bite',
        note: 'กดตรงจังหวะที่นักแสดงร้อง/ล้ม → แฟลชแดง + จอสั่น',
        fxFade: 0.3,
        stage: { snake: true, bite: true },
        audio: ['sfx_bite'],
      },
    ],
  },
  {
    id: 's05',
    models: ['gesture'], // camera models running together in this scene (shared/models.js)
    hands: 2, // max hands for hand / gesture models
    num: 5,
    th: 'พบแร่และปาฏิหาริย์',
    en: 'The Ore & the Miracle',
    mood: 'miracle',
    moodTh: 'จุดเปลี่ยน / ปาฏิหาริย์',
    color: '#ffb347',
    image: 's05_ore_chamber',
    detection: 'hand',
    fx: { dimmer: 90, intensity: 80, fadeTime: 4, crack: 0, tremor: 0, thermal: false, oreGlow: 55, fog: 40, torch: true, torchDark: 40, torchRadius: 28, torchSoft: 70, torchIntensity: 60 },
    audio: [
      { id: 'amb_ore', file: 'amb_ore', th: 'เสียงฮัมของแร่', en: 'Ore hum', loop: true, vol: 0.6 },
      { id: 'sfx_miracle', file: 'sfx_miracle', th: 'ปาฏิหาริย์รักษา', en: 'Healing miracle', loop: false, vol: 1 },
    ],
    cues: [
      {
        id: '5.1',
        th: 'พบแร่ (ภาพความร้อน)',
        en: 'Ore found — thermal',
        note: 'รอนักแสดงส่องเครื่องสแกนไปที่ผนัง → กดคิวนี้ ภาพความร้อน แร่ร้อนเรืองแสง',
        fxFade: 2,
        fx: { thermal: true, oreGlow: 100 },
        stage: { scanHud: true, orePulse: 1.5 },
        audio: ['amb_ore'],
      },
      {
        id: '5.2',
        th: 'ปาฏิหาริย์รักษา',
        en: 'Healing miracle burst',
        note: 'รอนักแสดงนำแร่แตะแผลงูกัด → กดคิวนี้ แสงอุ่นระเบิดออกจากกลางจอ',
        fxFade: 1.5,
        fx: { thermal: false, oreGlow: 65, fog: 30, torch: false },
        stage: { miracle: true, orePulse: 1 },
        audio: ['sfx_miracle'],
      },
    ],
  },
  {
    id: 's06',
    models: ['pose'], // camera models running together in this scene (shared/models.js)
    hands: 2, // max hands for hand / gesture models
    num: 6,
    th: 'แตกคอ',
    en: 'Divided',
    mood: 'conflict',
    moodTh: 'ขัดแย้ง',
    color: '#b45ad6',
    image: 's06_conflict',
    detection: 'hand',
    fx: { dimmer: 85, intensity: 70, fadeTime: 3, crack: 0, tremor: 0, thermal: false, oreGlow: 45, fog: 40 },
    audio: [
      { id: 'amb_tension', file: 'amb_tension', th: 'ดนตรีตึงเครียด', en: 'Tension drone', loop: true, vol: 0.6 },
      { id: 'sfx_heartbeat', file: 'sfx_heartbeat', th: 'เสียงหัวใจเต้น', en: 'Heartbeat', loop: true, vol: 0.6 },
    ],
    cues: [
      {
        id: '6.1',
        th: 'ทะเลาะกัน',
        en: 'Argument',
        note: 'รอประโยค "ถ้าเอาไปมากกว่านี้ เราจะรวย!" → กดคิวนี้ แสงแบ่งฝั่งอุ่น/เย็น',
        fxFade: 3,
        stage: { split: 1 },
        audio: ['amb_tension'],
        stopAudio: ['amb_ore'],
      },
      {
        id: '6.2',
        th: 'โหวต',
        en: 'Vote — one piece vs dig more',
        note: 'กดแล้วให้นักแสดง/ผู้ชมยกมือ ใช้ปุ่มโหวตในแผง Detection นับคะแนน',
        fxFade: 2,
        stage: { split: 1, vote: true },
        audio: ['sfx_heartbeat'],
      },
      {
        id: '6.3',
        th: 'ความโลภชนะ',
        en: 'Greed wins',
        note: 'เมื่อฝ่ายขุดเพิ่มชนะ → กดคิวนี้ แสงทองแดงกลืนจอ',
        fxFade: 3,
        fx: { oreGlow: 60, crack: 10 },
        stage: { greed: true },
        stopAudio: ['sfx_heartbeat'],
      },
    ],
  },
  {
    id: 's07',
    models: ['gesture', 'segment', 'gem_hand'], // camera models running together in this scene (shared/models.js)
    hands: 2, // max hands for hand / gesture models
    num: 7,
    th: 'ขุดเพิ่มและต่อสู้',
    en: 'Dig & Fight',
    mood: 'climax',
    moodTh: 'จุดไคลแมกซ์',
    color: '#ff7a2f',
    image: 's07_digging',
    detection: 'dig',
    fx: { dimmer: 90, intensity: 85, fadeTime: 2, crack: 15, tremor: 10, thermal: false, oreGlow: 50, fog: 45 },
    audio: [
      { id: 'sfx_dig', file: 'sfx_dig', th: 'เสียงขุด', en: 'Digging loop', loop: true, vol: 0.7 },
      { id: 'sfx_rumble', file: 'sfx_rumble', th: 'เสียงครืน', en: 'Rumble', loop: true, vol: 0.8 },
      { id: 'sfx_fight', file: 'sfx_fight', th: 'เสียงต่อสู้', en: 'Fight hits', loop: false, vol: 0.9 },
    ],
    cues: [
      {
        id: '7.1',
        th: 'เริ่มขุด',
        en: 'Digging begins',
        note: 'นักแสดงเริ่มท่าขุด → กดคิวนี้ แล้วกด "+ ขุด" ทุกจังหวะที่ขุด (หรือใช้กล้องตรวจท่าขุด)',
        fxFade: 2,
        stage: { sparks: 1 },
        audio: ['sfx_dig'],
        stopAudio: ['amb_tension'],
      },
      {
        id: '7.2',
        th: 'รอยร้าวลาม',
        en: 'Cracks spread',
        note: 'รอเสียงครืนแรก → กดคิวนี้ รอยร้าวขยายเอง + เริ่มสั่น',
        fxFade: 8,
        fx: { crack: 55, tremor: 25 },
        stage: { sparks: 1 },
        audio: ['sfx_rumble'],
      },
      {
        id: '7.3',
        th: 'ต่อสู้',
        en: 'Fight',
        note: 'รอนักแสดงคนแรกผลักอีกคน → กดคิวนี้ แสงกระพริบตามจังหวะต่อสู้',
        fxFade: 2,
        fx: { crack: 70, tremor: 40 },
        stage: { sparks: 1.5, strobe: 0.6 },
        audio: ['sfx_fight'],
      },
      {
        id: '7.4',
        th: 'แรงสั่นสูงสุด',
        en: 'Tremor peak',
        note: 'รอประโยค "หยุด!! เหมืองกำลังจะถล่ม" → กดคิวนี้ แรงสั่นสูงสุด หินร่วง',
        fxFade: 3,
        fx: { crack: 90, tremor: 80, fog: 60 },
        stage: { sparks: 2, strobe: 0.3 },
        stopAudio: ['sfx_dig'],
      },
    ],
  },
  {
    id: 's08',
    models: [], // camera models running together in this scene (shared/models.js)
    hands: 1, // max hands for hand / gesture models
    num: 8,
    th: 'เหมืองถล่มและตอนจบ',
    en: 'Collapse & Ending',
    mood: 'loss',
    moodTh: 'สูญเสีย',
    color: '#6d6a8a',
    image: 's08_collapse',
    detection: 'none',
    fx: { dimmer: 85, intensity: 90, fadeTime: 2, crack: 90, tremor: 100, thermal: false, oreGlow: 30, fog: 70 },
    audio: [
      { id: 'sfx_collapse', file: 'sfx_collapse', th: 'เหมืองถล่ม', en: 'Mine collapse', loop: false, vol: 1 },
      { id: 'amb_dust', file: 'amb_dust', th: 'ความเงียบหลังถล่ม', en: 'Dust settles ambience', loop: true, vol: 0.5 },
      { id: 'music_ending', file: 'music_ending', th: 'ดนตรีตอนจบ', en: 'Ending music', loop: false, vol: 0.9 },
    ],
    cues: [
      {
        id: '8.1',
        th: 'เหมืองถล่ม!',
        en: 'Collapse',
        note: 'กดทันทีที่นักแสดงล้ม/วิ่งหนี → สั่นแรงสุด หินถล่ม ฝุ่นตลบ',
        fxFade: 0.8,
        fx: { crack: 100, tremor: 100, fog: 80 },
        stage: { collapse: true, sparks: 1 },
        audio: ['sfx_collapse'],
        stopAudio: ['sfx_rumble', 'sfx_dig'],
      },
      {
        id: '8.2',
        th: 'ฝุ่นจาง',
        en: 'Dust settles',
        note: 'รอเสียงถล่มจบและนักแสดงนิ่ง → กดคิวนี้ แรงสั่นหยุด ฝุ่นค่อย ๆ จาง',
        fxFade: 7,
        fx: { tremor: 0, fog: 85, dimmer: 65, oreGlow: 15 },
        stage: { settle: true },
        audio: ['amb_dust'],
      },
      {
        id: '8.3',
        th: 'ผู้รอดชีวิตคนเดียว',
        en: 'Lone survivor',
        note: 'รอผู้รอดชีวิตลุกขึ้นยืนกลางเวที → กดคิวนี้ ลำแสงเดียวส่องลงมา',
        fxFade: 6,
        fx: { fog: 60, dimmer: 70 },
        stage: { spot: 1, settle: true },
        audio: ['music_ending'],
      },
      {
        id: '8.4',
        th: 'เฟดดำช้า ๆ',
        en: 'Slow fade to black',
        note: 'รอประโยคสุดท้ายจบ → กดคิวนี้ จอเฟดดำ 15 วินาที (จบการแสดง)',
        fxFade: 15,
        fx: { dimmer: 0 },
        stage: { spot: 1, settle: true },
        stopAudio: ['amb_dust'],
      },
    ],
  },
  {
    id: 's01b',
    after: 0, // sits right after scene 1 in the default running order
    models: [],
    hands: 1,
    num: '1.1',
    th: 'ชุดใหม่ของฉาก 1',
    en: 'Scene 1 · New set',
    mood: 'despair',
    moodTh: 'วิดีโอชุดใหม่',
    color: '#c9a45c',
    image: null,
    cover: 'video/s1b_poster.jpg',
    detection: 'none',
    fx: { dimmer: 100, intensity: 60, fadeTime: 3, crack: 0, tremor: 0, thermal: false, oreGlow: 0, fog: 0 },
    audio: [
      { id: 'music_gemini', file: 'music_gemini', th: 'เพลงใหม่ (เปิดเอง)', en: 'New music · manual', loop: false, vol: 0.8 },
    ],
    cues: [
      {
        id: 'N1',
        th: 'ปก (ค้างภาพ)',
        en: 'Cover hold',
        note: 'ภาพปกค้างวนซ้ำ · เพลงเปิดเองที่แผงเสียง',
        fxFade: 3,
        fx: {},
        stage: { drift: 0, video: 'video/s1b_cue1_cover_hold', loop: true },
        audio: [],
      },
      {
        id: 'N2',
        th: 'ซูมเข้า',
        en: 'Zoom',
        note: 'เล่นครั้งเดียวแล้วค้างภาพสุดท้าย',
        fxFade: 1.5,
        fx: {},
        stage: { drift: 0, video: 'video/s1b_cue2_zoom_match', loop: false },
        audio: [],
      },
      {
        id: 'N3',
        th: 'เมือง (วนซ้ำ)',
        en: 'City loop',
        note: 'วิดีโอเมือง วนซ้ำ',
        fxFade: 1.5,
        fx: {},
        stage: { drift: 0, video: 'video/s1b_cue3_city_loop', loop: true },
        audio: [],
      },
    ],
  },
  {
    id: 's03sp',
    after: 1, // sits right after scene 2 (Mine Entrance) in the default running order
    models: [],
    hands: 1,
    num: '2.1',
    th: 'ถ้ำแมงมุม',
    en: 'Spider Nest',
    mood: 'fear',
    moodTh: 'หวาดกลัว',
    color: '#c9a45c',
    image: null, // video set: no old picture behind it
    cover: 'video/s3sp_poster.jpg',
    detection: 'none',
    fx: { dimmer: 100, intensity: 60, fadeTime: 3, crack: 0, tremor: 0, thermal: false, oreGlow: 0, fog: 0 },
    audio: [],
    cues: [
      {
        id: 'SP1',
        th: 'เดินลึกเข้าไป (วนซ้ำ)',
        en: 'Walk in (loop)',
        note: 'เดินช้า ๆ ตามราง ใยแมงมุมแกว่ง วนซ้ำ · ปิดวนซ้ำได้ที่ปุ่มใต้คิว',
        fxFade: 3,
        fx: {},
        stage: { drift: 0, video: 'video/s3sp_cue1_walk_in', loop: true },
        audio: [],
      },
      {
        id: 'SP2',
        th: 'เผยตัวแมงมุม',
        en: 'Reveal',
        note: 'เล่นครั้งเดียวแล้วค้างภาพสุดท้าย (แมงมุม) · เปิดวนซ้ำได้ที่ปุ่มใต้คิว',
        fxFade: 1.5,
        fx: {},
        stage: { drift: 0, video: 'video/s3sp_cue2_reveal', loop: false },
        audio: [],
      },
      {
        id: 'SP3',
        th: 'แมงมุมยักษ์ (วนซ้ำ)',
        en: 'Spider loop',
        note: 'แมงมุมขยับขา หายใจเบา ๆ วนซ้ำ · ปิดวนซ้ำได้ที่ปุ่มใต้คิว',
        fxFade: 1.5,
        fx: {},
        stage: { drift: 0, video: 'video/s3sp_cue3_spider_loop', loop: true },
        audio: [],
      },
    ],
  },
  {
    id: 's03sp2',
    after: 9, // sits right after the Spider Nest scene (2.1) in the default running order
    models: [],
    hands: 1,
    num: '2.2',
    th: 'แมงมุมยักษ์',
    en: 'Giant Spider',
    mood: 'fear',
    moodTh: 'หวาดกลัว',
    color: '#c9a45c',
    image: null, // video set: no old picture behind it
    cover: 'video/s3sp2_poster.jpg',
    detection: 'none',
    fx: { dimmer: 100, intensity: 60, fadeTime: 3, crack: 0, tremor: 0, thermal: false, oreGlow: 0, fog: 0 },
    audio: [],
    cues: [
      {
        id: 'SP2.1',
        th: 'แมงมุมปรากฏตัว',
        en: 'Spider reveal',
        note: 'เล่นครั้งเดียวแล้วค้างภาพสุดท้าย (แมงมุม) · เปิดวนซ้ำได้ที่ปุ่มใต้คิว',
        fxFade: 1.5,
        fx: {},
        stage: { drift: 0, video: 'video/s3sp2_cue1_reveal', loop: false },
        audio: [],
      },
      {
        id: 'SP2.2',
        th: 'แมงมุมยักษ์ (วนซ้ำ)',
        en: 'Giant spider loop',
        note: 'แมงมุมขยับ วนซ้ำ · ปิดวนซ้ำได้ที่ปุ่มใต้คิว',
        fxFade: 1.5,
        fx: {},
        stage: { drift: 0, video: 'video/s3sp2_cue2_spider_loop', loop: true },
        audio: [],
      },
    ],
  },
  {
    id: 's_scan',
    after: 10, // sits right after the Giant Spider scene (2.2) in the default running order
    models: [],
    hands: 1,
    num: '2.3',
    th: 'สแกนแร่',
    en: 'Mineral Scan',
    mood: 'discovery',
    moodTh: 'ค้นพบ',
    color: '#39ff6a',
    image: null, // picture comes from the performer's phone (src/stage/scanlayer.js), black until it connects
    cover: 'video/mineral_scan_poster.jpg',
    detection: 'none',
    fx: { dimmer: 100, intensity: 60, fadeTime: 1, crack: 0, tremor: 0, thermal: false, oreGlow: 0, fog: 0 },
    audio: [],
    cues: [
      {
        id: 'MS1',
        th: 'ภาพสดจากมือถือ',
        en: 'Live phone scan',
        note: 'จอฉากหลังแสดงภาพสแกนจากมือถือเต็มจอ · จอดำจนกว่ามือถือจะเชื่อมต่อ · เจอแร่ = บี๊ปจากคอมพิวเตอร์ · ตั้งค่า QR/รหัสห้องที่แท็บ "สแกนแร่ · มือถือ"',
        fxFade: 0.8,
        fx: {},
        stage: { drift: 0, scan: 'live' },
        audio: [],
      },
      {
        id: 'MS2',
        th: 'วิดีโอสำรอง (อัดไว้)',
        en: 'Recorded backup',
        note: 'ใช้เมื่อภาพสดมีปัญหา · เล่นไฟล์ scenes/video/mineral_scan_backup.mp4 วนซ้ำ · กลับไปคิว MS1 เมื่อมือถือต่อได้อีกครั้ง',
        fxFade: 0.8,
        fx: {},
        stage: { drift: 0, scan: 'backup' },
        audio: [],
      },
    ],
  },
];

/**
 * HER MIND, MY MINE (new show) — one scene per group of storyboard cuts (C1…C10). Each cue is one video made from
 * the set-design pictures (docs/new-show-src/make_videos.py): "plain" = the real set, "Kate world" = the surreal set.
 * Videos that push in on an object play once and hold their last frame (loop can be switched on under the cue buttons).
 */
const HMM_RED = '#b3121f';
const HMM_BASE = SCENES.length; // index the first new scene gets
let hmmN = 0;
const hmmCue = (id, th, en, note, video, loop = false, floor = null) => ({ id, th, en, note, fxFade: 1.5, fx: {}, stage: { drift: 0, video: `video/${video}`, loop, ...(floor ? { floor: `video/${floor}` } : {}) }, audio: [] });
const hmmScene = (id, num, th, en, mood, moodTh, color, cover, cues) => ({
  id,
  show: 'hmm',
  after: HMM_BASE - 1 + hmmN++, // chained: each new scene sits right after the one before it
  models: id === 'h08' ? ['overhead'] : [], // the chair scene tracks people from above
  hands: 1,
  num,
  th,
  en,
  mood,
  moodTh,
  color,
  image: null,
  cover: `video/${cover}`,
  detection: 'none',
  fx: { dimmer: 100, intensity: 60, fadeTime: 2, crack: 0, tremor: 0, thermal: false, oreGlow: 0, fog: 0 },
  audio: [],
  cues,
});
SCENES.push(
  hmmScene('h01', 'C1', 'ฉากจริง · Kate ตาบอด', 'Reality · Blind Kate', 'present', 'ปัจจุบัน', '#8a93a6', 'h_cover_plain.jpg', [
    hmmCue('C1', 'Kate ถือลูกทรงกลม', 'Kate holds the sphere', 'ฉากจริง: Kate ตาบอดไปแล้วเพราะ overload แต่ยังถูกใช้งานอยู่ · ภาพนิ่งหายใจเบา ๆ วนซ้ำ', 'h_plain_loop', true),
  ]),
  hmmScene('h02', 'C2', 'ย้อนเวลา · Black บังคับ', 'Flashback · Black forces', 'oppression', 'กดขี่', '#c9a45c', 'h_cover_flash.jpg', [
    hmmCue('C2', 'Black บังคับให้ Kate ทำภาพ', 'Black demands the image', 'ย้อนเวลาตอน Kate ยังไม่ตาบอด · สีโทนภาพเก่า แสดงการกดขี่ของนายจ้าง · วนซ้ำ', 'h_flashback_loop', true),
  ]),
  hmmScene('h03', 'C3–5', 'โลกของ Kate 1', 'Kate World 1', 'surreal', 'เหนือจริง', HMM_RED, 'h_cover_k1.jpg', [
    hmmCue('K1', 'หุ่นลองเสื้อ', 'Mannequin', 'Kate สร้างงานกับหุ่นลองเสื้อ · ภาพเซตค่อย ๆ กลายเป็นโลกเหนือจริง แล้วซูมเข้าหุ่น (ชุดของแม่ = ความรุนแรงในครอบครัว · ตีความเป็นสัญลักษณ์)', 'h_k1_mannequin'),
    hmmCue('K2', 'นาฬิกา', 'Clock', 'Kate สร้างงานกับนาฬิกา · ซูมเข้านาฬิกา = เวลาชีวิตที่ถูกช่วงชิง', 'h_k1_clock'),
    hmmCue('K3', 'โคมไฟ', 'Lamp', 'Kate สร้างงานกับโคมไฟ · ซูมเข้าโคมไฟ', 'h_k1_lamp'),
  ]),
  hmmScene('h04', 'C6', 'ส่งงาน · ยังไม่พอ', 'Delivered · not enough', 'oppression', 'กดขี่', '#8a93a6', 'h_cover_plain.jpg', [
    hmmCue('C6', 'Black ยังไม่พอใจ', 'Black wants more', 'กลับสู่ฉากจริง: Kate ส่งงานแล้ว Black ยังไม่พอ บังคับให้ทำต่อ · วนซ้ำ', 'h_plain_loop', true),
  ]),
  hmmScene('h05', 'C7–8', 'โลกของ Kate 2', 'Kate World 2', 'surreal', 'เหนือจริง', '#7a4bd0', 'h_cover_k2.jpg', [
    hmmCue('K4', 'กรอบภาพ', 'Picture frame', 'Kate สร้างงานกับกรอบภาพ · โลกสีสันจัดขึ้น ซูมเข้ากรอบ', 'h_k2_frame'),
    hmmCue('K5', 'เก้าอี้', 'Chair', 'Kate สร้างงานกับเก้าอี้ · โลกมืดและแดงขึ้น ซูมเข้าเก้าอี้ (มือที่ยื่นออกมา = การคุกคาม · ตีความเป็นสัญลักษณ์)', 'h_k3_chair'),
  ]),
  hmmScene('h06', 'C9', 'Overload · ดึงภาพจากหัว', 'Overload · extraction', 'crisis', 'วิกฤต', '#d93a4a', 'h_cover_over.jpg', [
    hmmCue('O1', 'โลกเต็มรูปแบบ', 'Full surreal world', 'Kate overload ตาบอด · Black ใช้เทคโนโลยีดึงภาพในหัวมาใช้ต่อ · เซตเต็มไปด้วยภาพเหนือจริง วนซ้ำ', 'h_overload_loop', true),
    hmmCue('O2', 'ดวงตาบนพื้น', 'The eye', 'ซูมเข้าดวงตาใหญ่บนพื้น = ถูกจับตามอง · เล่นครั้งเดียวแล้วค้าง', 'h_overload_eye'),
  ]),
  hmmScene('h07', 'C10', 'กลับฉากแรก · จบ', 'Back to the start · end', 'present', 'ปัจจุบัน', '#8a93a6', 'h_cover_plain.jpg', [
    hmmCue('C10', 'Kate ยังถูกใช้งานอยู่', 'Kate is still used', 'จบที่ฉากจริง: Kate ปัจจุบันที่โดนใช้งานอยู่ · วนซ้ำ', 'h_plain_loop', true),
  ]),
  // SCENE ของเก้าอี้ — Real world: เก้าอี้ = อำนาจที่ล่วงละเมิดพื้นที่ปลอดภัย · Kate world: มือยื่นออกมาจากเก้าอี้ (ตีความเป็นสัญลักษณ์ ไม่แสดงความรุนแรงตรง ๆ)
  hmmScene('h08', 'K-เก้าอี้', 'เก้าอี้ · มือที่ยื่นมา', 'The chair · reaching hands', 'dread', 'หวาดระแวง', '#b3121f', 'h_cover_chair.jpg', [
    hmmCue('CH1', 'Kate นั่งเก้าอี้', 'Kate in the chair', 'ภาพพื้นของฉากเก้าอี้ (ฉายลงพื้น) · ภาพฉากหลังเก็บแยกไว้ · วนซ้ำ · รอนักแสดงเข้า', 'h_chair_back_loop', true, 'h_chair_floor_loop'),
    hmmCue('CH2', 'มือยื่นเข้ามา', 'Hands reach', 'เปิดพื้นโหมด "มือจากเงา" (ปุ่มในแท็บจอพื้น): มือเงายื่นมาหาตัวนักแสดงที่เดินบนพื้น · ยืนนิ่ง = มือเข้าใกล้และจับ · ขยับเร็ว = มือหดหนี', 'h_chair_back_loop', true, 'h_chair_floor_loop'),
  ]),
);

// The show is now ONLY the chair scene (h08), projected onto the floor: every other built-in scene is taken out of the show.
// (flag only, the old definitions stay in the file so nothing else shifts)
for (const s of SCENES) if (s.id !== 'h08') s.deleted = true;

/** Flattened cue list helpers */
export function cueAt(sceneIndex, cueIndex) {
  const s = SCENES[sceneIndex];
  return s ? s.cues[cueIndex] || null : null;
}

/** Stage modifiers of the live cue; a manualOnly cue entered via its scene button stays quiet. */
export function cueStageFor(state) {
  const cue = cueAt(state.scene, state.cue);
  if (!cue || (cue.manualOnly && !state.cueManual)) return {};
  return cue.stage || {};
}

export function nextPos(pos, order = null) {
  const ord = order || SCENES.map((_, i) => i);
  if (!pos || pos.scene < 0) return ord.length ? { scene: ord[0], cue: 0 } : null;
  const s = SCENES[pos.scene];
  if (pos.cue + 1 < s.cues.length) return { scene: pos.scene, cue: pos.cue + 1 };
  const at = ord.indexOf(pos.scene);
  if (at >= 0 && at + 1 < ord.length) return { scene: ord[at + 1], cue: 0 };
  return null; // end of show
}

export function prevPos(pos, order = null) {
  const ord = order || SCENES.map((_, i) => i);
  if (!pos || pos.scene < 0) return null;
  if (pos.cue > 0) return { scene: pos.scene, cue: pos.cue - 1 };
  const at = ord.indexOf(pos.scene);
  if (at > 0) return { scene: ord[at - 1], cue: SCENES[ord[at - 1]].cues.length - 1 };
  return null;
}

/** Collect every audio entry across scenes (by id). */
export function allAudio() {
  const out = [];
  SCENES.forEach((s) => s.audio.forEach((a) => out.push({ ...a, scene: s.num })));
  return out;
}

/** Hologram/caption text shown by outputs for stage.holo keys. */
export const HOLO_TEXT = {
  transmission: {
    kicker: 'CAPITAL // TRANSMISSION',
    th: 'เราต้องการแร่เพียงก้อนเดียว เพื่อรักษาสมดุลของทุกสิ่ง',
    en: 'We need only one piece — to keep the balance of all.',
  },
  mission: {
    kicker: 'MISSION ASSIGNED',
    th: 'ภารกิจ: นำแร่รักษากลับมา 1 ก้อน',
    en: 'Retrieve ONE healing mineral. Return to the Capital.',
  },
  info: {
    kicker: 'CAPITAL // DATA LINK',
    th: 'แร่มีอุณหภูมิสูงกว่าหินรอบข้าง — ตามความร้อนไป',
    en: 'The ore runs hot. Follow the heat.',
  },
};
