import {
  BufferGeometry, DoubleSide, Float32BufferAttribute, GLSL3, Mesh,
  NormalBlending, ShaderMaterial, Sphere, Uint16BufferAttribute, Vector3, Vector4
} from 'three';
import { vortexGLSL } from './vortex.js';

const PERIOD = 120;
const SEG_U = 40;
const SEG_V = 11;
const EMPTY = Object.freeze({});
const clamp = (v, lo, hi) => (v <= lo ? lo : v >= hi ? hi : v);
const wrap = (v, m) => { const r = v % m; return r < 0 ? r + m : r + 0; };

function hashSeed(seed) {
  let s = (Math.floor(seed * 2654435761) ^ Math.floor(seed)) >>> 0;
  s = Math.imul(s ^ (s >>> 16), 0x45d9f3b) >>> 0;
  return ((s ^ (s >>> 16)) & 0xffffff) / 16777216;
}

// Parametric annulus grid (880 triangles); vertex shader sculpts the twisting crown.
function buildCrownGeometry() {
  const cols = SEG_U + 1, rows = SEG_V + 1;
  const pos = new Float32Array(cols * rows * 3);
  const idx = new Uint16Array(SEG_U * SEG_V * 6);
  for (let iv = 0, p = 0; iv < rows; iv++) {
    const v = iv / SEG_V;
    for (let iu = 0; iu < cols; iu++) {
      pos[p++] = iu / SEG_U; pos[p++] = v; pos[p++] = 0;
    }
  }
  for (let iv = 0, k = 0; iv < SEG_V; iv++) {
    const r0 = iv * cols, r1 = r0 + cols;
    for (let iu = 0; iu < SEG_U; iu++) {
      const a = r0 + iu, b = a + 1, c = r1 + iu, d = c + 1;
      idx[k++] = a; idx[k++] = c; idx[k++] = d;
      idx[k++] = a; idx[k++] = d; idx[k++] = b;
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setIndex(new Uint16BufferAttribute(idx, 1));
  geo.boundingSphere = new Sphere(new Vector3(), 100);
  return geo;
}

const VERT = `
${vortexGLSL}
uniform sampler2D uNoise;
uniform vec4 uTime, uState, uMeta;
out vec3 vWorldPos, vNormal, vAux;
out vec2 vUV;
const float TAU = 6.2831853;

vec3 evalCrown(float u, float v, float nV, out float crest) {
  float H = max(saltVortexPose.w, 1.0);
  vec3 ax0 = saltVortexAxis(0.0);
  float R0 = max(ax0.z, 0.25);
  float windK = 0.25 + 0.75 * clamp(saltVortexLean.w, 0.0, 1.0);
  float act = uState.x;
  float crownH = clamp(R0 * (1.85 + 0.65 * windK), 2.2, H * 0.26) * (0.45 + 0.55 * act);
  float a = u * TAU - uTime.z * (1.35 * v * v + 0.45 * v);
  float pSpin = -uTime.z * TAU * uTime.x, pRise = TAU * uTime.y;
  float w1 = sin(3.0 * a + 4.0 * v - pSpin * 36.0 - pRise * 18.0 + uMeta.x);
  float w2 = sin(5.0 * a + 6.5 * v - pSpin * 55.0 - pRise * 29.0 + uMeta.x * 1.7);
  float w3 = sin(8.0 * a + 9.0 * v - pSpin * 72.0 - pRise * 41.0 + uMeta.x * 2.3);
  float wave = 0.52 * w1 + 0.31 * w2 + 0.17 * w3;
  crest = clamp(0.5 + 0.42 * wave + (nV - 0.5) * 0.45, 0.0, 1.0);
  float yLocal = v * v * (1.35 - 0.35 * v) * crownH
    * (1.0 + (wave * 0.14 + (nV - 0.5) * 0.22) * smoothstep(0.12, 0.75, v));
  vec3 ax = saltVortexAxis(clamp(yLocal / H, 0.0, 0.45));
  float s = min(v / 0.48, 1.0);
  float pull = s * (0.4 + s * (2.2 - 1.6 * s));
  float flare = smoothstep(0.32, 1.0, v);
  float q = mix(2.85, 1.08, pull) + 0.70 * flare * flare
    + (wave * 0.10 + (nV - 0.5) * 0.16) * smoothstep(0.06, 0.55, v) * (1.0 - 0.25 * flare);
  float rad = max(ax.z, 0.25) * max(q, 1.01);
  float q2 = (rad * rad) / (R0 * R0), g = 1.0 / (1.0 + 0.55 * q2), g2 = g * g;
  float seaDy = act * R0 * (-0.18 * g2 + 0.22 * q2 * g2 * g);
  float yW = saltVortexPose.y + yLocal + seaDy * (1.0 - smoothstep(0.0, 0.55, v))
    + 0.05 * (1.0 - smoothstep(0.0, 0.45, v));
  return vec3(ax.x + cos(a) * rad, yW, ax.y + sin(a) * rad);
}

void main() {
  vec2 uv = position.xy;
  float nV = textureLod(uNoise, vec2(uv.x * 2.0 + uTime.z * uTime.x * 14.0, uv.y * 0.85 - uTime.y * 16.0), 0.0).r;
  float crest = 0.5, tmp = 0.0;
  vec3 p0 = evalCrown(uv.x, uv.y, nV, crest);
  float dv = uv.y < 0.98 ? 0.01 : -0.01;
  vec3 tU = evalCrown(uv.x + 0.008, uv.y, nV, tmp) - p0;
  vec3 pV = evalCrown(uv.x, uv.y + dv, nV, tmp);
  vec3 tV = uv.y < 0.98 ? (pV - p0) : (p0 - pV);
  vNormal = normalize(cross(tV, tU) + vec3(0.0, 1e-5, 0.0));
  vWorldPos = p0;
  vUV = uv;
  vAux = vec3(crest, length(cameraPosition - p0), 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(p0, 1.0);
}
`;

const FRAG = `
uniform sampler2D uNoise;
uniform vec4 uTime, uState;
in vec3 vWorldPos, vNormal, vAux;
in vec2 vUV;
out vec4 fragColor;

void main() {
  float u = vUV.x, v = vUV.y, act = uState.x, wetK = uState.y, flash = uState.z;
  float uFlow = u + uTime.z * 0.35 * v;
  float f1 = texture(uNoise, vec2(uFlow + uTime.z * uTime.x * 42.0, v * .21 - uTime.y * 34.0)).r;
  float f2 = texture(uNoise, vec2(uFlow * 2.0 + uTime.z * uTime.x * 78.0 + (f1 - 0.5) * 0.22,
    v * .67 - uTime.y * 58.0 + (f1 - 0.5) * 0.14)).r;
  float f3 = texture(uNoise, vec2(u * 24.0 + uTime.z * (uTime.x * 130.0 + 4.0 * v) + (f2 - 0.5) * 0.12,
    v * 15.0 - uTime.y * 96.0)).r;

  float turb = f1 * 0.55 + f2 * 0.33 + f3 * 0.12;
  float lace = f2 * 0.62 + f3 * 0.38;
  float baseFade = smoothstep(0.0, 0.22, v + (lace - 0.45) * 0.16) * smoothstep(0.0, 0.06, v);
  float topFade = 1.0 - smoothstep(0.77, 1.0, v);
  float cut = smoothstep(0.32, 0.82, v);
  float sheet = baseFade * (1.0 - smoothstep(0.46, 0.84, v))
    * (0.28 + 0.72 * smoothstep(mix(0.24, 0.68, cut), mix(0.60, 0.90, cut), turb + 0.22 * vAux.x));

  float dropField = f3 * 0.72 + f2 * 0.28;
  float dropThr = mix(0.64, 0.80, smoothstep(0.55, 0.96, v));
  float aa = max(fwidth(dropField), 0.035);
  float droplets = smoothstep(dropThr - aa, dropThr + aa, dropField)
    * smoothstep(0.34, 0.72, f1 + 0.25 * vAux.x) * smoothstep(0.32, 0.56, v) * topFade;
  float mist = smoothstep(0.14, 0.45, v) * (1.0 - smoothstep(0.62, 1.0, v)) * topFade
    * smoothstep(0.18, 0.82, f1 * 0.65 + f2 * 0.35) * 0.34;

  float dense = clamp(sheet + droplets * 0.82, 0.0, 1.0);
  float outA = clamp((dense *.36 + mist * (1.0 - dense * 0.72)) * (0.35 + 0.65 * wetK) * act, 0.0, 0.94);

  vec3 nGeo = normalize(vNormal);
  vec3 N = gl_FrontFacing ? nGeo : -nGeo;
  vec3 V = normalize(cameraPosition - vWorldPos);
  outA *= smoothstep(0.08,0.48,abs(dot(N,V)));
  vec3 dPdx = dFdx(vWorldPos), dPdy = dFdy(vWorldPos);
  vec3 r1 = cross(dPdy, N), r2 = cross(N, dPdx);
  float det = dot(dPdx, r1), bumpH = turb * 0.72 + f3 * 0.28 * droplets;
  vec3 sg = (dFdx(bumpH) * r1 + dFdy(bumpH) * r2) * (det / (det * det + 1e-5));
  vec3 nPert = normalize(N - sg * (0.34 / (1.0 + length(sg))) * (0.35 + 0.65 * dense));

  vec3 L = normalize(vec3(0.42, 0.76, 0.49));
  vec3 Lf = normalize(vec3(-0.25, 0.88, -0.40));
  float ringSun = clamp(dot(nGeo, L) * 0.5 + 0.5, 0.0, 1.0);
  float selfShad = (gl_FrontFacing ? 1.0 : 0.66) * mix(0.68, 1.0, smoothstep(0.10, 0.78, v))
    * mix(0.62, 1.0, clamp(turb * 0.75 + vAux.x * 0.45, 0.0, 1.0)) * mix(0.68, 1.0, ringSun);

  float thin = clamp((1.0 - sheet * 0.78) * (0.35 + 0.65 * smoothstep(0.22, 0.85, v))
    + droplets * 0.55 + mist * 0.60, 0.0, 1.0);
  float dHG = 1.3844 - 1.24 * dot(-V, L);
  float fwd = clamp(0.172 / (dHG * sqrt(max(dHG, 0.02))), 0.0, 1.35) * thin;
  float dHF = 1.3844 - 1.24 * dot(-V, Lf);
  float fwdF = clamp(0.197 / (dHF * sqrt(max(dHF, 0.02))), 0.0, 1.60) * thin;
  float om = 1.0 - clamp(dot(nPert, V), 0.0, 1.0), rim = om * om * om * thin;
  float ndh = max(dot(nPert, normalize(L + V)), 0.0), ndh2 = ndh * ndh, ndh4 = ndh2 * ndh2;
  float spec = ndh4 * ndh4 * (0.18 + 0.65 * droplets) * wetK;

  vec3 albedo = mix(mix(vec3(0.30, 0.31, 0.30), vec3(0.24, 0.33, 0.38), wetK),
    mix(vec3(0.66, 0.63, 0.59), vec3(0.88, 0.92, 0.95), wetK),
    smoothstep(0.18, 0.85, turb * 0.65 + droplets * 0.55 + 0.25 * v));
  vec3 amb = mix(vec3(0.24, 0.25, 0.26), vec3(0.28, 0.34, 0.40), wetK);
  vec3 key = mix(vec3(0.58, 0.56, 0.52), vec3(0.64, 0.71, 0.78), wetK);
  vec3 flashC = vec3(0.76, 0.86, 1.0) * flash;
  float ndl = clamp(dot(nPert, L) * 0.65 + 0.35, 0.0, 1.0);
  vec3 lit = albedo * (amb * (0.55 + 0.45 * nPert.y) * (0.58 + 0.42 * selfShad)
    + key * (ndl * 0.78 * selfShad + fwd * 0.65 + rim * 0.28)
    + flashC * (0.38 * selfShad + 0.52 * clamp(dot(nPert, Lf) * 0.5 + 0.5, 0.0, 1.0) + fwdF * 0.85 + rim * 0.45))
    + (key * 0.55 + flashC * 1.1) * spec;

  vec3 haze = mix(vec3(0.27, 0.27, 0.26), vec3(0.24, 0.30, 0.36), wetK)
    + vec3(0.20, 0.25, 0.32) * min(flash, 1.5);
  vec3 col = mix(haze, lit, 0.30 + 0.70 * exp(-vAux.y * 0.0042));
  col = col / (1.0 + col * 0.35);
  fragColor = vec4(col * outA, outA);
}
`;

// Single GPU-driven twisting spray crown linking the tornado core to the sea surface.
export class FoamCrown {
  constructor(vortex, opts = EMPTY) {
    const cfg = opts || EMPTY;
    const noise = cfg.noise || cfg.noiseTexture || cfg.noiseMap;
    const { seed = 44 } = cfg;
    const u = vortex && vortex.uniforms;
    if (!(
      u && u.saltVortexPose && u.saltVortexShape && u.saltVortexLean && u.saltVortexWave &&
      noise && noise.isTexture && Number.isFinite(seed)
    )) {
      throw new RangeError('Invalid foam crown configuration');
    }

    this._vortex = vortex;
    this.disposed = false;
    this.uniforms = {
      saltVortexPose: u.saltVortexPose,
      saltVortexShape: u.saltVortexShape,
      saltVortexLean: u.saltVortexLean,
      saltVortexWave: u.saltVortexWave,
      uNoise: { value: noise },
      uTime: { value: new Vector4(0, 0, 1, 1) },
      uState: { value: new Vector4(0, 1, 0, 0) },
      uMeta: { value: new Vector4(hashSeed(seed) * Math.PI * 2, 0, 0, 0) }
    };

    const material = new ShaderMaterial({
      name: 'FoamCrown',
      glslVersion: GLSL3,
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: this.uniforms,
      side: DoubleSide,
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      premultipliedAlpha: true,
      toneMapped: false,
      forceSinglePass: true
    });

    this.mesh = new Mesh(buildCrownGeometry(), material);
    this.mesh.name = 'FoamCrown';
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9101;
    this.update(0);
  }

  update(seconds, opts = EMPTY) {
    if (this.disposed) return this;
    const { intensity = 1, wet = 1, flash = 0 } = opts || EMPTY;
    if (
      !Number.isFinite(seconds) || Math.abs(seconds) > 1e9 ||
      !Number.isFinite(intensity) || !Number.isFinite(wet) || !Number.isFinite(flash)
    ) {
      throw new RangeError('Invalid foam crown update parameters');
    }

    const active = clamp(intensity, 0, 1);
    const wetK = clamp(wet, 0, 1);
    const flashK = clamp(flash, 0, 2);
    if (active < 0.002) {
      this.mesh.visible = false;
      this.uniforms.uState.value.set(0, wetK, flashK, 0);
      return this;
    }

    const v = this._vortex;
    const speed = Number.isFinite(v.speed) && v.speed >= 0 ? v.speed : 32;
    const spin = Number.isFinite(v.spin) ? v.spin : 1;
    const speedNorm = speed / 32;
    const spinSign = spin === 0 ? 0 : (spin < 0 ? -1 : 1);
    const spinPhase = wrap((seconds * speedNorm * Math.abs(spin)) / PERIOD, 1);
    const risePhase = wrap((seconds * speedNorm) / PERIOD, 1);

    this.mesh.visible = true;
    this.uniforms.uTime.value.set(spinPhase, risePhase, spinSign, speedNorm);
    this.uniforms.uState.value.set(active, wetK, flashK, 0);
    return this;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.mesh.visible = false;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
