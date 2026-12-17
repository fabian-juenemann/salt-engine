/*! Adapted from Token-Gremlin/natural-disasters, d2bae38301ff43bc1d43bfdfd9477a552ca5420b
https://github.com/Token-Gremlin/natural-disasters/blob/d2bae38301ff43bc1d43bfdfd9477a552ca5420b/
MIT License

Copyright (c) 2026 Davi (Token-Gremlin)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
// Single-envelope volumetric mesocyclone funnel with parallax core and tendrils.
import * as THREE from 'three';
import { vortexGLSL } from './vortex.js';

const VERT = `
${vortexGLSL}
uniform float uTime;
uniform float uSeed;
uniform vec4 uParams;
out vec3 vWorld;
out vec3 vRel;
out vec3 vNorm;
out vec4 vInfo;

vec3 evalPos(float u, float v, out vec3 relOut, out float hOut, out float rOut) {
  hOut = clamp(v - 0.055 * sin(v * 6.2831853), 0.0, 1.0);
  float H = max(saltVortexPose.w, 1.0);
  float R0 = max(saltVortexShape.x, 0.25);
  float R1 = max(saltVortexShape.y, R0);
  vec3 ax = saltVortexAxis(hOut);
  float h0 = max(0.0, hOut - 0.015), h1 = min(1.0, hOut + 0.015);
  vec3 a0 = saltVortexAxis(h0), a1 = saltVortexAxis(h1);
  vec3 T = normalize(vec3(a1.x - a0.x, (h1 - h0) * H, a1.y - a0.y));
  // Level upper collar rings horizontally so the funnel merges into the cloud shelf.
  T = normalize(mix(T, vec3(0.0, 1.0, 0.0), smoothstep(0.55, 0.92, hOut)));
  vec3 B1 = normalize(cross(T, vec3(0.0, 0.0, 1.0)));
  vec3 B2 = cross(B1, T);
  float theta = u * 6.28318530718;
  float spin = saltVortexLean.z < 0.0 ? -1.0 : 1.0;
  float ft = uTime * (0.40 + 0.42 * min(uParams.x, 2.0));
  // Non-conical profile: inflow skirt, taut waist, broad mesocyclone collar.
  float curve = hOut * hOut * (0.45 + 0.55 * hOut);
  float waist = 1.0 - 0.14 * sin(hOut * 3.14159265) * (1.0 - hOut);
  float rBody = mix(R0 * 0.91, R1 * 1.04, curve) * waist;
  float skirt = exp(-hOut * 10.5) * (0.55 * R0 + 0.025 * H) * (0.45 + 0.55 * uParams.z);
  float cT = smoothstep(0.50, 1.0, hOut);
  float collar = cT * cT * (0.66 * R1 + 0.09 * H)
    + 0.16 * R1 * smoothstep(0.60, 0.82, hOut) * (1.0 - 0.35 * smoothstep(0.84, 1.0, hOut));
  float baseR = max(0.35 * R0, rBody + skirt + collar);
  // Smooth bounded helical billows (zero vertex texture fetches, fold-free).
  float ph = spin * (5.0 * sqrt(hOut + 0.04) - ft * 1.15) + uSeed;
  float wave = 0.055 * sin(2.0 * theta + ph)
    + 0.035 * sin(3.0 * theta - ph * 1.35 + hOut * 4.2)
    + 0.020 * sin(5.0 * theta + ph * 0.85 - hOut * 6.0);
  float damp = smoothstep(0.0, 0.06, hOut) * (1.0 - smoothstep(0.84, 0.98, hOut));
  rOut = baseR * (1.0 + wave * damp);
  relOut = (B1 * cos(theta) + B2 * sin(theta)) * rOut;
  return vec3(ax.x, saltVortexPose.y + hOut * H, ax.y) + relOut;
}

void main() {
  vec3 rel = vec3(0.0), rU = vec3(0.0), rV = vec3(0.0);
  float h = 0.0, hU = 0.0, hV = 0.0, rad = 0.0, radU = 0.0, radV = 0.0;
  vec3 p = evalPos(uv.x, uv.y, rel, h, rad);
  vec3 pU = evalPos(uv.x + 0.008, uv.y, rU, hU, radU);
  float dv = uv.y > 0.992 ? -0.008 : 0.008;
  vec3 pV = evalPos(uv.x, uv.y + dv, rV, hV, radV);
  vec3 dV = dv > 0.0 ? (pV - p) : (p - pV);
  vec3 nrm = normalize(cross(dV, pU - p));
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  vRel = rel;
  vNorm = normalize(mat3(modelMatrix) * nrm);
  vInfo = vec4(h, rad, max(saltVortexShape.x, 0.25), max(saltVortexPose.w, 1.0));
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = `
uniform sampler2D saltNoise;
uniform vec4 saltVortexLean;
uniform float uTime;
uniform float uSeed;
uniform vec3 uSun;
uniform vec4 uParams;
in vec3 vWorld;
in vec3 vRel;
in vec3 vNorm;
in vec4 vInfo;
out vec4 fragColor;

// 3D value noise from tileable linear white noise (2 taps, 1 unit = 1 texel).
float noise3(vec3 x) {
  float size = float(textureSize(saltNoise, 0).x);
  vec3 i = mod(floor(x), size);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  vec2 uv = i.xy + vec2(37.0, 17.0) * i.z + f.xy;
  float a = texture(saltNoise, (uv + 0.5) / size).r;
  float b = texture(saltNoise, (uv + vec2(37.0, 17.0) + 0.5) / size).r;
  return mix(a, b, f.z);
}

vec2 rot2(vec2 p, float a) {
  float c = cos(a), s = sin(a);
  return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
}

void main() {
  vec3 N = normalize(vNorm);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(uSun);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float h = vInfo.x, R = vInfo.y, H = vInfo.w;
  float inten = uParams.x, flash = uParams.y, wet = uParams.z;
  float spin = saltVortexLean.z < 0.0 ? -1.0 : 1.0;
  float ft = uTime * (0.40 + 0.42 * min(inten, 2.0));
  float yM = h * H;

  // Parallax-recessed core in helical meter space (0.13 and 0.31 texels/m).
  float twCore = spin * (4.8 * sqrt(h + 0.04) - ft * 1.15);
  vec3 pCore = vRel - V * (R * 0.25 * (1.0 - 0.45 * ndv));
  vec2 xzC = rot2(pCore.xz, twCore);
  vec3 qC = vec3(xzC.x, yM - ft * 5.2 + uSeed * 11.0, xzC.y);
  float n1 = noise3(qC * 0.13);
  float n2 = noise3(qC * 0.31 + vec3(n1 * 1.6, -n1 * 1.2, n1 * 1.4));
  float core = n1 * 0.62 + n2 * 0.38;

  // Outer faster-churning bright tendrils (0.72 texels/m anisotropic warp).
  float twTend = spin * (6.4 * sqrt(h + 0.04) - ft * 1.75);
  vec2 xzT = rot2(vRel.xz, twTend);
  vec3 qT = vec3(xzT.x * 0.72, (yM - ft * 9.0) * 0.50 + uSeed * 17.0, xzT.y * 0.72);
  float n3 = noise3(qT + vec3(n1 * 2.1, n2 * 1.5, -n1 * 1.8));
  float fine = noise3(qT * 2.03 + vec3(n3, n2, 1.0 - n2) * 1.77);
  float tendril = smoothstep(0.18, 0.83, n3 * 0.64 + fine * 0.36) * (0.32 + core * 0.62);

  // Directional self-shadow sample 3.6m toward sun (0.19 texels/m).
  vec2 sunXZ = rot2(L.xz, twCore);
  float nSun = noise3((qC + vec3(sunXZ.x, L.y, sunXZ.y) * 3.6) * 0.19);

  // Screen-space billow relief normal (0 extra texture taps).
  vec3 dpx = dFdx(vWorld), dpy = dFdy(vWorld);
  vec3 sGrad = cross(dpy, N) * dFdx(core) + cross(N, dpx) * dFdy(core);
  float det = dot(dpx, cross(dpy, N));
  float bumpW = 0.42 * smoothstep(0.08, 0.35, ndv);
  vec3 bN = abs(det) > 1e-6 ? normalize(N - clamp(sGrad / det, -1.2, 1.2) * bumpW) : N;

  // Opaque core optical depth, wispy rim breakup, ground and cloud-shelf merge.
  float baseFade = smoothstep(0.0, 0.045, h + (n2 - 0.5) * 0.025);
  float topFade = 1.0 - smoothstep(0.63, 0.969, h + (n1 - 0.5) * 0.14 + (n2 - 0.5) * 0.06);
  float envH = baseFade * topFade;
  float coreMask = smoothstep(0.26, 0.94, ndv + (core - 0.5) * 0.61 + (n3 - .5) * .16);
  float veilMask = smoothstep(0.11, 0.68, ndv + (tendril-.5)*.4 + (n2 - 0.5) * 0.54);
  float iScale = smoothstep(0.0, 0.35, inten) * (0.65 + 0.35 * min(inten, 1.5));
  float tau = (coreMask * 2.55 + veilMask * (0.28 + 1.15 * tendril)) * envH * envH * iScale;
  float alpha = clamp(1.0 - exp(-tau), 0.0, 1.0);
  if (alpha < 0.004) discard;

  // Tonal depth: dark central density, billow self-shadow, HG rim scattering.
  float wrapSun = smoothstep(-0.38, 0.92, dot(bN, L));
  float selfShad = clamp((core - nSun) * 1.9 + 0.52, 0.0, 1.0);
  float dirLit = wrapSun * mix(0.24, 1.0, selfShad);
  float den = 1.3136 - 1.12 * dot(-V, L);
  float hg = clamp(0.1647 / (den * sqrt(max(den, 1e-4))), 0.0, 1.15);
  float r1 = 1.0 - ndv;
  float rim = r1 * r1 * sqrt(max(r1, 1e-5));
  float scatter = rim * (0.28 + 0.85 * hg + 0.45 * smoothstep(-0.25, 0.75, dot(N, L))) * (0.40 + 0.90 * tendril);

  float cavity = mix(0.28, 1.0, smoothstep(0.16, 0.82, core));
  float throatAO = 1.0 - 0.52 * smoothstep(0.42, 0.92, h) * (1.0 - 0.45 * dirLit);
  float darkCore = mix(1.0, 0.44, coreMask * (1.0 - 0.58 * dirLit));
  vec3 sunCol = mix(vec3(0.95, 0.78, 0.62), vec3(0.88, 0.90, 0.93), smoothstep(0.08, 0.48, L.y));
  vec3 groundTint = mix(vec3(0.13, 0.11, 0.095), vec3(0.065, 0.082, 0.105), wet);
  vec3 deepCol = mix(vec3(0.028, 0.035, 0.048), groundTint, exp(-h * 7.5) * 0.75);
  vec3 albedo = mix(vec3(0.78, 0.80, 0.84), vec3(0.56, 0.60, 0.66), smoothstep(0.55, 0.95, h));
  vec3 skyAmb = vec3(0.14, 0.18, 0.23) * (0.45 + 0.55 * clamp(bN.y * 0.5 + 0.5, 0.0, 1.0));

  vec3 col = deepCol + skyAmb * albedo * cavity * throatAO * darkCore;
  col += sunCol * (dirLit * 0.84) * albedo * mix(0.45, 1.0, cavity) * throatAO * mix(0.65, 1.0, selfShad);
  float tVis = tendril * (0.32 + 0.68 * (1.0 - coreMask * 0.55));
  vec3 tCol = mix(vec3(0.30, 0.35, 0.42), sunCol * 0.96, clamp(dirLit * 0.85 + scatter * 0.55, 0.0, 1.0));
  col = mix(col, tCol, clamp(tVis * (0.32 + 0.29 * dirLit + 0.21 * rim), 0.0, 0.82));
  col += sunCol * (scatter * 0.23 * (0.55 + 0.45 * throatAO));
  float fMask = smoothstep(0.12, 0.95, h) * (0.35 + 0.65 * (1.0 - core * 0.55) + 0.45 * rim);
  col += vec3(0.68, 0.82, 1.05) * (flash * 0.65 * fMask);
  col = col / (1.0 + col * 0.18);
  fragColor = vec4(col * alpha, alpha);
}
`;

const VOLUME = `
uniform highp sampler3D uVapor;
uniform vec4 saltVortexLean;
uniform float uTime;
uniform float uSeed;
uniform vec3 uSun;
uniform vec4 uParams;

in vec3 vWorld;
in vec3 vRel;
in vec3 vNorm;
in vec4 vInfo;

out vec4 fragColor;

vec2 rot2cs(vec2 p, float c, float s) {
  return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
}

// Interleaved gradient noise for low-variance step dithering without TAA.
float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

// Normalized Henyey-Greenstein phase (isotropic = 1.0).
float hgPhase(float c, float g) {
  float g2 = g * g;
  float d = max(1.0 + g2 - 2.0 * g * c, 1e-4);
  return (1.0 - g2) / (d * sqrt(d));
}

void main() {
  float inten = uParams.x;
  float iScale = smoothstep(0.0, 0.35, inten) * (0.65 + 0.35 * min(inten, 1.5));
  if (iScale < 0.001) discard;

  float flash = uParams.y;
  float wet = uParams.z;
  float h = clamp(vInfo.x, 0.0, 1.0);
  float R0 = max(vInfo.z, 0.25);
  float H = max(vInfo.w, 1.0);

  vec3 N = normalize(vNorm);
  vec3 rd = normalize(vWorld - cameraPosition);
  vec3 L = normalize(uSun);

  // Local axis frame orthogonal to radial vector vRel.
  float relLen = max(length(vRel), 1e-4);
  vec3 radDir = vRel / relLen;
  vec3 T = vec3(0.0, 1.0, 0.0) - radDir * radDir.y;
  float tLen = length(T);
  T = tLen > 1e-4 ? T / tLen : vec3(0.0, 1.0, 0.0);

  vec3 p0 = vRel - T * dot(vRel, T);
  float Rloc = max(length(p0), 0.25);
  vec3 rHat = p0 / Rloc;

  // Local flare slope dR/dy from surface normal plus upper-collar and base-skirt curvature.
  float slope = clamp(-dot(N, T) / max(dot(N, rHat), 0.22), -0.55, 2.2);
  float c2 = Rloc * (
    3.0 * smoothstep(0.35, 0.82, h) * (1.0 - 0.60 * smoothstep(0.84, 1.0, h))
    + 2.4 * exp(-h * 9.0)
  );

  // Analytic ray exit through local sloped volume, bounded by base and cloud-shelf caps.
  float dy = dot(rd, T);
  vec3 dp = rd - T * dy;
  float enter = max(-(dot(p0, dp) - Rloc * slope * dy), 0.0);
  if (enter <= 1e-4) discard;

  float A = dot(dp, dp) - (slope * dy) * (slope * dy);
  float tTop = dy > 1e-4 ? ((1.0 - h) * H) / dy : 1e6;
  float tBot = dy < -1e-4 ? (-h * H) / dy : 1e6;
  float tMax = min(min(tTop, tBot), max(3.2 * Rloc, 0.35 * H));
  float tExit = (A > 1e-5 && 2.0 * enter < A * tMax) ? (2.0 * enter / A) : tMax;

  // One Newton step against quadratic top-collar and base-skirt curvature.
  if (tExit > 1e-3 && tExit < tMax * 0.999) {
    float yE = dy * tExit;
    float dhE = yE / H;
    float rE = max(R0 * 0.45, Rloc + slope * yE + c2 * dhE * dhE);
    vec3 pE = p0 + dp * tExit;
    float fE = dot(pE, pE) - rE * rE;
    float drDt = (slope + 2.0 * c2 * dhE / H) * dy;
    float dfE = 2.0 * (dot(pE, dp) - rE * drDt);
    if (dfE > 1e-3) tExit = clamp(tExit - fE / dfE, 0.0, tMax);
  }
  if (tExit < 1e-3) discard;

  // Sun projection into local axis frame for analytic macro optical depth.
  float lY = dot(L, T);
  vec3 lP = L - T * lY;
  float lP2 = max(dot(lP, lP), 0.06);

  // Dual-lobe Henyey-Greenstein phase for forward sun scatter and lit face fill.
  float cosTheta = dot(rd, L);
  float phase = mix(hgPhase(cosTheta, -0.22), hgPhase(cosTheta, 0.54), 0.52);

  // Linear HDR storm lighting: warm-white sun, cool bluish sky shadows, ground bounce.
  float sunElev = smoothstep(0.05, 0.45, L.y);
  vec3 sunCol = mix(vec3(1.95, 1.38, 0.92), vec3(1.75, 1.78, 1.86), sunElev);
  vec3 skyTop = vec3(0.15, 0.23, 0.38);
  vec3 skyBot = vec3(0.055, 0.095, 0.17);
  vec3 groundCol = mix(vec3(0.13, 0.10, 0.075), vec3(0.045, 0.07, 0.10), wet);
  vec3 flashCol = vec3(0.75, 0.92, 1.35) * flash;

  float spin = saltVortexLean.z < 0.0 ? -1.0 : 1.0;
  float ft = uTime * (0.40 + 0.42 * min(inten, 2.0));
  float rise = ft * max(4.8, 0.048 * H);
  float tileSize = max(0.26 * H, 3.7 * R0);
  float invTile = 1.0 / tileSize;
  vec3 seedOff = vec3(0.37, 0.71, 0.53) * uSeed;

  const int STEPS = 8;
  float ds = tExit / float(STEPS);
  float t = (.31 + .38 * ign(gl_FragCoord.xy)) * ds;
  float mip = clamp(log2(max(.001, ds * invTile * float(textureSize(uVapor,0).x) * .32)),0.,2.2);

  vec3 accum = vec3(0.0);
  float trans = 1.0;
  float sigmaBase = 3.32 * iScale * mix(0.88, 1.06, wet);

  for (int i = 0; i < STEPS; i++) {
    float yS = dy * t;
    float hS = h + yS / H;
    if (hS >= 0.0 && hS <= 1.0) {
      float dh = yS / H;
      float rEnv = max(R0 * 0.45, Rloc + slope * yS + c2 * dh * dh);
      vec3 pS = p0 + dp * t;
      float r2 = dot(pS, pS);
      float rNorm = sqrt(r2) / rEnv;

      if (rNorm < 1.0) {
        // Helical advection locked to vertex billow rotation.
        float twist = spin * (4.2 * sqrt(hS + 0.04) - ft * 1.15);
        float ct = cos(twist), st = sin(twist);
        vec2 xz = rot2cs(pS.xz, ct, st);
        vec3 uvw = vec3(xz.x, hS * H - rise, xz.y) * invTile + seedOff;

        // Hardware trilinear 4-octave periodic fBm (neutral mean 0.5).
        float v = textureLod(uVapor, uvw, mip).r;
        float dv = v - 0.5;

        // Curved vertical envelopes: feathered base touchdown and curved collar merge.
        float rN2 = rNorm * rNorm;
        float baseFade = smoothstep(0.0, 0.05 + 0.12 * rN2, hS + dv * 0.035);
        float topFade = 1.0 - smoothstep(
          mix(0.59, 0.43, rN2),
          mix(0.96, 0.84, rN2),
          hS + dv * 0.055
        );
        float envV = baseFade * topFade;

        // Single cohesive vapor volume: solid billowing core, soft outer boundary.
        float contain = 1.0 - smoothstep(.57, 1., rNorm);
        float coreFill = (.82 - rN2) + dv * (.82 + 0.32 * smoothstep(0.45, 1.0, hS));
        float dens = smoothstep(0.0, 0.83, coreFill) * (0.51 + 0.99 * v) * contain * envV;

        if (dens > 0.004) {
          // One directional shadow fetch toward uSun in twisted vapor space.
          float sunStep = clamp(0.28 * rEnv, 1.5, 0.22 * tileSize);
          vec2 lRot = rot2cs(L.xz, ct, st);
          float vSun = textureLod(uVapor, uvw + vec3(lRot.x, L.y, lRot.y) * (sunStep * invTile), mip + .5).r;

          // Analytic macro sun path through the local volume cross-section.
          float bSun = dot(pS, lP);
          float cSun = r2 - rEnv * rEnv;
          float dSun = (-bSun + sqrt(max(bSun * bSun - lP2 * cSun, 0.0))) / lP2;
          float dSunNorm = clamp(dSun / rEnv, 0.0, 2.2);

          float relief = clamp((vSun - v) * 2.3 + 0.24, 0.0, 1.0);
          float tauSun = (
            dSunNorm * (1.85 + 1.15 * vSun)
            + relief * 1.10 * smoothstep(0.0, 0.35, dSunNorm + 0.10)
          ) * envV * iScale;

          // Dual-octave multi-scattering with subtle powder depth.
          float ms1 = exp(-tauSun);
          float ms2 = exp(-tauSun * 0.26);
          float powder = 1.0 - 0.34 * exp(-tauSun * 2.2) * (1.0 - 0.65 * max(cosTheta, 0.0));
          float throatOcc = 1.0 - 0.52 * smoothstep(0.42, 0.95, hS);
          float sunTerm = (ms1 * powder * phase + ms2 * 0.30) * mix(0.55, 1.0, throatOcc);

          // Cool bluish storm-sky ambient with internal billow AO and ground bounce.
          float inAO = mix(0.42, 1.0, rNorm) * (0.75 + 0.45 * v);
          float upGrad = clamp(0.45 + 0.55 * (hS - 0.35 * rN2), 0.0, 1.0);
          vec3 amb = mix(skyBot, skyTop, upGrad) * inAO * mix(0.48, 1.0, throatOcc);
          amb += groundCol * exp(-hS * 6.5) * (0.45 + 0.55 * rNorm);

          vec3 albedo = mix(vec3(0.84, 0.87, 0.92), vec3(0.62, 0.68, 0.78), smoothstep(0.50, 0.96, hS));
          vec3 rad = albedo * (sunCol * sunTerm * (0.157 - .074 * hS) + amb * .69);

          float fMask = smoothstep(0.10, 0.90, hS) * (0.35 + 0.65 * (1.0 - dens * 0.55));
          rad += flashCol * (0.70 * fMask);

          // Energy-conserving Beer-Lambert integration in premultiplied linear HDR.
          float dTau = (sigmaBase / rEnv) * dens * ds;
          float stepT = exp(-dTau);
          accum += trans * (1.0 - stepT) * rad;
          trans *= stepT;
          if (trans < 0.012) break;
        }
      }
    }
    t += ds;
  }

  float alpha = 1.0 - trans;
  if (alpha < 0.004) discard;
  fragColor = vec4(accum, alpha);
}
`;

function buildGeometry(segments, rings) {
  const cols = segments + 1;
  const verts = cols * (rings + 1);
  const pos = new Float32Array(verts * 3);
  const uv = new Float32Array(verts * 2);
  const idx = verts > 65535 ? new Uint32Array(segments * rings * 6) : new Uint16Array(segments * rings * 6);
  let p = 0, q = 0, k = 0;
  for (let j = 0; j <= rings; j++) {
    const v = j / rings;
    for (let i = 0; i <= segments; i++) {
      const u = i / segments;
      const a = u * Math.PI * 2;
      pos[p++] = Math.cos(a); pos[p++] = v; pos[p++] = Math.sin(a);
      uv[q++] = u; uv[q++] = v;
    }
  }
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * cols + i, b = a + 1, c = a + cols, d = c + 1;
      idx[k++] = a; idx[k++] = c; idx[k++] = b;
      idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  return geo;
}

export class Funnel {
  constructor(vortex, { noise, vapor = null, seed = 12, segments = 56, rings = 64 } = {}) {
    if (!vortex || !vortex.uniforms || typeof vortex.axis !== 'function') {
      throw new TypeError('Funnel requires a Vortex instance');
    }
    if (vapor && !vapor.isData3DTexture) throw new TypeError('Expected vapor density texture');
    if (!vapor && !noise?.isTexture) throw new TypeError('Funnel requires a saltNoise texture');
    if (!Number.isFinite(seed) || !Number.isFinite(segments) || !Number.isFinite(rings) || segments < 8 || rings < 8 || segments > 512 || rings > 512) {
      throw new RangeError('Invalid funnel configuration');
    }
    this.vortex = vortex;
    this.disposed = false;
    this._a0 = { x: 0, y: 0, z: 0, radius: 0 };
    this._a1 = { x: 0, y: 0, z: 0, radius: 0 };
    this._a2 = { x: 0, y: 0, z: 0, radius: 0 };
    this._sun = new THREE.Vector3(-0.4, 0.3, -0.8).normalize();
    this._params = new THREE.Vector4(1, 0, 1, 0);
    this._sphere = new THREE.Sphere();
    this.geometry = buildGeometry(Math.floor(segments), Math.floor(rings));
    this.geometry.boundingSphere = this._sphere;
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERT,
      fragmentShader: vapor ? VOLUME : FRAG,
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true,
      side: THREE.FrontSide,
      uniforms: {
        ...vortex.uniforms,
        ...(vapor ? { uVapor: { value: vapor } } : { saltNoise: { value: noise } }),
        uTime: { value: 0 },
        uSeed: { value: (((Math.imul(Math.trunc(seed) | 0, 0x9e3779b1) >>> 0) % 1024) * 0.125) },
        uSun: { value: this._sun },
        uParams: { value: this._params },
      },
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.boundingSphere = this._sphere;
    this.mesh.renderOrder = 2;
    this._syncBounds();
  }

  _syncBounds() {
    const a0 = this.vortex.axis(0, this._a0);
    const a1 = this.vortex.axis(0.5, this._a1);
    const a2 = this.vortex.axis(1, this._a2);
    const cx = (a0.x + a2.x) * 0.5, cy = (a0.y + a2.y) * 0.5, cz = (a0.z + a2.z) * 0.5;
    const H = Math.abs(a2.y - a0.y);
    const pad = Math.max(a0.radius * 2.5 + 0.08 * H, a2.radius * 3.0 + 0.18 * H) + 6;
    const d0 = Math.hypot(a0.x - cx, a0.y - cy, a0.z - cz);
    const d1 = Math.hypot(a1.x - cx, a1.y - cy, a1.z - cz);
    const d2 = Math.hypot(a2.x - cx, a2.y - cy, a2.z - cz);
    this._sphere.center.set(cx, cy, cz);
    this._sphere.radius = Math.max(d0, d1, d2) + pad;
  }

  update(seconds, { intensity = 1, sun = { x: -0.4, y: 0.3, z: -0.8 }, flash = 0, wet = 1 } = {}) {
    if (this.disposed) return this;
    if (!Number.isFinite(seconds)) throw new RangeError('Invalid funnel time');
    const inten = Number.isFinite(intensity) ? Math.max(0, intensity) : 1;
    this.mesh.visible = inten > 0.001;
    if (!this.mesh.visible) return this;
    this.material.uniforms.uTime.value = seconds;
    this._params.set(
      inten,
      Number.isFinite(flash) ? Math.max(0, flash) : 0,
      Number.isFinite(wet) ? Math.min(1, Math.max(0, wet)) : 1,
      0
    );
    const sx = sun && Number.isFinite(sun.x) ? sun.x : -0.4;
    const sy = sun && Number.isFinite(sun.y) ? sun.y : 0.3;
    const sz = sun && Number.isFinite(sun.z) ? sun.z : -0.8;
    const len = Math.hypot(sx, sy, sz);
    if (len > 1e-6) this._sun.set(sx / len, sy / len, sz / len);
    else this._sun.set(-0.4, 0.3, -0.8).normalize();
    this._syncBounds();
    return this;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.mesh.visible = false;
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
