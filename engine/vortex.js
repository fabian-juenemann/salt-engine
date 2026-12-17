// Visual wind for a moving funnel. The optional Burgers-Rott tangential profile
// adapts the public-domain seed in TheSamLePirate/tornado-simulator, src/sim/BurgersRott.ts
// at 89fe82c7c9947c0c18f26de7b044d8aadcb06470. No 3D fluid grid is allocated.
const alpha=1.25643, norm=-Math.expm1(-alpha);
const TAU = Math.PI * 2;
const HALF_PI = Math.PI * 0.5;
const INV_UINT32 = 1 / 4294967296;
const MAX_Q = 6;

function clamp01(x) {
  return !(x > 0) ? 0 : x >= 1 ? 1 : x;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function wrapTau(a) {
  const r = a % TAU;
  return r < 0 ? r + TAU : r + 0;
}

function unit(seed, salt) {
  let h = (Math.imul(Math.trunc(seed) | 0, 0x9e3779b1) ^ Math.imul(salt, 0x7feb352d)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) * INV_UINT32;
}

// WebGL2 centerline evaluator matching Vortex.axis: returns vec3(x, z, radius) for h in 0..1.
export const vortexGLSL = `
uniform vec4 saltVortexPose;
uniform vec4 saltVortexShape;
uniform vec4 saltVortexLean;
uniform vec4 saltVortexWave;
vec3 saltVortexAxis(float h){
  float t=clamp(h,0.,1.);
  float s=t*t*(3.-2.*t);
  float e1=t*(1.-.65*t);
  float e2=t*(1.-t);
  vec2 w1=sin(t*3.8+saltVortexWave.xy)*(saltVortexShape.z*e1);
  vec2 w2=sin(t*7.6+saltVortexWave.zw)*(saltVortexShape.w*e2);
  vec2 xz=saltVortexPose.xz+saltVortexLean.xy*s+w1+w2;
  float taper=t*(.18+t*(.32+.5*t));
  float r=mix(saltVortexShape.x,saltVortexShape.y,taper);
  return vec3(xz.x,xz.y,r);
}
`;

// Procedural tornado funnel centerline and 3D cyclostrophic local wind field.
export class Vortex {
  constructor({
    seed = 35, x = 0, y = 0, z = -45, height = 56,
    radius = 4, topRadius = 14, speed = 32, spin = 1, profile="burgers", leanX = 5, leanZ = -3
  } = {}) {
    if (!(
      (profile==='burgers'||profile==='smooth') && Number.isFinite(seed) && Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) &&
      Number.isFinite(height) && height > 0 && Number.isFinite(radius) && radius > 0 &&
      Number.isFinite(topRadius) && topRadius > 0 && Number.isFinite(speed) && speed >= 0 &&
      Number.isFinite(spin) && Number.isFinite(leanX) && Number.isFinite(leanZ)
    )) {
      throw new RangeError('Invalid vortex configuration');
    }
    this.seed = seed;this.profile=profile;
    this.x = x; this.y = y; this.z = z;
    this.height = height; this.radius = radius; this.topRadius = topRadius;
    this.speed = speed; this.spin = spin;
    this.leanX = leanX; this.leanZ = leanZ;

    this._p1 = unit(seed, 1) * TAU;
    this._p2 = unit(seed, 2) * TAU;
    this._w1 = 0.78 + 0.24 * unit(seed, 3);
    this._w2 = 1.95 + 0.65 * unit(seed, 4);
    this._intensity = 1;
    this._ax = { x: 0, y: 0, z: 0, radius: 0 };

    // Plain JS vec4 Three-compatible Uniform objects updated in place.
    this.uniforms = {
      saltVortexPose: { value: { x: 0, y: 0, z: 0, w: 0 } },
      saltVortexShape: { value: { x: 0, y: 0, z: 0, w: 0 } },
      saltVortexLean: { value: { x: 0, y: 0, z: 0, w: 0 } },
      saltVortexWave: { value: { x: 0, y: 0, z: 0, w: 0 } }
    };
    this.step(0, 1);
  }

  _sync() {
    const h = this.height > 0 ? this.height : 0;
    const r0 = this.radius > 0 ? this.radius : 0;
    const r1 = this.topRadius > 0 ? this.topRadius : 0;
    const amp1 = (0.065 * h + 0.55 * r0) * (0.25 + 0.75 * this._intensity);
    const pose = this.uniforms.saltVortexPose.value;
    const shape = this.uniforms.saltVortexShape.value;
    const lean = this.uniforms.saltVortexLean.value;
    pose.x = this.x; pose.y = this.y; pose.z = this.z; pose.w = h;
    shape.x = r0; shape.y = r1; shape.z = amp1; shape.w = amp1 * 0.55;
    lean.x = this.leanX; lean.y = this.leanZ; lean.z = this.spin; lean.w = this._intensity;
  }

  step(seconds, intensity = 1) {
    if (!Number.isFinite(seconds) || Math.abs(seconds)>1e9 || !Number.isFinite(intensity)) {
      throw new RangeError('Invalid vortex step');
    }
    this._intensity = clamp01(intensity);
    const dir = this.spin < 0 ? -1 : 1;
    const wave = this.uniforms.saltVortexWave.value;
    wave.x = wrapTau(this._p1 - this._w1 * seconds);
    wave.y = wrapTau(this._p1 + dir * HALF_PI - this._w1 * 0.83 * seconds);
    wave.z = wrapTau(this._p2 - this._w2 * seconds);
    wave.w = wrapTau(this._p2 + dir * HALF_PI - this._w2 * 0.87 * seconds);
    this._sync();
    return this;
  }

  axis(h, out = {}) {
    this._sync();
    const t = clamp01(h);
    const s = t * t * (3 - 2 * t);
    const e1 = t * (1 - 0.65 * t);
    const e2 = t * (1 - t);
    const pose = this.uniforms.saltVortexPose.value;
    const shape = this.uniforms.saltVortexShape.value;
    const lean = this.uniforms.saltVortexLean.value;
    const wave = this.uniforms.saltVortexWave.value;
    const a1 = shape.z * e1;
    const a2 = shape.w * e2;
    const wx = Math.sin(t * 3.8 + wave.x) * a1 + Math.sin(t * 7.6 + wave.z) * a2;
    const wz = Math.sin(t * 3.8 + wave.y) * a1 + Math.sin(t * 7.6 + wave.w) * a2;
    const taper = t * (0.18 + t * (0.32 + 0.5 * t));
    out.x = pose.x + lean.x * s + wx + 0;
    out.y = pose.y + pose.w * t + 0;
    out.z = pose.z + lean.y * s + wz + 0;
    out.radius = shape.x + (shape.y - shape.x) * taper;
    return out;
  }

  sample(x, y, z, out = {}) {
    const speed = this.speed;
    const height = this.height;
    const level = this._intensity;
    const h = height > 0 ? (y - this.y) / height : -1;
    if (
      !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) ||
      !Number.isFinite(this.spin) || !(level > 0) || !(speed > 0) || h <= 0 || h >= 1
    ) {
      out.x = 0; out.y = 0; out.z = 0;
      return out;
    }
    const ax = this.axis(h, this._ax);
    const R = ax.radius;
    const dx = x - ax.x;
    const dz = z - ax.z;
    const r2 = dx * dx + dz * dz;
    const rMax = R * MAX_Q;
    if (!(R > 0) || !(r2 < rMax * rMax)) {
      out.x = 0; out.y = 0; out.z = 0;
      return out;
    }

    const invR = 1 / R;
    const q2 = r2 * invR * invR;
    const outer = 1 - smoothstep(3, MAX_Q, Math.sqrt(q2));
    const vEnv = smoothstep(0, 0.05, h) * (1 - smoothstep(0.82, 1, h));
    const V = speed * level * vEnv * outer;

    // Cyclostrophic azimuth (peaks at r = R) with low-level radial inflow and upper outflow.
    const angular = this.profile==='burgers'
      ? (q2<1e-8 ? alpha/norm : -Math.expm1(-alpha*q2)/(norm*q2))
      : 2 / (1 + q2);
    const tanK = V * this.spin * angular * invR;
    const radH = 0.42 * (1 - smoothstep(0.18, 0.72, h)) - 0.18 * smoothstep(0.6, 0.92, h);
    const radK = -V * radH * (1.48 / (1 + 0.55 * q2)) * invR;

    // Updraft core and outer compensating downburst with smooth ground/top fade.
    const uCore = 1 / (1 + 0.45 * q2);
    const dDen = 1 + 0.24 * q2;
    const vertQ = 0.58 * uCore * uCore - 0.11 * (q2 * q2) / (dDen * dDen * dDen);
    const vyEnv = smoothstep(0, 0.12, h) * (1 - smoothstep(0.78, 1, h));

    out.x = dz * tanK + dx * radK + 0;
    out.y = speed * level * vyEnv * outer * vertQ + 0;
    out.z = -dx * tanK + dz * radK + 0;
    return out;
  }
}
