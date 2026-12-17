import * as THREE from 'three';
import { SCENES } from '../shared/scenes.js';
import { LOOKS, SCENE_IMAGE_EXTS, OVERLAY_EXTS } from './looks.js';
import { loadOptionalTexture, coverScale } from './textures.js';
import { Params } from './tween.js';
import {
  PLANE_VERT,
  BG_FRAG,
  OVERLAY_FRAG,
  OCCLUDER_FRAG,
  SHAFT_FRAG,
  GLOW_FRAG,
  FRAME_FRAG,
  SNAKE_VERT,
  SNAKE_FRAG,
  HOLO_FRAG,
} from './shaders.js';

const BG_Z = -12;

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const col = (hex) => new THREE.Color(hex);

const EYES_VERT = /* glsl */ `
attribute vec4 aRand;
uniform float uTime, uPx, uAmt;
varying float vA;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float cycle = fract(uTime * (0.05 + aRand.x * 0.08) + aRand.y);
  float open = smoothstep(0.0, 0.04, cycle) * (1.0 - smoothstep(0.55, 0.6, cycle));
  float blink = step(0.06, abs(fract(uTime * 0.31 + aRand.z) - 0.5));
  vA = open * blink * step(aRand.w, uAmt) * uAmt;
  gl_PointSize = clamp(uPx * 1.6 / max(-mv.z, 0.5), 1.5, 9.0);
}`;
const EYES_FRAG = /* glsl */ `
precision mediump float;
varying float vA;
void main(){
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.1, r);
  gl_FragColor = vec4(vec3(1.0, 0.12, 0.05) * a * vA * 1.6, 1.0);
}`;

/** One scene look = its own THREE.Scene made of depth layers. */
let BLANK = null;
const blankTex = () => {
  if (!BLANK) {
    BLANK = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    BLANK.needsUpdate = true;
  }
  return BLANK;
};

export class Look {
  constructor(engine, index) {
    this.engine = engine;
    this.index = index;
    this.def = LOOKS[index];
    this.sceneDef = SCENES[index];
    this.profile = engine.profile;
    this.scene = new THREE.Scene();
    this.layers = []; // { mesh, z, margin, kind, tex }
    this.disposed = false;
    this.rng = mulberry32(index * 977 + 13);
    this.p = new Params({ tex: 0, mixB: 0 });
    this.snakeT = 0;
    this.time0 = performance.now();

    this.buildBackground();
    if (this.profile.shafts && this.def.shafts) this.buildShafts();
    if (this.profile.styleOverride !== 9) this.buildGlows();
    if (this.profile.images && !this.profile.floorView) this.buildOverlays();
    if (this.profile.parallax) this.buildCreatures();
    if (this.profile.frame && this.def.frame) this.buildFrame();
    if (this.frameLayer && this.overlays?.some((l) => l.def.occluder)) this.frameLayer.mesh.visible = false;
    if (this.profile.holoRing) this.buildHoloRing();
    this.resize();
  }

  addPlane(material, z, margin, kind, order) {
    const mesh = new THREE.Mesh(this.engine.quad, material);
    mesh.position.z = z;
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    const layer = { mesh, z, margin, kind };
    this.layers.push(layer);
    return layer;
  }

  baseMat(opts) {
    return new THREE.ShaderMaterial({
      vertexShader: PLANE_VERT,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      ...opts,
    });
  }

  buildBackground() {
    const d = this.def;
    const style = this.profile.styleOverride ?? d.style;
    this.bgMat = this.baseMat({
      fragmentShader: BG_FRAG,
      transparent: false,
      blending: THREE.NoBlending,
      uniforms: {
        uTime: { value: 0 },
        uStyle: { value: style },
        uAspect: { value: 16 / 9 },
        uHasTex: { value: 0 },
        uOre: { value: 0.4 },
        uOrePulse: { value: 1 },
        uSeed: { value: this.index * 3.17 + 0.5 },
        uZoom: { value: 1 },
        uFlicker: { value: 1 },
        uTex: { value: null },
        uTexB: { value: blankTex() },
        uMixB: { value: 0 },
        uFloor: { value: new THREE.Vector3(0.5, 0.5, 0) }, // floor output: vanishing point of the ground, on
        uFloorRot: { value: 0 },
        uTexScale: { value: new THREE.Vector2(1, 1) },
        uPan: { value: new THREE.Vector2(0, 0) },
        uLamp: { value: new THREE.Vector2(...d.lamp) },
        uColA: { value: col(d.colA) },
        uColB: { value: col(d.colB) },
        uAccent: { value: col(d.accent) },
        uAccent2: { value: col(d.accent2) },
        uParams: { value: new THREE.Vector4(...d.params) },
      },
    });
    this.bg = this.addPlane(this.bgMat, BG_Z, 1.12, 'bg', 0);

    if (this.profile.images && !this.profile.floorView && this.sceneDef.image) {
      loadOptionalTexture(`./scenes/${this.sceneDef.image}`, SCENE_IMAGE_EXTS).then((tex) => {
        if (!tex || this.disposed) return;
        this.bgTex = tex;
        this.bgMat.uniforms.uTex.value = tex;
        this.updateTexScale();
        // pop-free: if this look has been on screen for a while, ease the image in
        const age = performance.now() - this.time0;
        this.p.set('tex', 1, age < 150 ? 0 : 1200);
        this.engine.onAsset?.(`scenes/${this.sceneDef.image}`, true);
      });
    }
  }

