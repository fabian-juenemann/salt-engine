// Interactive snow brush for conservative ploughing, clearing to ice, and powder deposition.
const MAX_LAYER = 1e6, MAX_STEPS = 128, DEF = Object.freeze({});
const fin = Number.isFinite, pos = (v) => fin(v) && v > 0;

function windrowWeight(ox, oz, r2, rMin, invSpan, ux, uz) {
  const r = Math.sqrt(r2), t = (r - rMin) * invSpan;
  if (t <= 0 || t >= 1) return 0;
  const c = (ox * ux + oz * uz) / r, fwd = 0.35 + c;
  if (fwd <= 0) return 0;
  const u = 1 - t;
  // Bias displaced snow ahead and into twin lateral windrows with zero backfill behind.
  return t * u * u * fwd * fwd * (0.55 + 0.9 * (1 - c * c));
}

export class SnowBrush {
  constructor(bed, opts = DEF) {
    const validBed = bed && typeof bed.mark === 'function' && bed.snow instanceof Float32Array &&
      bed.pack instanceof Float32Array && pos(bed.size) && Number.isInteger(bed.cells) &&
      bed.cells >= 1 && pos(bed.step) && fin(bed.x) && fin(bed.z);
    const len = validBed ? (bed.cells + 1) * (bed.cells + 1) : 0;
    if (!validBed || bed.snow.length < len || bed.pack.length < len) throw new TypeError('Invalid snow bed');
    if (opts === null || typeof opts !== 'object') throw new TypeError('Invalid options');
    const { radius = 0.34, depth = 0.15, mode = 'push' } = opts;
    this.bed = bed;
    this._radius = 0.34; this._depth = 0.15; this._mode = 'push';
    this.radius = radius; this.depth = depth; this.mode = mode;
    this._lx = 0; this._lz = 0; this._dx0 = 0; this._dz0 = 0; this._dx1 = -1; this._dz1 = -1;
    this.reset();
  }

  get radius() { return this._radius; }
  set radius(v) { if (!pos(v) || v > MAX_LAYER) throw new RangeError('Invalid brush radius'); this._radius = v; }
  get depth() { return this._depth; }
  set depth(v) { if (!fin(v) || v < 0 || v > MAX_LAYER) throw new RangeError('Invalid brush depth'); this._depth = v; }
  get mode() { return this._mode; }
  set mode(v) { if (v !== 'push' && v !== 'sweep' && v !== 'deposit') throw new RangeError('Invalid brush mode'); this._mode = v; }
  reset() { this._hasLast = false; this._hasDir = false; this._carry = -1; this._hx = 1; this._hz = 0; }

  _turn(ux, uz, d) {
    if (d <= 0) return;
    const a = 1 - Math.exp(-d / (this._radius * 0.25));
    const hx = this._hx + (ux - this._hx) * a, hz = this._hz + (uz - this._hz) * a, l = Math.hypot(hx, hz);
    if (l > 1e-6) { this._hx = hx / l; this._hz = hz / l; } else { this._hx = ux; this._hz = uz; }
  }

  _touch(ix, iz) {
    if (ix < this._dx0) this._dx0 = ix; if (iz < this._dz0) this._dz0 = iz;
    if (ix > this._dx1) this._dx1 = ix; if (iz > this._dz1) this._dz1 = iz;
  }

