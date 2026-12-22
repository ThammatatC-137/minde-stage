/**
 * Mineral Scan layer (backdrop output only).
 *
 * Owns the phone link for as long as the backdrop page is open (see shared/scanlink.js), so leaving the
 * scene and coming back needs no new pairing. The picture is only SHOWN while the live cue is a scan
 * cue (cue.stage.scan = 'live' | 'backup'):
 *   live    the phone's stream, full screen; plain black while the phone is not connected
 *   backup  a recorded clip (scenes/video/mineral_scan_backup.mp4|webm) looping
 * The beep plays on this computer when the phone reports a mineral (and "beep" is on in the operator panel).
 */
import { ScanReceiver } from '../shared/scanlink.js';
import { cueStageFor } from '../shared/scenes.js';
import { scoped } from '../shared/protocol.js';

const BACKUPS = ['./scenes/video/mineral_scan_backup.mp4', './scenes/video/mineral_scan_backup.webm'];

const PV_CHANNEL = scoped('minde-scan-preview');
const PV_MS = 140; // preview frame interval
const PV_W = 480;

export class ScanLayer {
  /** preview = the small PGM monitor inside the operator page: it cannot own the pairing, so the real backdrop window sends it small frames */
  constructor({ preview = false } = {}) {
    this.preview = preview;
    this.el = document.createElement('div');
    this.el.className = 'scan-layer';
    this.live = this.makeVideo();
    this.backup = this.makeVideo();
    this.backup.loop = true;
    this.el.append(this.live, this.backup);
    if (preview) this.initPreview();
    else this.initFeed();
    document.body.insertBefore(this.el, document.getElementById('captions'));

    this.room = '';
    this.rx = null;
    this.link = { state: 'idle', live: false, detail: '' };
    this.hasStream = false;
    this.mode = null; // 'live' | 'backup' | null (scan cue showing)
    this.beepOn = true;
    this.lastTest = null;
    this.mineral = false;
    this.ac = null;
    this.backupIdx = 0;
    this.backupOk = null; // null = not tried yet

    const unlock = () => this.unlockAudio();
    ['pointerdown', 'keydown', 'touchstart'].forEach((t) => window.addEventListener(t, unlock, true));
  }

  /* ---- PGM preview: small JPEG frames from the real backdrop window (same browser only) ---- */
  initPreview() {
    this.pv = document.createElement('img');
    this.pv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;visibility:hidden';
    this.el.append(this.pv);
    this.bc = new BroadcastChannel(PV_CHANNEL);
    this.pvAt = 0;
    this.bc.onmessage = (e) => {
      if (e.data?.t !== 'frame') return;
      this.pvAt = performance.now();
      this.pv.src = e.data.img;
      this.render();
    };
    const want = () => this.bc.postMessage({ t: 'want' });
    want();
    setInterval(want, 2000);
    setInterval(() => this.pv.style.visibility !== 'hidden' && performance.now() - this.pvAt > 1500 && this.render(), 500);
  }

  initFeed() {
    this.bc = new BroadcastChannel(PV_CHANNEL);
    this.wantAt = 0;
    this.bc.onmessage = (e) => e.data?.t === 'want' && (this.wantAt = performance.now());
    this.cv = document.createElement('canvas');
    setInterval(() => {
      if (this.mode !== 'live' || !this.hasStream || performance.now() - this.wantAt > 5000) return;
      const v = this.live;
      if (!v.videoWidth) return;
      this.cv.width = PV_W;
      this.cv.height = Math.round((PV_W * v.videoHeight) / v.videoWidth);
      this.cv.getContext('2d').drawImage(v, 0, 0, this.cv.width, this.cv.height);
      this.bc.postMessage({ t: 'frame', img: this.cv.toDataURL('image/jpeg', 0.6) });
    }, PV_MS);
  }

  makeVideo() {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.autoplay = true;
    return v;
  }

