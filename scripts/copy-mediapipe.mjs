// Copies MediaPipe Tasks Vision wasm runtime into public/mediapipe/ so the
// operator page can load it offline (no CDN at the venue). Runs on postinstall.
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const dst = resolve(root, 'public/mediapipe');
if (!existsSync(src)) {
  console.warn('[copy-mediapipe] @mediapipe/tasks-vision not installed yet — skipped');
  process.exit(0);
}
mkdirSync(dst, { recursive: true });
for (const f of readdirSync(src)) cpSync(resolve(src, f), resolve(dst, f));
console.log(`[copy-mediapipe] copied ${readdirSync(src).length} files -> public/mediapipe/`);
const models = resolve(root, 'public/models');
for (const m of ['hand_landmarker.task', 'gesture_recognizer.task', 'pose_landmarker_lite.task', 'pose_landmarker_full.task', 'blaze_face_short_range.tflite', 'efficientdet_lite0.tflite', 'selfie_segmenter.tflite']) {
  if (!existsSync(resolve(models, m))) console.warn(`[copy-mediapipe] missing public/models/${m} — see README (download once with curl)`);
}
