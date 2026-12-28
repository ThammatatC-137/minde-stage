import * as THREE from 'three';
import { SCENES, cueAt, cueStageFor } from '../shared/scenes.js';
import { LOOKS, SCREEN_PROFILES, FLOOR_VIEWS } from './looks.js';
import { Look } from './look.js';
import { Particles } from './particles.js';
import { Params } from './tween.js';
import { SCREEN_VERT, POST_FRAG } from './shaders.js';
import { Gems } from './gems.js';

/** light budget of the post shader: 2 hand pools + 2 person spotlights + 3 gem lights (+ silhouette mask) */
export const LIGHT_CAP = { hands: 2, spots: 2, gems: 3 };

const FOV = 40;
const WHITE = new THREE.Color(1, 1, 1);
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// cue-level look modifiers (cue.stage.*) and their resting values
const STAGE_DEFAULTS = {
  drift: 1,
  push: 0,
  glitch: 0,
  split: 0,
  spot: 0,
  eyes: 0,
  snake: 0,
  sparks: 0,
  strobe: 0,
  orePulse: 1,
  greed: 0,
  holo: 0,
};

/**
 * Output renderer. Renders the current look (and the previous one while crossfading)
 * into render targets, then ONE full-screen post pass does fog, cracks, thermal,
 * miracle bloom, flashes, dimmer and blackout.
 */
