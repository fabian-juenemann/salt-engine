import {
  DoubleSide, Float32BufferAttribute, GLSL3, InstancedBufferGeometry, Mesh,
  NormalBlending, ShaderMaterial, Sphere, Uint16BufferAttribute, Vector3, Vector4
} from 'three';
import { vortexGLSL } from './vortex.js';

const PERIOD = 120;
const EMPTY = Object.freeze({});
const HEX_POS = [-1, 0, 0, -0.5, -0.8660254, 0, 0.5, -0.8660254, 0, 1, 0, 0, 0.5, 0.8660254, 0, -0.5, 0.8660254, 0];
const HEX_IDX = [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5];
const clamp = (v, lo, hi) => (v <= lo ? lo : v >= hi ? hi : v);
const wrap = (v, m) => { const r = v % m; return r < 0 ? r + m : r + 0; };

function hashSeed(seed) {
  let s = (Math.floor(seed * 2654435761) ^ Math.floor(seed)) >>> 0;
  s = Math.imul(s ^ (s >>> 16), 0x45d9f3b) >>> 0;
  return (s ^ (s >>> 16)) & 0xffffff;
}

const VERT = `
${vortexGLSL}
uniform vec4 uTime;
uniform vec4 uState;
uniform vec4 uMeta;
out vec2 vUV;
flat out int vCls;
flat out vec4 vSeed;
flat out vec4 vLight;
flat out vec3 vOpt;

uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}

void main() {
  vUV = position.xy; vCls = 0; vSeed = vec4(0.0); vLight = vec4(0.0); vOpt = vec3(0.0);
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  float rank = float(gl_InstanceID) / uMeta.x;
  float appear = smoothstep(rank * 0.92, rank * 0.92 + 0.08, uState.x);
  if (appear < 0.002) return;

  uint h0 = pcg(uint(gl_InstanceID) * 1664525u + uint(uMeta.y) * 1013904223u);
  uint h1 = pcg(h0); uint h2 = pcg(h1); uint h3 = pcg(h2); uint h4 = pcg(h3); uint h5 = pcg(h4);
  vec4 r = vec4(h0 >> 8u, h1 >> 8u, h2 >> 8u, h3 >> 8u) * (1.0 / 16777216.0);
  vec2 r2 = vec2(h4 >> 8u, h5 >> 8u) * (1.0 / 16777216.0);

  // Interleaved classes keep mist, collar spray, and debris balanced at any count.
  int slot = gl_InstanceID & 15;
  int cls = slot < 4 ? 0 : (slot < 8 ? 1 : (slot < 12 ? 2 : (slot < 14 ? 3 : 4)));
  float wetMix = cls < 2 ? uState.y : smoothstep(r2.x * 0.72, r2.x * 0.72 + 0.28, uState.y);

  float H = max(saltVortexPose.w, 1.0);
  float windK = 0.25 + 0.75 * clamp(saltVortexLean.w, 0.0, 1.0);
  float nVert = floor(mix(14.0, 34.0, r.x) * (cls == 0 ? 1.35 : 1.0));
  float age = fract(uTime.y * nVert + r.y);
  float life = smoothstep(0.0, 0.14, age) * (1.0 - smoothstep(0.84, 1.0, age));
  if (life < 0.002) return;

  // Deterministic helical lofting, boundary inflow, and centrifugal spread.
  float h = 0.0, dh = 0.2, q = 1.2, dq = 0.3;
  if (cls == 0) {
    float hMax = mix(0.11, 0.26, r.z) * (0.75 + 0.25 * windK);
    h = age * sqrt(max(age, 1e-4)) * hMax;
    dh = 1.5 * sqrt(max(age, 1e-4)) * hMax;
    q = mix(2.55 + 1.05 * r.w, 1.02 + 0.42 * r.w, smoothstep(0.0, 0.62, age)) + 0.42 * smoothstep(0.62, 1.0, age);
    dq = -1.1 * (1.0 - age) + 0.55 * age;
  } else if (cls == 1) {
    float h0v = 0.03 + 0.14 * r.z, h1v = 0.68 + 0.28 * r.w;
    h = mix(h0v, h1v, age); dh = h1v - h0v; q = 0.88 + 0.85 * r2.y + 0.30 * age;
  } else if (cls == 2) {
    float h0v = 0.02 + 0.10 * r.z, h1v = 0.62 + 0.34 * r.w;
    h = mix(h0v, h1v, age * (1.15 - 0.15 * age)); dh = (h1v - h0v) * (1.15 - 0.30 * age);
    q = 0.94 + 1.15 * r2.y + 0.48 * age * age; dq = 0.96 * age;
  } else if (cls == 3) {
    float h0v = 0.01 + 0.08 * r.z, h1v = mix(0.54, 0.72, wetMix) + 0.22 * r.w;
    h = mix(h0v, h1v, age); dh = h1v - h0v;
    dq = mix(0.70, 0.38, wetMix); q = 0.95 + 1.25 * r2.y + dq * age;
  } else {
    float h0v = 0.01 + 0.06 * r.z, h1v = mix(0.32, 0.62, wetMix) + 0.22 * r.w;
    h = mix(h0v, h1v, age * (1.2 - 0.2 * age)); dh = (h1v - h0v) * (1.2 - 0.4 * age);
    dq = mix(0.95, 0.45, wetMix); q = 1.05 + 1.45 * r2.y + dq * age;
  }

  vec3 ax = saltVortexAxis(h);
  float qm = max(q, 0.75);
  float nAz = floor(clamp((96.0 / (0.65 + qm * qm * 0.55)) * mix(1.15, 0.65, h), 14.0, 120.0));
  float theta = r.w * 6.2831853 - uTime.z * 6.2831853 * (uTime.x * nAz + 0.55 * age);
  float rad = ax.z * (q + sin(theta * 2.0 + r2.x * 6.2831853) * 0.11);
  vec2 cs = vec2(cos(theta), sin(theta));
  vec3 center = vec3(ax.x + cs.x * rad, saltVortexPose.y + H * h, ax.y + cs.y * rad);

  float sx = 0.2, sy = 0.2, baseA = 0.25;
  if (cls == 0) {
    sx = (0.52 + 0.42 * r.z) * ax.z * mix(0.85, 1.05, wetMix);
    sy = sx * mix(0.46, 0.28, wetMix); baseA = mix(0.24, 0.30, wetMix);
    center.y = max(center.y, saltVortexPose.y + sy * 0.45);
  } else if (cls == 1) {
    sx = (0.34 + 0.28 * r.z) * ax.z; sy = sx * mix(0.48, 0.34, wetMix); baseA = mix(0.18, 0.23, wetMix);
  } else if (cls == 2) {
    float sz = mix(0.11 + 0.10 * r.z, 0.08 + 0.08 * r.z, wetMix) * (0.65 + 0.08 * ax.z);
    sx = sz * mix(1.35, 1.45, wetMix); sy = sz * mix(0.95, 0.78, wetMix); baseA = mix(0.86, 0.62, wetMix);
  } else if (cls == 3) {
    float sz = mix(0.24 + 0.22 * r.z, 0.30 + 0.26 * r.z, wetMix) * (0.65 + 0.07 * ax.z);
    sx = sz * mix(1.55, 1.85, wetMix); sy = sz * mix(0.32, 0.24, wetMix); baseA = mix(0.88, 0.44, wetMix);
  } else {
    float sz = mix(0.075 + 0.065 * r.z, 0.095 + 0.085 * r.z, wetMix) * (0.65 + 0.07 * ax.z);
    sx = sz * mix(1.10, 1.35, wetMix); sy = sz * mix(0.95, 0.82, wetMix); baseA = mix(0.90, 0.50, wetMix);
  }

  // Conservative view, horizon, and clip-space cull before rasterization.
  vec4 viewC = viewMatrix * vec4(center, 1.0);
  float dist = -viewC.z;
  float boundR = max(sx, sy) * 1.05;
  if (dist + boundR < 0.25) return;
  vec3 toCam = cameraPosition - center;
  float camDist = max(length(toCam), 1e-4);
  vec3 viewDir = toCam / camDist;
  float farRef = max(65.0, H * 2.8 + saltVortexShape.y * 8.0);
  float horizTrans = exp(-(camDist / (0.18 + abs(viewDir.y) * 1.45)) / (farRef * 0.92));
  float farFade = (1.0 - smoothstep(farRef * 0.48, farRef * 1.25, camDist)) * smoothstep(0.04, 0.35, horizTrans);
  float nearFade = smoothstep(0.85, 2.8 + (cls < 2 ? sy * 1.4 : 0.0), camDist);
  if (farFade * nearFade < 0.002) return;

  vec4 clipC = projectionMatrix * viewC;
  float cw = max(clipC.w, 0.0);
  if (abs(clipC.x) > cw + boundR * (abs(projectionMatrix[0][0]) + 1.0)) return;
  if (abs(clipC.y) > cw + boundR * (abs(projectionMatrix[1][1]) + 1.0)) return;

  // Bounded screen-space overdraw plus sub-pixel energy conservation.
  float pxW = max(dist, 0.5) / max(abs(projectionMatrix[1][1]), 0.1);
  float minW = 0.0017 * pxW, maxW = (cls < 2 ? 0.24 : 0.09) * pxW;
  float sxD = clamp(sx, minW, maxW), syD = clamp(sy, minW, maxW);
  float areaCons = clamp((sx * sy) / max(sxD * syD, 1e-8), 0.0, 1.0);

  // Velocity-aligned axial ribbons blended with 3D tumbling debris frames.
  float spdK = 0.25 + 0.75 * uTime.w;
  vec3 vel = vec3(cs.y, 0.0, -cs.x) * ((abs(uTime.z) > 0.5 ? uTime.z : 1.0) * max(rad * nAz * 0.052 * spdK, 0.15))
    + vec3(cs.x, 0.0, cs.y) * (dq * ax.z * nVert * 0.0083 * spdK) + vec3(0.0, dh * H * nVert * 0.0083 * spdK, 0.0);
  vec3 velDir = vel / max(length(vel), 1e-4);
  vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float axLen = length(cross(velDir, viewDir));
  vec3 axR = normalize(mix(camR, velDir, smoothstep(0.05, 0.25, axLen)));
  vec3 axU = normalize(cross(viewDir, axR));

  float tumb = (r.x + r2.x) * 6.2831853 + 6.2831853 * uTime.y * floor(mix(24.0, 88.0, r2.y));
  float ct = cos(tumb), st = sin(tumb), tArg = tumb * 0.63 + r.z * 6.2831853;
  vec3 rotR = camR * ct + camU * st, rotU = -camR * st + camU * ct;
  vec3 tR = cls == 4 ? rotR : normalize(rotR + viewDir * (sin(tArg) * 0.52));
  vec3 tU = cls == 4 ? rotU : normalize(rotU * (0.42 + 0.58 * abs(cos(tArg))) + viewDir * (cos(tArg) * 0.34));
  float useAx = cls < 2 ? 1.0 : (cls == 4 ? 0.0 : wetMix);
  vec3 right = normalize(mix(tR, axR * (dot(tR, axR) < 0.0 ? -1.0 : 1.0), useAx));
  vec3 up = normalize(mix(tU, axU * (dot(tU, axU) < 0.0 ? -1.0 : 1.0), useAx));
  sxD *= mix(1.0, 0.48 + 0.52 * smoothstep(0.0, 0.35, axLen), useAx);

  vec3 worldPos = center + right * (position.x * sxD) + up * (position.y * syD);
  gl_Position = projectionMatrix * (viewMatrix * vec4(worldPos, 1.0));

  vec3 radOut = normalize(vec3(cs.x, 0.25, cs.y));
  float skyLit = mix(0.42, 1.0, smoothstep(0.0, 0.85, h)) * (0.72 + 0.28 * max(0.0, dot(radOut, normalize(vec3(0.32, 0.86, 0.38)))));
  float flashLit = uState.z * (0.48 + 0.52 * smoothstep(0.0, 0.82, h)) * (0.68 + 0.32 * max(0.0, radOut.y + 0.4));
  vCls = cls; vSeed = vec4(r.xyz, tumb);
  vLight = vec4(skyLit, flashLit, horizTrans, baseA * appear * life * nearFade * farFade * areaCons);
  vOpt = vec3(wetMix, uState.z, dot(cross(right, up), viewDir) < 0.0 ? -1.0 : 1.0);
}
`;

