/**
 * Detection bus — the seam where a camera module plugs in next round.
 *
 * Every detector (manual buttons today, camera/ML tomorrow) emits the SAME events:
 *   detection.emit('dig')                          one digging motion
 *   detection.emit('vote', { side: 'one'|'more' }) one raised hand for a side
 *   detection.emit('hand')                         hand raised / gesture trigger
 *   detection.emit('body')                         body enters zone / pose trigger
 *   detection.emit('heat', { level: 0..1 })        thermal reading (optional)
 *
 * A camera module registers itself with:
 *   detection.registerDetector({
 *     id: 'webcam-mediapipe', name: 'Webcam',
 *     modes: ['hand', 'body', 'dig'],
 *     start(mode, emit) { ... call emit(type, detail) ... },   // called on mode change
 *     stop() { ... },
 *   });
 * and the operator console will show it as connected and route its events exactly like
 * the manual fallback buttons.
 */
export class DetectionBus extends EventTarget {
  constructor() {
    super();
    this.detectors = new Map();
    this.mode = 'none';
  }

  emit(type, detail = {}, source = 'manual') {
    this.dispatchEvent(new CustomEvent('detect', { detail: { type, source, ...detail, t: Date.now() } }));
  }

  registerDetector(det) {
    this.detectors.set(det.id, det);
    this.dispatchEvent(new Event('detectors'));
    if (this.mode !== 'none' && det.modes?.includes(this.mode)) this._start(det);
  }

  unregisterDetector(id) {
    const det = this.detectors.get(id);
    if (det) det.stop?.();
    this.detectors.delete(id);
    this.dispatchEvent(new Event('detectors'));
  }

  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    for (const det of this.detectors.values()) {
      det.stop?.();
      if (mode !== 'none' && det.modes?.includes(mode)) this._start(det);
    }
  }

  _start(det) {
    try {
      det.start?.(this.mode, (type, detail) => this.emit(type, detail, det.id));
    } catch (err) {
      console.warn('[detection] detector failed', det.id, err);
    }
  }

  get connected() {
    return this.detectors.size > 0;
  }
}

export const detection = new DetectionBus();
// handy for testing from DevTools: window.mindeDetection.emit('dig')
window.mindeDetection = detection;
