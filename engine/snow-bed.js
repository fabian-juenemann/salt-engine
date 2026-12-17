// Physical erodible snow mass over ice and rock heightfield (row-major, X fastest).
// Trapezoidal edge weights and a residual carry reduce Float32 drift during repeated strokes.
const MAX_LAYER = 1e6;

function initVal(src, x, z, nonNeg) {
  const v = typeof src === 'function' ? src(x, z) : src;
  if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isFinite(Math.fround(v)) || (nonNeg && v < 0)) {
    throw new RangeError('Invalid field value');
  }
  return v || 0;
}

function checkInit(src, nonNeg) {
  if (typeof src === 'function') return;
  if (typeof src !== 'number' || !Number.isFinite(src) || !Number.isFinite(Math.fround(src)) || (nonNeg && src < 0)) {
    throw new RangeError('Invalid field parameter');
  }
}

function ringWeight(ox, oz, r2, ringMin, invSpan, bias, ux, uz) {
  const r = Math.sqrt(r2);
  const t = (r - ringMin) * invSpan;
  if (t <= 0 || t >= 1) return 0;
  const u = 1 - t;
  const dir = bias > 0 ? (1 - bias) + bias * (0.1 + 1.9 * (0.5 + 0.5 * (ox * ux + oz * uz) / r) ** 2) : 1;
  return t * u * u * dir;
}

export class SnowBed {
  constructor(opts = {}) {
    if (opts === null || typeof opts !== 'object') throw new TypeError('Invalid options');
    const { size = 16, cells = 128, x = 0, z = 0, base = 0, depth = 0.24, ice = 0, seed = 1 } = opts;
    if (!Number.isFinite(size) || size < .001 || size > 1e6 || !Number.isInteger(cells) || cells < 16 || cells > 512 ||
        Math.abs(x)>1e9 || Math.abs(z)>1e9 || !Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(seed)) {
      throw new RangeError('Invalid grid parameters');
    }
    checkInit(base, false); checkInit(depth, true); checkInit(ice, true);

    const n = cells + 1, len = n * n, step = size / cells;
    const x0 = x - size * 0.5, z0 = z - size * 0.5;
    const bed = new Float32Array(len), snow = new Float32Array(len);
    const iceArr = new Float32Array(len), pack = new Float32Array(len);
    for (let iz = 0; iz <= cells; iz++) {
      const wz = z0 + iz * step, row = iz * n;
      for (let ix = 0; ix <= cells; ix++) {
        const wx = x0 + ix * step, i = row + ix;
        bed[i] = initVal(base, wx, wz, false);
        snow[i] = Math.min(MAX_LAYER, initVal(depth, wx, wz, true));
        iceArr[i] = Math.min(MAX_LAYER, initVal(ice, wx, wz, true));
      }
    }

    this.size = size; this.cells = cells; this.step = step;
    this.x = x; this.z = z; this.seed = seed; this.revision = 0;
    this.bed = bed; this.snow = snow; this.ice = iceArr; this.pack = pack;
    this._n = n; this._x0 = x0; this._z0 = z0; this._invStep = cells / size;
    this._dx0 = 0; this._dz0 = 0; this._dx1 = cells; this._dz1 = cells;
  }

  get bytes() {
    return this.bed.byteLength + this.snow.byteLength + this.ice.byteLength + this.pack.byteLength;
  }