const FRAG = `
in vec2 vUV;
flat in int vCls;
flat in vec4 vSeed;
flat in vec4 vLight;
flat in vec3 vOpt;
out vec4 fragColor;

void main() {
  float alpha = vLight.w;
  if (alpha < 0.002) discard;
  vec2 p = vUV;
  float hexD = max(abs(p.y) * 1.1547, abs(p.x) + abs(p.y) * 0.57735);
  float edgeFade = smoothstep(0.98, 0.46, hexD);
  if (edgeFade < 0.002) discard;

  float wet = vOpt.x, cov = 0.0, specK = 0.02, rough = 0.7, backlit = 0.0;
  vec3 albedo = vec3(0.5), nrm = vec3(0.0, 0.0, 1.0);
  if (vCls < 2) {
    float bend = sin(p.x * 2.5 + vSeed.x * 6.28318) * 0.14;
    vec2 q = vec2(p.x, p.y - bend * (1.0 - p.x * p.x));
    float wisp = 0.55 + 0.30 * sin(q.x * 5.6 + vSeed.y * 6.28318) * cos(q.y * 4.4 + vSeed.z * 6.28318)
      + 0.15 * sin(q.x * 11.4 - q.y * 7.2 + vSeed.w);
    vec2 qs = q * vec2(1.15, mix(1.45, 2.05, wet));
    float rib = exp(-dot(qs, qs));
    float foam = smoothstep(0.38, 0.86, wisp * (vCls == 0 ? 1.15 : 0.95));
    cov = rib * mix(0.45 + 0.55 * wisp, 0.28 + 0.72 * foam, wet) * edgeFade;
    albedo = mix(mix(vec3(0.39, 0.34, 0.28), vec3(0.52, 0.47, 0.40), vSeed.x),
      mix(vec3(0.58, 0.66, 0.73), vec3(0.80, 0.86, 0.91), foam * (vCls == 0 ? 0.85 : 0.55)), wet);
    nrm = normalize(vec3(q.x * 0.35, -q.y * 0.6 + 0.35, 0.85));
    specK = mix(0.01, 0.035, wet); rough = mix(0.95, 0.55, wet); backlit = mix(0.18, 0.48, wet) * (1.0 - rib * 0.5);
  } else if (vCls == 2) {
    float yc = p.y - 0.13 * (p.x * p.x - 0.22) * (vSeed.x * 2.0 - 1.0);
    float xt = clamp(abs(p.x) / 0.76, 0.0, 1.0);
    float lw = 0.42 * sqrt(max(0.0, 1.0 - xt * xt)) * (1.0 - 0.22 * xt) * (1.0 + 0.07 * sin(p.x * 14.0 + vSeed.y * 6.28318));
    float dL = max(abs(yc) - lw, abs(p.x) - 0.76), aaL = max(fwidth(dL), 0.025);
    vec2 dp = vec2(p.x * 1.12, p.y * (1.32 + 0.18 * p.x));
    float r2 = dot(dp, dp), aaW = max(fwidth(r2), 0.04);
    cov = mix(smoothstep(aaL, -aaL, dL), smoothstep(0.64 + aaW, 0.50 - aaW, r2), wet) * edgeFade;
    vec3 leafC = mix(vec3(0.22, 0.28, 0.15), vec3(0.42, 0.32, 0.17), vSeed.y) * (0.88 + 0.12 * smoothstep(-0.08, 0.08, yc));
    albedo = mix(leafC, mix(vec3(0.42, 0.52, 0.60), vec3(0.76, 0.84, 0.90), smoothstep(0.55, 0.05, r2)), wet);
    nrm = normalize(mix(normalize(vec3(p.x * 0.25, sign(yc) * 0.35 + vOpt.z * 0.15, 0.9)),
      normalize(vec3(dp.x, dp.y, sqrt(max(0.04, 0.64 - r2)))), wet));
    specK = mix(0.035, 0.06, wet); rough = mix(0.62, 0.14, wet); backlit = mix(0.22, 0.55, wet);
  } else if (vCls == 3) {
    float cy = 0.13 * sin(p.x * 3.8 + vSeed.y * 6.28318) + 0.04 * sin(p.x * 8.5 + vSeed.z * 6.28318);
    float th = mix(0.11, 0.045, clamp(p.x * 0.52 + 0.5, 0.0, 1.0)) * smoothstep(0.92, 0.74, abs(p.x));
    float dT = max(abs(p.y - cy) - th, abs(p.x) - 0.88), aaT = max(fwidth(dT), 0.025);
    float sw = 0.22 * (1.0 - p.x * p.x * 0.92) * (0.68 + 0.32 * sin(p.x * 9.5 + vSeed.z * 6.28318));
    float covS = exp(-(p.y * p.y) / max(sw * sw, 0.004)) * smoothstep(0.95, 0.55, abs(p.x));
    cov = mix(smoothstep(aaT, -aaT, dT), covS, wet) * edgeFade;
    albedo = mix(mix(vec3(0.20, 0.15, 0.11), vec3(0.33, 0.26, 0.19), vSeed.x), vec3(0.70, 0.78, 0.85), wet);
    nrm = normalize(mix(normalize(vec3(0.15, clamp((p.y - cy) / max(th, 0.02), -1.0, 1.0) * 0.7, 0.7)),
      normalize(vec3(p.x * 0.2, p.y * 2.0, 0.75)), wet));
    specK = mix(0.02, 0.05, wet); rough = mix(0.88, 0.22, wet); backlit = mix(0.05, 0.50, wet);
  } else {
    float ang = atan(p.y, p.x + 1e-6);
    float fR = 0.52 + 0.11 * cos(ang * 3.0 + vSeed.x * 6.28318) + 0.07 * sin(ang * 5.0 + vSeed.y * 6.28318) - 0.05 * cos(ang * 2.0 + vSeed.z * 6.28318);
    float dG = length(p) - fR, aaG = max(fwidth(dG), 0.025), r2 = dot(p, p);
    cov = mix(smoothstep(aaG, -aaG, dG), exp(-r2 * 4.2) * (0.75 + 0.25 * smoothstep(0.28, 0.05, r2)), wet) * edgeFade;
    float fac = floor((ang + 3.14159) * 1.1 + vSeed.x * 4.0) * 0.9;
    albedo = mix(mix(vec3(0.27, 0.26, 0.24), vec3(0.45, 0.42, 0.38), vSeed.y) * (0.86 + 0.18 * sin(fac)), vec3(0.72, 0.80, 0.87), wet);
    nrm = normalize(mix(normalize(vec3(cos(fac) * 0.45 + p.x * 0.4, sin(fac) * 0.45 + p.y * 0.4, 0.78)),
      normalize(vec3(p.x * 1.1, p.y * 1.1, sqrt(max(0.06, 0.65 - r2)))), wet));
    specK = mix(0.035, 0.055, wet); rough = mix(0.74, 0.18, wet); backlit = mix(0.02, 0.48, wet);
  }

  float outA = clamp(alpha * cov, 0.0, 1.0);
  if (outA < 0.002) discard;

  vec3 L = normalize(vec3(0.28, 0.86, 0.42));
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float ndl = max(dot(nrm, L), 0.0), ndv = max(nrm.z, 0.05), om = 1.0 - ndv;
  float fres = specK + (1.0 - specK) * (om * om * om * om);
  float shin = mix(6.0, 48.0, (1.0 - rough) * (1.0 - rough));
  float spec = ((shin + 2.0) * 0.045) * pow(max(dot(nrm, H), 1e-4), shin) * fres;

  vec3 amb = mix(vec3(0.24, 0.25, 0.26), vec3(0.28, 0.34, 0.40), wet);
  vec3 key = mix(vec3(0.58, 0.56, 0.52), vec3(0.64, 0.71, 0.78), wet);
  vec3 flashC = vec3(0.76, 0.86, 1.0) * vLight.y;
  vec3 col = albedo * (1.0 - fres) * (amb * (0.48 + 0.52 * vLight.x) + key * (ndl * 0.62 * vLight.x)
    + flashC * (0.45 + 0.55 * ndl + backlit * (1.15 - ndv))) + (key * 0.45 * vLight.x + flashC * 1.15) * spec;
  vec3 haze = mix(vec3(0.27, 0.27, 0.26), vec3(0.24, 0.30, 0.36), wet) + vec3(0.22, 0.27, 0.34) * vOpt.y;
  col = mix(haze, col, 0.30 + 0.70 * vLight.z);
  col = col / (1.0 + col * 0.35);
  fragColor = vec4(col * outA, outA);
}
`;