  _push(px, pz, r, stepDepth, ringMax, ux, uz, gx0, gz0, invStep, cellArea) {
    const { snow, pack, cells: c, step } = this.bed;
    const n = c + 1, R2 = r * r, ringMax2 = ringMax * ringMax, invSpan = 1 / (ringMax - r);
    const ix0 = Math.max(0, Math.floor((px - ringMax - gx0) * invStep)), ix1 = Math.min(c, Math.ceil((px + ringMax - gx0) * invStep));
    const iz0 = Math.max(0, Math.floor((pz - ringMax - gz0) * invStep)), iz1 = Math.min(c, Math.ceil((pz + ringMax - gz0) * invStep));
    if (ix0 > ix1 || iz0 > iz1) return 0;

    let removed = 0, wArea = 0;
    for (let iz = iz0; iz <= iz1; iz++) {
      const oz = gz0 + iz * step - pz, oz2 = oz * oz, wz = iz === 0 || iz === c ? 0.5 : 1, row = iz * n;
      for (let ix = ix0; ix <= ix1; ix++) {
        const ox = gx0 + ix * step - px, r2 = ox * ox + oz2;
        if (r2 >= ringMax2) continue;
        const area = cellArea * wz * (ix === 0 || ix === c ? 0.5 : 1);
        if (r2 < R2) {
          const i = row + ix, prev = snow[i];
          if (prev <= 0) continue;
          const u = 1 - r2 / R2, k = u * u, want = stepDepth * k;
          const next = prev > want ? Math.fround(prev - want) : 0, take = prev - next;
          if (take <= 0) continue;
          snow[i] = next; pack[i] = next > 0 ? Math.fround(Math.min(1, pack[i] + (1 - pack[i]) * k * 0.25)) : 0;
          removed += take * area; this._touch(ix, iz);
        } else {
          wArea += windrowWeight(ox, oz, r2, r, invSpan, ux, uz) * area;
        }
      }
    }
    if (removed <= 0) return 0;

    // Pass 2: carry-compensated conservative deposition into the directional windrow ring.
    const useRing = wArea > 0;
    if (!useRing) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const oz = gz0 + iz * step - pz, oz2 = oz * oz, wz = iz === 0 || iz === c ? 0.5 : 1;
        for (let ix = ix0; ix <= ix1; ix++) {
          const ox = gx0 + ix * step - px;
          wArea += (0.1 + (ox * ox + oz2) / R2) * cellArea * wz * (ix === 0 || ix === c ? 0.5 : 1);
        }
      }
    }
    const scale = removed / wArea;
    let carry = 0;
    for (let iz = iz0; iz <= iz1; iz++) {
      const oz = gz0 + iz * step - pz, oz2 = oz * oz, wz = iz === 0 || iz === c ? 0.5 : 1, row = iz * n;
      for (let ix = ix0; ix <= ix1; ix++) {
        const ox = gx0 + ix * step - px, r2 = ox * ox + oz2;
        if (useRing && (r2 < R2 || r2 >= ringMax2)) continue;
        const w = useRing ? windrowWeight(ox, oz, r2, r, invSpan, ux, uz) : 0.1 + r2 / R2;
        if (w <= 0) continue;
        const area = cellArea * wz * (ix === 0 || ix === c ? 0.5 : 1);
        const ideal = w * area * scale + carry, i = row + ix, prev = snow[i];
        const next = Math.fround(Math.min(MAX_LAYER, prev + (ideal > 0 ? ideal / area : 0))), actual = next - prev;
        carry = ideal - actual * area;
        if (actual > 0) { snow[i] = next; pack[i] = Math.fround((prev * pack[i] + actual * 0.08) / next); this._touch(ix, iz); }
      }
    }
    return removed;
  }

  _disk(px, pz, r, stepDepth, isSweep, gx0, gz0, invStep, cellArea) {
    const { snow, pack, cells: c, step } = this.bed;
    const n = c + 1, R2 = r * r, core = r * 0.6, invRim = 1 / (r - core);
    const ix0 = Math.max(0, Math.floor((px - r - gx0) * invStep)), ix1 = Math.min(c, Math.ceil((px + r - gx0) * invStep));
    const iz0 = Math.max(0, Math.floor((pz - r - gz0) * invStep)), iz1 = Math.min(c, Math.ceil((pz + r - gz0) * invStep));
    if (ix0 > ix1 || iz0 > iz1) return 0;

    let vol = 0;
    for (let iz = iz0; iz <= iz1; iz++) {
      const oz = gz0 + iz * step - pz, oz2 = oz * oz, wz = iz === 0 || iz === c ? 0.5 : 1, row = iz * n;
      for (let ix = ix0; ix <= ix1; ix++) {
        const ox = gx0 + ix * step - px, r2 = ox * ox + oz2;
        if (r2 >= R2) continue;
        const i = row + ix, prev = snow[i], area = cellArea * wz * (ix === 0 || ix === c ? 0.5 : 1);
        if (isSweep) {
          if (prev <= 0) continue;
          const d = Math.sqrt(r2), t = d > core ? (r - d) * invRim : 1;
          if (t <= 0) continue;
          const next = d > core ? Math.fround(prev * (1 - t * t * (3 - 2 * t))) : 0, take = prev - next;
          if (take <= 0) continue;
          snow[i] = next; if (next <= 0) pack[i] = 0; vol += take * area; this._touch(ix, iz);
        } else {
          const u = 1 - r2 / R2, next = Math.fround(Math.min(MAX_LAYER, prev + stepDepth * u * u)), add = next - prev;
          if (add <= 0) continue;
          snow[i] = next; pack[i] = prev > 0 ? Math.fround((prev * pack[i]) / next) : 0; vol += add * area; this._touch(ix, iz);
        }
      }
    }
    return vol;
  }

  // Returns snow volume moved, cleared, or deposited in cubic meters.
  move(x, z) {
    if (!fin(x) || !fin(z)) throw new RangeError('Non-finite coordinates');
    if (!this._hasLast) { this._lx = x; this._lz = z; this._hasLast = true; return 0; }
    const x0 = this._lx, z0 = this._lz, dx = x - x0, dz = z - z0, dist = Math.hypot(dx, dz);
    if (!fin(dist)) throw new RangeError('Non-finite step distance');
    if (dist < 1e-6) return 0;

    const { cells: c, step, size, x: bx, z: bz } = this.bed;
    const r = this._radius, depth = this._depth, mode = this._mode, spacing = Math.max(step * 0.5, r * 0.4);
    if (dist / spacing > Number.MAX_SAFE_INTEGER / 2) throw new RangeError('Path is too long');
    this._lx = x; this._lz = z;
    const ux = dx / dist, uz = dz / dist;
    if (!this._hasDir) { this._hx = ux; this._hz = uz; this._hasDir = true; }

    const s0 = this._carry < 0 ? 0 : Math.max(0, spacing - this._carry);
    const eps = spacing * 1e-10;
    if (s0 > dist + eps) { this._carry += dist; this._turn(ux, uz, dist); return 0; }
    const ticks = 1 + Math.floor((dist - s0 + eps) / spacing), endCarry = Math.max(0, dist - (s0 + (ticks - 1) * spacing));
    if (depth === 0) { this._carry = endCarry; this._turn(ux, uz, dist); return 0; }

    // Slab-clip cursor segment to expanded bed bounds for O(1) off-grid skipping.
    const ringMax = Math.max(r * 1.85, r + step * 1.25), half = size * 0.5 + (mode === 'push' ? ringMax : r) + step;
    const minX = bx - half, maxX = bx + half, minZ = bz - half, maxZ = bz + half;
    let t0 = 0, t1 = 1;
    if (dx === 0) { if (x0 < minX || x0 > maxX) t0 = 2; } else { const a = (minX - x0) / dx, b = (maxX - x0) / dx; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
    if (dz === 0) { if (z0 < minZ || z0 > maxZ) t0 = 2; } else { const a = (minZ - z0) / dz, b = (maxZ - z0) / dz; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }

    let moved = 0, prevS = 0;
    if (t0 <= t1) {
      const k0 = Math.max(0, Math.ceil((t0 * dist - s0 - eps) / spacing)), k1 = Math.min(ticks - 1, Math.floor((t1 * dist - s0 + eps) / spacing));
      const first = Math.max(k0, k1 - MAX_STEPS + 1);
      if (first <= k1) {
        const gx0 = bx - size * 0.5, gz0 = bz - size * 0.5, invStep = c / size, cellArea = step * step;
        const stepDepth = depth * Math.min(1, (mode === 'push' ? 1.35 : 1) * spacing / (1.0666667 * r));
        this._dx0 = c + 1; this._dz0 = c + 1; this._dx1 = -1; this._dz1 = -1;
        for (let k = first; k <= k1; k++) {
          const s = Math.min(dist,s0 + k * spacing);
          this._turn(ux, uz, s - prevS); prevS = s;
          const px = x0 + ux * s, pz = z0 + uz * s;
          moved += mode === 'push'
            ? this._push(px, pz, r, stepDepth, ringMax, this._hx, this._hz, gx0, gz0, invStep, cellArea)
            : this._disk(px, pz, r, stepDepth, mode === 'sweep', gx0, gz0, invStep, cellArea);
        }
        if (this._dx1 >= 0) this.bed.mark(this._dx0, this._dz0, this._dx1, this._dz1);
      }
    }
    this._turn(ux, uz, dist - prevS); this._carry = endCarry;
    return moved;
  }
}
