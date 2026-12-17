import {Vector4} from 'three';

const TAU = Math.PI * 2;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const wrapAngle = (a) => {
  a = (a + Math.PI) % TAU;
  return a < 0 ? a + Math.PI : a - Math.PI;
};
const HEADER = `
uniform vec4 trailBound, trailPose, trailHull, trailWake, trailCurve, trailForce;

struct SeaTrailHit { float ao, foam, dark; vec3 amber; vec2 slope; };

float _stHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float _stNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(_stHash(i), _stHash(i + vec2(1.0, 0.0)), u.x),
    mix(_stHash(i + vec2(0.0, 1.0)), _stHash(i + vec2(1.0, 1.0)), u.x), u.y
  );
}

float _stHullSdf(vec2 p, float hl, float hb, float invHl) {
  float vn = clamp(p.y * invHl, -1.0, 1.0);
  float hw = hb * (vn >= 0.0 ? (1.0 - vn * vn * (0.35 + 0.65 * vn)) : (1.0 - 0.32 * vn * vn));
  vec2 d = vec2(abs(p.x) - hw, abs(p.y) - hl);
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

SeaTrailHit sampleSeaTrail(vec2 xz, vec3 N, vec3 V, float t) {
  SeaTrailHit h = SeaTrailHit(1.0, 0.0, 0.0, vec3(0.0), vec2(0.0));
  vec2 bd = xz - trailBound.xy;
  if (trailBound.w <= 0.001 || dot(bd, bd) > trailBound.z) return h;

  vec2 fwd = trailPose.zw, port = vec2(fwd.y, -fwd.x), rel = xz - trailPose.xy;
  float u = dot(rel, port), v = dot(rel, fwd);
  float hl = trailHull.x, hb = trailHull.y, invHl = trailHull.z, invHb = trailHull.w;
  float sdf = _stHullSdf(vec2(u, v), hl, hb, invHl);
  float sideF = u >= 0.0 ? trailForce.y : trailForce.z;
  float spd = trailWake.x, hiSpd = trailWake.y, ph = trailWake.w, spd01 = clamp(spd * 0.09, 0.0, 1.0);

  // Under-hull contact AO anchored into the waterline
  float aoOut = exp(-max(sdf, 0.0) * invHb * (1.85 - 0.35 * sideF));
  h.ao = mix(1.0, mix(0.10, 1.0 - 0.58 * aoOut, smoothstep(-0.35 * hb, 0.12 * hb, sdf)), trailBound.w);

  // Curved wake frame (rational turn arc with near/far curvature blend)
  float sK = max(0.0, 0.82 * hl - v), sT = max(0.0, -v - 0.72 * hl);
  float ks = mix(trailCurve.x, trailCurve.y, clamp(sK * trailCurve.z, 0.0, 1.0)) * sK;
  float denom = 1.0 + 0.25 * abs(ks), slK = clamp(ks / (denom * denom), -1.25, 1.25);
  float uC = (u - 0.5 * ks * sK / denom) * inversesqrt(1.0 + slK * slK);
  float sArc = sK * (1.0 + 0.14 * slK * slK);

  vec2 np = vec2(uC * 0.52, (sArc - ph) * 0.19 - t * 0.18);
  float n1 = _stNoise(np);
  float n2 = _stNoise(mat2(0.8, -0.6, 0.6, 0.8) * np * 2.35 + vec2(t * 0.24, -n1 * 0.7));
  float lacy = smoothstep(0.24, 0.84, 0.62 * n1 + 0.38 * n2);

  // Waterline collar, bow slam surge, and curved turbulent prop-wash
  float vn = clamp(v * invHl, -1.0, 1.0), bowB = smoothstep(-0.1, 0.85, vn);
  float collar = exp(-abs(sdf) * (1.35 - 0.45 * bowB)) * (0.24 + 0.42 * spd01 + 0.30 * sideF) * (0.45 + 0.55 * lacy);
  float slamP = trailForce.x * smoothstep(0.2, 0.95, vn) * exp(-max(0.0, sdf) * invHb * (1.15 - 0.35 * trailForce.x)) * (0.5 + 0.5 * n2) * 1.15;
  float fadeT = max(0.0, 1.0 - sT * trailCurve.w), uw = uC / (hb * 0.56 + 0.10 * sT);
  float wash = exp(-0.5 * uw * uw) * smoothstep(0.0, 2.2, sT) * fadeT * fadeT * (0.32 + 0.68 * spd01) * (0.38 + 0.62 * lacy);

  // Split high-speed Kelvin train with feathered echelon wave crests
  float armD = abs(uC) - (0.46 * hb + 0.3535 * sK);
  float armW = (0.24 * hb + 0.082 * sK) * (armD > 0.0 ? 0.62 : 1.0);
  float armEnv = exp(-0.5 * (armD / armW) * (armD / armW)) * smoothstep(0.0, hl * 0.55, sK) *
    max(0.0, 1.0 - sK * trailCurve.w * 1.06) * (0.55 + 0.60 * (uC >= 0.0 ? trailForce.y : trailForce.z));
  float kFreq = 1.25 / (1.0 + 0.065 * spd);
  float ePhase = (sArc * 0.68 - abs(uC) * 1.15) * kFreq - ph * kFreq * 0.42;
  float kelvin = armEnv * (0.14 * spd01 + 0.86 * hiSpd) * (0.28 + 0.72 * smoothstep(0.08, 0.92, sin(ePhase)) * (0.48 + 0.52 * lacy));
  vec2 locSl = vec2(uC >= 0.0 ? -1.15 : 1.15, 0.68) * cos(ePhase) * armEnv * (0.06 + 0.14 * hiSpd);
  h.slope = (port * locSl.x + fwd * locSl.y) * trailBound.w;
  h.foam = clamp((collar + slamP + wash + kelvin) * smoothstep(-0.18 * hb, 0.08 * hb, sdf) * trailBound.w, 0.0, 1.0);

  // Near-footprint dark hull reflection and amber practical streaks
  if (sdf < 6.5 * hb) {
    vec3 Nl = normalize(vec3(dot(N.xz, port) + locSl.x, N.y, dot(N.xz, fwd) + locSl.y));
    vec3 Vl = normalize(vec3(dot(V.xz, port), V.y, dot(V.xz, fwd)));
    float f1 = 1.0 - clamp(dot(Nl, Vl), 0.0, 1.0), f2 = f1 * f1, fres = 0.08 + 0.92 * f2 * f2;
    float nearFade = smoothstep(-0.08 * hb, 0.16 * hb, sdf) * (1.0 - smoothstep(4.2 * hb, 6.5 * hb, sdf));
    vec3 Rl = reflect(-Vl, Nl);
    vec2 pRefl = vec2(u, v) + Rl.xz * min((0.75 * hb) / max(Rl.y, 0.22), 2.4 * hb);
    float rHit = 1.0 - smoothstep(-0.25, 0.42 * hb, _stHullSdf(pRefl, hl, hb, invHl));
    h.dark = clamp((rHit * (0.35 + 0.65 * fres) + exp(-max(sdf, 0.0) * invHb * 1.35) * 0.30) * nearFade * trailBound.w, 0.0, 0.85);

    float invR2 = (invHb * invHb) * 0.085;
    vec3 amb = vec3(0.0);
    for (int i = 0; i < 2; i++) {
      vec3 lp = i == 0 ? vec3(-u, 1.05 * hb, 0.16 * hl - v) : vec3(-u, 0.82 * hb, -0.46 * hl - v);
      float d2 = dot(lp, lp), att = 1.0 / (1.0 + d2 * invR2);
      float nh = max(dot(Nl, normalize(lp * inversesqrt(max(d2, 1e-4)) + Vl)), 0.0);
      float s2 = nh * nh, s4 = s2 * s2, s8 = s4 * s4, s16 = s8 * s8, core = s16 * s16;
      vec3 tint = mix(vec3(1.0, 0.48, 0.12), vec3(1.0, 0.80, 0.42), clamp(core, 0.0, 1.0));
      amb += tint * (core * 2.1 + s4 * s2 * 0.24) * fres * att + vec3(0.32, 0.16, 0.04) * h.foam * att;
    }
    h.amber = amb * nearFade * trailForce.w * trailBound.w;
  }
  return h;
}

void applySeaTrail(vec2 xz, vec3 N, vec3 V, float t, inout vec3 col, inout float foam) {
  vec2 bd = xz - trailBound.xy;
  if (trailBound.w <= 0.001 || dot(bd, bd) > trailBound.z) return;
  SeaTrailHit h = sampleSeaTrail(xz, N, V, t);
  col *= h.ao;
  col = mix(col, col * vec3(0.20, 0.24, 0.30), h.dark * (1.0 - 0.82 * h.foam));
  col += h.amber;
  foam = clamp(foam + h.foam, 0.0, 1.0);
}
`;