  /** picture / video texture owned by the engine (operator media): replaces the scene image */
  setMedia(tex, fadeMs = 0) {
    const prev = this.crisp ? this.bgTex : null;
    if (prev && prev !== tex && fadeMs > 0) {
      // smooth cue change: the old picture stays underneath and fades out
      this.bgMat.uniforms.uTexB.value = prev;
      this.p.set('mixB', 1, 0);
      this.p.set('mixB', 0, fadeMs);
    }
    this.crisp = true; // 1:1 picture: no oversize margin, zoom, pan or tint (those resample / soften it)
    this.bg.margin = 1;
    this.bgTex = tex;
    this.bgMat.uniforms.uTex.value = tex;
    this.updateTexScale();
    this.p.set('tex', 1, 400);
    this.resize();
  }

  /** floor output only: where the ground of the current picture vanishes (null = show it as it is) */
  setFloorView(view) {
    if (view) this.bgMat.uniforms.uFloor.value.set(view[0], view[1], 1);
    else this.bgMat.uniforms.uFloor.value.z = 0;
  }

  buildShafts() {
    const s = this.def.shafts;
    this.shaftMat = this.baseMat({
      fragmentShader: SHAFT_FRAG,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uStrength: { value: s.strength },
        uSlope: { value: s.slope },
        uFreq: { value: s.freq },
        uSeed: { value: this.index * 1.7 },
        uColor: { value: col(s.color) },
      },
    });
    this.addPlane(this.shaftMat, -8, 1.2, 'shafts', 1);
  }

  buildGlows() {
    const d = this.def;
    const g = d.glows || {};
    this.glows = [];
    const view = (z) => this.engine.viewSize(-z);
    const addGlow = (kind, color, x, y, z, size, base) => {
      const mat = this.baseMat({
        fragmentShader: GLOW_FRAG,
        blending: THREE.AdditiveBlending,
        uniforms: { uColor: { value: col(color) }, uAmt: { value: 0 } },
      });
      const mesh = new THREE.Mesh(this.engine.quad, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      mesh.position.set(x, y, z);
      mesh.scale.set(size, size, 1);
      this.scene.add(mesh);
      this.glows.push({ mesh, mat, kind, base, phase: this.rng() * 6.28, speed: 0.6 + this.rng() * 1.4 });
    };
    const r = this.rng;
    if (g.oreCenter) {
      const v = view(11.5);
      addGlow('ore', d.accent, 0, -0.05 * v.h, -11.5, v.h * 0.4, 0.45);
    }
    for (let i = 0; i < (g.ore || 0); i++) {
      const z = -10 + r() * 5.5;
      const v = view(-z);
      addGlow('ore', d.accent, (r() - 0.5) * v.w * 0.85, (-0.42 + r() * 0.45) * v.h, z, 0.8 + r() * 1.6, 0.55 + r() * 0.4);
    }
    for (let i = 0; i < (g.crystal || 0); i++) {
      const z = -10.5 + r() * 6;
      const v = view(-z);
      const side = r() < 0.5 ? -1 : 1;
      addGlow('crystal', g.crystalColor || d.accent2, side * (0.2 + r() * 0.28) * v.w, (-0.45 + r() * 0.8) * v.h, z, 0.5 + r() * 1.3, 0.5 + r() * 0.5);
    }
  }

  buildOverlays() {
    this.overlays = [];
    (this.def.overlays || []).forEach((o, i) => {
      loadOptionalTexture(`./scenes/overlays/${o.name}`, OVERLAY_EXTS).then((tex) => {
        if (!tex || this.disposed) return;
        const mat = o.occluder
          ? this.baseMat({
              fragmentShader: OCCLUDER_FRAG,
              blending: THREE.NormalBlending,
              uniforms: {
                uTex: { value: tex },
                uTexScale: { value: new THREE.Vector2(1, 1) },
                uAmt: { value: 0 },
                uLit: { value: 0.5 },
                uRim: { value: col(this.def.accent) },
              },
            })
          : this.baseMat({
              fragmentShader: OVERLAY_FRAG,
              blending: THREE.AdditiveBlending,
              uniforms: {
                uTex: { value: tex },
                uTexScale: { value: new THREE.Vector2(1, 1) },
                uAmt: { value: 0 },
                uTime: { value: 0 },
                uPulse: { value: o.ore ? 1 : 0 },
              },
            });
        // occluders render in front of everything else in the look (closest plane, strongest parallax)
        const order = o.occluder ? 5.5 : 3 + (12 + o.z) * 0.01 + i * 0.001;
        const layer = this.addPlane(mat, o.z, o.occluder ? 1.2 : 1.15, 'overlay', order);
        // a real rock image replaces the procedural frame
        if (o.occluder && this.frameLayer) this.frameLayer.mesh.visible = false;
        layer.tex = tex;
        layer.def = o;
        layer.key = 'ov' + i;
        this.p.set(layer.key, 0, 0);
        this.p.set(layer.key, 1, performance.now() - this.time0 < 150 ? 0 : 1200);
        this.overlays.push(layer);
        this.resize();
      });
    });
  }

  buildCreatures() {
    // scorpion eyes in the dark (any cave look can use stage.eyes)
    if (this.index === 3) {
      const n = 36;
      const pos = new Float32Array(n * 3);
      const rnd = new Float32Array(n * 4);
      for (let i = 0; i < n; i += 2) {
        const z = -5.5 - this.rng() * 4;
        const v = this.engine.viewSize(-z);
        const x = (this.rng() - 0.5) * v.w * 0.9;
        const y = (-0.45 + this.rng() * 0.42) * v.h;
        const gap = 0.06 + this.rng() * 0.05;
        const a = [this.rng(), this.rng(), this.rng(), this.rng()];
        for (let k = 0; k < 2; k++) {
          pos.set([x + (k ? gap : 0), y, z], (i + k) * 3);
          rnd.set(a, (i + k) * 4);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aRand', new THREE.BufferAttribute(rnd, 4));
      this.eyesMat = new THREE.ShaderMaterial({
        vertexShader: EYES_VERT,
        fragmentShader: EYES_FRAG,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        uniforms: { uTime: { value: 0 }, uPx: { value: 10 }, uAmt: { value: 0 } },
      });
      const pts = new THREE.Points(geo, this.eyesMat);
      pts.frustumCulled = false;
      pts.renderOrder = 4;
      this.scene.add(pts);
      this.eyesGeo = geo;

      // snake
      const sgeo = new THREE.PlaneGeometry(1, 1, 96, 1);
      this.snakeMat = new THREE.ShaderMaterial({
        vertexShader: SNAKE_VERT,
        fragmentShader: SNAKE_FRAG,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uTime: { value: 0 },
          uHeadX: { value: -20 },
          uLen: { value: 5.5 },
          uBaseY: { value: -2.0 },
          uThick: { value: 0.32 },
          uAmt: { value: 0 },
          uRim: { value: col('#9fb36a') },
        },
      });
      const snake = new THREE.Mesh(sgeo, this.snakeMat);
      snake.position.z = -5;
      snake.frustumCulled = false;
      snake.renderOrder = 4.5;
      this.scene.add(snake);
      this.snakeGeo = sgeo;
    }
  }

  buildFrame() {
    this.frameMat = this.baseMat({
      fragmentShader: FRAME_FRAG,
      blending: THREE.NormalBlending,
      uniforms: {
        uMargin: { value: 1.25 },
        uTime: { value: 0 },
        uSeed: { value: this.index * 2.3 },
        uLit: { value: 0.5 },
        uColA: { value: col(this.def.colA) },
        uRim: { value: col(this.def.accent) },
      },
    });
    this.frameLayer = this.addPlane(this.frameMat, -3.8, 1.25, 'frame', 5);
  }

  buildHoloRing() {
    this.holoMat = this.baseMat({
      fragmentShader: HOLO_FRAG,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uAmt: { value: 0 }, uColor: { value: col('#6fd6ff') } },
    });
    const layer = this.addPlane(this.holoMat, -8, 1, 'holo', 6);
    layer.square = 0.62;
  }

  updateTexScale() {
    const aspect = this.engine.aspect;
    const im = this.bgTex && this.bgTex.image;
    const iw = im && (im.videoWidth || im.width);
    if (iw) this.bgMat.uniforms.uTexScale.value.copy(coverScale(iw / (im.videoHeight || im.height), aspect));
    (this.overlays || []).forEach((l) => {
      const ta = l.tex.image.width / l.tex.image.height;
      l.mesh.material.uniforms.uTexScale.value.copy(coverScale(ta, aspect));
    });
  }

  resize() {
    const aspect = this.engine.aspect;
    for (const l of this.layers) {
      const v = this.engine.viewSize(-l.z);
      if (l.square) l.mesh.scale.set(v.h * l.square, v.h * l.square, 1);
      else l.mesh.scale.set(v.w * l.margin, v.h * l.margin, 1);
    }
    this.bgMat.uniforms.uAspect.value = aspect;
    this.updateTexScale();
  }

  /** ctx: { t, dt, fx, sp, px } all normalised values */
  update(ctx) {
    const { t, dt, fx, sp } = ctx;
    this.p.update();
    const flicker = 0.88 + 0.12 * Math.sin(t * 7.1 + Math.sin(t * 2.3) * 2.0) * Math.sin(t * 1.3 + this.index);
    const u = this.bgMat.uniforms;
    u.uTime.value = t;
    u.uOre.value = this.crisp ? 0 : fx.oreGlow;
    u.uOrePulse.value = sp.orePulse;
    u.uFlicker.value = this.crisp ? 1 : flicker;
    u.uHasTex.value = this.p.get('tex');
    u.uMixB.value = this.p.get('mixB');
    u.uZoom.value = this.crisp ? 1 : 1.0 + 0.03 * (1 + Math.sin(t * 0.021 + this.index));
    if (this.crisp) u.uPan.value.set(0, 0);
    else u.uPan.value.set(Math.sin(t * 0.013) * 0.008, Math.cos(t * 0.017) * 0.005);

    if (this.shaftMat) {
      this.shaftMat.uniforms.uTime.value = t;
      this.shaftMat.uniforms.uStrength.value = this.def.shafts.strength * (0.4 + fx.fog * 1.1) * (0.5 + fx.intensity * 0.7) * (1 - sp.spot * 0.8);
    }
    if (this.glows) {
      for (const g of this.glows) {
        const pulse = 0.75 + 0.25 * Math.sin(t * g.speed * (g.kind === 'ore' ? sp.orePulse : 1) + g.phase);
        const level = g.kind === 'ore' ? 0.1 + fx.oreGlow * 0.6 : 0.3 + fx.intensity * 0.4;
        g.mat.uniforms.uAmt.value = g.base * pulse * level * (1 - sp.spot * 0.7);
      }
    }
    if (this.overlays) {
      for (const l of this.overlays) {
        const un = l.mesh.material.uniforms;
        if (l.def.occluder) {
          un.uAmt.value = this.p.get(l.key);
          un.uLit.value = (0.3 + 0.5 * flicker * (0.3 + fx.oreGlow)) * l.def.amt;
          continue;
        }
        un.uTime.value = t;
        const k = l.def.ore ? 0.15 + fx.oreGlow * 0.55 : 1;
        un.uAmt.value = l.def.amt * k * this.p.get(l.key);
      }
    }
    if (this.eyesMat) {
      this.eyesMat.uniforms.uTime.value = t;
      this.eyesMat.uniforms.uPx.value = ctx.px;
      this.eyesMat.uniforms.uAmt.value = sp.eyes;
    }
    if (this.snakeMat) {
      const vis = sp.snake;
      if (vis > 0.01) this.snakeT += dt;
      else this.snakeT = 0;
      const v = this.engine.viewSize(5);
      const span = v.w + 12;
      this.snakeMat.uniforms.uTime.value = t;
      this.snakeMat.uniforms.uHeadX.value = -v.w * 0.5 - 1 + ((this.snakeT * 1.15) % span);
      this.snakeMat.uniforms.uBaseY.value = -v.h * 0.3;
      this.snakeMat.uniforms.uAmt.value = Math.min(1, vis);
    }
    if (this.frameMat) {
      this.frameMat.uniforms.uLit.value = 0.25 + 0.35 * flicker * (0.3 + fx.oreGlow);
    }
    if (this.holoMat) {
      this.holoMat.uniforms.uTime.value = t;
      this.holoMat.uniforms.uAmt.value = sp.holo;
    }
  }

  dispose() {
    this.disposed = true;
    this.scene.traverse((o) => {
      if (o.material) o.material.dispose();
    });
    this.eyesGeo?.dispose();
    this.snakeGeo?.dispose();
  }
}
