// Heel-to-toe boot print composer and stride-spaced SnowWalk controller (world XZ).
const DEF = Object.freeze({});
const _stamp = { radius: 0, depth: 0, dx: 0, dz: 0, compact: 0 };
const fin = Number.isFinite, pos = (v) => fin(v) && v > 0;
const bedPad = (b, len, w) => b.size * 0.5 + len * 0.5 + Math.min(w * 0.48, b.size * 0.18) * 1.85 + (pos(b.step) ? b.step * 2.5 : 0);

function stampPart(bed, x, z, radius, depth, compact, dx, dz) {
  _stamp.radius = radius; _stamp.depth = depth; _stamp.compact = compact; _stamp.dx = dx; _stamp.dz = dz;
  return bed.stamp(x, z, _stamp) || 0;
}

export function bootPrint(bed, x, z, { angle = 0, left = true, length = 0.29, width = 0.112, depth = 0.065, compact = 0.72 } = DEF) {
  if (!bed || typeof bed.stamp !== 'function') throw new TypeError('Invalid snow bed');
  if (!fin(x) || !fin(z) || !fin(angle) || !pos(length) || !pos(width) || !fin(depth) || depth < 0 || !fin(compact) || compact < 0 || compact > 1) throw new RangeError('Invalid bootPrint parameters');
  if (depth === 0) return 0;
  const hasBox = pos(bed.size) && fin(bed.x) && fin(bed.z), maxR = hasBox ? bed.size * 0.18 : 1e6;
  if (hasBox && Math.max(Math.abs(x - bed.x), Math.abs(z - bed.z)) > bedPad(bed, length, width)) return 0;
  const fx = Math.cos(angle), fz = Math.sin(angle), rx = -fz, rz = fx, sw = (left ? -1 : 1) * width;
  // Compose heel strike, outer midfoot sole bridge, and forefoot toe-off stamps.
  return stampPart(bed, x - fx * length * 0.31 + rx * sw * 0.02, z - fz * length * 0.31 + rz * sw * 0.02, Math.min(width * 0.44, maxR), depth * 0.96, Math.min(1, compact * 1.05), -fx * width * 0.55, -fz * width * 0.55)
    + stampPart(bed, x + fx * length * 0.03 + rx * sw * 0.09, z + fz * length * 0.03 + rz * sw * 0.09, Math.min(width * 0.41, maxR), depth * 0.66, compact * 0.9, rx * sw * 0.35, rz * sw * 0.35)
    + stampPart(bed, x + fx * length * 0.31 - rx * sw * 0.05, z + fz * length * 0.31 - rz * sw * 0.05, Math.min(width * 0.48, maxR), depth * 0.92, compact, fx * width * 0.85, fz * width * 0.85);
}

