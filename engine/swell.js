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
// Solitary wave and breaking lip adapted from src/ocean/OceanSampleGLSL.js.
const INV_DRAW_W = 1 / 1.1;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function finite(v, fallback) {
  return Number.isFinite(v) ? v : fallback;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function zeroOut(out) {
  out.height = 0;
  out.dx = 0;
  out.dz = 0;
  out.foam = 0;
  out.pushX = 0;
  out.pushZ = 0;
  return out;
}

// Evaluates sech^2(u) and its derivative w.r.t. u using one bounded exp.
function evalSech2(u, buf, offset) {
  const e = Math.exp(-2 * Math.min(Math.abs(u), 16));
  const q = 1 / (1 + e);
  const s2 = 4 * e * q * q;
  buf[offset] = s2;
  buf[offset + 1] = (u < 0 ? 2 : -2) * s2 * (1 - e) * q;
}

export const swellGLSL = `
uniform vec4 uSwellPose;
uniform vec4 uSwellShape;
uniform vec4 uSwellParam;

vec2 saltSech2(float u) {
  float e = exp(-2.0 * min(abs(u), 16.0));
  float q = 1.0 / (1.0 + e);
  float s2 = 4.0 * e * q * q;
  float ds = (u < 0.0 ? 2.0 : -2.0) * s2 * (1.0 - e) * q;
  return vec2(s2, ds);
}

vec4 saltSwell(vec2 p, out vec2 push) {
  push = vec2(0.0);
  if (uSwellShape.x <= 1e-6) return vec4(0.0);

  vec2 dir = uSwellPose.xy;
  vec2 dp = p - uSwellPose.zw;
  float xn = dot(dp, dir) * uSwellShape.y;
  float lat = dp.y * dir.x - dp.x * dir.y;
  float latArg = lat * lat * uSwellParam.x;
  if (latArg > 18.0 || xn < -12.0 || xn > 14.8) return vec4(0.0);

  const float invDraw = 1.0 / 1.1;
  float fScale = xn > 0.0 ? uSwellShape.z : 1.0;
  vec2 crest = saltSech2(xn * fScale);
  vec2 draw = saltSech2((xn - 1.6) * invDraw);

  float prof = crest.x - draw.x * uSwellShape.w;
  float dProfDx = (crest.y * fScale - draw.y * (invDraw * uSwellShape.w)) * uSwellShape.y;

  float latEnv = exp(-latArg);
  float h = uSwellShape.x * prof * latEnv;
  float dhDx = uSwellShape.x * dProfDx * latEnv;
  float dhDy = h * (-2.0 * lat * uSwellParam.x);

  float top = clamp(prof, 0.0, 1.0);
  push = dir * (top * top * uSwellParam.y * latEnv);

  float faceBias = mix(0.25, 1.0, smoothstep(-0.35, 0.2, xn));
  float foam = smoothstep(0.80, 0.985, prof) * latEnv * faceBias * uSwellParam.z;

  return vec4(h, dhDx * dir.x - dhDy * dir.y, dhDx * dir.y + dhDy * dir.x, foam);
}
`.trim();

export class Swell {
  constructor(opts = {}) {
    this._work = new Float64Array(4);
    this._pose = new Float32Array(4);
    this._shape = new Float32Array(4);
    this._param = new Float32Array(4);
    this.uniforms = {
      uSwellPose: { value: this._pose },
      uSwellShape: { value: this._shape },
      uSwellParam: { value: this._param },
    };
    this.launch(opts);
  }

  // Preserve all uniform identities when an already bound wave is relaunched.
  launch(opts = {}, startTime = 0) {
    if (!Number.isFinite(startTime)) throw new RangeError('Bad launch time');
    this._start = startTime;
    const o = opts && typeof opts === 'object' ? opts : {};
    const x0 = clamp(finite(o.x, 0), -1e7, 1e7);
    const z0 = clamp(finite(o.z, 0), -1e7, 1e7);
    const bearing = finite(o.bearing, 0) % (Math.PI * 2);
    const width = clamp(finite(o.width, 2), 1, 1e5);
    const reach = clamp(Math.abs(finite(o.reach, 40)), 0, 1e5);
    const height = clamp(finite(o.height, 1), 0, 1e4);
    const speed = clamp(finite(o.speed, 6), -1e4, 1e4);
    const steep = clamp(finite(o.steepness, 0.7), 0, 4);

    this._x0 = x0;
    this._z0 = z0;
    this._cx = x0;
    this._cz = z0;
    this._dirX = Math.cos(bearing);
    this._dirZ = Math.sin(bearing);
    this._speed = speed;
    this._height = height;
    this._invW = 1 / width;
    this._frontScale = 1 + steep * 1.35;
    this._drawAmp = 0.16 * steep;
    this._invReachSq = 1 / (reach * reach + 1);
    this._pushAmp = Math.min(height, width * 0.4) * steep * 0.28;
    this._foamFade = smoothstep(0, 0.08, height);
    this._pose.set([this._dirX, this._dirZ, x0, z0]);
    this._shape.set([height, this._invW, this._frontScale, this._drawAmp]);
    this._param.set([this._invReachSq, this._pushAmp, this._foamFade, 0]);
    return this;
  }

  step(seconds) {
    if (!Number.isFinite(seconds)) return this;
    const dist = this._speed * clamp(seconds - this._start, -1e7, 1e7);
    this._cx = clamp(this._x0 + this._dirX * dist, -1e9, 1e9);
    this._cz = clamp(this._z0 + this._dirZ * dist, -1e9, 1e9);
    this._pose[2] = this._cx;
    this._pose[3] = this._cz;
    return this;
  }

  sample(x, z, out = {}) {
    if (!out || typeof out !== 'object') out = {};
    if (this._height <= 1e-6 || !Number.isFinite(x) || !Number.isFinite(z)) {
      return zeroOut(out);
    }

    const dirX = this._dirX;
    const dirZ = this._dirZ;
    const dpX = x - this._cx;
    const dpZ = z - this._cz;
    const xn = (dpX * dirX + dpZ * dirZ) * this._invW;
    const lat = dpZ * dirX - dpX * dirZ;
    const latArg = lat * lat * this._invReachSq;
    if (latArg > 18 || xn < -12 || xn > 14.8) return zeroOut(out);

    const fScale = xn > 0 ? this._frontScale : 1;
    const work = this._work;
    evalSech2(xn * fScale, work, 0);
    evalSech2((xn - 1.6) * INV_DRAW_W, work, 2);

    const drawAmp = this._drawAmp;
    const prof = work[0] - work[2] * drawAmp;
    const dProfDx = (work[1] * fScale - work[3] * INV_DRAW_W * drawAmp) * this._invW;

    const latEnv = Math.exp(-latArg);
    const height = this._height * prof * latEnv;
    const dhDx = this._height * dProfDx * latEnv;
    const dhDy = height * (-2 * lat * this._invReachSq);

    const top = clamp(prof, 0, 1);
    const pushMag = top * top * this._pushAmp * latEnv;
    const faceBias = 0.25 + 0.75 * smoothstep(-0.35, 0.2, xn);
    const foam = smoothstep(0.8, 0.985, prof) * latEnv * faceBias * this._foamFade;

    out.height = height;
    out.dx = dhDx * dirX - dhDy * dirZ;
    out.dz = dhDx * dirZ + dhDy * dirX;
    out.foam = foam;
    out.pushX = dirX * pushMag;
    out.pushZ = dirZ * pushMag;
    return out;
  }
}
