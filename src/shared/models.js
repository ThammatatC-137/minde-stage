/**
 * MediaPipe model registry (all files live in public/models/, fetched once with `npm run fetch-models`).
 * Each scene picks its models (scenes.js `models`, operator overrides in localStorage).
 *
 *   kind     -> which MediaPipe task class runs it (see operator/camera.js)
 *   torch    -> what the detection drives on stage
 *   speed    -> rough cost hint on a laptop iGPU (1 fast … 3 heavy)
 *   delegate -> preferred MediaPipe delegate (default GPU, falls back to the other one)
 *
 * A scene can run SEVERAL models together (scenes.js `models: [...]`); one of them ("torch")
 * drives the torch pools, the others do their own jobs (gestures, silhouette, CAM overlays).
 */
export const MODELS = [
  {
    id: 'off',
    short: 'ปิด',
    color: '#888', // overlay colour in the CAM monitor
    th: 'ปิด',
    en: 'Off',
    detects: 'ไม่ตรวจจับ · no detection',
    drives: 'ไฟฉายจากเมาส์เท่านั้น',
    speed: 0,
  },
  {
    id: 'hand',
    retired: true, // duplicate of another backdrop model: removed from the pickers (floor camera uses its own detector)
    short: 'ไฟฉายมือ',
    color: '#7fdcff', // overlay colour in the CAM monitor
    kind: 'hand',
    file: 'hand_landmarker.task',
    th: 'ไฟฉายตามมือ',
    en: 'Hand landmarks',
    detects: 'มือ 2 มือ · 21 จุด/มือ',
    drives: 'ไฟฉายตามฝ่ามือ (2 วง)',
    speed: 1,
  },
  {
    id: 'gesture',
    short: 'ไฟฉาย+ท่ามือ',
    color: '#ff9de2', // overlay colour in the CAM monitor
    kind: 'gesture',
    file: 'gesture_recognizer.task',
    th: 'ไฟฉายตามมือ + ท่ามือสั่งเอฟเฟกต์',
    en: 'Gesture recognizer',
    detects: 'มือ + ท่า (กำ แบ ชี้ V ยกนิ้ว)',
    drives: 'ไฟฉายตามมือ + ท่ามือสั่งเอฟเฟกต์',
    speed: 2,
  },
  {
    id: 'pose',
    short: 'ไฟฉายตัว',
    color: '#b48cff', // overlay colour in the CAM monitor
    kind: 'pose',
    file: 'pose_landmarker_lite.task',
    th: 'ไฟฉายตามตัว (เร็ว)',
    en: 'Pose lite',
    detects: 'โครงร่างคน 33 จุด · 2 คน',
    drives: 'ไฟฉายที่กลางลำตัว',
    speed: 1,
  },
  {
    id: 'spot_person',
    short: 'สปอตตามตัว',
    color: '#fff0a0', // overlay colour in the CAM monitor
    kind: 'posespot', // pose landmarker (lite); shares the task with 'pose' / 'pose_hand'
    file: 'pose_landmarker_lite.task',
    th: 'สปอตไลท์ตามตัว',
    en: 'Person spotlight',
    detects: 'ตัวคนทั้งตัว (กรอบหัวถึงเท้า) · สูงสุด 2 คน · จำว่าใครเป็นใคร',
    drives: 'สปอตไลท์วงรีคลุมทั้งตัว ขนาดตามระยะ (ไกล = เล็ก) — แยกจากไฟฉายมือ',
    hint: 'เหมาะกับฉากที่นักแสดงเดิน/พูด เช่น ฉาก 2 (Capital), 6 (แตกคอ), 8 (ตอนจบ) · ใช้คู่กับไฟฉายมือในฉากเดียวกันได้',
    speed: 1,
  },
  {
    id: 'overhead',
    short: 'คนมุมบน',
    color: '#7fe3a0',
    kind: 'overhead',
    virtual: true, // runs in the floor console (motion / person finder on the main camera), no model file to load
    th: 'ตามคนจากมุมบน (ฉายลงพื้น)',
    en: 'Overhead people tracking',
    detects: 'คนบนพื้น 2–3 คน จากกล้องที่แขวนมองลง (จับการเคลื่อนไหว) · เลือกตามใครได้',
    drives: 'เอฟเฟกต์พื้น (รอยเลือดตามเดิน / มือจากเงา / ฝุ่น)',
    hint: 'เปิดตัวนี้ = เริ่มติดตามคนบนพื้น · วิธีจับ/ตามใคร/จำพื้นว่าง อยู่ด้านบนของแท็บนี้',
    speed: 1,
  },
  {
    id: 'pose_full',
    retired: true, // duplicate of another backdrop model: removed from the pickers (floor camera uses its own detector)
    short: 'ไฟฉายตัว+',
    color: '#8f7dff', // overlay colour in the CAM monitor
    kind: 'pose',
    file: 'pose_landmarker_full.task',
    th: 'ไฟฉายตามตัว (แม่น)',
    en: 'Pose full',
    detects: 'โครงร่างคน 33 จุด · แม่นกว่า',
    drives: 'ไฟฉายที่กลางลำตัว',
    speed: 2,
  },
  {
    id: 'pose_hand',
    retired: true, // duplicate of another backdrop model: removed from the pickers (floor camera uses its own detector)
    short: 'ไฟฉายตัวไกล',
    color: '#ffa0c8', // overlay colour in the CAM monitor
    kind: 'posehand', // pose landmarker (lite); shares the task with 'pose' when both run
    file: 'pose_landmarker_lite.task',
    th: 'ไฟฉายตามตัว ระยะไกล (ลำแสงจากด้านบน)',
    en: 'Long-range body beam',
    detects: 'ตัวคน · จับได้แม้ยืนไกลหลายเมตร',
    drives: 'ลำแสงยาวส่องจากด้านบนลงมาที่ตัวคน',
    speed: 1,
  },
  {
    id: 'face',
    delegate: 'CPU', // tiny model: CPU is as fast here, warms up in <0.2 s and leaves the GPU to the torch model
    short: 'ไฟฉายหน้า',
    color: '#7dffb0', // overlay colour in the CAM monitor
    kind: 'face',
    file: 'blaze_face_short_range.tflite',
    th: 'ไฟฉายตามใบหน้า',
    en: 'Face detector',
    detects: 'ใบหน้า (ระยะใกล้ ~2 ม.)',
    drives: 'ไฟฉายที่ใบหน้า',
    speed: 1,
  },
  {
    id: 'object',
    retired: true, // duplicate of another backdrop model: removed from the pickers (floor camera uses its own detector)
    short: 'ไฟฉายคน/วัตถุ',
    color: '#ffe07a', // overlay colour in the CAM monitor
    kind: 'object',
    file: 'efficientdet_lite0.tflite',
    th: 'ไฟฉายตามคน (ตรวจวัตถุ)',
    en: 'Object detector',
    detects: 'คนและวัตถุ 80 ชนิด (กรอบ)',
    drives: 'ไฟฉายที่ตัวคน (person)',
    speed: 3,
  },
  {
    id: 'segment',
    delegate: 'CPU', // tiny model: CPU is as fast here, warms up in <0.2 s and leaves the GPU to the torch model
    short: 'ไฟส่องรูปร่าง',
    color: '#5ab0ff', // overlay colour in the CAM monitor
    kind: 'segment',
    file: 'selfie_segmenter.tflite',
    th: 'ไฟส่องตามรูปร่างคน',
    en: 'Selfie segmenter',
    detects: 'แยกร่างคนออกจากพื้นหลัง',
    drives: 'ไฟส่องเป็นรูปร่างคนบนจอ',
    speed: 2,
  },
  {
    id: 'gem_hand',
    short: 'อัญมณีบนมือ',
    color: '#ffd27a', // overlay colour in the CAM monitor
    kind: 'gemhand', // shares the gesture / hand task when one of them runs
    file: 'hand_landmarker.task',
    th: 'อัญมณีบนมือ',
    en: 'Gem on hand',
    detects: 'ชูมือแบ · 2 มือ',
    drives: 'อัญมณีลอยอยู่บนฝ่ามือ บนจอ Backdrop',
    speed: 1,
  },
];