export class SnowWalk {
  constructor(bed, opts = DEF) {
    if (!bed || typeof bed.stamp !== 'function') throw new TypeError('Invalid snow bed');
    if (opts === null || typeof opts !== 'object') throw new TypeError('Invalid options');
    const { scale = 1, stride = 0.62, stance = 0.085, toeOut = 0.11, length = 0.29, width = 0.112, depth = 0.065, compact = 0.72, left = true, onStep = null } = opts;
    const cb = onStep;
    if (cb !== null && typeof cb !== 'function') throw new TypeError('Invalid callback');
    if (!pos(scale) || !pos(stride) || !fin(stance) || stance < 0 || !fin(toeOut) || !pos(length) || !pos(width) || !fin(depth) || depth < 0 || !fin(compact) || compact < 0 || compact > 1) throw new RangeError('Invalid SnowWalk parameters');
    this.bed = bed; this._cb = cb; this._toeOut = toeOut; this._startLeft = Boolean(left);
    this._base = { stride, stance, length, width, depth };
    this._print = { angle: 0, left: true, length: 0, width: 0, depth: 0, compact };
    this._evt = { x: 0, z: 0, angle: 0, left: true, removed: 0 }; // Reused payload avoids per-step allocation.
    this._scale = 1; this._stride = stride; this._stance = stance; this._carry = 0; this._gen = 0;
    this.scale = scale; this.reset();
  }
  get scale() { return this._scale; }
  set scale(v) {
    if (!pos(v)) throw new RangeError('Invalid scale');
    if (Math.min(this._base.stride*v,this._base.length*v,this._base.width*v)<1e-6 ||
        Math.max(this._base.stride*v,this._base.length*v,this._base.width*v,this._base.stance*v,this._base.depth*v)>1e6)
      throw new RangeError('Scale outside supported range');
    const r = v / this._scale;
    this._scale = v; this._stride = this._base.stride * v; this._stance = this._base.stance * v;
    this._print.length = this._base.length * v; this._print.width = this._base.width * v; this._print.depth = this._base.depth * v;
    this._carry = Math.min(this._stride, this._carry * r);
  }
  get callback() { return this._cb; }
  set callback(fn) { if (fn != null && typeof fn !== 'function') throw new TypeError('Invalid callback'); this._cb = fn || null; }
  reset() { this._hasLast = false; this._hasHeading = false; this._carry = this._stride * 0.5; this._left = this._startLeft; this._gen++; }
  _turn(ux, uz, d) {
    if (d <= 0) return;
    const a = 1 - Math.exp(-d / (this._stride * 0.15)), hx = this._hx + (ux - this._hx) * a, hz = this._hz + (uz - this._hz) * a, l = Math.hypot(hx, hz);
    if (l > 1e-6) { this._hx = hx / l; this._hz = hz / l; } else { this._hx = ux; this._hz = uz; }
  }
  move(x, z) {
    if (!fin(x) || !fin(z)) throw new RangeError('Non-finite coordinates');
    if (!this._hasLast) { this._lx = x; this._lz = z; this._hasLast = true; return 0; }
    const x0 = this._lx, z0 = this._lz, dx = x - x0, dz = z - z0, dist = Math.hypot(dx, dz);
    if (!fin(dist)) throw new RangeError('Non-finite step distance'); if (dist < 1e-6) return 0;
    if (dist / this._stride > Number.MAX_SAFE_INTEGER / 2) throw new RangeError('Path is too long');
    this._lx = x; this._lz = z;
    const ux = dx / dist, uz = dz / dist, stride = this._stride;
    if (!this._hasHeading) { this._hx = ux; this._hz = uz; this._hasHeading = true; }
    // Keep a foot exactly on a stride boundary even after fractional frame slices.
    const eps = stride * 1e-10;
    const s0 = Math.max(0, stride - this._carry); if (s0 > dist + eps) { this._carry += dist; this._turn(ux, uz, dist); return 0; }
    const ticks = 1 + Math.floor((dist - s0 + eps) / stride), endCarry = Math.max(0, dist - (s0 + (ticks - 1) * stride)), endLeft = ticks % 2 ? !this._left : this._left;
    const bed = this.bed, p = this._print, evt = this._evt, gen = this._gen, hasBox = pos(bed.size) && fin(bed.x) && fin(bed.z);
    const footPad = hasBox ? bedPad(bed, p.length, p.width) : Infinity;
    let t0 = 0, t1 = 1, placed = 0, prevS = 0;
    if (hasBox) { // Slab-clip segment to expanded bed bounds for O(1) off-grid skipping.
      const sp = footPad + this._stance, bx0 = bed.x - sp, bx1 = bed.x + sp, bz0 = bed.z - sp, bz1 = bed.z + sp;
      if (dx === 0) { if (x0 < bx0 || x0 > bx1) t0 = 2; } else { const a = (bx0 - x0) / dx, b = (bx1 - x0) / dx; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
      if (dz === 0) { if (z0 < bz0 || z0 > bz1) t0 = 2; } else { const a = (bz0 - z0) / dz, b = (bz1 - z0) / dz; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
    }
    if (t0 <= t1) {
      const k0 = Math.max(0, Math.ceil((t0 * dist - s0) / stride));
      // A teleport can cross an entire high resolution field. Keep the final 512 contacts.
      const k1 = Math.min(ticks - 1, Math.floor((t1 * dist - s0 + eps) / stride));
      const first = Math.max(k0, k1 - 511);
      let left = first % 2 ? !this._left : this._left;
      for (let k = first; k <= k1; k++) {
        const s = Math.min(dist,s0 + k * stride), side = left ? -1 : 1;
        this._turn(ux, uz, s - prevS); prevS = s;
        const fx = x0 + ux * s - this._hz * side * this._stance, fz = z0 + uz * s + this._hx * side * this._stance;
        if (!hasBox || Math.max(Math.abs(fx - bed.x), Math.abs(fz - bed.z)) <= footPad) {
          p.angle = Math.atan2(this._hz, this._hx) + side * this._toeOut; p.left = left;
          evt.x = fx; evt.z = fz; evt.angle = p.angle; evt.left = left; evt.removed = bootPrint(bed, fx, fz, p);
          placed++;
          if (this._cb) { this._cb(evt); if (this._gen !== gen) return placed; }
        }
        left = !left;
      }
    }
    this._turn(ux, uz, dist - prevS); this._carry = endCarry; this._left = endLeft;
    return placed;
  }
}
