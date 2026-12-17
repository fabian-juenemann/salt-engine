import { BufferAttribute, BufferGeometry, Mesh, ShaderMaterial, Vector2, Vector4 } from 'three';
import { lightGLSL, outputGLSL } from './lighting.js';
import { releaseSlopeMap, slopeMap } from './slope-map.js';
import { Swell, swellGLSL } from './swell.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// Mipmapped wind-aligned slope moments (sx, sz, 0.5 |s|^2, height) for LEAN/Toksvig
// filtering come from slope-map.js, profile 'storm'. Equal seeds share one texture.

// Fixed world-centered polar disk: sub-meter hero density near (0,0), 950m horizon rim.
function makeSeaGeometry(lean) {
  const rings = lean ? 72 : 112, sectors = lean ? 96 : 144;
  const pos = new Float32Array((1 + rings * sectors) * 3);
  const idx = new Uint16Array(sectors * 3 + (rings - 1) * sectors * 6);
  for (let r = 1, p = 3; r <= rings; r++) {
    const t = r / rings, rad = 38 * t + 142 * t * t + 770 * t * t * t * t;
    for (let s = 0; s < sectors; s++) {
      const a = (s / sectors) * Math.PI * 2;
      pos[p++] = Math.cos(a) * rad; pos[p++] = 0; pos[p++] = Math.sin(a) * rad;
    }
  }
  let k = 0;
  for (let s = 0; s < sectors; s++) {
    idx[k++] = 0; idx[k++] = 1 + ((s + 1) % sectors); idx[k++] = 1 + s;
  }
  for (let r = 0; r < rings - 1; r++) {
    const b0 = 1 + r * sectors, b1 = b0 + sectors;
    for (let s = 0; s < sectors; s++) {
      const n = (s + 1) % sectors, a = b0 + s, b = b0 + n, c = b1 + s, d = b1 + n;
      idx[k++] = a; idx[k++] = b; idx[k++] = d; idx[k++] = a; idx[k++] = d; idx[k++] = c;
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setIndex(new BufferAttribute(idx, 1));
  return geo;
}

const vertexShader = `${swellGLSL}
uniform float seaTime, seaLevel;
uniform vec4 seaState, seaWind, seaVortex;
varying vec3 vSeaPos, vSeaInfo;
varying vec2 vSeaSlope;
void main() {
  vec2 p = position.xz;
  float dist0 = length(p);
  float fade = 1.0 - smoothstep(320.0, 680.0, dist0);
  vec2 push = vec2(0.0);
  vec4 sw = saltSwell(p, push);
  vec2 wp = p + push * fade;
  float sc = 0.45 + 0.55 * seaState.x;
  float a1 = 0.22 * sc * (1.0 - smoothstep(45.0, 165.0, dist0));
  float p1 = dot(wp, vec2(0.470, 0.278)) - seaTime * 2.32 + seaState.z;
  float h1 = a1 * (sin(p1) + 0.22 * sin(2.0 * p1 - 0.35));
  float d1 = a1 * (cos(p1) + 0.44 * cos(2.0 * p1 - 0.35));
  float a2 = 0.11 * sc * (1.0 - smoothstep(22.0, 85.0, dist0));
  float p2 = dot(wp, vec2(-0.382, 0.826)) - seaTime * 2.98 - seaState.z * 1.7;
  float h2 = a2 * (sin(p2) + 0.20 * sin(2.0 * p2 - 0.35));
  float d2 = a2 * (cos(p2) + 0.40 * cos(2.0 * p2 - 0.35));
  float vh = 0.0; vec2 vs = vec2(0.0);
  if (seaVortex.z > 0.01) {
    vec2 vd = wp - seaVortex.xy;
    float invR = 1.0 / seaVortex.z, q2 = dot(vd, vd) * invR * invR;
    float g = 1.0 / (1.0 + 0.55 * q2), g2 = g * g, vs0 = seaWind.w * fade;
    vh = vs0 * seaVortex.z * (-0.18 * g2 + 0.22 * q2 * g2 * g);
    vs = vd * (vs0 * 2.0 * invR * g2 * g * (0.198 + 0.22 * (1.0 - 1.65 * q2 * g)));
  }
  float waveH = sw.x * fade + h1 + h2 + vh;
  vSeaPos = vec3(wp.x, seaLevel + waveH, wp.y);
  vSeaSlope = sw.yz * fade + vec2(0.470, 0.278) * d1 + vec2(-0.382, 0.826) * d2 + vs;
  vSeaInfo = vec3(waveH, clamp(sw.w * fade, 0.0, 1.0), fade);
  gl_Position = viewMatrix * vec4(vSeaPos, 1.0);
  gl_Position = projectionMatrix * gl_Position;
}`;

const fragmentShader = `${lightGLSL}
uniform float seaTime, seaLevel;
uniform vec4 seaState, seaWind, seaVortex;
uniform vec2 seaDrift;
uniform sampler2D seaMap;
varying vec3 vSeaPos, vSeaInfo;
varying vec2 vSeaSlope;
void main() {
  vec3 toP = vSeaPos - cameraPosition;
  float dist = length(toP);
  vec3 ray = toP / max(dist, 0.0001), V = -ray;
  vec2 p = vSeaPos.xz, wDir = seaWind.xy, wPerp = vec2(-wDir.y, wDir.x);
  float intens = seaState.x, flash = seaState.y, wSpd = seaWind.z;
  vec2 wp = vec2(dot(p, wDir), dot(p, wPerp));
  float wDrift = dot(seaDrift, wDir);
  vec4 mA = texture2D(seaMap, vec2(wp.x * 0.095 - seaTime * 0.24 - wDrift * 0.035, wp.y * 0.072));
  vec2 qB = mat2(0.7986, 0.6018, -0.6018, 0.7986) * wp;
  vec4 mB = texture2D(seaMap, qB * 0.215 + vec2(-seaTime * 0.39 - wDrift * 0.055, seaTime * 0.17));
  vec2 sA = 2.0 * mA.rg - 1.0, sB = 2.0 * mB.rg - 1.0;
  vec2 sW = 0.24 * sA + 0.19 * (mat2(0.7986, -0.6018, 0.6018, 0.7986) * sB);
  float wAmp = 0.55 + 0.55 * intens;
  vec2 micro = (wDir * sW.x + wPerp * sW.y) * wAmp;
  float mVar = (max(0.0, 2.0 * mA.b - dot(sA, sA)) + 0.68 * max(0.0, 2.0 * mB.b - dot(sB, sB))) * wAmp * wAmp;
  float nearM = 1.0 - smoothstep(8.0, 65.0, dist);
  // Near capillaries: one mipmapped slope-map tap instead of three white-noise taps at
  // mip 0. Gradients are taken before the branch so the mip choice stays defined, and
  // the slope variance the footprint hides goes into the roughness (LEAN mapping).
  vec2 nq = mat2(0.6018, -0.7986, 0.7986, 0.6018) * wp * 0.62 - vec2(seaTime * 0.52, -seaTime * 0.17);
  vec2 nqx = dFdx(nq), nqy = dFdy(nq);
  if (nearM > 0.01 && seaState.w < 0.5) {
    vec4 mN = textureGrad(seaMap, nq, nqx, nqy);
    vec2 sN = (2.0 * mN.rg - 1.0) * mat2(0.6018, -0.7986, 0.7986, 0.6018);
    float kN = 0.24 * nearM * wAmp;
    micro += (wDir * sN.x + wPerp * sN.y) * kN;
    mVar += kN * kN * max(0.0, 2.0 * mN.b - dot(sN, sN));
  }
  float vDark = 0.0, vFoam = 0.0;
  if (seaVortex.z > 0.01) {
    vec2 vd = p - seaVortex.xy;
    float vr = length(vd), q = vr / seaVortex.z;
    if (q < 4.8) {
      vec2 rad = vd / max(vr, 0.001), tanD = vec2(-rad.y, rad.x) * seaVortex.w;
      float ph = log(max(q, 0.14)) * 3.4 - seaTime * 2.2 * seaVortex.w;
      float cs = cos(ph), sn = sin(ph);
      vec2 rot = vec2(rad.x * cs - rad.y * sn, rad.x * sn + rad.y * cs);
      float s1 = noiseAt(rot * (1.8 + 0.55 * q) + vec2(0.0, seaTime * 0.25));
      float s2 = noiseAt(rot * (4.2 + 1.1 * q) - vec2(seaTime * 0.35, 0.0));
      float sp = sat(s1 * 0.65 + s2 * 0.35), conv = (1.0 - smoothstep(0.5, 4.6, q)) * seaWind.w;
      vDark = conv * (0.48 + 0.36 * (1.0 - sp) + 0.16 * (1.0 - smoothstep(0.2, 1.4, q)));
      float col = smoothstep(0.18, 0.95, q) * (1.0 - smoothstep(1.25, 3.8, q));
      float core = (1.0 - smoothstep(0.3, 1.25, q)) * 0.55;
      vFoam = sat((col * smoothstep(0.26, 0.72, sp) * 1.15 + core * smoothstep(0.35, 0.78, s2)) * seaWind.w);
      micro += (tanD * (sp - 0.5) + rad * 0.25) * (0.42 * conv);
    }
  }
  vec2 gSl = vSeaSlope, dgx = dFdx(gSl), dgy = dFdy(gSl);
  float geoVar = min(0.35, dot(dgx, dgx) + dot(dgy, dgy));
  vec2 sl = gSl + micro * (0.25 + 0.75 * vSeaInfo.z);
  vec3 N = normalize(vec3(-sl.x, 1.0, -sl.y));
  float ndv = max(dot(N, V), 0.004), bR = 0.05 + 0.05 * intens;
  float r2 = clamp(bR * bR + 0.42 * mVar + 0.22 * geoVar, 0.0025, 0.68), rough = sqrt(r2);
  vec3 R = reflect(-V, N); R.y = max(R.y, 0.018);
  vec3 env = environmentColor(normalize(R), rough) * (1.0 - 0.62 * vDark);
  env += vec3(0.45, 0.62, 0.92) * (flash * 0.28 * (0.35 + 0.65 * sat(R.y)));
  float f0 = 0.02, omV = 1.0 - ndv, p5V = omV * omV * omV * omV * omV;
  float F = f0 + (max(1.0 - rough * 0.42, f0) - f0) * p5V;
  vec3 L = normalize(saltSun), H = normalize(V + L);
  float ndl = sat(dot(N, L)), ndh = sat(dot(N, H)), vdh = sat(dot(V, H));
  float a2 = max(0.0004, r2 * r2), dn = ndh * ndh * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159265 * dn * dn);
  float gV = ndl * sqrt(ndv * ndv * (1.0 - a2) + a2), gL = ndv * sqrt(ndl * ndl * (1.0 - a2) + a2);
  float omH = 1.0 - vdh, Fh = f0 + (1.0 - f0) * omH * omH * omH * omH * omH;
  vec3 sunFlux = saltEnergy;
  #ifdef SALT_SEA_FILTER
    sunFlux *= tintAt(vSeaPos);
  #endif
  vec3 spec = sunFlux * min(16.0, D * (0.5 / max(gV + gL, 0.001)) * Fh * ndl) * (1.0 - 0.65 * vDark);
  if (flash > 0.001) {
    vec3 Lf = normalize(vec3(seaVortex.x - p.x, 42.0, seaVortex.y - p.y)), Hf = normalize(V + Lf);
    float nhf = sat(dot(N, Hf)), a2f = max(0.015, r2 * r2 * 2.5), df = nhf * nhf * (a2f - 1.0) + 1.0;
    spec += vec3(0.68, 0.82, 1.0) * (flash * 0.45 * (a2f / (3.14159265 * df * df)) * sat(dot(N, Lf)));
  }
  float gSteep = length(gSl), wH = vSeaInfo.x, swF = vSeaInfo.y;
  float thin = sat(smoothstep(0.05, 1.35, wH) * (0.45 + 0.55 * smoothstep(0.10, 0.62, gSteep)) + 0.35 * swF);
  vec3 amb = saltHorizon * 0.55 + saltZenith * 0.45;
  vec3 deep = vec3(0.008, 0.025, 0.040) * (0.45 + 0.55 * ndl) + amb * vec3(0.018, 0.042, 0.056);
  vec3 sss = vec3(0.032, 0.175, 0.160) * (sunFlux * (0.24 + 0.92 * pow(sat(dot(ray, L)), 3.0))
           + amb * 0.30 + vec3(0.50, 0.72, 1.0) * (flash * 0.40)) * thin * (0.35 + 0.65 * omV);
  vec3 col = mix((deep + sss) * (1.0 - 0.58 * vDark), env, F) + spec;
  float fN1 = noiseAt(vec2(wp.x * 0.085 - wDrift * 0.045, wp.y * 0.24));
  float fN2 = noiseAt(vec2(wp.x * 0.34 - seaTime * 0.22 - wDrift * 0.09, wp.y * 0.58 + fN1 * 0.45));
  float windF = smoothstep(3.0, 14.0, wSpd) * intens;
  float cSig = (swF * 1.15 + smoothstep(0.28, 0.85, gSteep) * 0.55 + smoothstep(0.65, 1.85, wH) * 0.32)
             * (0.65 + 0.45 * intens) + (mA.a * 0.55 + mB.a * 0.45 - 0.5) * 0.35;
  float th = 0.56 - 0.18 * windF, eW = 0.14 + 0.16 * smoothstep(20.0, 220.0, dist);
  float capF = smoothstep(th, th + eW, cSig + fN2 * 0.36);
  float strF = smoothstep(0.56, 0.84, fN1 * 0.62 + fN2 * 0.48) * windF * (0.28 + 0.72 * smoothstep(-0.2, 0.9, wH));
  float foam = sat(max(max(capF * (0.35 + 0.65 * fN2), strF * 0.55), vFoam)) * (0.25 + 0.75 * (1.0 - smoothstep(140.0, 560.0, dist)));
  vec3 fCol = (amb * 0.76 + sunFlux * (0.22 + 0.62 * ndl) * 0.28 + vec3(0.70, 0.84, 1.0) * (flash * 0.48))
            * (0.84 + 0.16 * fN2) * (1.0 - 0.42 * vDark);
  col = airPerspective(mix(col, fCol, foam * 0.92), ray, dist);
  gl_FragColor = vec4(col, 1.0);
  ${outputGLSL}
}`;

export class StormSea {
  constructor(light, { vortex = null, swell = null, trail = null, lean = false, level = 0, seed = 89, filter = light?.filter } = {}) {
    if (!light?.uniforms) throw new TypeError('Expected Salt Lighting with uniforms');
    if (!Number.isFinite(level) || !Number.isFinite(seed)) throw new RangeError('Invalid sea options');
    this._vortex = vortex; this._swell = swell; this._level = level; this._seedPhase = seed * 0.137;
    this._time = 0; this._intensity = 1; this._prevTime = null; this._tmp = {}; this._disposed = false;
    this._map = slopeMap({ profile: 'storm', size: lean ? 128 : 256, seed });
    this._geometry = makeSeaGeometry(lean);
    this._u = {
      seaTime: { value: 0 }, seaLevel: { value: level },
      seaState: { value: new Vector4(1, 0, this._seedPhase, lean ? 1 : 0) },
      seaWind: { value: new Vector4(0.9701, 0.2425, 8.246, 0) },
      seaDrift: { value: new Vector2(0, 0) },
      seaVortex: { value: new Vector4(0, 0, 0, 1) },
      seaMap: { value: this._map }
    };
    const header = (filter?.header ?? '')+'\n'+(trail?.header ?? '');
    const fs = fragmentShader.replace('void main() {', () => header+'\nvoid main() {');
    this._material = new ShaderMaterial({
      name: 'StormSea', defines: filter ? { SALT_SEA_FILTER: 1 } : {},
      uniforms: { ...light.uniforms, ...(swell??new Swell({height:0})).uniforms,
        ...this._u, ...trail?.uniforms, ...filter?.uniforms },
      vertexShader, fragmentShader: trail ? fs
        .replace('  col = airPerspective', () => trail.apply+'\n  col = airPerspective') : fs
    });
    this.mesh = new Mesh(this._geometry, this._material);
    this.mesh.name = 'StormSea';
    this.mesh.frustumCulled = false;
    this.update(0);
  }

  _syncVortex() {
    const v = this._vortex, sv = this._u.seaVortex.value;
    if (this._spin > 0 && v && v.radius > 0.01 && Number.isFinite(v.x) && Number.isFinite(v.z)) {
      sv.set(v.x, v.z, v.radius, v.spin < 0 ? -1 : 1);
    } else sv.set(0, 0, 0, 1);
  }

  update(seconds, { intensity = 1, seaIntensity, flash = 0, windX = 8, windZ = 2 } = {}) {
    if(this._disposed)return this;
    if (!Number.isFinite(seconds)||Math.abs(seconds)>1e8||!Number.isFinite(windX)||!Number.isFinite(windZ)||
        Math.abs(windX)>1e6||Math.abs(windZ)>1e6) throw new RangeError('Invalid sea time or wind');
    const dt = this._prevTime === null ? seconds : seconds - this._prevTime;
    this._prevTime = seconds; this._time = seconds;
    this._spin = clamp(Number.isFinite(intensity) ? intensity : 1, 0, 1.5);
    this._intensity = Number.isFinite(seaIntensity) ? clamp(seaIntensity, 0, 1.5) : this._spin;
    const spd = Math.hypot(windX, windZ);
    this._u.seaTime.value = seconds;
    this._u.seaState.value.x = this._intensity;
    this._u.seaState.value.y = Math.max(0, Number.isFinite(flash) ? flash : 0);
    this._u.seaWind.value.set(spd > 1e-4 ? windX / spd : 1, spd > 1e-4 ? windZ / spd : 0, spd, this._spin);
    this._u.seaDrift.value.x += windX * dt;
    this._u.seaDrift.value.y += windZ * dt;
    this._syncVortex();
    return this;
  }

  sample(x, z, out = {}) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      out.y = this._level; out.dx = 0; out.dz = 0; return out;
    }
    const dist0 = Math.hypot(x, z), fade = 1 - smoothstep(320, 680, dist0);
    let y = this._level, dx = 0, dz = 0;
    if (this._swell && typeof this._swell.sample === 'function') {
      const r = this._swell.sample(x, z, this._tmp) || this._tmp;
      y += (Number.isFinite(r.y) ? r.y : (Number.isFinite(r.height) ? r.height : 0)) * fade;
      dx += (Number.isFinite(r.dx) ? r.dx : 0) * fade;
      dz += (Number.isFinite(r.dz) ? r.dz : 0) * fade;
    }
    const t = this._time, ph = this._seedPhase, sc = 0.45 + 0.55 * this._intensity;
    const a1 = 0.22 * sc * (1 - smoothstep(45, 165, dist0));
    if (a1 > 1e-5) {
      const p1 = 0.470 * x + 0.278 * z - 2.32 * t + ph;
      const d1 = a1 * (Math.cos(p1) + 0.44 * Math.cos(2 * p1 - 0.35));
      y += a1 * (Math.sin(p1) + 0.22 * Math.sin(2 * p1 - 0.35));
      dx += 0.470 * d1; dz += 0.278 * d1;
    }
    const a2 = 0.11 * sc * (1 - smoothstep(22, 85, dist0));
    if (a2 > 1e-5) {
      const p2 = -0.382 * x + 0.826 * z - 2.98 * t - 1.7 * ph;
      const d2 = a2 * (Math.cos(p2) + 0.40 * Math.cos(2 * p2 - 0.35));
      y += a2 * (Math.sin(p2) + 0.20 * Math.sin(2 * p2 - 0.35));
      dx += -0.382 * d2; dz += 0.826 * d2;
    }
    const v = this._vortex;
    if (this._spin > 0 && v && v.radius > 0.01 && Number.isFinite(v.x) && Number.isFinite(v.z)) {
      const vx = x - v.x, vz = z - v.z, invR = 1 / v.radius, q2 = (vx * vx + vz * vz) * invR * invR;
      const g = 1 / (1 + 0.55 * q2), g2 = g * g, vs0 = this._spin * fade;
      y += vs0 * v.radius * (-0.18 * g2 + 0.22 * q2 * g2 * g);
      const k = vs0 * 2 * invR * g2 * g * (0.198 + 0.22 * (1 - 1.65 * q2 * g));
      dx += vx * k; dz += vz * k;
    }
    out.y = y; out.dx = dx; out.dz = dz;
    return out;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;this.mesh.visible=false;
    this.mesh.removeFromParent();
    this._geometry.dispose();
    this._material.dispose();
    releaseSlopeMap(this._map);
  }
}