const APPLY = 'applySeaTrail(vSeaPos.xz, N, V, seaTime, col, foam);\n';

export class SeaTrail {
  static header = HEADER;
  static apply = APPLY;

  constructor({ length = 22, beam = 8 } = {}) {
    if (!Number.isFinite(length + beam) || length <= 0 || beam <= 0) {
      throw new RangeError('Invalid vessel dimensions');
    }
    this.length = length;
    this.beam = beam;
    this._hl = length * 0.5;
    this._hb = beam * 0.5;
    this._prevT = null;
    this._prevYaw = 0;
    this._spd = 0;
    this._phase = 0;
    this._kNear = 0;
    this._kFar = 0;
    this.header = HEADER;
    this.apply = APPLY;
    this.uniforms = {
      trailBound: { value: new Vector4(0, 0, 0, 0) },
      trailPose: { value: new Vector4(0, 0, 0, 1) },
      trailHull: { value: new Vector4(this._hl, this._hb, 1 / this._hl, 1 / this._hb) },
      trailWake: { value: new Vector4(0, 0, length, 0) },
      trailCurve: { value: new Vector4(0, 0, 1 / (3.2 * length), 1 / length) },
      trailForce: { value: new Vector4(0, 0, 0, 1) }
    };
  }

  update(seconds, state = {}) {
    const s = state || {};
    const { x = 0, z = 0, yaw = 0 } = s;
    if (!Number.isFinite(seconds) || !Number.isFinite(x + z + yaw)) {
      throw new RangeError('Invalid trail time or vessel pose');
    }
    const rawSpd = Number.isFinite(s.speed) ? s.speed : 0;
    const effSpd = rawSpd >= 0 ? rawSpd : Math.min(3, -rawSpd * 0.4);
    const slam = clamp(Number.isFinite(s.slam) ? s.slam : 0, 0, 1);
    const port = clamp(Number.isFinite(s.port) ? s.port : 0, 0, 1);
    const stbd = clamp(Number.isFinite(s.starboard) ? s.starboard : 0, 0, 1);

    if (this._prevT === null || seconds < this._prevT || seconds - this._prevT > 1) {
      this._spd = effSpd;
      this._kNear = 0;
      this._kFar = 0;
      this._prevYaw = yaw;
    } else {
      const dt = seconds - this._prevT;
      const dyaw = wrapAngle(yaw - this._prevYaw);
      const tau = effSpd >= this._spd ? 0.45 : 2.8;
      this._spd += (effSpd - this._spd) * (1 - Math.exp(-dt / tau));
      const ds = Math.max(0, this._spd * dt);
      this._phase += ds;
      const rawK = ds > 1e-3 ? clamp(dyaw / ds, -0.06, 0.06) : 0;
      this._kNear += (rawK - this._kNear) * (1 - Math.exp(-(ds / (1.5 * this.length) + dt * 0.14)));
      this._kFar += (this._kNear - this._kFar) * (1 - Math.exp(-(ds / (4.8 * this.length) + dt * 0.08)));
      this._prevYaw = yaw;
    }
    this._prevT = seconds;

    const fwdX = Math.sin(yaw), fwdZ = Math.cos(yaw), portX = fwdZ, portZ = -fwdX;
    const hiSpd = smoothstep(3, 11, this._spd);
    const wakeLen = this.length * (0.9 + clamp(this._spd / 12, 0, 1.4) * 3.8);
    const invBlend = 1 / (3.2 * this.length);

    // Tight world bounding circle around hull halo and curved wake tail for fast GPU early-out
    const latHull = 6.5 * this._hb;
    const vMax = this._hl + latHull, vMin = -(this._hl + wakeLen);
    const ksEnd = (this._kNear + (this._kFar - this._kNear) * clamp(wakeLen * invBlend, 0, 1)) * wakeLen;
    const uEnd = (0.5 * ksEnd * wakeLen) / (1 + 0.25 * Math.abs(ksEnd));
    const uMid = 0.5 * uEnd, vMid = 0.5 * (vMax + vMin);
    const rHull = Math.hypot(Math.abs(uMid) + latHull, Math.max(vMax - vMid, Math.abs(vMid)));
    const rTail = Math.hypot(Math.abs(uEnd - uMid) + 0.48 * this._hb + 0.42 * wakeLen + this._hb, vMid - vMin);
    const rad = Math.max(rHull, rTail) + 2;

    const u = this.uniforms;
    u.trailBound.value.set(x + fwdX * vMid + portX * uMid, z + fwdZ * vMid + portZ * uMid, rad * rad, 1);
    u.trailPose.value.set(x, z, fwdX, fwdZ);
    u.trailWake.value.set(this._spd, hiSpd, wakeLen, this._phase);
    u.trailCurve.value.set(this._kNear, this._kFar, invBlend, 1 / wakeLen);
    u.trailForce.value.set(slam, port, stbd, 1);
    return this;
  }
}
