// Deterministic conservative snow drift over terrain via alternating checkerboard passes.
export class SnowDrift {
  constructor(bed, {
    fixedDt = 1 / 8, maxSubsteps = 3, threshold = 4, rate = 0.00006,
    slopeGain = 0.6, packResist = 0.85, packRate = 0.15, maxFraction = 0.45,
  } = {}) {
    if(!bed?.snow||![fixedDt,threshold,rate,slopeGain,packResist,packRate,maxFraction].every(Number.isFinite)||
       fixedDt<=0||!Number.isInteger(maxSubsteps)||maxSubsteps<1||maxSubsteps>64||
       threshold<0||rate<0||slopeGain<0||packResist<0||packResist>1||packRate<0||maxFraction<0)
      throw RangeError('Bad snow drift settings');
    this._bed = bed;
    this._stride = bed.cells + 1;
    this._max = bed.cells - 2;
    this._invStep = 1 / bed.step;
    this._fixedDt = fixedDt > 0 ? fixedDt : 1 / 64;
    this._maxSubsteps = Math.max(1, maxSubsteps | 0);
    this._threshold = threshold;
    this._rate = rate;
    this._slopeGain = slopeGain;
    this._packResist = packResist;
    this._packStep = Math.min(1, Math.max(0, packRate * this._fixedDt));
    this._maxFrac = Math.min(0.49, Math.max(0, maxFraction));
    this._accum = 0;
    this._tick = 0;
    this._x0 = this._z0 = 0;
    this._x1 = this._z1 = -1;
  }

  step(dt, windX, windZ) {
    if (!(dt > 0) || !Number.isFinite(dt) || !Number.isFinite(windX) || !Number.isFinite(windZ)) return;
    if (this._max <= 2) return;
    const speed = Math.hypot(windX, windZ);
    const excess = speed - this._threshold;
    if (!Number.isFinite(Math.fround(excess))||excess <= 0) { this._accum = 0; return; }
    const fixedDt = this._fixedDt;
    const accum = Math.min(this._accum + dt, fixedDt * this._maxSubsteps);
    const steps = Math.floor(accum / fixedDt);
    this._accum = accum - steps * fixedDt;
    if (steps <= 0) return;

    const scale = (this._rate * excess * fixedDt * this._invStep) / speed;
    const cx = Math.abs(windX) * scale;
    const cz = Math.abs(windZ) * scale;
    this._x0 = this._z0 = this._stride;
    this._x1 = this._z1 = -1;

    for (let s = 0; s < steps; s++) {
      const p = this._tick & 1;
      const zFirst = (this._tick & 2) !== 0;
      this._tick = (this._tick + 1) & 3;
      if (zFirst) {
        if (cz > 0) { this._pass(1, windZ, cz, p); this._pass(1, windZ, cz, p ^ 1); }
        if (cx > 0) { this._pass(0, windX, cx, p); this._pass(0, windX, cx, p ^ 1); }
      } else {
        if (cx > 0) { this._pass(0, windX, cx, p); this._pass(0, windX, cx, p ^ 1); }
        if (cz > 0) { this._pass(1, windZ, cz, p); this._pass(1, windZ, cz, p ^ 1); }
      }
    }
    if (this._x1 >= 0) this._bed.mark(this._x0, this._z0, this._x1, this._z1);
  }

  _pass(axis, dir, coeff, parity) {
    const { bed: rock, snow, ice, pack } = this._bed;
    const stride = this._stride, max = this._max, invStep = this._invStep;
    const slopeGain = this._slopeGain, packResist = this._packResist;
    const packStep = this._packStep, maxFrac = this._maxFrac;
    const off = axis ? stride : 1;
    const srcOff = dir > 0 ? 0 : off, dstOff = dir > 0 ? off : 0;
    const zEnd = axis ? max - 1 : max, xEnd = axis ? max : max - 1;
    const dx = axis ? 0 : 1, dz = axis ? 1 : 0;
    let x0 = this._x0, z0 = this._z0, x1 = this._x1, z1 = this._z1;

    // Disjoint checkerboard pairs keep updates in-place, conservative, and off the outer two rings.
    for (let z = 2; z <= zEnd; z++) {
      const row = z * stride;
      for (let x = 2 + ((z + parity) & 1); x <= xEnd; x += 2) {
        const a = row + x, src = a + srcOff;
        const s = snow[src];
        if (s <= 1e-6) continue;
        const ps = pack[src];
        const erod = 1 - packResist * ps;
        if (erod <= 0) continue;
        const dst = a + dstOff, d0 = snow[dst];
        const dh = (rock[dst] + ice[dst] + d0 - rock[src] - ice[src] - s) * invStep;
        const slopeMul = Math.max(0.15, Math.min(2, 1 - slopeGain * dh));
        const move = Math.min(coeff * erod * slopeMul, s * maxFrac);
        const moved = s - Math.fround(s - move);
        if (moved <= 0) continue;
        const d1 = Math.fround(d0 + moved);
        const actual = d1 - d0;
        if (actual <= 0 || actual > s) continue;
        snow[src] = s - actual;
        snow[dst] = d1;
        pack[dst] = (d0 * pack[dst] + actual * (ps + (1 - ps) * packStep)) / d1;
        if (snow[src] === 0) pack[src] = 0;
        if (x < x0) x0 = x; if (x + dx > x1) x1 = x + dx;
        if (z < z0) z0 = z; if (z + dz > z1) z1 = z + dz;
      }
    }
    this._x0 = x0; this._z0 = z0; this._x1 = x1; this._z1 = z1;
  }
}
