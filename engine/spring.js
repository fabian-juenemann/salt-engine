// Analytic second-order damped harmonic springs & anticipation dynamics for Salt 1.5.
// Unconditionally stable at any frame rate (no Euler blowups), allocation-free hot paths.
// Supports classic critically/under-damped springs plus t3ssel8r initial-response (`r < 0` anticipation).

import { Vector3 } from 'three';

const TAU = Math.PI * 2;

function wrapAngleDelta(current, target) {
  let d = (target - current) % TAU;
  if (d > Math.PI) d -= TAU;
  else if (d < -Math.PI) d += TAU;
  return d;
}

/**
 * Stateless critically-damped exponential smoothing (`damp`), frame-rate independent.
 * `halfLife` is the time in seconds to close half the gap (smaller = snappier).
 */
export function damp(current, target, halfLife = 0.12, dt = 1 / 60) {
  if (!(dt > 0)) return current;
  if (!(halfLife > 1e-6)) return target;
  return target + (current - target) * Math.pow(0.5, dt / halfLife);
}

/**
 * Shortest-arc frame-rate-independent angle damping in radians.
 */
export function dampAngle(current, target, halfLife = 0.12, dt = 1 / 60) {
  return current + wrapAngleDelta(current, target) * (1 - (halfLife > 1e-6 ? Math.pow(0.5, Math.max(0, dt) / halfLife) : 0));
}

/**
 * Analytic 1D second-order spring oscillator with optional anticipation (`response < 0`).
 * - `freq` (Hz): natural speed (default 3.0; 1.5 = heavy/cinematic, 6.0 = snappy UI).
 * - `damping`: zeta ratio (< 1 = bouncy overshoot, 1 = critically damped, > 1 = sluggish).
 * - `response`: initial reaction (`0` = smooth start, `1` = immediate, `-0.5` = Pixar anticipation pull-back!).
 */
export class Spring {
  constructor(initial = 0, { freq = 3.0, damping = 0.72, response = 0 } = {}) {
    this.value = Number(initial) || 0;
    this.target = this.value;
    this.velocity = 0;
    this._prevTarget = this.target;
    this.freq = freq;
    this.damping = damping;
    this.response = response;
  }

  set(value, resetVelocity = true) {
    this.value = this.target = this._prevTarget = Number(value) || 0;
    if (resetVelocity) this.velocity = 0;
    return this;
  }

  impulse(velDelta) {
    this.velocity += Number(velDelta) || 0;
    return this;
  }

  step(dt, target = this.target) {
    this.target = Number(target) || 0;
    const h = Math.max(0, Math.min(Number(dt) || 0, 0.1));
    if (h <= 1e-7) return this.value;

    const w = Math.max(0.05, this.freq) * TAU;
    const z = Math.max(0.02, this.damping);
    const r = this.response;
    const xd = (this.target - this._prevTarget) / h;
    this._prevTarget = this.target;

    // Effective target includes response/anticipation term when target moves.
    const k1 = z / (Math.PI * Math.max(0.05, this.freq));
    const k3 = (r * z) / (TAU * Math.max(0.05, this.freq));
    const effTarget = this.target + k3 * xd * (w * w > 0 ? 1 : 0);

    // Exact closed-form integration of y'' + 2*z*w*y' + w^2*(y - effTarget) = 0
    const y0 = this.value - effTarget;
    const v0 = this.velocity;
    let y1, v1;

    if (z < 0.9999) {
      // Under-damped (natural overshoot & settle)
      const wd = w * Math.sqrt(1 - z * z);
      const decay = Math.exp(-z * w * h);
      const c = Math.cos(wd * h);
      const s = Math.sin(wd * h);
      const a = y0;
      const b = (v0 + z * w * y0) / wd;
      y1 = decay * (a * c + b * s);
      v1 = decay * ((-z * w * a + wd * b) * c + (-z * w * b - wd * a) * s);
    } else if (z > 1.0001) {
      // Over-damped (heavy viscous motion)
      const sq = Math.sqrt(z * z - 1);
      const r1 = -w * (z - sq);
      const r2 = -w * (z + sq);
      const c2 = (v0 - r1 * y0) / (r2 - r1);
      const c1 = y0 - c2;
      const e1 = Math.exp(r1 * h);
      const e2 = Math.exp(r2 * h);
      y1 = c1 * e1 + c2 * e2;
      v1 = c1 * r1 * e1 + c2 * r2 * e2;
    } else {
      // Critically damped
      const decay = Math.exp(-w * h);
      const c1 = y0;
      const c2 = v0 + w * y0;
      y1 = decay * (c1 + c2 * h);
      v1 = decay * (c2 - w * (c1 + c2 * h));
    }

    // Prevent k1 unused lint and clamp numerical drift
    void k1;
    this.value = effTarget + y1;
    this.velocity = v1;
    if (Math.abs(this.value - this.target) < 1e-6 && Math.abs(this.velocity) < 1e-6) {
      this.value = this.target;
      this.velocity = 0;
    }
    return this.value;
  }

  get settled() {
    return Math.abs(this.value - this.target) < 1e-4 && Math.abs(this.velocity) < 1e-4;
  }
}

/**
 * Analytic 3D Vector3 second-order spring (cameras, gaze targets, floating props, swaying lanterns).
 */
export class Spring3 {
  constructor(initial = null, opts = {}) {
    const ix = initial?.x ?? initial?.[0] ?? 0;
    const iy = initial?.y ?? initial?.[1] ?? 0;
    const iz = initial?.z ?? initial?.[2] ?? 0;
    this.x = new Spring(ix, opts);
    this.y = new Spring(iy, opts);
    this.z = new Spring(iz, opts);
    this.value = new Vector3(ix, iy, iz);
  }

  set(v, resetVelocity = true) {
    const tx = v?.x ?? v?.[0] ?? 0;
    const ty = v?.y ?? v?.[1] ?? 0;
    const tz = v?.z ?? v?.[2] ?? 0;
    this.x.set(tx, resetVelocity);
    this.y.set(ty, resetVelocity);
    this.z.set(tz, resetVelocity);
    this.value.set(tx, ty, tz);
    return this;
  }

  impulse(v) {
    this.x.impulse(v?.x ?? v?.[0] ?? 0);
    this.y.impulse(v?.y ?? v?.[1] ?? 0);
    this.z.impulse(v?.z ?? v?.[2] ?? 0);
    return this;
  }

  step(dt, target) {
    const tx = target ? (target.x ?? target[0] ?? this.x.target) : this.x.target;
    const ty = target ? (target.y ?? target[1] ?? this.y.target) : this.y.target;
    const tz = target ? (target.z ?? target[2] ?? this.z.target) : this.z.target;
    this.value.set(this.x.step(dt, tx), this.y.step(dt, ty), this.z.step(dt, tz));
    return this.value;
  }

  get settled() {
    return this.x.settled && this.y.settled && this.z.settled;
  }
}