// GPU-driven instanced tornadic debris, dust, and low twisting spray in one draw call.
export class VortexDebris {
  constructor(vortex, opts = EMPTY) {
    const { count = 1000, seed = 44 } = opts || EMPTY;
    const u = vortex && vortex.uniforms;
    if (!(
      u && u.saltVortexPose && u.saltVortexShape && u.saltVortexLean && u.saltVortexWave &&
      Number.isInteger(count) && count >= 1 && count<=1000000 && Number.isFinite(seed)
    )) {
      throw new RangeError('Invalid vortex debris configuration');
    }

    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(HEX_POS), 3));
    geometry.setIndex(new Uint16BufferAttribute(new Uint16Array(HEX_IDX), 1));
    geometry.instanceCount = 0;
    geometry.boundingSphere = new Sphere(new Vector3(), 100);

    this._vortex = vortex;
    this.count = count;
    this.disposed = false;
    this.uniforms = {
      saltVortexPose: u.saltVortexPose,
      saltVortexShape: u.saltVortexShape,
      saltVortexLean: u.saltVortexLean,
      saltVortexWave: u.saltVortexWave,
      uTime: { value: new Vector4(0, 0, 1, 1) },
      uState: { value: new Vector4(0, 1, 0, 0) },
      uMeta: { value: new Vector4(count, hashSeed(seed), 0, 0) }
    };

    const material = new ShaderMaterial({
      name: 'VortexDebris',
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

    this.mesh = new Mesh(geometry, material);
    this.mesh.name = 'VortexDebris';
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9102;
    this.update(0);
  }

  update(seconds, opts = EMPTY) {
    if (this.disposed) return this;
    const { intensity = 1, wet = 1, flash = 0 } = opts || EMPTY;
    if (
      !Number.isFinite(seconds) || Math.abs(seconds) > 1e9 ||
      !Number.isFinite(intensity) || !Number.isFinite(wet) || !Number.isFinite(flash)
    ) {
      throw new RangeError('Invalid vortex debris update parameters');
    }

    const active = clamp(intensity, 0, 1);
    const wetK = clamp(wet, 0, 1);
    const flashK = clamp(flash, 0, 2);
    const geom = this.mesh.geometry;
    if (active < 0.002) {
      this.mesh.visible = false;
      geom.instanceCount = 0;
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
    geom.instanceCount = Math.min(this.count, Math.max(1, Math.ceil(this.count * Math.min(1, active / 0.92))));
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