export const MODEL_BY_ID = Object.fromEntries(MODELS.map((m) => [m.id, m]));
export const modelInfo = (id) => MODEL_BY_ID[id] || MODEL_BY_ID.off;
/** models that produce torch points (everything except the silhouette segmenter) */
export const isPointModel = (id) => !!MODEL_BY_ID[id]?.kind && MODEL_BY_ID[id].kind !== 'overhead' && MODEL_BY_ID[id].kind !== 'segment' && MODEL_BY_ID[id].kind !== 'gemhand';
/** models that follow HANDS: the scene's hand count applies (1 = HandLock follows one hand) */
export const isHandModel = (id) => id === 'hand' || id === 'gesture';
/** selectable models (no 'off' — an empty list means off) */
export const CAMERA_MODELS = MODELS.filter((m) => m.id !== 'off' && !m.retired);

/**
 * Gesture → action mappings (gesture recognizer only). `scenes` are scene indexes (0-based);
 * empty = any scene. Each one has its own toggle in the Models tab. ALL OFF by default (round 7:
 * the show is fully manual — the operator opts in per action).
 */
export const GESTURE_ACTIONS = [
  { id: 'fist-dig', gesture: 'Closed_Fist', action: 'dig', scenes: [6], th: 'กำมือ → ขุด', en: 'Fist → dig (scene 7)', on: false },
  { id: 'palm-miracle', gesture: 'Open_Palm', action: 'miracle', scenes: [4], th: 'แบมือ → ปาฏิหาริย์', en: 'Open palm → miracle (scene 5)', on: false },
  { id: 'victory-flash', gesture: 'Victory', action: 'flash', scenes: [], th: 'ชู V → แฟลช', en: 'Victory → flash (any scene)', on: false },
  { id: 'up-hit', gesture: 'Pointing_Up', action: 'hit', scenes: [], th: 'ชี้ขึ้น → กระแทก', en: 'Point up → shake hit (any)', on: false },
];
