import * as THREE from 'three';
import { PARTICLE_VERT, PARTICLE_FRAG } from './shaders.js';

// GPU-animated particle systems shared by all looks (dust, embers, debris, miracle burst).
// Counts are modest on purpose (Intel UHD @1080p).
const SYSTEMS = [
  { key: 'dust', mode: 0, count: 650, box: [10, 6, 0], z: [-11, -1.5], color: '#c9b9a3', color2: '#8f8aa8' },
  { key: 'embers', mode: 1, count: 160, box: [8, 5.5, 0], z: [-9, -2], color: '#ffb347', color2: '#ff5a1f' },
  { key: 'debris', mode: 2, count: 240, box: [9, 6, 0], z: [-9, -1.8], color: '#9c8b78', color2: '#d8c3a5' },
  { key: 'burst', mode: 3, count: 180, box: [1, 1, 0], z: [-6, -6], color: '#ffd28a', color2: '#fff3d6' },
];

export class Particles {
  constructor() {
    this.scene = new THREE.Scene();
    this.sys = {};
    for (const s of SYSTEMS) {
      const pos = new Float32Array(s.count * 3);
      const rnd = new Float32Array(s.count * 4);
      for (let i = 0; i < s.count; i++) {
        pos[i * 3] = (Math.random() * 2 - 1) * s.box[0];
        pos[i * 3 + 1] = (Math.random() * 2 - 1) * s.box[1];
        pos[i * 3 + 2] = s.z[0] + Math.random() * (s.z[1] - s.z[0]);
        for (let k = 0; k < 4; k++) rnd[i * 4 + k] = Math.random();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aRand', new THREE.BufferAttribute(rnd, 4));
      const mat = new THREE.ShaderMaterial({
        vertexShader: PARTICLE_VERT,
        fragmentShader: PARTICLE_FRAG,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uTime: { value: 0 },
          uPx: { value: 10 },
          uAmount: { value: 0 },
          uMode: { value: s.mode },
          uSpeed: { value: 1 },
          uAge: { value: 99 },
          uBox: { value: new THREE.Vector3(...s.box) },
          uCenter: { value: new THREE.Vector3(0, -0.3, -6) },
          uColor: { value: new THREE.Color(s.color) },
          uColor2: { value: new THREE.Color(s.color2) },
        },
      });
      const pts = new THREE.Points(geo, mat);
      pts.frustumCulled = false;
      pts.renderOrder = 10 + s.mode;
      this.scene.add(pts);
      this.sys[s.key] = { pts, mat, geo };
    }
  }

  /** a: { t, px, dust, embers, debris, burstAge, burst, speed, dustColor } */
  update(a) {
    for (const k in this.sys) {
      const u = this.sys[k].mat.uniforms;
      u.uTime.value = a.t;
      u.uPx.value = a.px;
    }
    const s = this.sys;
    s.dust.mat.uniforms.uAmount.value = a.dust;
    if (a.dustColor) s.dust.mat.uniforms.uColor.value.copy(a.dustColor);
    s.embers.mat.uniforms.uAmount.value = a.embers;
    s.debris.mat.uniforms.uAmount.value = a.debris;
    s.debris.mat.uniforms.uSpeed.value = a.debrisSpeed ?? 1;
    s.burst.mat.uniforms.uAmount.value = a.burst;
    s.burst.mat.uniforms.uAge.value = a.burstAge;
    s.dust.pts.visible = a.dust > 0.003;
    s.embers.pts.visible = a.embers > 0.003;
    s.debris.pts.visible = a.debris > 0.003;
    s.burst.pts.visible = a.burst > 0.003 && a.burstAge < 4;
  }
}
