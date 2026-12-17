import {
  DoubleSide, Float32BufferAttribute, GLSL3, InstancedBufferGeometry, Mesh,
  NormalBlending, ShaderMaterial, Sphere, Uint16BufferAttribute, Vector3, Vector4
} from 'three';

const PERIOD = 120;
const EMPTY = Object.freeze({});
const HEX_POS = [-1, 0, 0, -0.5, -0.8660254, 0, 0.5, -0.8660254, 0, 1, 0, 0, 0.5, 0.8660254, 0, -0.5, 0.8660254, 0];
const HEX_IDX = [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5];
const clamp = (v, lo, hi) => (v <= lo ? lo : v >= hi ? hi : v);
const wrap = (v, m) => { const r = v % m; return r < 0 ? r + m : r + 0; };

function hashSeed(seed) {
  let s = ((Math.imul(Math.floor(seed), 2654435761) ^ Math.floor(seed * 4096) ^ 0x9e3779b9) >>> 0);
  s = Math.imul(s ^ (s >>> 16), 0x45d9f3b) >>> 0;
  return (s ^ (s >>> 16)) & 0xffffff;
}

const VERT = `
uniform vec4 uBoat;
uniform vec4 uMove;
uniform vec4 uState;
uniform vec4 uHull;
uniform vec4 uDir;
out vec2 vUV;
flat out int vCls;
flat out vec4 vSeed;
flat out vec4 vLight;
flat out vec3 vOpt;
flat out vec3 vSun;

uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}

// Tugboat waterline half-beam and slope at u in [0 = bow stem, 1 = stern].
vec2 hullProfile(float u, float L, float halfB) {
  float bowT = clamp(u / 0.30, 0.0, 1.0);
  float sternT = clamp((u - 0.70) / 0.30, 0.0, 1.0);
  float w = (u < 0.30 ? mix(0.05, 1.0, pow(max(bowT, 1e-4), 0.55)) : (1.0 - 0.24 * sternT * sternT)) * halfB;
  float dw = u < 0.30
    ? 0.95 * (0.55 / 0.30) * pow(max(bowT, 0.02), -0.45) * halfB
    : (u > 0.70 ? -0.48 * sternT * (halfB / 0.30) : 0.0);
  return vec2(w, dw);
}

void main() {
  vUV = position.xy; vCls = 0; vSeed = vec4(0.0); vLight = vec4(0.0); vOpt = vec3(0.0); vSun = vec3(0.0, 1.0, 0.0);
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);

  uint id = uint(gl_InstanceID);
  float rank = float(id) / uHull.z;
  float appear = smoothstep(rank * 0.92, rank * 0.92 + 0.08, uState.y);
  if (appear < 0.002) return;

  uint baseH = pcg(id * 1664525u + uint(uHull.w) * 1013904223u);
  uint h0 = pcg(baseH);
  uint h1 = pcg(h0);
  int slot = int(id & 15u);
  // 0: hull seam foam, 1: bow wave plume, 2: wind spindrift, 3: breaking droplets.
  int cls = slot < 4 ? 0 : (slot < 9 ? 1 : (slot < 12 ? 2 : 3));
  float side = ((id >> 4u) & 1u) == 0u ? 1.0 : -1.0;

  // Integer cycle count per period guarantees seamless wrap at any elapsed time.
  float rCyc = float(h0 >> 8u) * (1.0 / 16777216.0);
  float rOff = float(h1 >> 8u) * (1.0 / 16777216.0);
  float nCyc = cls == 0 ? floor(mix(36.0, 72.0, rCyc))
    : (cls == 1 ? floor(mix(64.0, 128.0, rCyc))
    : (cls == 2 ? floor(mix(36.0, 78.0, rCyc))
    : floor(mix(56.0, 116.0, rCyc))));
  float cycPhase = uState.x * nCyc + rOff;
  float age = fract(cycPhase);
  float lifeEnv = cls == 0 ? smoothstep(0.0, 0.14, age) * (1.0 - smoothstep(0.55, 1.0, age))
    : (cls == 1 ? smoothstep(0.0, 0.10, age) * (1.0 - smoothstep(0.48, 1.0, age))
    : (cls == 2 ? smoothstep(0.0, 0.18, age) * (1.0 - smoothstep(0.42, 1.0, age))
    : smoothstep(0.0, 0.07, age) * (1.0 - smoothstep(0.72, 1.0, age))));
  if (lifeEnv < 0.002) return;

  uint cyc = uint(floor(cycPhase)) % uint(nCyc);
  uint c0 = pcg(baseH ^ (cyc * 2246822519u));
  uint c1 = pcg(c0); uint c2 = pcg(c1); uint c3 = pcg(c2); uint c4 = pcg(c3); uint c5 = pcg(c4);
  vec4 r = vec4(c0 >> 8u, c1 >> 8u, c2 >> 8u, c3 >> 8u) * (1.0 / 16777216.0);
  vec2 r2 = vec2(c4 >> 8u, c5 >> 8u) * (1.0 / 16777216.0);

  float t = age * (uDir.w / nCyc);
  float L = uHull.x, halfB = uHull.y * 0.5, scaleK = uDir.z;
  float spd = uMove.x, fwdSpd = max(spd, 0.0), slam = max(uMove.y, 0.0), energy = uState.w;
  vec3 fwd = vec3(uDir.x, 0.0, uDir.y);
  vec3 lat = vec3(uDir.y, 0.0, -uDir.x);
  vec3 wind = vec3(uMove.z, 0.0, uMove.w);

  float u = cls == 0 ? pow(r.x, 1.45) * 0.90
    : (cls == 1 ? 0.005 + pow(r.x, 1.75) * 0.30
    : (cls == 2 ? 0.01 + pow(r.x, 1.40) * 0.38
    : 0.004 + pow(r.x, 1.90) * 0.26));
  vec2 hp = hullProfile(u, L, halfB);
  vec2 outN = normalize(vec2(L, hp.y));
  vec3 outDir = normalize(lat * (side * outN.x) + fwd * outN.y);
  float bowBias = 1.0 - smoothstep(0.0, 0.32, u);

  float zLoc = (0.5 - u) * L;
  float xLoc = side * (hp.x + (cls == 0 ? (0.10 + 0.32 * r.y) : (0.06 + 0.16 * r.y)) * scaleK);
  float yLoc = cls == 0 ? (0.04 + 0.11 * bowBias * min(energy, 1.2)) * scaleK
    : (cls == 2 ? (0.24 + (0.45 + 0.65 * energy) * r.y) * scaleK
    : (0.14 + 0.36 * r.y) * scaleK);

  vec3 v0 = vec3(0.0), wEff = vec3(0.0);
  float tau = 0.8, gEff = 0.0, sx = 0.5, sy = 0.5, baseA = 0.3;
  float sqrtS = sqrt(scaleK);
  if (cls == 0) {
    float vOut = (0.50 + 0.24 * fwdSpd + 0.90 * slam) * (0.35 + 0.65 * bowBias) * mix(0.65, 1.35, r.z);
    v0 = outDir * vOut + fwd * (spd * mix(0.28, 0.06, u));
    tau = mix(0.38, 0.72, r.w); wEff = wind * 0.05;
    float grow = mix(0.55, 1.75, sqrt(max(age, 1e-4)));
    sx = (1.15 + 0.95 * r2.y) * grow * scaleK;
    sy = (0.42 + 0.34 * r2.x) * grow * scaleK;
    baseA = mix(0.34, 0.56, min(energy * 0.7, 1.0)) * (0.72 + 0.28 * bowBias);
  } else if (cls == 1) {
    float vUp = (1.1 + 0.48 * fwdSpd + 4.4 * slam) * mix(0.55, 1.35, r.z) * (0.70 + 0.45 * bowBias) * sqrtS;
    float vOut = (0.9 + 0.40 * fwdSpd + 2.8 * slam) * mix(0.60, 1.35, r.w) * sqrtS;
    v0 = outDir * vOut + fwd * (fwdSpd * mix(0.18, 0.48, bowBias)) + vec3(0.0, vUp, 0.0);
    tau = mix(0.65, 1.20, r2.x); gEff = 8.4; wEff = wind * 0.72;
    float grow = mix(0.45, 1.65, pow(max(age, 1e-4), 0.65));
    sx = (0.68 + 0.62 * r2.y) * grow * scaleK * (0.75 + 0.35 * min(energy, 1.5));
    sy = sx * mix(0.62, 0.88, r.y);
    baseA = mix(0.26, 0.44, min(energy * 0.65, 1.0));
  } else if (cls == 2) {
    float vUp = (0.6 + 0.26 * fwdSpd + 2.4 * slam) * mix(0.50, 1.30, r.z) * sqrtS;
    float vOut = (0.8 + 0.30 * fwdSpd + 1.8 * slam) * mix(0.60, 1.30, r.w) * sqrtS;
    v0 = outDir * vOut + fwd * (fwdSpd * 0.24) + vec3(0.0, vUp, 0.0);
    tau = mix(0.18, 0.40, r2.x); gEff = 1.6; wEff = wind * 1.05;
    float grow = mix(0.70, 2.05, sqrt(max(age, 1e-4)));
    sx = (1.25 + 1.10 * r2.y) * grow * scaleK * (0.80 + 0.30 * min(energy, 1.5));
    sy = sx * mix(0.45, 0.68, r.y);
    baseA = mix(0.12, 0.22, min(energy * 0.7 + length(wind) * 0.03, 1.0));
  } else {
    float vUp = (1.6 + 0.56 * fwdSpd + 5.6 * slam) * mix(0.60, 1.45, r.z) * (0.72 + 0.45 * bowBias) * sqrtS;
    float vOut = (1.1 + 0.46 * fwdSpd + 3.4 * slam) * mix(0.55, 1.40, r.w) * sqrtS;
    v0 = outDir * vOut + fwd * (fwdSpd * mix(0.20, 0.55, bowBias)) + vec3(0.0, vUp, 0.0);
    tau = mix(1.5, 2.8, r2.x); gEff = 9.81; wEff = wind * 0.55;
    float sz = (0.09 + 0.11 * r2.y) * sqrtS;
    sx = sz * 1.55; sy = sz * 0.90;
    baseA = mix(0.58, 0.86, min(energy * 0.8, 1.0));
  }

  // Exact closed-form aerodynamic drag + gravity + wind kinematics.
  vec3 termV = wEff + vec3(0.0, -tau * gEff, 0.0);
  float expT = exp(-t / tau);
  vec3 dPos = termV * t + (v0 - termV) * (tau * (1.0 - expT));
  vec3 vel = termV + (v0 - termV) * expT;
  vec3 relPos = fwd * (zLoc - spd * t) + lat * xLoc + vec3(0.0, yLoc, 0.0) + dPos;
  if (cls == 2) {
    float turbPh = uState.x * 6.2831853 * 12.0 + r.w * 6.2831853;
    relPos += (outDir * sin(turbPh) + vec3(0.0, cos(turbPh * 0.5) * 0.5, 0.0)) * (0.35 * age * scaleK);
  }
  if (cls == 0) {
    float zNow = dot(relPos, fwd);
    if (zNow > -0.5 * L && zNow < 0.5 * L) {
      float minX = hullProfile(clamp(0.5 - zNow / L, 0.0, 1.0), L, halfB).x + 0.08 * scaleK;
      float push = max(0.0, minX - dot(relPos, lat) * side);
      relPos += lat * (side * push);
    }
    relPos.y = clamp(relPos.y, 0.02, 0.28 * scaleK);
  } else if (cls == 1 && age < 0.22) {
    relPos.y = max(relPos.y, 0.02);
  }

  float waterFade = cls == 0 ? 1.0 : smoothstep(-0.24 * scaleK, 0.22 * scaleK, relPos.y);
  if (waterFade < 0.002) return;
  vec3 center = uBoat.xyz + relPos;

  // Early frustum, near, and far culling to minimize iGPU raster cost.
  vec4 viewC = viewMatrix * vec4(center, 1.0);
  float dist = -viewC.z;
  float boundR = max(sx, sy) * 1.15;
  if (dist + boundR < 0.25) return;
  vec3 toCam = cameraPosition - center;
  float camDist = max(length(toCam), 1e-4);
  vec3 viewDir = toCam / camDist;
  float farRef = max(90.0, L * 6.0);
  float farFade = 1.0 - smoothstep(farRef * 0.55, farRef * 1.35, camDist);
  float nearFade = smoothstep(0.65, 2.2 + (cls < 3 ? sy * 1.1 : 0.0), camDist);
  if (farFade * nearFade < 0.002) return;

  vec4 clipC = projectionMatrix * viewC;
  float cw = max(clipC.w, 0.0);
  if (abs(clipC.x) > cw + boundR * (abs(projectionMatrix[0][0]) + 1.0)) return;
  if (abs(clipC.y) > cw + boundR * (abs(projectionMatrix[1][1]) + 1.0)) return;

  // Velocity-aligned spray ribbons, water-hugging foam, and stretched droplets.
  vec3 velRel = vel - fwd * (cls == 3 ? spd * 0.55 : spd);
  float spdApp = length(velRel);
  vec3 velDir = velRel / max(spdApp, 1e-4);
  vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float axLen = length(cross(velDir, viewDir));
  vec3 axR = normalize(mix(camR, velDir, smoothstep(0.05, 0.28, axLen)));
  vec3 axU = normalize(cross(viewDir, axR));

  vec3 right = axR, up = axU;
  if (cls == 0) {
    vec3 flatFlow = vec3(velRel.x, 0.0, velRel.z) - fwd * 0.01;
    vec3 fR = flatFlow / max(length(flatFlow), 1e-4);
    vec3 fU = vec3(-fR.z, 0.0, fR.x);
    fR *= dot(fR, axR) < 0.0 ? -1.0 : 1.0;
    fU *= dot(fU, axU) < 0.0 ? -1.0 : 1.0;
    float flatK = smoothstep(0.14, 0.52, abs(viewDir.y));
    right = normalize(mix(axR, fR, flatK));
    up = normalize(mix(axU, fU, flatK));
  } else if (cls == 3) {
    sx *= 1.0 + clamp(spdApp * 0.14, 0.0, 2.0) * smoothstep(0.0, 0.35, axLen);
  } else {
    float roll = (r.x - 0.5) * 0.55 + (cls == 1 ? side * age * 0.45 : 0.0);
    float cr = cos(roll), sr = sin(roll);
    right = axR * cr + axU * sr;
    up = -axR * sr + axU * cr;
    sx *= 0.65 + 0.35 * smoothstep(0.0, 0.35, axLen);
  }

  // Bounded screen-space overdraw plus sub-pixel energy conservation.
  float pxW = max(dist, 0.5) / max(abs(projectionMatrix[1][1]), 0.1);
  float minW = 0.0018 * pxW;
  float maxW = (cls == 3 ? 0.045 : (cls == 1 ? 0.17 : 0.22)) * pxW;
  float sxD = clamp(sx, minW, maxW), syD = clamp(sy, minW, maxW);
  float areaCons = clamp((sx * sy) / max(sxD * syD, 1e-8), 0.0, 1.0);
  float finalA = baseA * appear * lifeEnv * waterFade * nearFade * farFade * areaCons * min(uState.z, 1.5);
  if (finalA < 0.002) return;

  vec3 worldPos = center + right * (position.x * sxD) + up * (position.y * syD);
  gl_Position = projectionMatrix * (viewMatrix * vec4(worldPos, 1.0));

  vec3 sunW = normalize(vec3(0.35, 0.82, 0.45));
  float htShade = clamp(0.68 + 0.32 * smoothstep(-0.2, 2.8 * scaleK, relPos.y), 0.65, 1.0);
  float backK = 0.28 + 0.72 * pow(max(-dot(sunW, viewDir), 0.0), 2.5);
  vCls = cls;
  vSeed = r;
  vLight = vec4(htShade, backK, farFade, finalA);
  vOpt = vec3(age, clamp(up.y, -1.0, 1.0), clamp(viewDir.y, -1.0, 1.0));
  vSun = vec3(dot(sunW, right), dot(sunW, up), dot(sunW, viewDir));
}
`;