  /** called with every show state */
  setState(state) {
    const scan = state.scan || {};
    this.beepOn = scan.beep !== false;
    const room = scan.room || '';
    if (room !== this.room) this.preview ? (this.room = room) : this.setRoom(room);
    if (this.lastTest === null) this.lastTest = scan.test || 0;
    else if ((scan.test || 0) !== this.lastTest) {
      this.lastTest = scan.test || 0;
      this.beep(true);
    }
    const stage = state.blackout ? {} : cueStageFor(state);
    const mode = state.scene >= 0 && (stage.scan === 'live' || stage.scan === 'backup') ? stage.scan : null;
    this.mode = mode;
    const dim = (state.fx?.dimmer ?? 100) / 100;
    this.el.style.opacity = mode ? String(Math.max(0, Math.min(1, dim))) : '0';
    this.el.classList.toggle('on', !!mode);
    this.render();
  }

  setRoom(room) {
    this.rx?.stop();
    this.rx = null;
    this.room = room;
    this.hasStream = false;
    this.live.srcObject = null;
    this.mineral = false;
    if (!room) {
      this.link = { state: 'idle', live: false, detail: '' };
      return;
    }
    this.rx = new ScanReceiver(room, {
      onStream: (stream) => {
        this.hasStream = !!stream;
        this.live.srcObject = stream || null;
        if (stream) this.live.play().catch(() => {});
        else this.mineral = false;
        this.render();
      },
      onData: (m) => this.onData(m),
      onStatus: (s) => (this.link = s),
    });
  }

  onData(m) {
    if (!m || m.t !== 'mineral') return;
    const on = !!m.on;
    if (on && !this.mineral) this.beep();
    this.mineral = on;
  }

  render() {
    const showLive = this.mode === 'live' && this.hasStream;
    this.live.style.visibility = showLive ? 'visible' : 'hidden';
    if (this.pv) this.pv.style.visibility = this.mode === 'live' && performance.now() - this.pvAt < 1500 ? 'visible' : 'hidden';
    const showBackup = this.mode === 'backup';
    this.backup.style.visibility = showBackup ? 'visible' : 'hidden';
    if (showBackup) {
      if (!this.backup.src) this.loadBackup();
      this.backup.play().catch(() => {});
    } else if (!this.backup.paused) {
      this.backup.pause();
    }
  }

  loadBackup() {
    this.backup.onerror = () => {
      // try the next file name; both missing -> stay black (the operator sees the warning in the panel)
      this.backupIdx++;
      if (this.backupIdx < BACKUPS.length) {
        this.backup.src = BACKUPS[this.backupIdx];
        this.backup.play().catch(() => {});
      } else this.backupOk = false;
    };
    this.backup.onloadeddata = () => (this.backupOk = true);
    this.backup.src = BACKUPS[this.backupIdx];
  }

  /* ---------------- beep (Web Audio, no sound files) ---------------- */
  unlockAudio() {
    try {
      this.ac ||= new (window.AudioContext || window.webkitAudioContext)();
      if (this.ac.state !== 'running') this.ac.resume();
    } catch {
      /* no audio */
    }
  }

  /** three short beeps; `force` = operator's test button (works whatever the scene) */
  beep(force = false) {
    if (this.preview) return; // only the real backdrop window makes sound
    if (!force && (!this.beepOn || this.mode !== 'live')) return;
    this.unlockAudio();
    if (!this.ac) return;
    for (let i = 0; i < 3; i++) this.tone(1480, this.ac.currentTime + i * 0.2, 0.12);
  }

  tone(freq, at, dur) {
    const ac = this.ac;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = 'square';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.22, at + 0.01);
    g.gain.setValueAtTime(0.22, at + dur - 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(ac.destination);
    o.start(at);
    o.stop(at + dur + 0.02);
  }

  /** small status object for the operator (sent with the heartbeat) */
  status() {
    return {
      room: this.room,
      link: this.link.state,
      live: !!this.link.live && this.hasStream,
      detail: this.link.detail || '',
      mineral: this.mineral,
      audio: this.ac?.state === 'running',
      backup: this.backupOk,
      showing: this.mode,
    };
  }
}
