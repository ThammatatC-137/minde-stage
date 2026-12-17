/**
 * Sound for the scene effects, only while the operator is the one moving them:
 *   dig / cracks up -> a short dig burst · shake -> rumble · ore light -> ore hum · fog / dust -> wind
 * A scene or cue change can quieten or stop a loop, never start one.
 */
const LOOPS = { tremor: 'sfx_rumble', oreGlow: 'amb_ore', fog: 'wind' };
const UI_DIGS = ['ปุ่มเอฟเฟกต์', 'keyboard', 'button', 'manual']; // camera digs stay silent

export class FxSound {
  constructor(show, deck) {
    this.show = show;
    this.deck = deck;
    this.on = localStorage.getItem('minde-stage:fx-sound') !== 'off';
    const make = (file, loop) => {
      const a = new Audio(`./audio/${file}.mp3`);
      a.loop = loop;
      a.preload = 'auto';
      return a;
    };
    this.loops = Object.fromEntries(Object.entries(LOOPS).map(([k, f]) => [k, make(f, true)]));
    this.burst = make('sfx_dig', false);
    this.burstTimer = 0;

    const after = (name, then) => {
      const f = show[name];
      show[name] = (...args) => {
        const before = show.state.fx.crack || 0;
        const r = f(...args);
        if (r !== false) then(args, before);
        return r;
      };
    };
    after('setFx', ([key, value], before) => {
      if (key === 'crack' && value > before) this.dig();
      else if (this.loops[key]) this.follow(key, true);
    });
    after('dig', ([source = 'manual']) => UI_DIGS.includes(source) && this.dig());
    show.addEventListener('change', () => Object.keys(this.loops).forEach((k) => this.follow(k, false)));
    deck.addEventListener('change', () => Object.keys(this.loops).forEach((k) => this.follow(k, false)));
  }

  volume(v) {
    return Math.max(0, Math.min(1, v * this.deck.master));
  }

  follow(key, mayStart) {
    const a = this.loops[key];
    const level = (this.show.state.fx[key] || 0) / 100;
    if (!this.on || !level || this.show.state.blackout) return a.pause();
    a.volume = this.volume(0.15 + level * 0.85);
    if (mayStart && a.paused) a.play().catch(() => {});
  }

  dig() {
    if (!this.on) return;
    clearTimeout(this.burstTimer);
    this.burst.volume = this.volume(0.9);
    if (this.burst.paused) {
      this.burst.currentTime = 0;
      this.burst.play().catch(() => {});
    }
    this.burstTimer = setTimeout(() => this.burst.pause(), 1100);
  }

  stopAll() {
    Object.values(this.loops).forEach((a) => a.pause());
    this.burst.pause();
  }

  setOn(on) {
    this.on = on;
    localStorage.setItem('minde-stage:fx-sound', on ? 'on' : 'off');
    if (!on) this.stopAll();
  }
}