const FRAG = `
in vec2 vUV;
flat in int vCls;
flat in vec4 vSeed;
flat in vec4 vLight;
flat in vec3 vOpt;
flat in vec3 vSun;
out vec4 fragColor;

void main() {
  vec2 p = vUV;
  float fw = max(length(fwidth(p)), 0.015);
  float alpha = vLight.w;
  if (alpha < 0.002) discard;

  float hexD = max(abs(p.y) * 1.1547, abs(p.x) + abs(p.y) * 0.57735);
  float edgeFade = smoothstep(0.98, 0.34, hexD);
  if (edgeFade < 0.002) discard;

  float cov = 0.0, specK = 0.03, rough = 0.55, backlit = 0.35;
  vec3 albedo = vec3(0.75), nrm = vec3(0.0, 0.0, 1.0);
  if (vCls == 0) {
    vec2 q = vec2(p.x, p.y - 0.10 * sin(p.x * 3.1 + vSeed.x * 6.28318) * (1.0 - p.x * p.x));
    float env = exp(-dot(q * vec2(1.25, 1.85), q * vec2(1.25, 1.85)));
    float w1 = sin(q.x * 6.8 + q.y * 5.2 + vSeed.y * 6.28318) * cos(q.x * 4.7 - q.y * 7.4 + vSeed.z * 6.28318);
    float w2 = sin(q.x * 13.5 - q.y * 11.2 + vSeed.w * 6.28318) * 0.5 + 0.5;
    float lace = smoothstep(0.18 + 0.38 * vOpt.x, 0.88, 0.52 + 0.36 * w1 + 0.24 * w2);
    cov = env * (0.20 + 0.80 * lace) * edgeFade;
    albedo = mix(vec3(0.46, 0.60, 0.66), vec3(0.90, 0.94, 0.97), smoothstep(0.15, 0.85, lace));
    nrm = normalize(vec3(q.x * 0.25, -q.y * 0.35 + 0.42, 0.86));
    specK = 0.035; rough = 0.52; backlit = 0.25;
  } else if (vCls == 1) {
    vec2 q = vec2(p.x, p.y - 0.16 * sin(p.x * 2.4 + vSeed.x * 6.28318) * (1.0 - p.x * p.x));
    float w1 = 0.50 + 0.32 * sin(q.x * 5.2 + vSeed.y * 6.28318) * cos(q.y * 5.6 + vSeed.z * 6.28318)
      + 0.18 * sin(q.x * 11.8 - q.y * 9.4 + vSeed.w * 6.28318);
    float core = exp(-dot(q * vec2(1.22, 1.55), q * vec2(1.22, 1.55)));
    float froth = smoothstep(0.24 + 0.28 * vOpt.x, 0.86, w1 * (0.75 + 0.50 * core));
    cov = core * mix(0.24, 0.96, froth) * edgeFade;
    albedo = mix(vec3(0.48, 0.61, 0.68), vec3(0.92, 0.95, 0.98), clamp(froth * 0.85 + 0.20 * (0.5 + q.y), 0.0, 1.0));
    nrm = normalize(vec3(q.x * 0.42, q.y * 0.55 + 0.25, 0.78));
    specK = 0.04; rough = 0.42; backlit = 0.55 * (1.0 - core * 0.45);
  } else if (vCls == 2) {
    vec2 q = vec2(p.x, p.y - 0.08 * sin(p.x * 3.0 + vSeed.x * 6.28318));
    float streak = exp(-dot(q * vec2(1.08, 1.75), q * vec2(1.08, 1.75)));
    float shear = 0.62 + 0.24 * sin(q.x * 4.4 + vSeed.y * 6.28318) * cos(q.y * 7.8 + vSeed.z * 6.28318)
      + 0.14 * cos(q.x * 9.2 + q.y * 5.0 + vSeed.w * 6.28318);
    cov = streak * smoothstep(0.18, 0.92, shear) * edgeFade;
    albedo = mix(vec3(0.66, 0.75, 0.82), vec3(0.90, 0.94, 0.98), streak);
    nrm = normalize(vec3(q.x * 0.25, q.y * 0.35 + 0.20, 0.90));
    specK = 0.02; rough = 0.78; backlit = 0.72 * (1.0 - streak * 0.40);
  } else {
    // Three correlated micro-beads per sprite triple droplet density without extra draw cost.
    vec2 b0 = (p - vec2(0.06 * (vSeed.x - 0.5), 0.04 * (vSeed.y - 0.5))) * vec2(1.35, 2.35);
    vec2 b1 = (p - vec2(-0.34 - 0.14 * vSeed.z, 0.14 * (vSeed.w - 0.5))) * vec2(2.40, 3.60);
    vec2 b2 = (p - vec2(0.32 + 0.14 * vSeed.w, -0.15 * (vSeed.z - 0.5))) * vec2(2.70, 4.00);
    float aa = clamp(fw * 1.4, 0.04, 0.35);
    float m0 = smoothstep(0.55 + aa, 0.18 - aa * 0.5, dot(b0, b0));
    float m1 = smoothstep(0.50 + aa, 0.15 - aa * 0.5, dot(b1, b1)) * 0.85;
    float m2 = smoothstep(0.48 + aa, 0.15 - aa * 0.5, dot(b2, b2)) * 0.75;
    cov = clamp(m0 + m1 + m2, 0.0, 1.0) * edgeFade;
    vec2 dom = (m0 >= m1 && m0 >= m2) ? b0 : (m1 >= m2 ? b1 : b2);
    float r2d = min(dot(dom, dom), 0.55);
    albedo = mix(vec3(0.52, 0.66, 0.74), vec3(0.92, 0.96, 1.0), smoothstep(0.45, 0.04, r2d));
    nrm = normalize(vec3(dom.x * 1.15, dom.y * 1.15, sqrt(max(0.08, 0.60 - r2d))));
    specK = 0.06; rough = 0.10; backlit = 0.65;
  }

  float outA = clamp(alpha * cov, 0.0, 1.0);
  if (outA < 0.002) discard;

  vec3 lightDir = normalize(vSun);
  vec3 halfVec = normalize(lightDir + vec3(0.0, 0.0, 1.0));
  float wrapNdl = clamp((dot(nrm, lightDir) + 0.35) / 1.35, 0.0, 1.0);
  float ndv = max(nrm.z, 0.05), om = 1.0 - ndv;
  float fres = specK + (1.0 - specK) * (om * om * om * om);
  float shin = mix(8.0, 72.0, (1.0 - rough) * (1.0 - rough));
  float spec = ((shin + 2.0) * 0.045) * pow(max(dot(nrm, halfVec), 1e-4), shin) * fres;

  float skyMix = clamp(0.5 + 0.5 * (nrm.y * vOpt.y + nrm.z * vOpt.z), 0.0, 1.0);
  vec3 amb = mix(vec3(0.18, 0.28, 0.34), vec3(0.42, 0.50, 0.58), skyMix);
  vec3 key = vec3(0.76, 0.80, 0.84);
  vec3 scatter = vec3(0.84, 0.91, 0.97) * (backlit * vLight.y * (1.05 - 0.55 * ndv));
  vec3 col = albedo * (1.0 - fres) * (amb * (0.65 + 0.35 * vLight.x) + key * (wrapNdl * 0.68 * vLight.x) + scatter)
    + key * (spec * 0.85 * vLight.x);
  col = mix(vec3(0.36, 0.44, 0.51), col, 0.25 + 0.75 * vLight.z);
  col = max(col, vec3(0.0));
  col = col / (1.0 + col * 0.24);
  fragColor = vec4(col * outA, outA);
}
`;