export class Engine {
  constructor(canvas, { screen = 'backdrop', preview = false, renderScale = 1, onGemGrab } = {}) {
    THREE.ColorManagement.enabled = false;
    this.screen = screen;
    this.preview = preview;
    this.profile = SCREEN_PROFILES[screen] || SCREEN_PROFILES.backdrop;
    this.renderScale = Math.max(0.3, Math.min(1, renderScale));

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: new URLSearchParams(location.search).get('screen') === 'floor', // the floor effects copy the scene
    });
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.setClearColor(0x000000, 1);
    renderer.autoClear = false;
    renderer.info.autoReset = false;
    this.renderer = renderer;

    this.camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 0.05, 80);
    this.aspect = 16 / 9;
    this.quad = new THREE.PlaneGeometry(1, 1);

    const rtOpts = { depthBuffer: false, stencilBuffer: false, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false };
    this.rtA = new THREE.WebGLRenderTarget(16, 16, rtOpts);
    this.rtB = new THREE.WebGLRenderTarget(16, 16, rtOpts);

    this.postMat = new THREE.ShaderMaterial({
      vertexShader: SCREEN_VERT,
      fragmentShader: POST_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tA: { value: this.rtA.texture },
        tB: { value: this.rtB.texture },
        uFade: { value: 1 },
        uTime: { value: 0 },
        uAspect: { value: 16 / 9 },
        uDimmer: { value: 1 },
        uBlack: { value: 0 },
        uThermal: { value: 0 },
        uCrack: { value: 0 },
        uFog: { value: 0 },
        uMiracle: { value: 0 },
        uMiracleAge: { value: 99 },
        uGlitch: { value: 0 },
        uSpot: { value: 0 },
        uSplit: { value: 0 },
        uGreed: { value: 0 },
        uIntensity: { value: 0.7 },
        uGrain: { value: 0.035 },
        uOreHot: { value: 0 },
        uCollapseDark: { value: 0 },
        uScanline: { value: 0 },
        uCrackOrigin: { value: new THREE.Vector2(...this.profile.crackOrigin) },
        uOreUv: { value: new THREE.Vector2(0.5, 0.5) },
        uFogCol: { value: new THREE.Color('#4a3a2c') },
        uFlash: { value: new THREE.Color(0, 0, 0) },
        uCrackCol: { value: new THREE.Color('#ff9a3c') },
        uTorch: { value: 0 },
        uTorchDark: { value: 0.7 },
        uTorchR: { value: 0.22 },
        uTorchSoft: { value: 0.6 },
        uTorchI: { value: 0.7 },
        uBeam: { value: 0 },
        uHandA: { value: new THREE.Vector3(0.5, 0.5, 0) },
        uHandB: { value: new THREE.Vector3(0.5, 0.5, 0) },
        uTorchCol: { value: new THREE.Color(1, 0.82, 0.6) },
        uMask: { value: null },
        uMaskS: { value: 0 },
        // person spotlights: xy = centre (uv, y up), zw = half size (uv); strength in uPsS
        uPsA: { value: new THREE.Vector4(0.5, 0.5, 0.1, 0.3) },
        uPsB: { value: new THREE.Vector4(0.5, 0.5, 0.1, 0.3) },
        uPsS: { value: new THREE.Vector2(0, 0) },
        uPsShape: { value: new THREE.Vector2(0.5, 1) }, // softness, brightness
        // gem lights: xy = uv, z = radius (height units), w = strength
        uGemL: { value: [0, 1, 2].map(() => new THREE.Vector4(0, 0, 0.1, 0)) },
        uGemCol: { value: [0, 1, 2].map(() => new THREE.Color(1, 0.66, 0.25)) },
      },
    });
    this.postScene = new THREE.Scene();
    const postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.postMat);
    postQuad.frustumCulled = false;
    this.postScene.add(postQuad);
    this.postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.particles = this.profile.particles ? new Particles() : null;

    this.current = null; // Look
    this.prev = null;
    this.fade = 1;
    this.fadeMs = 1;
    this.fadeStart = 0;
    this.sceneIndex = -2;

    this.fx = new Params({ dimmer: 1, intensity: 0.7, crack: 0, tremor: 0, thermal: 0, oreGlow: 0.4, fog: 0.4, black: 0, torch: 0, torchDark: 0.75, torchRadius: 0.22, torchSoft: 0.6, torchIntensity: 0.7 });
    // torch points (stage coords, origin top-left); eased towards the latest 'hands' message
    this.hands = [0, 1].map(() => ({ x: 0.5, y: 0.5, s: 0, tx: 0.5, ty: 0.5, ts: 0, open: 1 }));
    this.handsAt = 0;
    this.handsMeta = { src: 'none', model: '' };
    // person spotlights (round 8): two slots, kept per person id; eased (follow-spot lag) + fades
    this.spots = [0, 1].map(() => ({ id: 0, x: 0.5, y: 0.5, w: 0.2, h: 0.6, s: 0, tx: 0.5, ty: 0.5, tw: 0.2, th: 0.6, ts: 0 }));
    this.spotsAt = 0;
    this.spotShape = { soft: 0.5, bright: 1 };
    // interactive gems (backdrop / floor only; the hologram screen shows text)
    this.gems = screen === 'holo' ? null : new Gems(this, { onGrab: onGemGrab });
    // segmenter silhouette (stage space, 64x36 bytes) used as a body-shaped torch
    this.maskTex = new THREE.DataTexture(new Uint8Array(64 * 36), 64, 36, THREE.RedFormat, THREE.UnsignedByteType);
    this.maskTex.minFilter = this.maskTex.magFilter = THREE.LinearFilter;
    this.maskTex.needsUpdate = true;
    this.maskS = 0;
    this.maskTarget = 0;
    this.maskAt = 0;
    this.sp = new Params({ ...STAGE_DEFAULTS });
    this.cueStage = {};
    this.cueStartedAt = 0;

    // one-shot envelopes (performance.now based)
    this.kick = 0; // shake impulse
    this.flash = new THREE.Color(0, 0, 0);
    this.debrisBoost = 0;
    this.miracleAt = -1e9; // Date.now() ms
    this.miracleLinger = 0;

    this.fogColor = new THREE.Color('#4a3a2c');
    this.tmpColor = new THREE.Color();

    this.clock0 = performance.now();
    this.last = performance.now();
    this.fps = 0;
    this._fpsAcc = 0;
    this._fpsN = 0;
    this.running = false;

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  viewSize(dist) {
    const h = 2 * dist * Math.tan((FOV * Math.PI) / 360);
    return { w: h * this.aspect, h };
  }

  /** performance mode: render fewer pixels (the CSS size stays the same) */
  setPerf(on) {
    if (this.baseScale == null) this.baseScale = this.renderScale;
    const next = on ? Math.min(this.baseScale, 0.6) : this.baseScale;
    if (next === this.renderScale) return;
    this.renderScale = next;
    this.resize();
  }

  resize() {
    const w = Math.max(2, window.innerWidth);
    const h = Math.max(2, window.innerHeight);
    const pr = Math.min(1, window.devicePixelRatio || 1) * this.renderScale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, true);
    const bw = Math.max(2, Math.floor(w * pr));
    const bh = Math.max(2, Math.floor(h * pr));
    this.rtA.setSize(bw, bh);
    this.rtB.setSize(bw, bh);
    this.aspect = w / h;
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
    this.postMat.uniforms.uAspect.value = this.aspect;
    this.px = (bh / 1080) * 10;
    this.current?.resize();
    this.prev?.resize();
  }

  /* ------------------------------------------------------------------ */
  /* State input                                                          */
  /* ------------------------------------------------------------------ */

  setScene(index, fadeMs) {
    if (index === this.sceneIndex) return;
    this.sceneIndex = index;
    if (this.prev) this.prev.dispose();
    this.prev = this.current;
    this.current = index >= 0 && index < SCENES.length ? new Look(this, index) : null;
    this.fadeMs = Math.max(0, fadeMs);
    this.fadeStart = performance.now();
    this.fade = this.fadeMs < 30 ? 1 : 0;
    if (this.fade >= 1 && this.prev) {
      this.prev.dispose();
      this.prev = null;
    }
    const def = LOOKS[index];
    if (def) {
      const ore = def.oreUv || [0.5, 0.5];
      this.postMat.uniforms.uOreUv.value.set(...ore);
      // backdrop fractures start at the ore / dig point; floor & holo keep their own centre
      // (just below the ore, on the pedestal rock where the digging happens)
      if (this.screen === 'backdrop') this.postMat.uniforms.uCrackOrigin.value.set(ore[0] + 0.015, Math.max(0.08, (def.oreUv ? ore[1] : 0.38) - 0.12));
      if (this.particles) {
        const v = this.viewSize(6);
        this.particles.sys.burst.mat.uniforms.uCenter.value.set((ore[0] - 0.5) * v.w, (ore[1] - 0.5) * v.h, -6);
      }
      this.postMat.uniforms.uCrackCol.value.set(def.accent);
      this.fogColor.set(def.fogCol);
      this.postMat.uniforms.uTorchCol.value.setRGB(1, 0.82, 0.6).lerp(new THREE.Color(def.accent), 0.3);
    }
  }

  /** Called with the full show state from the operator. */
  applyState(state, { initial = false } = {}) {
    const now = performance.now();
    const ms = state.fxFadeMs ?? 300;
    const fx = state.fx || {};
    const sceneChanged = state.scene !== this.sceneIndex;
    const cueChanged = sceneChanged || state.cue !== this.cueIndex || state.cueStartedAt !== this.cueStartedAt;

    // scene crossfade
    if (sceneChanged) this.setScene(state.scene, initial ? 0 : ms);

    // fx: ease to targets
    const fxMs = initial ? 0 : ms;
    this.fx.set('dimmer', (fx.dimmer ?? 100) / 100, fxMs, now);
    this.fx.set('intensity', (fx.intensity ?? 70) / 100, fxMs, now);
    // fractures visibly creep: bigger jumps take longer (a +4% dig ≈ 0.25 s, 60%→100% ≈ 2.4 s)
    const crackTo = (fx.crack ?? 0) / 100;
    const crackGrow = Math.abs(crackTo - this.fx.target('crack')) * 6000;
    this.fx.set('crack', crackTo, initial ? 0 : Math.max(fxMs, 250, crackGrow), now);
    this.fx.set('tremor', (fx.tremor ?? 0) / 100, fxMs, now);
    this.fx.set('oreGlow', (fx.oreGlow ?? 40) / 100, fxMs, now);
    this.fx.set('fog', (fx.fog ?? 40) / 100, fxMs, now);
    this.fx.set('torch', fx.torch ? 1 : 0, initial ? 0 : Math.max(ms, 600), now);
    this.fx.set('torchDark', (fx.torchDark ?? 75) / 100, fxMs, now);
    this.fx.set('torchRadius', (fx.torchRadius ?? 22) / 100, fxMs, now);
    this.fx.set('torchSoft', (fx.torchSoft ?? 60) / 100, fxMs, now);
    this.fx.set('torchIntensity', (fx.torchIntensity ?? 70) / 100, fxMs, now);
    this.fx.set('thermal', fx.thermal ? 1 : 0, initial ? 0 : Math.min(Math.max(ms, 300), 1500), now);
    this.fx.set('black', state.blackout ? 1 : 0, initial ? 0 : state.blackoutFadeMs ?? 1000, now);

    // cue look modifiers
    if (cueChanged) {
      this.cueIndex = state.cue;
      this.cueStartedAt = state.cueStartedAt || Date.now();
      const cue = cueAt(state.scene, state.cue);
      this.cue = cue;
      this.cueStage = cueStageFor(state);
      const st = this.cueStage;
      const age = Date.now() - this.cueStartedAt;
      const fresh = age < 2500 && !initial;
      for (const k in STAGE_DEFAULTS) {
        let v = st[k];
        if (v === true) v = 1;
        if (k === 'holo') v = st.holo || st.signal ? 1 : 0;
        if (v === undefined || v === false) v = STAGE_DEFAULTS[k];
        this.sp.set(k, v, initial ? 0 : Math.max(ms, 400), now);
      }
      // one-shots keyed to the cue start time (so a reopened window doesn't refire them)
      if (st.miracle) {
        this.miracleAt = this.cueStartedAt;
        this.miracleLinger = 0.22;
      } else {
        this.miracleLinger = 0;
      }
      if (fresh && st.bite) {
        this.flash.setRGB(0.9, 0.04, 0.02);
        this.kick = Math.max(this.kick, 0.7);
      }
      if (fresh && st.signal) this.kick = Math.max(this.kick, 0.1);
    }
    this.gems?.setState(state, initial);
    this.state = state;
    if (!this.vpool && this.profile.images) this.preloadVideos();
    this.syncMedia(state);
  }

  /** scene / cue picture or video (cue.stage.video, or the media of a scene the operator added) */
  syncMedia(state) {
    if (!this.profile.images) return; // backdrop and floor show pictures / videos; holo stays text only
    const look = this.current;
    const st = this.cueStage || {};
    const sd = look ? SCENES[state.scene] : null;
    let url = null;
    let isVideo = true;
    if (look && st.video) url = /\.\w{2,4}$/.test(st.video) ? `./scenes/${st.video}` : `./scenes/${st.video}.mp4`;
    else if (look && sd?.media?.type === 'image') {
      url = `./scenes/${sd.media.file}`;
      isVideo = false;
    }
    let view = null;
    if (this.profile.floorView && st.floor && look) url = /\.\w{2,4}$/.test(st.floor) ? `./scenes/${st.floor}` : `./scenes/${st.floor}.mp4`; // this cue has its own picture for the floor
    if (this.profile.floorView) {
      // same media as the backdrop, but only where we know how its ground lies
      const list = look ? FLOOR_VIEWS[SCENES[state.scene]?.id] : null;
      view = list ? list[Math.min(state.cue, list.length - 1)] : null;
      // Her Mind, My Mine: the picture is made for the floor, so it goes down flat (no unfolding)
      if (!view && sd?.show !== 'hmm') url = null;
    }
    const loop = state.videoLoop ?? st.loop ?? true;
    const key = url ? `${state.scene}|${url}|${this.cueStartedAt}` : '';
    const m = this.media;
    if (key !== (m?.key || '')) {
      this.disposeMedia(m);
      this.media = null;
      if (!url) return;
      const rec = { key, url, look, video: null, tex: null, dead: false };
      this.media = rec;
      const swapIn = () => {
        if (rec.dead || this.current !== look) return;
        look.setFloorView(view);
        look.setMedia(rec.tex);
      };
      if (isVideo) {
        const r = this.getVideo(url);
        rec.pool = r;
        const go = () => {
          if (rec.dead || this.current !== look) return;
          const v = r.video;
          v.loop = this.media === rec ? (this.state?.videoLoop ?? this.cueStage?.loop ?? loop) : loop;
          const start = () => {
            if (rec.dead || this.current !== look) return;
            r.tex.needsUpdate = true;
            look.setFloorView(view);
            look.setMedia(r.tex, Math.min(2000, Math.max(600, this.state?.fxFadeMs ?? 800)));
            v.play().catch(() => {});
          };
          if (v.currentTime > 0.05) {
            v.addEventListener('seeked', start, { once: true });
            v.currentTime = 0;
          } else start();
        };
        if (r.ready) go();
        else r.waiters.push(go);
      } else {
        new THREE.TextureLoader().load(url, (tex) => {
          if (rec.dead) return tex.dispose();
          tex.colorSpace = THREE.NoColorSpace;
          tex.minFilter = THREE.LinearFilter;
          tex.generateMipmaps = false;
          rec.tex = tex;
          swapIn();
        });
      }
      return;
    }
    const pv = m?.pool?.video;
    if (pv) {
      pv.loop = loop; // live loop switch from the operator
      if (loop && pv.paused && pv.currentTime >= pv.duration - 0.1) {
        pv.currentTime = 0; // it had finished and holds its last frame: loop on = start again
        pv.play().catch(() => {});
      }
    }
  }

  /** every cue video is loaded up front and parked on its first frame, so a cue / scene change never waits or shows black */
  getVideo(url) {
    this.vpool = this.vpool || new Map();
    let r = this.vpool.get(url);
    if (r) return r;
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = url;
    r = { url, video: v, tex: null, ready: false, waiters: [] };
    v.addEventListener('loadeddata', () => {
      r.tex = new THREE.VideoTexture(v);
      r.tex.colorSpace = THREE.NoColorSpace;
      r.tex.minFilter = THREE.LinearFilter;
      r.tex.magFilter = THREE.LinearFilter;
      r.tex.generateMipmaps = false;
      r.tex.needsUpdate = true;
      r.ready = true;
      r.waiters.splice(0).forEach((f) => f());
    });
    v.addEventListener('loadedmetadata', () => this.current?.updateTexScale());
    v.load();
    this.vpool.set(url, r);
    return r;
  }

  preloadVideos() {
    for (const sc of SCENES) {
      if (sc?.media?.type === 'video') this.getVideo(`./scenes/${sc.media.file}`);
      for (const c of sc?.cues || []) {
        const f = c.stage?.video;
        if (f) this.getVideo(/\.\w{2,4}$/.test(f) ? `./scenes/${f}` : `./scenes/${f}.mp4`);
      }
    }
  }

  disposeMedia(m) {
    if (!m) return;
    m.dead = true;
    if (!m.pool) {
      setTimeout(() => m.tex?.dispose(), 4000);
      return;
    }
    // once the old look has faded out: park the video back on its first frame (unless it is playing again)
    setTimeout(() => {
      if (this.media?.pool === m.pool) return;
      m.pool.video.pause();
      m.pool.video.currentTime = 0;
    }, 4000);
  }

  /** Torch points from the operator (camera or mouse), stage coords 0..1, origin top-left. */
  setHands(list = [], meta = {}) {
    this.handsAt = performance.now();
    this.handsMeta = { src: meta.src || 'none', model: meta.model || '' };
    // long-range torch = beam from above (backdrop only); an empty message keeps the last shape while it fades
    if (list.length && this.screen === 'backdrop') this.postMat.uniforms.uBeam.value = meta.model === 'pose_hand' ? 1 : 0;
    this.hands.forEach((slot, i) => {
      const h = list[i];
      if (h && Number.isFinite(h.x) && Number.isFinite(h.y)) {
        if (slot.s < 0.05) {
          slot.x = h.x; // appear where the hand is (no slide in from the last spot)
          slot.y = h.y;
        }
        slot.tx = h.x;
        slot.ty = h.y;
        slot.ts = Math.max(0, Math.min(1, h.s ?? 1));
        slot.open = Number.isFinite(h.open) ? h.open : 1;
      } else slot.ts = 0;
    });
  }

  /** Person spotlights {id, x, y, w, h, s} (stage coords, origin top-left, w/h full size). */
  setSpots(list = [], shape = {}) {
    this.spotsAt = performance.now();
    if (Number.isFinite(shape.soft)) this.spotShape.soft = shape.soft;
    if (Number.isFinite(shape.bright)) this.spotShape.bright = shape.bright;
    const used = new Set();
    // same person -> same slot (by id); new people take a free (faded-out) slot
    for (const p of list.slice(0, 2)) {
      let i = this.spots.findIndex((s) => s.id === p.id && s.ts + s.s > 0.01);
      if (i < 0) i = this.spots.findIndex((s, k) => !used.has(k) && !list.some((q) => q.id === s.id) && s.s < 0.05);
      if (i < 0) i = this.spots.findIndex((s, k) => !used.has(k) && !list.some((q) => q.id === s.id));
      if (i < 0) continue;
      used.add(i);
      const s = this.spots[i];
      if (s.id !== p.id || s.s < 0.05) Object.assign(s, { x: p.x, y: p.y, w: p.w, h: p.h }); // appear in place
      Object.assign(s, { id: p.id, tx: p.x, ty: p.y, tw: p.w, th: p.h, ts: Math.max(0, Math.min(1, p.s ?? 1)) });
    }
    this.spots.forEach((s, i) => {
      if (!used.has(i)) s.ts = 0; // lost (after the operator's hold): fade out
    });
  }

  /** Silhouette mask from the operator's segmenter ({w, h, data} in stage space, or data null). */
  setMask(msg) {
    this.maskAt = performance.now();
    if (!msg.data || msg.w * msg.h !== msg.data.length) {
      this.maskTarget = 0;
      return;
    }
    const img = this.maskTex.image;
    if (img.width !== msg.w || img.height !== msg.h) {
      this.maskTex.dispose();
      this.maskTex = new THREE.DataTexture(new Uint8Array(msg.w * msg.h), msg.w, msg.h, THREE.RedFormat, THREE.UnsignedByteType);
      this.maskTex.minFilter = this.maskTex.magFilter = THREE.LinearFilter;
    }
    this.maskTex.image.data.set(msg.data);
    this.maskTex.needsUpdate = true;
    this.maskTarget = 1;
  }

  /** One-shot pulses from the operator's manual buttons. */
  pulse(name) {
    switch (name) {
      case 'miracle':
        this.miracleAt = Date.now();
        break;
      case 'dig':
        this.kick = Math.max(this.kick, 0.35);
        this.debrisBoost = Math.max(this.debrisBoost, 0.6);
        this.flash.setRGB(0.12, 0.07, 0.02);
        break;
      case 'hit':
        this.kick = Math.max(this.kick, 0.8);
        this.debrisBoost = Math.max(this.debrisBoost, 0.9);
        break;
      case 'flash':
        this.flash.setRGB(0.85, 0.8, 0.72);
        break;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Frame                                                                */
  /* ------------------------------------------------------------------ */

  start() {
    if (this.running) return;
    this.running = true;
    const loop = (now) => {
      if (!this.running) return;
      requestAnimationFrame(loop);
      if (this.preview && now - this.last < 32) return; // preview monitor: ~30 fps
      this.frame(now);
    };
    requestAnimationFrame(loop);
  }

  frame(now) {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this._fpsAcc += dt;
    this._fpsN++;
    if (this._fpsAcc >= 0.5) {
      this.fps = this._fpsN / this._fpsAcc;
      this._fpsAcc = 0;
      this._fpsN = 0;
    }
    const t = (now - this.clock0) / 1000;
    this.fx.update(now);
    this.sp.update(now);

    const fx = {
      dimmer: this.fx.get('dimmer'),
      intensity: this.fx.get('intensity'),
      crack: this.fx.get('crack'),
      tremor: this.fx.get('tremor'),
      thermal: this.fx.get('thermal'),
      oreGlow: this.fx.get('oreGlow'),
      fog: this.fx.get('fog'),
      black: this.fx.get('black'),
    };
    const sp = {};
    for (const k in STAGE_DEFAULTS) sp[k] = this.sp.get(k);

    const st = this.cueStage || {};
    const wall = Date.now();
    const cueAge = (wall - this.cueStartedAt) / 1000;
    const I = 0.35 + fx.intensity * 0.65;

    // ---- collapse sequence (scene 8 / cue.stage.collapse)
    let collapseShake = 0;
    let collapseDark = 0;
    let collapseDebris = 0;
    let collapseFog = 0;
    if (st.collapse) {
      const a = cueAge;
      collapseShake = a < 1.5 ? 1 : Math.max(0, 1 - (a - 1.5) / 9);
      collapseDark = smooth(2, 10, a) * 0.45;
      collapseDebris = a < 7 ? 1 : Math.max(0, 1 - (a - 7) / 5);
      collapseFog = smooth(0.2, 3, a) * 0.35;
      if (a < 0.6) this.flash.setRGB(0.28 * (1 - a / 0.6), 0.24 * (1 - a / 0.6), 0.2 * (1 - a / 0.6));
    }

    // ---- envelopes decay
    const decay = Math.exp(-dt * 3.2);
    this.kick *= Math.exp(-dt * 2.6);
    this.debrisBoost *= Math.exp(-dt * 0.9);
    this.flash.multiplyScalar(decay);

    // strobe (fight)
    let strobe = 0;
    if (sp.strobe > 0.01) {
      const k = Math.floor(t * 9);
      const h = Math.abs(Math.sin(k * 12.9898) * 43758.5453) % 1;
      if (h > 0.86) strobe = sp.strobe * 0.35 * I;
    }

    // ---- camera: drift, dolly, shake
    const cam = this.camera;
    const tremor = Math.pow(fx.tremor, 1.4) * I + this.kick + collapseShake * 1.1;
    if (this.profile.parallax) {
      const d = sp.drift;
      const bx = Math.sin(t * 0.07) * 0.32 * d + Math.sin(t * 0.031 + 1.3) * 0.18 * d;
      const by = Math.sin(t * 0.05 + 1.0) * 0.16 * d;
      const bz = -sp.push + Math.sin(t * 0.04) * 0.22 * d;
      cam.position.set(bx, by, bz);
      cam.lookAt(bx * 0.35, by * 0.35, -12);
    } else {
      cam.position.set(0, 0, 0);
      cam.lookAt(0, 0, -12);
    }
    if (tremor > 0.001) {
      const s = tremor * 0.16;
      cam.position.x += (Math.sin(t * 37.1) * 0.6 + Math.sin(t * 59.3) * 0.4) * s;
      cam.position.y += (Math.sin(t * 43.7 + 1.0) * 0.6 + Math.sin(t * 71.9) * 0.4) * s;
      cam.rotation.z += Math.sin(t * 29.3) * s * 0.06;
    }

    // ---- miracle envelope
    const mAge = (wall - this.miracleAt) / 1000;
    let miracle = 0;
    if (mAge >= 0 && mAge < 30) {
      miracle = mAge < 0.25 ? mAge / 0.25 : Math.max(this.miracleLinger, Math.exp(-(mAge - 0.25) * 0.55));
    } else miracle = this.miracleLinger;
    miracle *= I;

    // ---- glitch (signal)
    let glitch = sp.glitch;
    if (st.signal) glitch *= cueAge < 2.5 ? 1 : 0.35 + 0.3 * Math.max(0, Math.sin(t * 2.1) * Math.sin(t * 5.3));

    // ---- look updates
    const ctx = { t, dt, fx, sp, px: this.px };
    const floorRot = this.current?.bgMat.uniforms.uFloorRot;
    if (floorRot) floorRot.value = this.state?.floorFx?.rot || 0;
    this.current?.update(ctx);
    if (this.prev) this.prev.update(ctx);

    // ---- particles
    const def = this.current ? this.current.def : null;
    if (this.particles && def) {
      this.tmpColor.copy(this.fogColor).lerp(WHITE, 0.45);
      this.particles.update({
        t,
        px: this.px,
        dust: def.dust * (0.25 + (fx.fog + collapseFog) * 0.9) * (0.6 + 0.4 * I),
        dustColor: this.tmpColor,
        embers: Math.min(1, def.embers * I + sp.sparks * 0.35 + miracle * 0.5),
        debris: Math.min(1, smooth(0.3, 1, fx.tremor) * 0.8 + this.debrisBoost + collapseDebris),
        debrisSpeed: 1,
        burst: Math.min(1, I) * (mAge >= 0 && mAge < 4 ? 1 : 0),
        burstAge: mAge >= 0 ? mAge : 99,
      });
    }

    // ---- crossfade
    if (this.fade < 1) {
      this.fade = clamp01((now - this.fadeStart) / this.fadeMs);
      if (this.fade >= 1 && this.prev) {
        this.prev.dispose();
        this.prev = null;
      }
    }

    // ---- torch points: ease position (30 Hz input -> smooth 60 fps), fade strength
    if (now - this.handsAt > 900) for (const h of this.hands) h.ts = 0; // tolerate short operator hiccups
    const kp = 1 - Math.exp(-dt * 16);
    for (const h of this.hands) {
      h.x += (h.tx - h.x) * kp;
      h.y += (h.ty - h.y) * kp;
      h.s += (h.ts - h.s) * (1 - Math.exp(-dt * (h.ts > h.s ? 7 : 3)));
    }

    // ---- person spotlights: follow-spot lag on position/size, gentle fades
    if (now - this.spotsAt > 900) for (const s of this.spots) s.ts = 0;
    const ks = 1 - Math.exp(-dt * 7);
    for (const s of this.spots) {
      s.x += (s.tx - s.x) * ks;
      s.y += (s.ty - s.y) * ks;
      s.w += (s.tw - s.w) * ks;
      s.h += (s.th - s.h) * ks;
      s.s += (s.ts - s.s) * (1 - Math.exp(-dt * (s.ts > s.s ? 2.2 : 1.6))); // ~0.5 s in, ~0.7 s out
    }

    // ---- gems (physics from the hand stream)
    this.gems?.update(dt, now);

    if (now - this.maskAt > 600) this.maskTarget = 0;
    this.maskS += (this.maskTarget - this.maskS) * (1 - Math.exp(-dt * (this.maskTarget > this.maskS ? 6 : 3)));

    // ---- post uniforms
    const u = this.postMat.uniforms;
    u.uMask.value = this.maskTex;
    u.uMaskS.value = this.maskS < 0.002 ? 0 : this.maskS;
    u.uTorch.value = this.fx.get('torch');
    u.uTorchDark.value = this.fx.get('torchDark');
    u.uTorchR.value = this.fx.get('torchRadius');
    u.uTorchSoft.value = this.fx.get('torchSoft');
    u.uTorchI.value = this.fx.get('torchIntensity');
    u.uHandA.value.set(this.hands[0].x, 1 - this.hands[0].y, this.hands[0].s);
    u.uHandB.value.set(this.hands[1].x, 1 - this.hands[1].y, this.hands[1].s);
    const [sa, sb] = this.spots;
    u.uPsA.value.set(sa.x, 1 - sa.y, sa.w / 2, sa.h / 2);
    u.uPsB.value.set(sb.x, 1 - sb.y, sb.w / 2, sb.h / 2);
    u.uPsS.value.set(sa.s < 0.003 ? 0 : sa.s, sb.s < 0.003 ? 0 : sb.s);
    u.uPsShape.value.set(this.spotShape.soft, this.spotShape.bright);
    const gl = this.gems ? this.gems.lights() : [];
    for (let i = 0; i < LIGHT_CAP.gems; i++) {
      const L = gl[i];
      if (L) {
        u.uGemL.value[i].set(L.x, 1 - L.y, L.r, L.s);
        u.uGemCol.value[i].setRGB(...(L.hue ? [0.72, 0.5, 1] : [1, 0.66, 0.25]));
      } else u.uGemL.value[i].w = 0;
    }
    u.uTime.value = t;
    u.uFade.value = this.fade < 1 ? this.fade * this.fade * (3 - 2 * this.fade) : 1;
    u.uDimmer.value = fx.dimmer;
    u.uBlack.value = fx.black;
    u.uThermal.value = fx.thermal;
    u.uScanline.value = fx.thermal * 0.6 + (this.screen === 'holo' ? 0.3 : 0);
    u.uCrack.value = fx.crack;
    u.uFog.value = Math.min(1, (fx.fog * 0.85 + collapseFog) * (this.screen === 'holo' ? 0 : 1));
    u.uFogCol.value.copy(this.fogColor);
    u.uMiracle.value = miracle;
    u.uMiracleAge.value = mAge >= 0 ? mAge : 99;
    u.uGlitch.value = glitch;
    u.uSpot.value = sp.spot;
    u.uSplit.value = sp.split;
    u.uGreed.value = sp.greed;
    u.uIntensity.value = fx.intensity;
    u.uOreHot.value = def && def.oreUv ? 0.6 + 0.4 * fx.oreGlow : 0; // ore always reads hot in thermal
    u.uCollapseDark.value = collapseDark;
    u.uFlash.value.setRGB(this.flash.r + strobe, this.flash.g + strobe, this.flash.b + strobe);

    // ---- render
    const r = this.renderer;
    r.info.reset();
    this.renderLook(this.current, this.rtA);
    if (this.fade < 1) this.renderLook(this.prev, this.rtB); // prev may be null => black
    r.setRenderTarget(null);
    r.clear();
    r.render(this.postScene, this.postCam);
    this.gems?.draw();
    this.afterFrame?.(this);
  }

  renderLook(look, rt) {
    const r = this.renderer;
    r.setRenderTarget(rt);
    r.clear();
    if (!look) return;
    r.render(look.scene, this.camera);
    if (this.particles) r.render(this.particles.scene, this.camera);
  }

  info() {
    const i = this.renderer.info;
    return {
      fps: this.fps,
      w: this.rtA.width,
      h: this.rtA.height,
      calls: i.render.calls,
      fade: this.fade,
    };
  }
}
