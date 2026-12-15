import { HOLO_TEXT, cueAt, cueStageFor } from '../shared/scenes.js';

const SIGNAL_TEXT = {
  kicker: 'INCOMING SIGNAL ▲▲▲',
  th: 'กำลังรับสัญญาณจาก Capital…',
  en: 'Receiving transmission from the Capital',
};

/** DOM layers over the WebGL canvas: hologram captions, vote tally, thermal HUD. */
export class Overlays {
  constructor(profile) {
    this.profile = profile;
    this.holo = document.getElementById('holo');
    this.vote = document.getElementById('vote');
    this.hud = document.getElementById('scanhud');
    this.voteOne = document.getElementById('vote-one');
    this.voteMore = document.getElementById('vote-more');
    this.voteOneN = document.getElementById('vote-one-n');
    this.voteMoreN = document.getElementById('vote-more-n');
    this.hudTemp = document.getElementById('hud-temp');
    this.hudOre = document.getElementById('hud-ore');
    this.holoKey = null;
    this.t = 0;
  }

  update(state) {
    const st = cueStageFor(state);
    const showCaptions = this.profile.captions && state.captions !== false && !state.blackout;

    // hologram caption
    let key = null;
    let text = null;
    if (st.holo && HOLO_TEXT[st.holo]) {
      key = st.holo;
      text = HOLO_TEXT[st.holo];
    } else if (st.signal) {
      key = 'signal';
      text = SIGNAL_TEXT;
    }
    if (!showCaptions) key = null;
    if (key !== this.holoKey) {
      this.holoKey = key;
      this.holo.classList.remove('on');
      if (key) {
        this.holo.querySelector('.holo-kicker').textContent = text.kicker;
        this.holo.querySelector('.holo-th').textContent = text.th;
        this.holo.querySelector('.holo-en').textContent = text.en;
        this.holo.dataset.kind = key;
        this.holo.dataset.scene = String(state.scene + 1);
        void this.holo.offsetWidth; // restart CSS animation
        this.holo.classList.add('on');
      }
    }

    // vote tally (scene 6)
    const showVote = showCaptions && !!st.vote && this.profile.id !== 'holo';
    this.vote.classList.toggle('on', showVote);
    if (showVote) {
      const one = state.vote?.one || 0;
      const more = state.vote?.more || 0;
      const total = Math.max(1, one + more);
      this.voteOne.style.setProperty('--p', `${(one / total) * 100}%`);
      this.voteMore.style.setProperty('--p', `${(more / total) * 100}%`);
      this.voteOneN.textContent = one;
      this.voteMoreN.textContent = more;
    }

    // thermal HUD
    const thermal = !!state.fx?.thermal && this.profile.id === 'backdrop' && !state.blackout;
    this.hud.classList.toggle('on', thermal);
    this.oreMode = !!st.orePulse && st.orePulse > 1;
    this.hud.classList.toggle('ore', this.oreMode);
  }

  /** cheap per-frame text animation for the HUD (called ~4x/s) */
  tick() {
    if (!this.hud.classList.contains('on')) return;
    this.t += 1;
    const base = this.oreMode ? 812 : 14;
    const jitter = (Math.sin(this.t * 1.7) + Math.sin(this.t * 0.37)) * (this.oreMode ? 9 : 0.6);
    this.hudTemp.textContent = `${(base + jitter).toFixed(1)}°C`;
    this.hudOre.textContent = this.oreMode ? 'ORE SIGNATURE DETECTED' : 'SCANNING · NO SIGNATURE';
  }
}