  height(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) throw new RangeError('Non-finite coordinates');
    const c = this.cells, n = this._n, { bed, ice, snow } = this;
    const fx = Math.min(c, Math.max(0, (x - this._x0) * this._invStep));
    const fz = Math.min(c, Math.max(0, (z - this._z0) * this._invStep));
    const ix = fx >= c ? c - 1 : fx | 0, iz = fz >= c ? c - 1 : fz | 0;
    const tx = fx - ix, tz = fz - iz;
    const i00 = iz * n + ix, i10 = i00 + 1, i01 = i00 + n, i11 = i01 + 1;
    const h00 = bed[i00] + ice[i00] + snow[i00], h10 = bed[i10] + ice[i10] + snow[i10];
    const h01 = bed[i01] + ice[i01] + snow[i01], h11 = bed[i11] + ice[i11] + snow[i11];
    return h00 + (h10 - h00) * tx + ((h01 + (h11 - h01) * tx) - (h00 + (h10 - h00) * tx)) * tz;
  }

  volume() {
    const { snow, cells: c, _n: n, step } = this;
    let total = 0;
    for (let iz = 0; iz <= c; iz++) {
      const row = iz * n;
      let sum = 0.5 * (snow[row] + snow[row + c]);
      for (let ix = 1; ix < c; ix++) sum += snow[row + ix];
      total += iz === 0 || iz === c ? 0.5 * sum : sum;
    }
    return total * step * step;
  }

  dirty() {
    return this._dx0 < 0 ? null : { x0: this._dx0, z0: this._dz0, x1: this._dx1, z1: this._dz1 };
  }

  clearDirty() { this._dx0 = -1; this.clearedRevision=this.revision; }

  mark(x0, z0, x1, z1) {
    const c = this.cells;
    if (!Number.isInteger(x0) || !Number.isInteger(z0) || !Number.isInteger(x1) || !Number.isInteger(z1) ||
        x0 < 0 || z0 < 0 || x1 > c || z1 > c || x0 > x1 || z0 > z1) {
      throw new RangeError('Invalid dirty bounds');
    }
    if (this._dx0 < 0) {
      this._dx0 = x0; this._dz0 = z0; this._dx1 = x1; this._dz1 = z1;
    } else {
      if (x0 < this._dx0) this._dx0 = x0;
      if (z0 < this._dz0) this._dz0 = z0;
      if (x1 > this._dx1) this._dx1 = x1;
      if (z1 > this._dz1) this._dz1 = z1;
    }
    this.revision++;
  }

  stamp(x, z, opts = {}) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) throw new RangeError('Non-finite stamp position');
    if (opts === null || typeof opts !== 'object') throw new TypeError('Invalid options');
    const { radius = 0.36, depth = 0.08, dx = 0, dz = 0, compact = 0 } = opts;
    if (!Number.isFinite(radius) || radius <= 0 || radius > 1e6 || !Number.isFinite(depth) || depth < 0 ||
        !Number.isFinite(dx) || !Number.isFinite(dz) || !Number.isFinite(compact) || compact < 0 || compact > 1) {
      throw new RangeError('Invalid stamp parameters');
    }
    const dLen = Math.hypot(dx, dz);
    if (!Number.isFinite(dLen)) throw new RangeError('Non-finite displacement');
    if (depth === 0) return 0;

    const { cells: c, _n: n, step, _x0: x0, _z0: z0, _invStep: invStep, snow, pack } = this;
    const R = Math.max(radius, step * 0.71);
    const effDepth = radius < R ? depth * (radius / R) * (radius / R) : depth;
    const ringMin = R * 0.85, ringMax = R + Math.max(R * 0.85, step * 1.5), invSpan = 1 / (ringMax - ringMin);
    const ix0 = Math.max(0, Math.floor((x - ringMax - x0) * invStep));
    const ix1 = Math.min(c, Math.ceil((x + ringMax - x0) * invStep));
    const iz0 = Math.max(0, Math.floor((z - ringMax - z0) * invStep));
    const iz1 = Math.min(c, Math.ceil((z + ringMax - z0) * invStep));
    if (ix0 > ix1 || iz0 > iz1) return 0;

    const R2 = R * R, ringMax2 = ringMax * ringMax, cellArea = step * step;
    const bias = dLen > 1e-9 ? dLen / (dLen + R) : 0;
    const ux = dLen > 1e-9 ? dx / dLen : 0, uz = dLen > 1e-9 ? dz / dLen : 0;

    // Pass 1: carve depression inside R and integrate ring area weights.
    let removed = 0, wArea = 0, tx0 = c + 1, tz0 = c + 1, tx1 = -1, tz1 = -1;
    for (let iz = iz0; iz <= iz1; iz++) {
      const oz = z0 + iz * step - z, oz2 = oz * oz, wz = iz === 0 || iz === c ? 0.5 : 1, row = iz * n;
      for (let ix = ix0; ix <= ix1; ix++) {
        const ox = x0 + ix * step - x, r2 = ox * ox + oz2;
        if (r2 >= ringMax2) continue;
        const area = cellArea * wz * (ix === 0 || ix === c ? 0.5 : 1);
        if (r2 < R2) {
          const i = row + ix, prev = snow[i];
          if (prev <= 0) continue;
          const u = 1 - r2 / R2, k = u * u, want = effDepth * k;
          const next = prev > want ? Math.fround(prev - want) : 0, take = prev - next;
          if (take <= 0) continue;
          snow[i] = next;
          pack[i] = next > 0 ? Math.min(1, pack[i] + (1 - pack[i]) * k * (0.15 + 0.85 * compact)) : 0;
          removed += take * area;
          if (ix < tx0) tx0 = ix; if (iz < tz0) tz0 = iz; if (ix > tx1) tx1 = ix; if (iz > tz1) tz1 = iz;
        } else {
          wArea += ringWeight(ox, oz, r2, ringMin, invSpan, bias, ux, uz) * area;
        }
      }
    }
    if (removed <= 0) return 0;

    // Pass 2: deposit (1 - compact) volume into ring with carry-compensated conservation.
    const depVol = removed * (1 - compact);
    if (depVol > 0) {
      const useRing = wArea > 0;
      if (!useRing) {
        for (let iz = iz0; iz <= iz1; iz++) {
          const oz = z0 + iz * step - z, wz = iz === 0 || iz === c ? 0.5 : 1;
          for (let ix = ix0; ix <= ix1; ix++) {
            const ox = x0 + ix * step - x;
            wArea += (0.1 + (ox * ox + oz * oz) / R2) * cellArea * wz * (ix === 0 || ix === c ? 0.5 : 1);
          }
        }
      }
      const scale = depVol / wArea, bermPack = 0.15 * compact;
      let carry = 0;
      for (let iz = iz0; iz <= iz1; iz++) {
        const oz = z0 + iz * step - z, oz2 = oz * oz, wz = iz === 0 || iz === c ? 0.5 : 1, row = iz * n;
        for (let ix = ix0; ix <= ix1; ix++) {
          const ox = x0 + ix * step - x, r2 = ox * ox + oz2;
          if (useRing && (r2 < R2 || r2 >= ringMax2)) continue;
          const w = useRing ? ringWeight(ox, oz, r2, ringMin, invSpan, bias, ux, uz) : 0.1 + r2 / R2;
          const area = cellArea * wz * (ix === 0 || ix === c ? 0.5 : 1);
          const ideal = w * area * scale + carry, i = row + ix, prev = snow[i];
          const next = Math.fround(Math.min(MAX_LAYER, prev + (ideal > 0 ? ideal / area : 0)));
          const actual = next - prev;
          carry = ideal - actual * area;
          if (actual > 0) {
            snow[i] = next;
            pack[i] = (prev * pack[i] + actual * bermPack) / next;
            if (ix < tx0) tx0 = ix; if (iz < tz0) tz0 = iz; if (ix > tx1) tx1 = ix; if (iz > tz1) tz1 = iz;
          }
        }
      }
    }
    this.mark(tx0, tz0, tx1, tz1);
    return removed;
  }

  weather(dt, opts = {}) {
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid dt');
    if (opts === null || typeof opts !== 'object') throw new TypeError('Invalid options');
    const { snowfall = 0, melt = 0, freeze = 0 } = opts;
    if (!Number.isFinite(snowfall) || snowfall < 0 || !Number.isFinite(melt) || melt < 0 ||
        !Number.isFinite(freeze) || freeze < 0) throw new RangeError('Invalid weather rates');
    const add = snowfall * dt, mel = melt * dt, frz = freeze * dt;
    if (!Number.isFinite(add) || !Number.isFinite(mel) || !Number.isFinite(frz)) {
      throw new RangeError('Non-finite weather delta');
    }
    if (dt === 0 || (add === 0 && mel === 0 && frz === 0)) return;

    const { snow, ice, pack, cells: c, _n: n } = this;
    let tx0 = c + 1, tz0 = c + 1, tx1 = -1, tz1 = -1;
    for (let iz = 0; iz <= c; iz++) {
      const row = iz * n;
      for (let ix = 0; ix <= c; ix++) {
        const i = row + ix, s0 = snow[i], ic0 = ice[i], p0 = pack[i];
        let s = s0, ic = ic0, p = p0;
        if (add > 0) { const ns = Math.min(MAX_LAYER, s + add); p = ns > 0 ? (s * p) / ns : 0; s = ns; }
        if (mel > 0) {
          const ms = s < mel ? s : mel;
          s -= ms;
          const rem = mel - ms;
          if (rem > 0 && ic > 0) ic = ic > rem ? ic - rem : 0;
          p = s > 0 ? Math.min(1, p + 0.25 * (ms / (s + ms))) : 0;
        }
        if (frz > 0) {
          ic = Math.min(MAX_LAYER, ic + frz);
          if (s > 0) p = Math.min(1, p + (1 - p) * Math.min(1, frz * 2));
        }
        const ns = Math.fround(s), nic = Math.fround(ic), np = Math.fround(p);
        if (ns !== s0 || nic !== ic0 || np !== p0) {
          snow[i] = ns; ice[i] = nic; pack[i] = np;
          if (ix < tx0) tx0 = ix; if (iz < tz0) tz0 = iz; if (ix > tx1) tx1 = ix; if (iz > tz1) tz1 = iz;
        }
      }
    }
    if (tx1 >= 0) this.mark(tx0, tz0, tx1, tz1);
  }
}
