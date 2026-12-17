// GLSL sources for the MIN(D)E output renderer.
// Everything works in "display space" (no colour management) — see engine.js.
// Kept deliberately cheap for Intel UHD integrated GPUs at 1080p:
// value-noise fbm (4 octaves), 3x3 voronoi, one full-screen post pass.

export const NOISE = /* glsl */ `
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float vnoise(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i), b = hash12(i + vec2(1.0, 0.0)), c = hash12(i + vec2(0.0, 1.0)), d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
const mat2 ROT = mat2(1.6, 1.2, -1.2, 1.6);
float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ v += a * vnoise(p); p = ROT * p; a *= 0.5; } return v; }
float ridge(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ float n = 1.0 - abs(vnoise(p) * 2.0 - 1.0); v += a * n * n; p = ROT * p; a *= 0.5; } return v; }
// returns (F1, F2, cell id)
vec3 voronoi(vec2 x){
  vec2 n = floor(x); vec2 f = fract(x);
  float f1 = 8.0, f2 = 8.0, id = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++){
    vec2 g = vec2(float(i), float(j));
    vec2 o = hash22(n + g);
    vec2 r = g + o - f;
    float d = dot(r, r);
    if (d < f1){ f2 = f1; f1 = d; id = hash12(n + g); } else if (d < f2){ f2 = d; }
  }
  return vec3(sqrt(f1), sqrt(f2), id);
}
`;

export const PLANE_VERT = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

