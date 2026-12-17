import { roadContact } from './road-surface.js';

// Full-coverage thickness thresholds (meters): snow covers ice covers ground.
const SNOW_FULL = 0.02, ICE_FULL = 0.005;
const bilerp = (a, b, c, d, tx, tz) => (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
const cov = (d, full) => (d <= 0 ? 0 : d >= full ? 1 : d / full);
const mix3 = (a, b, c, wa, wb, wc) => (wa ? a * wa : 0) + (wb ? b * wb : 0) + (wc ? c * wc : 0);

function setNormal(out, dx, dz) {
  const inv = 1 / Math.hypot(dx, 1, dz);
  out.dx = dx; out.dz = dz;
  out.nx = -dx * inv || 0; out.ny = inv; out.nz = -dz * inv || 0;
}

// Bridges an erodible SnowBed and optional RoadSurface for wheel queries and stamps.
export class SnowRoad {
  constructor(bed, ground = null) {
    if (!bed || typeof bed.height !== 'function' || typeof bed.stamp !== 'function' ||
        !bed.snow || !bed.ice || !Number.isInteger(bed.cells) || bed.cells < 1 ||
        !Number.isFinite(bed.size) || bed.size <= 0 || !Number.isFinite(bed.x) || !Number.isFinite(bed.z)) {
      throw new TypeError('Invalid snow bed');
    }
    const len = (bed.cells + 1) ** 2;
    if (bed.snow.length < len || bed.ice.length < len || (bed.pack && bed.pack.length < len)) throw new RangeError('Snow bed grid length mismatch');
    if (ground !== null && (typeof ground !== 'object' || typeof ground.sample !== 'function')) throw new TypeError('Invalid ground surface');
    this.bed = bed; this.ground = ground;
    // Reusable contact buffers avoid per-wheel allocations when out is supplied.
    this._base = roadContact('asphalt', 0, {});
    this._ice = roadContact('ice', 0, {});
    this._snow = roadContact('snow', 0, {});
  }

  sample(x, z, out = {}) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) throw new RangeError('Non-finite coordinates');
    if (out === null || typeof out !== 'object') throw new TypeError('Invalid output object');
    const { bed, ground } = this, { cells, size, snow, ice, pack } = bed;
    const half = size * 0.5, x0 = bed.x - half, x1 = bed.x + half, z0 = bed.z - half, z1 = bed.z + half;

    // Snow/ice weather only applies while the tire is within reach of the snow bed.
    if (x < x0 || x > x1 || z < z0 || z > z1) {
      if (ground) {
        const g = ground.sample(x, z, out);
        if (g && g !== out) Object.assign(out, g);
        setNormal(out, Number.isFinite(out.dx) ? out.dx : 0, Number.isFinite(out.dz) ? out.dz : 0);
      } else {
        roadContact('asphalt', 0, out); out.height = 0; setNormal(out, 0, 0);
      }
      out.snow = 0; out.ice = 0; out.pack = 0;
      return out;
    }

    const n = cells + 1, e = (size / cells) * 0.5;
    const xL = x - e < x0 ? x0 : x - e, xR = x + e > x1 ? x1 : x + e;
    const zL = z - e < z0 ? z0 : z - e, zR = z + e > z1 ? z1 : z + e;
    out.height = bed.height(x, z);
    setNormal(out, xR > xL ? (bed.height(xR, z) - bed.height(xL, z)) / (xR - xL) : 0,
      zR > zL ? (bed.height(x, zR) - bed.height(x, zL)) / (zR - zL) : 0);

    const fx = Math.min(cells, Math.max(0, (x - x0) * (cells / size)));
    const fz = Math.min(cells, Math.max(0, (z - z0) * (cells / size)));
    const ix = fx >= cells ? cells - 1 : fx | 0, iz = fz >= cells ? cells - 1 : fz | 0;
    const tx = fx - ix, tz = fz - iz, i00 = iz * n + ix, i10 = i00 + 1, i01 = i00 + n, i11 = i01 + 1;
    const s00 = cov(snow[i00], SNOW_FULL), s10 = cov(snow[i10], SNOW_FULL);
    const s01 = cov(snow[i01], SNOW_FULL), s11 = cov(snow[i11], SNOW_FULL);
    const wS = bilerp(s00, s10, s01, s11, tx, tz);
    const wI = bilerp((1 - s00) * cov(ice[i00], ICE_FULL), (1 - s10) * cov(ice[i10], ICE_FULL),
      (1 - s01) * cov(ice[i01], ICE_FULL), (1 - s11) * cov(ice[i11], ICE_FULL), tx, tz);
    const wG = Math.max(0, 1 - wS - wI);

    const base = ground ? (ground.sample(x, z, this._base) || this._base) : this._base;
    const wet = Number.isFinite(base.wetness) ? Math.min(1, Math.max(0, base.wetness)) : 0;
    const ic = wI > 0 ? roadContact('ice', wet, this._ice) : this._ice;
    const sn = wS > 0 ? roadContact('snow', wet, this._snow) : this._snow;
    out.material = wS >= wI && wS >= wG ? sn.material : wI >= wG ? ic.material : base.material;
    out.wetness = wet; out.water = (Number.isFinite(base.water) ? base.water : 0) * wG;
    out.grip = mix3(base.grip, ic.grip, sn.grip, wG, wI, wS);
    out.side = mix3(base.side, ic.side, sn.side, wG, wI, wS);
    out.rolling = mix3(base.rolling, ic.rolling, sn.rolling, wG, wI, wS);
    out.roughness = mix3(base.roughness, ic.roughness, sn.roughness, wG, wI, wS);
    out.loose = mix3(base.loose, ic.loose, sn.loose, wG, wI, wS);
    out.softness = mix3(base.softness, ic.softness, sn.softness, wG, wI, wS);
    out.snow = bilerp(snow[i00], snow[i10], snow[i01], snow[i11], tx, tz);
    out.ice = bilerp(ice[i00], ice[i10], ice[i01], ice[i11], tx, tz);
    out.pack = pack ? bilerp(pack[i00], pack[i10], pack[i01], pack[i11], tx, tz) : 0;
    return out;
  }

  contact(x, z, options) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) throw new RangeError('Non-finite coordinates');
    if (options !== undefined && (options === null || typeof options !== 'object')) throw new TypeError('Invalid contact options');
    return this.bed.stamp(x, z, options);
  }
}
