import { Vector4 } from 'three';

const BASE_PEN = 0.08, EMITTER_RADIUS = 0.35, MIN_REM_H = 0.25;
const vec = (v) => (v.x !== undefined ? [v.x, v.y, v.z] : v);

// Direct ground-to-lamp analytic soft shadow from oriented box cross sections.
const buildHeader = (n) => `uniform vec4 uStreetBoxA[${n}];
uniform vec4 uStreetBoxB[${n}];
float saltStreetVisibility(vec3 P, vec3 lampVector) {
  float dy = lampVector.y;
  if (dy <= 1e-4) return 1.0;
  float invDy = 1.0 / dy, lampLen = length(lampVector), vis = 1.0;
  for (int i = 0; i < ${n}; i++) {
    vec4 a = uStreetBoxA[i];
    if (a.w <= 0.0) continue;
    float dh = a.y - P.y, t = dh * invDy;
    if (t < 0.0 || t >= 1.0) continue;
    vec4 b = uStreetBoxB[i];
    vec2 d = P.xz + lampVector.xz * t - a.xz;
    vec2 q = abs(vec2(d.x * b.z - d.y * b.w, d.x * b.w + d.y * b.z)) - b.xy;
    float sdf = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    float pen = ${BASE_PEN} + ${EMITTER_RADIUS} * (t * lampLen) / max(dy - dh, ${MIN_REM_H});
    vis *= mix(1.0, smoothstep(-pen, pen, sdf), a.w);
  }
  return vis;
}`;

export class StreetShadows {
  constructor({ capacity = 3 } = {}) {
    if(!Number.isInteger(capacity)||capacity<1||capacity>16)throw RangeError('Expected 1..16 occluders');
    this.capacity=capacity;
    // A: center.xyz + weight (0 = off); B: halfExtents.xz + cos/sin(heading).
    this._a = Array.from({ length: this.capacity }, () => new Vector4(0, 0, 0, 0));
    this._b = Array.from({ length: this.capacity }, () => new Vector4(0, 0, 0, 0));
    this.uniforms = { uStreetBoxA: { value: this._a }, uStreetBoxB: { value: this._b } };
    this.header = buildHeader(this.capacity);
  }

  set(i, center, halfExtents, heading = 0, weight = 1) {
    if(!Number.isInteger(i)||i<0||i>=this.capacity)throw RangeError('Invalid street shadow slot');
    const [cx, cy, cz] = vec(center), [hx, , hz] = vec(halfExtents);
    if(!Number.isFinite(cx)||!Number.isFinite(cy)||!Number.isFinite(cz)||
      !Number.isFinite(hx)||!Number.isFinite(hz)||!Number.isFinite(heading)||!Number.isFinite(weight))
      throw RangeError('Invalid street shadow parameters');
    const rx = Math.max(0, hx), rz = Math.max(0, hz);
    const w = rx > 0 && rz > 0 ? Math.max(0, Math.min(1, weight)) : 0;
    this._a[i].set(cx, cy, cz, w);
    this._b[i].set(rx, rz, Math.cos(heading), Math.sin(heading));
    return this;
  }

  off(i) {
    if(!Number.isInteger(i)||i<0||i>=this.capacity)throw RangeError('Invalid street shadow slot');
    this._a[i].w=0;
    return this;
  }

  dispose(){for(const a of this._a)a.w=0}

  visibility(P, lampVector) {
    const [px, py, pz] = vec(P), [lx, ly, lz] = vec(lampVector);
    if (ly <= 1e-4) return 1;
    const invDy = 1 / ly, lampLen = Math.hypot(lx, ly, lz);
    let vis = 1;
    for (let i = 0; i < this.capacity; i++) {
      const a = this._a[i];
      if (a.w <= 0) continue;
      const dh = a.y - py, t = dh * invDy;
      if (t < 0 || t >= 1) continue;
      const b = this._b[i];
      const dx = px + lx * t - a.x, dz = pz + lz * t - a.z;
      const qx = Math.abs(dx * b.z - dz * b.w) - b.x;
      const qz = Math.abs(dx * b.w + dz * b.z) - b.y;
      const sdf = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
      const pen = BASE_PEN + (EMITTER_RADIUS * t * lampLen) / Math.max(ly - dh, MIN_REM_H);
      const u = Math.max(0, Math.min(1, (sdf + pen) / (2 * pen)));
      vis *= 1 + (u * u * (3 - 2 * u) - 1) * a.w;
    }
    return vis;
  }
}
