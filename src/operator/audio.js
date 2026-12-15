import { allAudio } from '../shared/scenes.js';

const MASTER_KEY = 'minde-stage:audio-master';

/**
 * Audio deck — plays cue sounds on the operator machine from public/audio/<file>.mp3.
 * Missing files are detected (error event / 404) and marked 'missing' instead of throwing.
 */
export class AudioDeck extends EventTarget {
  constructor() {
    super();
    this.master = parseFloat(localStorage.getItem(MASTER_KEY) ?? '0.9');
    if (!Number.isFinite(this.master)) this.master = 0.9;
    this.items = new Map();
    for (const a of allAudio()) {
      this.items.set(a.id, { ...a, el: null, status: 'loading', gain: 1, volume: a.vol ?? 1, fadeTimer: 0 });
    }
    this.scan();
  }

  scan() {
    for (const it of this.items.values()) {
      if (it.el) {
        it.el.pause();
        it.el.removeAttribute('src');
        it.el.load();
      }
      const el = new Audio();
      el.preload = 'auto';
      el.loop = !!it.loop;
      it.el = el;
      it.status = 'loading';
      el.addEventListener('loadedmetadata', () => {
        it.status = 'ready';
        this.emit();
      });
      el.addEventListener('error', () => {
        it.status = 'missing';
        this.emit();
      });
      el.addEventListener('ended', () => this.emit());
      el.addEventListener('play', () => this.emit());
      el.addEventListener('pause', () => this.emit());
      el.src = `./audio/${it.file}.mp3`;
      this.applyVolume(it);
    }
    this.emit();
  }

  emit() {
    clearTimeout(this._emitT);
    this._emitT = setTimeout(() => this.dispatchEvent(new Event('change')), 16);
  }

  get(id) {
    return this.items.get(id);
  }

  applyVolume(it) {
    if (it.el) it.el.volume = Math.max(0, Math.min(1, it.volume * this.master * it.gain));
  }

  isPlaying(id) {
    const it = this.items.get(id);
    return !!(it && it.el && !it.el.paused && !it.el.ended);
  }

  /** returns true if playback started */
  play(id, { restart = true } = {}) {
    const it = this.items.get(id);
    if (!it || it.status !== 'ready') return false;
    clearInterval(it.fadeTimer);
    it.gain = 1;
    this.applyVolume(it);
    if (restart) it.el.currentTime = 0;
    const p = it.el.play();
    if (p && p.catch) p.catch((err) => console.warn('[audio] play blocked', id, err));
    return true;
  }

  stop(id, fadeMs = 600) {
    const it = this.items.get(id);
    if (!it || !it.el || it.el.paused) return false;
    clearInterval(it.fadeTimer);
    if (fadeMs <= 0) {
      it.el.pause();
      return true;
    }
    const t0 = performance.now();
    const g0 = it.gain;
    it.fadeTimer = setInterval(() => {
      const x = Math.min(1, (performance.now() - t0) / fadeMs);
      it.gain = g0 * (1 - x);
      this.applyVolume(it);
      if (x >= 1) {
        clearInterval(it.fadeTimer);
        it.el.pause();
        it.gain = 1;
        this.applyVolume(it);
      }
    }, 30);
    return true;
  }

  stopAll(fadeMs = 400) {
    let n = 0;
    for (const id of this.items.keys()) if (this.stop(id, fadeMs)) n++;
    return n;
  }

  setVolume(id, v) {
    const it = this.items.get(id);
    if (!it) return;
    it.volume = v;
    this.applyVolume(it);
  }

  setMaster(v) {
    this.master = v;
    localStorage.setItem(MASTER_KEY, String(v));
    for (const it of this.items.values()) this.applyVolume(it);
  }
}