// GPU-driven instanced bow spray, spindrift, hull seam foam, and breaking droplets in one draw call.
export class BowSpray {
  constructor(opts = EMPTY) {
    const { length = 24, beam = 8, count = 720, seed = 10 } = opts || EMPTY;
    if (!(
      Number.isFinite(length) && length > 0 && length <= 1000 &&
      Number.isFinite(beam) && beam > 0 && beam <= 500 &&
      Number.isInteger(count) && count >= 1 && count <= 1000000 &&
      Number.isFinite(seed)
    )) {
      throw new RangeError('Invalid bow spray configuration');
    }

    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(HEX_POS), 3));
    geometry.setIndex(new Uint16BufferAttribute(new Uint16Array(HEX_IDX), 1));
    geometry.instanceCount = 0;
    geometry.boundingSphere = new Sphere(new Vector3(), Math.max(length, beam) * 3);

    this.length = length;
    this.beam = beam;
    this.count = count;
    this.disposed = false;
    this.uniforms = {
      uBoat: { value: new Vector4(0, 0, 0, 0) },
      uMove: { value: new Vector4(0, 0, 0, 0) },
      uState: { value: new Vector4(0, 0, 0, 0) },
      uHull: { value: new Vector4(length, beam, count, hashSeed(seed)) },
      uDir: { value: new Vector4(0, 1, Math.sqrt(Math.max(beam, 1) / 8), PERIOD) }
    };

    const material = new ShaderMaterial({
      name: 'BowSpray',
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
    this.mesh.name = 'BowSpray';
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9104;
    this.update(0);
  }

  update(seconds, opts = EMPTY) {
    if (this.disposed) return this;
    const {
      x = 0, y = 0, z = 0, yaw = 0,
      speed = 0, slam = 0, windX = 0, windZ = 0, intensity = 1
    } = opts || EMPTY;
    if (
      !Number.isFinite(seconds) ||
      !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(yaw) ||
      !Number.isFinite(speed) || !Number.isFinite(slam) ||
      !Number.isFinite(windX) || !Number.isFinite(windZ) || !Number.isFinite(intensity)
    ) {
      throw new RangeError('Invalid bow spray update parameters');
    }

    const inten = clamp(intensity, 0, 2);
    const fwd = Math.max(0, speed);
    const rev = Math.abs(Math.min(0, speed));
    const spdNorm = clamp((fwd + rev * 0.25) / 7.5, 0, 1.8);
    const slamK = clamp(slam, 0, 2);
    const energy = clamp(spdNorm * 0.85 + slamK * 1.15, 0, 2);
    const drive = clamp(inten * clamp(energy * 1.25, 0, 1), 0, 1);
    const geom = this.mesh.geometry;

    if (drive < 0.002) {
      this.mesh.visible = false;
      geom.instanceCount = 0;
      this.uniforms.uState.value.set(0, 0, 0, 0);
      return this;
    }

    const phase = wrap(seconds / PERIOD, 1);
    this.mesh.visible = true;
    geom.instanceCount = Math.min(this.count, Math.max(1, Math.ceil(this.count * Math.min(1, drive / 0.92))));
    this.uniforms.uBoat.value.set(x, y, z, yaw);
    this.uniforms.uMove.value.set(speed, slamK, windX, windZ);
    this.uniforms.uState.value.set(phase, drive, inten, energy);
    this.uniforms.uDir.value.x = Math.sin(yaw);
    this.uniforms.uDir.value.y = Math.cos(yaw);
    return this;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.mesh.visible = false;
    this.mesh.geometry.instanceCount = 0;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