export const SCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/* ------------------------------------------------------------------ */
/* Background: procedural looks + optional image (Ken Burns)           */
/* ------------------------------------------------------------------ */
export const BG_FRAG = /* glsl */ `
precision highp float;
uniform float uTime, uStyle, uAspect, uHasTex, uOre, uOrePulse, uSeed, uZoom, uFlicker, uMixB;
uniform sampler2D uTex, uTexB;
uniform vec2 uTexScale, uPan, uLamp;
uniform vec3 uFloor; // floor output: xy = vanishing point (y from the top), z = on
uniform float uFloorRot; // floor picture turned by 0..3 quarter turns
uniform vec3 uColA, uColB, uAccent, uAccent2;
uniform vec4 uParams; // x veins, y crystals, z central ore cluster, w tunnel speed
varying vec2 vUv;
${NOISE}

vec3 crystals(vec2 p, float t, float mask){
  vec3 v = voronoi(p * 5.0);
  float facet = smoothstep(0.55, 0.0, v.x);
  float edge = 1.0 - smoothstep(0.0, 0.06, v.y - v.x);
  float on = step(0.62, v.z) * mask;
  float pulse = 0.55 + 0.45 * sin(t * 1.3 + v.z * 30.0);
  return uAccent2 * on * (facet * 0.45 + edge * 0.8) * pulse;
}

vec3 caveBase(vec2 p, float t){
  float n = fbm(p * 1.6 + uSeed);
  float r = ridge(p * 2.4 + 3.1 + uSeed);
  vec3 col = mix(uColA, uColB, smoothstep(0.25, 0.85, n));
  col *= 0.55 + 0.75 * r;
  vec2 dl = p - uLamp;
  float l = exp(-dot(dl, dl) * 1.3);
  col *= 0.3 + 1.15 * l * uFlicker;
  return col;
}

vec3 caveLook(vec2 p, float t){
  vec3 col = caveBase(p, t);
  float side = smoothstep(0.25, 0.85, abs(p.x) / (uAspect * 0.5));
  float low = smoothstep(-0.05, -0.45, p.y);
  col += crystals(p + uSeed, t, clamp(side + low, 0.0, 1.0)) * uParams.y;
  float v = pow(ridge(p * 3.0 + 7.0 + uSeed), 6.0);
  col += uAccent * v * uParams.x * (0.25 + uOre) * (0.7 + 0.3 * sin(t * 1.5 * uOrePulse + p.x * 3.0));
  if (uParams.z > 0.0){
    vec2 oc = p - vec2(0.0, -0.06);
    float r = length(oc * vec2(1.0, 1.25));
    vec3 vv = voronoi(oc * 9.0 + 2.0);
    float cluster = smoothstep(0.26, 0.04, r + (vnoise(oc * 6.0) - 0.5) * 0.14);
    float facets = (1.0 - smoothstep(0.0, 0.05, vv.y - vv.x)) * 0.7 + 0.55 + vv.z * 0.5;
    float pulse = 1.0 + 0.35 * sin(t * 2.0 * uOrePulse);
    col = mix(col, uAccent * facets * pulse * (0.35 + uOre), cluster * uParams.z);
    col += uAccent * exp(-r * r * 14.0) * 0.3 * uOre * uParams.z * pulse;
  }
  return col;
}

vec3 cityLook(vec2 p, float t){
  float y = p.y;
  vec3 sky = mix(uColB * 1.25, uColA, smoothstep(-0.2, 0.5, y));
  float smog = fbm(vec2(p.x * 3.0 + t * 0.05, t * 0.08));
  sky += uAccent * 0.5 * exp(-(y + 0.1) * (y + 0.1) * 25.0) * (0.7 + 0.3 * smog) * uFlicker;
  float sm = fbm(p * vec2(1.5, 2.5) + vec2(t * 0.012, -t * 0.004) + uSeed);
  sky = mix(sky, uColB * 0.55, smoothstep(0.45, 0.9, sm) * 0.6);
  vec3 col = sky;
  for (int k = 0; k < 3; k++){
    float fk = float(k);
    float sc = 5.0 + fk * 4.5;
    float x = p.x * sc + fk * 13.7;
    float id = floor(x);
    float h = hash12(vec2(id, fk * 7.1 + 1.0));
    float height = -0.12 - fk * 0.09 + h * (0.34 - fk * 0.07);
    height += (vnoise(vec2(p.x * sc * 5.0, fk * 3.0)) - 0.5) * 0.05 * (0.5 + h);
    float gap = step(0.8, hash12(vec2(id, 3.3 + fk)));
    height = mix(height, -0.3 - fk * 0.06, gap);
    float b = smoothstep(height + 0.003, height - 0.003, y);
    vec3 bc = mix(sky * 0.45 + uColA * 0.6, uColA * 0.35, fk / 2.0);
    vec2 wc = floor(vec2(x * 4.0, y * sc * 7.0));
    float win = step(0.93, hash12(wc + fk * 11.0)) * step(0.25, fract(x * 4.0)) * step(0.3, fract(y * sc * 7.0));
    win *= 0.4 + 0.6 * step(0.5, sin(t * (0.6 + h * 2.0) + hash12(wc) * 40.0));
    bc += uAccent * win * 0.55 * (1.0 - fk * 0.25) * step(y, height - 0.012);
    col = mix(col, bc, b);
  }
  return col;
}

vec3 capitalLook(vec2 p, float t){
  vec3 col = mix(uColA, uColB, smoothstep(0.6, -0.5, p.y));
  vec2 c = p - vec2(0.0, 0.1);
  float r = length(c);
  col += uAccent2 * 0.85 * exp(-r * 4.5) * uFlicker;
  col += uAccent2 * pow(0.5 + 0.5 * cos(r * 42.0 - t * 1.6), 14.0) * exp(-r * 2.6) * 0.45;
  float hz = -0.12;
  if (p.y < hz){
    float d = hz - p.y + 0.02;
    vec2 g = vec2(p.x / d, 1.0 / d + t * 0.6);
    vec2 gl = abs(fract(g * 0.5) - 0.5);
    float line = max(smoothstep(0.035, 0.0, gl.x * d * 2.0), smoothstep(0.035, 0.0, gl.y * d * 2.0));
    col += uAccent2 * line * 0.35 * smoothstep(0.0, 0.25, d);
  }
  float spire = step(abs(c.x), 0.01 + max(0.0, -c.y) * 0.09) * step(c.y, 0.16) * step(hz - 0.02, p.y);
  col = mix(col, uColA * 0.3, spire * 0.9);
  col += vec3(0.7, 0.9, 1.0) * exp(-dot(c - vec2(0.0, 0.16), c - vec2(0.0, 0.16)) * 900.0) * (0.6 + 0.4 * sin(t * 3.0));
  return col;
}

vec3 tunnelLook(vec2 p, float t){
  vec2 c = p - vec2(0.0, 0.03);
  float r = length(c * vec2(0.85, 1.2)) + 1e-3;
  float a = atan(c.x, c.y);
  float z = 0.32 / r + t * 0.04 * uParams.w;
  float rock = fbm(vec2(a * 1.7, z * 0.9) + uSeed);
  float rel = ridge(vec2(a * 2.3, z * 1.4) + 4.0);
  vec3 col = mix(uColA, uColB, smoothstep(0.2, 0.8, rock)) * (0.5 + 0.8 * rel);
  float beam = smoothstep(0.82, 0.9, fract(z * 0.75)) * smoothstep(0.1, 0.25, r);
  col = mix(col, vec3(0.22, 0.13, 0.07) * (0.6 + rel), beam * 0.85);
  float lanterns = exp(-(fract(z * 0.75) - 0.8) * (fract(z * 0.75) - 0.8) * 324.0) * smoothstep(0.7, 0.98, abs(sin(a * 1.0))) * smoothstep(0.12, 0.3, r);
  col += uAccent * lanterns * 0.6 * uFlicker;
  col *= smoothstep(0.03, 0.4, r) * 0.85 + 0.15;
  col += uAccent * 0.35 * exp(-r * r * 60.0) * uFlicker;
  vec3 v = voronoi(vec2(a * 3.0, z * 2.0));
  col += uAccent2 * step(0.9, v.z) * smoothstep(0.35, 0.0, v.x) * 0.5 * (0.6 + 0.4 * sin(t * 2.0 + v.z * 50.0)) * uParams.y;
  col += uAccent * pow(rel, 7.0) * uParams.x * (0.3 + uOre) * 0.8;
  col *= 1.0 - smoothstep(-0.25, -0.5, p.y) * 0.5;
  return col;
}

// dust motes drifting over the floor: drawn in floor space, so they stay round (the unfolded picture stretches)
float motes(vec2 p, float scale, float t){
  vec2 g = p * scale + vec2(sin(t * 0.17) * 1.5 + t * 0.12, -t * 0.22);
  vec2 id = floor(g);
  vec2 o = hash22(id);
  vec2 d = fract(g) - 0.2 - 0.6 * o;
  return smoothstep(0.09, 0.0, length(d)) * step(0.55, o.x) * (0.5 + 0.5 * sin(t * (1.0 + o.y * 2.0) + o.x * 40.0));
}

vec3 floorLook(vec2 p, float t){
  float n = fbm(p * 3.0 + uSeed);
  float r = ridge(p * 5.0 + 2.0);
  vec3 col = mix(uColA, uColB, n) * (0.4 + 0.7 * r);
  float v = pow(ridge(p * 2.5 + 9.0), 7.0);
  col += uAccent * v * (0.2 + uOre) * (0.7 + 0.3 * sin(t * 1.3));
  col += crystals(p * 0.8 + 3.0, t, 1.0) * uParams.y * 0.6;
  return col * (1.0 - 0.6 * smoothstep(0.3, 0.9, length(p)));
}

void main(){
  vec2 uv = vUv;
  vec2 p = (uv - 0.5) * vec2(uAspect, 1.0);
  float t = uTime;
  vec3 col;
  if (uStyle < 0.5) col = cityLook(p, t);
  else if (uStyle < 1.5) col = capitalLook(p, t);
  else if (uStyle < 2.5) col = tunnelLook(p, t);
  else if (uStyle < 7.5) col = caveLook(p, t);
  else if (uStyle < 8.5) col = floorLook(p, t);
  else col = vec3(0.0);
  if (uHasTex > 0.001){
    vec2 tuv = (uv - 0.5) * uTexScale / uZoom + 0.5 + uPan;
    vec2 q = uv; // floor: the picture can be turned to suit how the projector hangs
    if (uFloorRot > 2.5) q = vec2(1.0 - uv.y, uv.x);
    else if (uFloorRot > 1.5) q = 1.0 - uv;
    else if (uFloorRot > 0.5) q = vec2(uv.y, 1.0 - uv.x);
    float depth = 1.0 - q.y; // floor: 0 = the edge against the backdrop, 1 = at the audience
    if (uFloor.z > 0.5) {
      float k = 1.0 / (1.0 + depth);
      tuv = vec2(uFloor.x + (q.x - uFloor.x) * k, 1.0 - (uFloor.y + (1.0 - uFloor.y) * k));
    }
    vec3 tc = texture2D(uTex, tuv).rgb;
    if (uMixB > 0.001) tc = mix(tc, texture2D(uTexB, tuv).rgb, uMixB); // cue-to-cue crossfade of two videos
    float warm = smoothstep(0.06, 0.3, tc.r - tc.b) * smoothstep(0.3, 0.85, max(tc.r, tc.g));
    tc += tc * warm * uOre * (0.12 + 0.1 * sin(t * 1.7 * uOrePulse));
    tc *= 0.92 + 0.08 * uFlicker;
    if (uFloor.z > 0.5) {
      vec2 f = vec2(uv.x * uAspect, uv.y);
      float haze = fbm(f * 2.2 + vec2(t * 0.06, -t * 0.11)) * 0.65 + fbm(f * 4.5 - vec2(t * 0.13, t * 0.05)) * 0.35;
      vec3 dust = tc * 1.5 + vec3(0.09, 0.065, 0.04);
      tc = mix(tc, dust, smoothstep(0.38, 0.72, haze) * 0.6 * smoothstep(0.0, 0.35, depth));
      tc += vec3(1.0, 0.82, 0.55) * (motes(f, 16.0, t) * 0.35 + motes(f + 7.3, 30.0, t * 1.3) * 0.22);
    }
    col = mix(col, tc, uHasTex);
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

/* Additive image overlay (black background PNG/JPG) */
export const OVERLAY_FRAG = /* glsl */ `
precision mediump float;
uniform sampler2D uTex; uniform vec2 uTexScale; uniform float uAmt, uTime, uPulse;
varying vec2 vUv;
void main(){
  vec2 tuv = (vUv - 0.5) * uTexScale + 0.5;
  vec3 c = texture2D(uTex, tuv).rgb;
  float edge = smoothstep(0.0, 0.04, vUv.x) * smoothstep(1.0, 0.96, vUv.x) * smoothstep(0.0, 0.04, vUv.y) * smoothstep(1.0, 0.96, vUv.y);
  float pulse = 1.0 + uPulse * 0.3 * sin(uTime * 1.7);
  gl_FragColor = vec4(c * uAmt * pulse * edge, 1.0);
}
`;

/* Foreground rock occluder (dark rock on black): luminance key -> alpha, normal blend */
export const OCCLUDER_FRAG = /* glsl */ `
precision mediump float;
uniform sampler2D uTex; uniform vec2 uTexScale; uniform float uAmt, uLit;
uniform vec3 uRim;
varying vec2 vUv;
void main(){
  vec2 tuv = (vUv - 0.5) * uTexScale + 0.5;
  vec3 c = texture2D(uTex, tuv).rgb;
  float l = max(max(c.r, c.g), c.b);
  float a = smoothstep(0.025, 0.09, l);
  vec3 col = c * (0.7 + 0.5 * uLit) + uRim * smoothstep(0.12, 0.4, l) * 0.12 * uLit;
  gl_FragColor = vec4(col, a * uAmt);
}
`;

/* Flickering volumetric-looking light shafts (additive) */
export const SHAFT_FRAG = /* glsl */ `
precision mediump float;
uniform float uTime, uStrength, uSlope, uFreq, uSeed;
uniform vec3 uColor;
varying vec2 vUv;
${NOISE}
void main(){
  vec2 q = (vUv - 0.5) * 2.0;
  float x = q.x + q.y * uSlope;
  float n = vnoise(vec2(x * uFreq + uSeed, uTime * 0.06));
  float n2 = vnoise(vec2(x * uFreq * 2.3 + 5.0, uTime * 0.1));
  float beams = pow(n, 4.0) * 1.6 + pow(n2, 6.0) * 0.6;
  beams *= smoothstep(-1.1, 0.9, q.y);
  beams *= smoothstep(1.0, 0.6, abs(q.x));
  float dust = 0.75 + 0.25 * vnoise(q * 6.0 + vec2(0.0, uTime * 0.15));
  float flick = 0.82 + 0.18 * vnoise(vec2(uTime * 5.0, uSeed));
  gl_FragColor = vec4(uColor * beams * uStrength * flick * dust, 1.0);
}
`;

/* Soft glow sprite (ore / crystal glints) */
export const GLOW_FRAG = /* glsl */ `
precision mediump float;
uniform vec3 uColor; uniform float uAmt;
varying vec2 vUv;
void main(){
  float r = length(vUv - 0.5) * 2.0;
  float g = exp(-r * r * 4.0) * (1.0 - smoothstep(0.7, 1.0, r)) + exp(-r * r * 60.0) * 0.8;
  gl_FragColor = vec4(uColor * g * uAmt, 1.0);
}
`;

/* Foreground rock frame (alpha-blended silhouette for parallax depth) */
export const FRAME_FRAG = /* glsl */ `
precision mediump float;
uniform float uMargin, uTime, uSeed, uLit;
uniform vec3 uColA, uRim;
varying vec2 vUv;
${NOISE}
void main(){
  vec2 q = (vUv - 0.5) * 2.0 * uMargin;
  float nT = fbm(vec2(q.x * 1.8 + uSeed, 1.0)) ;
  float nB = fbm(vec2(q.x * 2.2 + uSeed + 5.0, 2.0));
  float nS = fbm(vec2(q.y * 2.0 + uSeed + 9.0, sign(q.x) * 3.0));
  float top = q.y - (0.86 - nT * 0.42);
  float bot = -(q.y + (0.9 - nB * 0.3));
  float side = abs(q.x) - (1.05 - nS * 0.32);
  float d = max(max(top, bot), side);
  float a = smoothstep(-0.01, 0.015, d);
  float rim = smoothstep(0.06, 0.0, d) * a;
  float tex = 0.6 + 0.4 * fbm(q * 6.0);
  vec3 col = uColA * 0.25 * tex + uRim * rim * uLit;
  gl_FragColor = vec4(col, a);
}
`;

/* Snake: a strip deformed in the vertex shader */
export const SNAKE_VERT = /* glsl */ `
uniform float uTime, uHeadX, uLen, uBaseY, uThick;
varying vec2 vUv; varying float vS;
void main(){
  float s = position.x + 0.5;            // 0 tail .. 1 head
  float wx = uHeadX - (1.0 - s) * uLen;
  float y = uBaseY + sin(wx * 1.3 - uTime * 2.6) * 0.32;
  float taper = smoothstep(0.0, 0.5, s) * (1.0 - smoothstep(0.93, 1.0, s) * 0.45) + smoothstep(0.9, 0.97, s) * 0.3;
  vec3 p = vec3(wx, y + position.y * uThick * taper, 0.0);
  vUv = uv; vS = s;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;
export const SNAKE_FRAG = /* glsl */ `
precision mediump float;
uniform float uTime, uAmt; uniform vec3 uRim;
varying vec2 vUv; varying float vS;
void main(){
  float across = abs(vUv.y - 0.5) * 2.0;
  float scales = 0.75 + 0.25 * step(0.5, fract(vS * 90.0 + step(0.5, fract(vUv.y * 4.0)) * 0.5));
  vec3 col = vec3(0.04, 0.05, 0.03) * scales;
  col += uRim * smoothstep(0.4, 0.9, across) * step(0.5, vUv.y) * 0.6;
  float eye = step(0.955, vS) * step(vS, 0.97) * step(0.55, vUv.y) * step(vUv.y, 0.75);
  col += vec3(1.0, 0.75, 0.2) * eye * 2.0;
  float a = (1.0 - smoothstep(0.85, 1.0, across)) * uAmt;
  gl_FragColor = vec4(col, a);
}
`;

/* Particles (all motion in the vertex shader: zero CPU per frame) */
export const PARTICLE_VERT = /* glsl */ `
attribute vec4 aRand;
uniform float uTime, uPx, uAmount, uMode, uSpeed, uAge;
uniform vec3 uBox;    // half extents
uniform vec3 uCenter;
varying float vAlpha; varying float vHeat;
void main(){
  vec3 p = position;
  float t = uTime;
  float alpha = 1.0;
  float size = 1.0 + aRand.x * 2.5;
  vHeat = aRand.y;
  if (uMode < 0.5){            // dust: slow drift
    p.x += sin(t * 0.05 * (0.5 + aRand.x) + aRand.y * 6.28) * 0.9;
    p.y = mod(p.y - t * (0.04 + aRand.z * 0.08) * uSpeed + uBox.y, uBox.y * 2.0) - uBox.y;
    p.z += sin(t * 0.07 + aRand.w * 6.28) * 0.6;
    alpha = (0.25 + 0.75 * aRand.y) * (0.6 + 0.4 * sin(t * (0.5 + aRand.z) + aRand.x * 20.0));
  } else if (uMode < 1.5){     // embers: rise + sway
    float h = uBox.y * 2.0;
    float y = mod(t * (0.25 + aRand.z * 0.6) * uSpeed + aRand.w * h, h);
    p.y = -uBox.y + y;
    p.x += sin(t * (0.8 + aRand.x) + aRand.y * 9.0) * 0.35;
    alpha = smoothstep(0.0, 0.1, y / h) * (1.0 - smoothstep(0.5, 1.0, y / h)) * (0.5 + 0.5 * sin(t * 9.0 * aRand.x + aRand.y * 30.0));
    alpha *= step(aRand.w, uAmount * 1.2);
    size = 1.0 + aRand.x * 1.6;
  } else if (uMode < 2.5){     // debris: fall fast
    float h = uBox.y * 2.0;
    float y = mod(t * (2.5 + aRand.z * 4.0) * uSpeed + aRand.w * h, h);
    p.y = uBox.y - y;
    p.x += sin(aRand.y * 40.0 + t) * 0.05;
    alpha = step(aRand.x, uAmount) ;
    size = 1.0 + aRand.y * 3.0;
  } else {                     // burst: radial explosion from centre
    float ang = aRand.x * 6.2831;
    float sp = 1.5 + aRand.y * 5.0;
    float d = sp * (1.0 - exp(-uAge * 1.6));
    p = uCenter + vec3(cos(ang) * d, sin(ang) * d * 0.75 - uAge * uAge * 0.08, (aRand.z - 0.5) * 3.0);
    alpha = (1.0 - smoothstep(0.3, 3.5, uAge)) * step(uAge, 3.6) * (0.5 + 0.5 * sin(t * 12.0 + aRand.w * 50.0));
    size = 1.0 + aRand.z * 3.0;
  }
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = max(-mv.z, 0.2);
  gl_PointSize = clamp(size * uPx / dist, 1.0, 28.0);
  vAlpha = alpha * uAmount * smoothstep(0.25, 1.2, dist);
}
`;
export const PARTICLE_FRAG = /* glsl */ `
precision mediump float;
uniform vec3 uColor, uColor2;
varying float vAlpha; varying float vHeat;
void main(){
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, r);
  a *= a;
  vec3 c = mix(uColor, uColor2, vHeat);
  gl_FragColor = vec4(c * a * vAlpha, 1.0);
}
`;

/* Hologram ring (holo screen) */
export const HOLO_FRAG = /* glsl */ `
precision mediump float;
uniform float uTime, uAmt; uniform vec3 uColor;
varying vec2 vUv;
${NOISE}
void main(){
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  float a = atan(p.y, p.x);
  float ring1 = smoothstep(0.012, 0.0, abs(r - 0.82)) * step(0.3, fract(a / 6.2831 * 24.0 + uTime * 0.05));
  float ring2 = smoothstep(0.02, 0.0, abs(r - 0.68)) * step(0.5, fract(a / 6.2831 * 6.0 - uTime * 0.08));
  float ring3 = smoothstep(0.006, 0.0, abs(r - 0.95));
  float scan = 0.6 + 0.4 * step(0.5, fract(vUv.y * 120.0 + uTime * 2.0));
  float core = exp(-r * r * 6.0) * 0.25;
  float flick = 0.85 + 0.15 * vnoise(vec2(uTime * 8.0, 1.0));
  vec3 col = uColor * (ring1 + ring2 * 0.8 + ring3 * 0.6 + core) * scan * flick;
  gl_FragColor = vec4(col * uAmt, 1.0);
}
`;

/* ------------------------------------------------------------------ */
/* Single full-screen post pass                                        */
/* ------------------------------------------------------------------ */
export const POST_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tA, tB;
uniform float uFade, uTime, uAspect;
uniform float uDimmer, uBlack, uThermal, uCrack, uFog, uMiracle, uMiracleAge, uGlitch, uSpot, uSplit, uGreed;
uniform float uIntensity, uGrain, uOreHot, uCollapseDark, uScanline;
uniform vec2 uCrackOrigin, uOreUv;
uniform vec3 uFogCol, uFlash, uCrackCol;
uniform float uTorch, uTorchDark, uTorchR, uTorchSoft, uTorchI;
uniform vec3 uHandA, uHandB, uTorchCol; // xy = uv, z = strength
uniform float uBeam; // 1 = far-hand torch: a long shaft from above down onto the floor, not a circle
uniform sampler2D uMask; // segmenter silhouette, stage space (row 0 = top)
uniform float uMaskS;
uniform vec4 uPsA, uPsB;   // person spotlights: centre uv + half size uv
uniform vec2 uPsS, uPsShape; // strengths A/B; softness, brightness
uniform vec4 uGemL[3];     // gem lights: uv, radius (height units), strength
uniform vec3 uGemCol[3];
varying vec2 vUv;
${NOISE}

// a stage light from above: a narrow source over the top edge, widening down to an oval on the floor.
// The point is the performer's feet: left / right = where they stand, up / down = further back / nearer.
// returns x = how lit this pixel is, y = visible shaft in the air
vec2 beamLight(vec2 uv, vec2 hand, vec2 asp){
  vec2 top = vec2(mix(0.5, hand.x, 0.65), 1.08);
  vec2 foot = vec2(hand.x, clamp(hand.y, 0.07, 0.5)); // hand = the tracked point (feet)
  float k = (top.y - uv.y) / (top.y - foot.y);
  float wide = uTorchR * 0.95;
  float w = mix(0.022, wide, clamp(k, 0.0, 1.0));
  float d = abs(uv.x - mix(top.x, foot.x, clamp(k, 0.0, 1.0))) * asp.x;
  float shaft = (1.0 - smoothstep(w * (1.0 - 0.75 * uTorchSoft), w, d)) * step(0.0, k) * (1.0 - smoothstep(0.94, 1.06, k));
  float oval = 1.0 - smoothstep(1.0 - 0.6 * uTorchSoft, 1.05, length((uv - foot) * asp / vec2(wide * 1.12, wide * 0.34)));
  return vec2(max(shaft * mix(0.5, 0.85, clamp(k, 0.0, 1.0)), oval), shaft * mix(1.0, 0.55, clamp(k, 0.0, 1.0)));
}

vec3 thermalPalette(float h){
  h = clamp(h, 0.0, 1.0);
  vec3 c0 = vec3(0.01, 0.01, 0.10);   // cold
  vec3 c1 = vec3(0.05, 0.14, 0.62);   // blue
  vec3 c2 = vec3(0.0, 0.62, 0.86);    // cyan
  vec3 c3 = vec3(0.62, 0.08, 0.42);   // magenta
  vec3 c4 = vec3(1.0, 0.28, 0.04);    // red-orange
  vec3 c5 = vec3(1.0, 0.9, 0.2);      // yellow
  vec3 c6 = vec3(1.0, 0.98, 0.92);    // white (hottest only)
  if (h < 0.2) return mix(c0, c1, h / 0.2);
  if (h < 0.4) return mix(c1, c2, (h - 0.2) / 0.2);
  if (h < 0.55) return mix(c2, c3, (h - 0.4) / 0.15);
  if (h < 0.7) return mix(c3, c4, (h - 0.55) / 0.15);
  if (h < 0.88) return mix(c4, c5, (h - 0.7) / 0.18);
  return mix(c5, c6, smoothstep(0.88, 1.0, h));
}

// ---- rock fractures: jagged branching lines radiating from impact points ----
// piecewise-linear noise -> straight segments with sharp kinks (zig-zag, not wavy)
float zig(float x, float seed){
  float i = floor(x);
  return mix(hash12(vec2(i, seed)), hash12(vec2(i + 1.0, seed)), fract(x)) - 0.5;
}
// returns (dark coverage, hot core) ; reach = current length (height units), lv = 0..1 growth
vec2 fracture(vec2 uv, vec2 o, float seed, float reach, float lv, vec2 asp){
  vec2 d = (uv - o) * asp;
  float r = length(d);
  if (r > reach + 0.02 || reach < 0.002) return vec2(0.0);
  vec2 inward = normalize((vec2(0.5) - o) * asp + vec2(1e-4));
  float a = atan(d.y, d.x);
  const float TAU = 6.2831853;
  const float N = 6.0;
  // slow angular wander (in cell units) — breaks the radial star symmetry
  float wander = (vnoise(vec2(r * 3.0, seed)) - 0.5) * 0.9;
  float k = a / TAU * N + wander + seed;
  float id = floor(k);
  float h = hash12(vec2(id, seed));
  float h2 = hash12(vec2(id, seed + 3.7));
  vec2 bdir = vec2(cos((id + 0.5 - seed - wander) / N * TAU), sin((id + 0.5 - seed - wander) / N * TAU));
  float facing = o.x > 0.1 && o.x < 0.9 && o.y > 0.1 && o.y < 0.9 ? 1.0 : step(-0.1, dot(bdir, inward)); // wall cracks run into the frame
  float act = step(h, 0.25 + lv * 0.6) * facing;
  float len = reach * (0.35 + 0.65 * h2);
  float tl = clamp(r / max(len, 1e-3), 0.0, 1.0);
  float cell = TAU / N * r;
  // lateral zig-zag in height units (two scales of straight segments)
  float lat = zig(r * 38.0, seed + id * 7.0) * 0.013 + zig(r * 110.0, seed + id * 3.0) * 0.004;
  float dk = fract(k) - 0.5;
  float dist = abs(dk * cell - lat * smoothstep(0.0, 0.03, r));
  float width = mix(0.0075, 0.0016, sqrt(tl)) * (0.7 + 0.6 * h);
  float tip = 1.0 - smoothstep(len * 0.75, len, r);
  float dark = (1.0 - smoothstep(width * 0.5, width * 1.4, dist)) * tip * act;
  float hot = (1.0 - smoothstep(0.0, width * 0.38, dist)) * tip * act * (1.0 - tl * 0.5);
  // forks: split off sideways at random radii, also zig-zag
  for (int f = 0; f < 2; f++){
    float ff = float(f);
    float sgn = hash12(vec2(id, seed + 41.0 + ff)) < 0.5 ? -1.0 : 1.0;
    float fh = hash12(vec2(id, seed + 13.0 + ff * 5.0));
    float fs = len * (0.15 + 0.55 * fh);
    float fl = fs + len * (0.2 + 0.4 * hash12(vec2(id, seed + 29.0 + ff)));
    float fact = act * step(fh, 0.15 + lv * 0.8);
    float ft = clamp((r - fs) / max(fl - fs, 1e-3), 0.0, 1.0);
    float flat_ = zig(r * 55.0, seed + id * 11.0 + ff * 3.0) * 0.006;
    float fd = abs(dk * cell - lat - sgn * ft * 0.42 * cell - flat_);
    float fw = mix(0.0034, 0.0012, ft);
    float seg = smoothstep(fs - 0.003, fs + 0.003, r) * (1.0 - smoothstep(fl * 0.85, fl, r)) * step(r, reach);
    dark = max(dark, (1.0 - smoothstep(fw * 0.5, fw * 1.4, fd)) * seg * fact);
    hot = max(hot, (1.0 - smoothstep(0.0, fw * 0.3, fd)) * seg * fact * 0.6);
  }
  // shattered zone right at the impact point
  vec3 v = voronoi(d * 90.0 + seed);
  float crushR = 0.03 * (0.3 + lv);
  float crush = (1.0 - smoothstep(0.0, 0.06, v.y - v.x)) * smoothstep(crushR, crushR * 0.4, r);
  dark = max(dark, crush * 0.9);
  return vec2(dark, hot);
}

// soft highlight shoulder: keeps mids, rolls off >0.75 towards 1 (no flat white blobs)
vec3 shoulder(vec3 c){
  vec3 x = max(c - 0.75, 0.0);
  return min(c, vec3(0.75)) + 0.25 * (1.0 - exp(-x * 4.0));
}

void main(){
  vec2 uv = vUv;
  float t = uTime;
  vec2 asp = vec2(uAspect, 1.0);

  // glitch: horizontal band displacement
  float gshift = 0.0;
  if (uGlitch > 0.001){
    float band = floor(uv.y * 48.0);
    float g = step(1.0 - uGlitch * 0.4, hash12(vec2(band, floor(t * 14.0))));
    gshift = (hash12(vec2(band, floor(t * 23.0))) - 0.5) * 0.09 * g * uGlitch;
    uv.x += gshift;
  }

  vec3 col = texture2D(tA, uv).rgb;
  if (uFade < 0.999) col = mix(texture2D(tB, uv).rgb, col, uFade);
  if (abs(gshift) > 0.0001){
    col.r = mix(col.r, texture2D(tA, uv + vec2(0.006 * uGlitch, 0.0)).r, 0.8);
    col += vec3(0.0, 0.25, 0.35) * uGlitch * step(0.5, hash12(vec2(floor(uv.y * 200.0), floor(t * 30.0)))) * 0.25;
  }

  // split lighting (conflict): warm left / cold right
  if (uSplit > 0.001){
    float s = smoothstep(0.3, 0.7, uv.x + (vnoise(vec2(uv.y * 3.0, t * 0.2)) - 0.5) * 0.15);
    vec3 tint = mix(vec3(1.25, 0.92, 0.65), vec3(0.65, 0.8, 1.35), s);
    col = mix(col, col * tint, uSplit);
  }
  // greed: copper/gold takeover
  if (uGreed > 0.001){
    float l = dot(col, vec3(0.3, 0.59, 0.11));
    vec3 gold = vec3(1.0, 0.62, 0.22) * l * 1.6 + vec3(0.06, 0.025, 0.0);
    col = mix(col, gold, uGreed * 0.65);
  }

  // fog / dust haze
  if (uFog > 0.001){
    vec2 fp = uv * asp;
    float f1 = fbm(fp * 2.2 + vec2(t * 0.018, t * 0.007));
    float f2 = fbm(fp * 4.5 - vec2(t * 0.03, -t * 0.012) + f1);
    float fog = smoothstep(0.2, 0.95, f1 * 0.6 + f2 * 0.6) * mix(1.15, 0.55, uv.y);
    fog *= uFog;
    col = mix(col, uFogCol * (0.6 + 0.6 * f2), clamp(fog * 0.55, 0.0, 0.9));
    col += uFogCol * fog * 0.12;
  }

  // crack network: impact points that grow branching fractures with crack level
  if (uCrack > 0.001){
    float dark = 0.0;
    float hot = 0.0;
    // impact points: ore / dig point first, then walls & ceiling (activate progressively)
    // xy = uv, z = activation threshold, w = max reach (height units)
    vec4 O[6];
    O[0] = vec4(uCrackOrigin, 0.0, 0.62);
    O[1] = vec4(0.0, 0.84, 0.14, 0.5);
    O[2] = vec4(0.88, 1.0, 0.26, 0.5);
    O[3] = vec4(0.0, 0.3, 0.38, 0.42);
    O[4] = vec4(1.0, 0.52, 0.5, 0.45);
    O[5] = vec4(0.4, 1.0, 0.64, 0.42);
    for (int i = 0; i < 6; i++){
      float lv = clamp((uCrack - O[i].z) / (1.0 - O[i].z), 0.0, 1.0);
      if (lv <= 0.0) continue;
      float reach = O[i].w * (0.08 + 0.92 * lv);
      vec2 c = fracture(uv, O[i].xy, float(i) * 17.31 + 3.0, reach, lv, asp);
      dark = max(dark, c.x);
      hot = max(hot, c.y);
    }
    float flick = 0.8 + 0.2 * sin(t * 2.3 + uv.x * 9.0 + uv.y * 5.0);
    col *= 1.0 - dark * 0.9;
    col += uCrackCol * hot * 1.1 * flick * (0.45 + 0.55 * uIntensity);
  }

  // lone-survivor spot: single cone of light from above
  if (uSpot > 0.001){
    vec2 sp = (uv - vec2(0.5, 0.0)) * asp;
    float cone = smoothstep(0.16 + uv.y * 0.22, 0.02, abs(sp.x)) ;
    cone *= 0.7 + 0.3 * vnoise(vec2(uv.y * 8.0 - t * 0.3, sp.x * 10.0));
    col = mix(col, col * (0.15 + cone * 1.4), uSpot);
    col += vec3(1.0, 0.92, 0.78) * cone * 0.16 * uSpot;
  }

  // collapse darkness swell
  col *= 1.0 - uCollapseDark;

  // miracle burst: warm radial bloom centred on the ore, capped (~+0.6 at centre)
  if (uMiracle > 0.001){
    vec2 mp = (uv - uOreUv) * asp;
    float r = length(mp);
    float a = atan(mp.y, mp.x);
    float rd = r - uMiracleAge * 0.35;
    float ring = exp(-rd * rd * 120.0) * smoothstep(3.0, 0.4, uMiracleAge) * smoothstep(0.75, 0.2, r);
    float rays = pow(vnoise(vec2(a * 7.0, t * 0.4)), 3.0);
    float bloom = exp(-r * r / (0.4 * 0.4) * 2.3);           // ~40% of height radius
    vec3 warm = vec3(1.0, 0.74, 0.42);
    float add = bloom * (0.42 + rays * 0.14) + ring * 0.12;
    col *= 1.0 + bloom * 0.25 * uMiracle;                    // gentle lift of what's there
    col += warm * add * uMiracle;
  }

  col = shoulder(col);

  // thermal camera
  if (uThermal > 0.001){
    float l = dot(col, vec3(0.3, 0.59, 0.11));
    float warm = clamp((col.r - col.b) * 1.3, 0.0, 1.0);
    float heat = l * 0.5 + warm * 0.45 * smoothstep(0.03, 0.35, l);
    heat = min(heat, 0.62);                                   // scene never hotter than red-orange
    vec2 od = (uv - uOreUv) * asp;
    float core = uOreHot * exp(-dot(od, od) * 170.0) * (0.95 + 0.05 * sin(t * 3.0)); // ~10% of height
    heat = max(heat, core);
    heat += (hash12(uv * 400.0 + t) - 0.5) * 0.035;
    heat += sin(uv.y * 540.0 + t * 6.0) * 0.008;
    vec3 th = thermalPalette(heat);
    col = mix(col, th, uThermal);
  }

  // person spotlights: soft ellipse covering the whole body, a bit brighter towards the head
  float psA = 0.0;
  float psB = 0.0;
  if (uPsS.x + uPsS.y > 0.001){
    float soft = 0.08 + uPsShape.x * 0.6;
    vec2 qa = (uv - uPsA.xy) / max(uPsA.zw, vec2(0.01));
    vec2 qb = (uv - uPsB.xy) / max(uPsB.zw, vec2(0.01));
    psA = uPsS.x * (1.0 - smoothstep(1.0 - soft, 1.0 + soft * 0.35, length(qa))) * (0.85 + 0.15 * clamp(qa.y, -1.0, 1.0));
    psB = uPsS.y * (1.0 - smoothstep(1.0 - soft, 1.0 + soft * 0.35, length(qb))) * (0.85 + 0.15 * clamp(qb.y, -1.0, 1.0));
  }
  float spotM = clamp(1.0 - (1.0 - psA) * (1.0 - psB), 0.0, 1.0);
  // gem lights: small warm / violet pools around the crystals (carried ones brighter)
  float gemM = 0.0;
  vec3 gemAdd = vec3(0.0);
  for (int i = 0; i < 3; i++){
    if (uGemL[i].w > 0.001){
      float d = length((uv - uGemL[i].xy) * asp);
      float g = uGemL[i].w * exp(-d * d / max(1e-4, uGemL[i].z * uGemL[i].z));
      gemM = 1.0 - (1.0 - gemM) * (1.0 - clamp(g, 0.0, 1.0));
      gemAdd += uGemCol[i] * g * 0.18;
    }
  }
  // without the torch darkness the spotlight is a classic follow-spot: lift inside, dim outside a little
  if (uTorch < 0.999 && uPsS.x + uPsS.y > 0.001){
    float any = max(uPsS.x, uPsS.y) * (1.0 - uTorch);
    col = mix(col * (1.0 - 0.3 * any), col * (1.0 + 0.55 * uPsShape.y), spotM * (1.0 - uTorch));
  }
  col += gemAdd * (1.0 + uTorch * uTorchDark * 1.5);

  // hand torch: light pools where the performer's hands are, the rest goes dark
  if (uTorch > 0.001){
    float inner = uTorchR * (1.0 - uTorchSoft * 0.92);
    float ma = uHandA.z * (1.0 - smoothstep(inner, uTorchR, length((uv - uHandA.xy) * asp)));
    float mb = uHandB.z * (1.0 - smoothstep(inner, uTorchR, length((uv - uHandB.xy) * asp)));
    float haze = 0.0;
    if (uBeam > 0.5){
      vec2 sa = uHandA.z > 0.001 ? beamLight(uv, uHandA.xy, asp) : vec2(0.0);
      vec2 sb = uHandB.z > 0.001 ? beamLight(uv, uHandB.xy, asp) : vec2(0.0);
      ma = uHandA.z * sa.x;
      mb = uHandB.z * sb.x;
      haze = max(uHandA.z * sa.y, uHandB.z * sb.y);
    }
    float mk = 0.0;
    if (uMaskS > 0.0) mk = uMaskS * smoothstep(0.05 + 0.3 * (1.0 - uTorchSoft), 0.95 - 0.3 * (1.0 - uTorchSoft), texture2D(uMask, vec2(uv.x, 1.0 - uv.y)).r);
    float m = clamp(1.0 - (1.0 - ma) * (1.0 - mb) * (1.0 - mk) * (1.0 - spotM * min(1.0, uPsShape.y)) * (1.0 - gemM), 0.0, 1.0) * uTorch;
    float flick = 0.96 + 0.04 * vnoise(vec2(t * 6.0, 2.0));
    float dark = uTorchDark * uTorch;
    // warm (scene-tinted) light: multiplies what's there instead of adding a milky white layer
    vec3 tint = mix(vec3(1.0), uTorchCol * 1.2, 0.55);
    vec3 lit = col * tint * (1.0 + uTorchI * 0.95 * flick) + uTorchCol * uTorchI * 0.025;
    col = mix(col * (1.0 - dark), lit, m);
    col += uTorchCol * haze * uTorch * (0.07 + 0.09 * uTorchI) * (0.85 + 0.3 * vnoise(vec2(uv.x * 40.0, uv.y * 3.0 - t * 0.25)));
  }

  // flash (bite / strobe / hits)
  col += uFlash;

  // vignette + grain
  vec2 vq = (vUv - 0.5) * asp;
  col *= 1.0 - smoothstep(0.45, 1.15, length(vq)) * 0.55;
  col += (hash12(vUv * 913.0 + fract(t) * 37.0) - 0.5) * uGrain;
  if (uScanline > 0.0) col *= 1.0 - uScanline * 0.25 * step(0.5, fract(vUv.y * 270.0));

  col *= uDimmer * (1.0 - uBlack);
  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;
