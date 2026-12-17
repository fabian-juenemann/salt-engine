import { CatmullRomCurve3, Vector3 } from 'three';

const TAU = Math.PI * 2;
const TANGENT_EPS = 1e-4;
const DEFAULT_POINTS = [
  [-24, -22],
  [22, -26],
  [28, 14],
  [-20, 18],
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function wrapAngle(a) {
  a = (a + Math.PI) % TAU;
  return a < 0 ? a + Math.PI : a - Math.PI;
}

function wrapDistance(d, len) {
  const w = ((d % len) + len) % len;
  return w >= len || w === 0 ? 0 : w;
}

function buildCurve(points, closed, curveType, tension) {
  if (!Array.isArray(points) || points.length < 2) {
    throw new RangeError('SeaRoute requires at least 2 points');
  }
  const vecs = new Array(points.length);
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const x = Array.isArray(p) ? p[0] : p?.x;
    const z = Array.isArray(p) ? p[1] : p?.z;
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      throw new RangeError(`Bad route point at index ${i}`);
    }
    vecs[i] = new Vector3(x, 0, z);
  }
  const curve = new CatmullRomCurve3(vecs, Boolean(closed), curveType, tension);
  // Dense arc-length table keeps bend speed steady without stepping.
  curve.arcLengthDivisions = Math.min(4096, Math.max(512, vecs.length * 96));
  return curve;
}

export class SeaRoute {
  constructor({
    points = DEFAULT_POINTS,
    speed = 4,
    closed = true,
    distance,
    offset = 0,
    curve = null,
    curveType = 'centripetal',
    tension = 0.5,
  } = {}) {
    if (!Number.isFinite(speed)) throw new RangeError('Invalid route speed');
    const start = distance !== undefined ? distance : offset;
    if (!Number.isFinite(start)) throw new RangeError('Invalid initial distance');

    if (curve) {
      if (
        typeof curve.getPoint !== 'function' ||
        typeof curve.getUtoTmapping !== 'function' ||
        typeof curve.getLength !== 'function'
      ) {
        throw new TypeError('Invalid CatmullRom curve');
      }
      this.curve = curve;
      this.closed = Boolean(curve.closed);
    } else {
      this.curve = buildCurve(points, closed, curveType, tension);
      this.closed = Boolean(closed);
    }

    this.length = this.curve.getLength();
    if (!Number.isFinite(this.length) || this.length <= 1e-6) {
      throw new RangeError('SeaRoute length must be positive');
    }

    this.speed = speed;
    this._distance = 0;
    this._yaw = 0;
    this._pos = new Vector3();
    this._p0 = new Vector3();
    this._p1 = new Vector3();
    this._state = { x: 0, z: 0, yaw: 0, speed: this.speed, distance: 0, turnRate: 0 };
    this.reset(start);
  }

  get state() {
    return this._state;
  }

  _normalizeDistance(d) {
    return this.closed ? wrapDistance(d, this.length) : clamp(d, 0, this.length);
  }

  // Sample position and +Z heading via wrapped central difference (zero allocations).
  _evaluate(dist, fallbackYaw) {
    const u = clamp(dist / this.length, 0, 1);
    const t = this.curve.getUtoTmapping(u);
    this.curve.getPoint(t, this._pos);

    let t0 = t - TANGENT_EPS;
    let t1 = t + TANGENT_EPS;
    if (this.closed) {
      if (t0 < 0) t0 += 1;
      if (t1 >= 1) t1 -= 1;
    } else {
      if (t0 < 0) t0 = 0;
      if (t1 > 1) t1 = 1;
    }

    this.curve.getPoint(t0, this._p0);
    this.curve.getPoint(t1, this._p1);
    const dx = this._p1.x - this._p0.x;
    const dz = this._p1.z - this._p0.z;
    return dx * dx + dz * dz > 1e-16 ? Math.atan2(dx, dz) : fallbackYaw;
  }

  reset(distance = 0) {
    if (!Number.isFinite(distance)) throw new RangeError('Invalid distance');
    if (!this.curve) return this._state;

    const d = this._normalizeDistance(distance);
    const yaw = this._evaluate(d, 0);
    this._distance = d;
    this._yaw = yaw;

    const s = this._state;
    s.x = this._pos.x;
    s.z = this._pos.z;
    s.yaw = yaw;
    s.speed = this.speed;
    s.distance = d;
    s.turnRate = 0;
    return s;
  }

  step(dt = 0, speed = this.speed) {
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid dt');
    if (!Number.isFinite(speed)) throw new RangeError('Invalid speed');
    const s = this._state;
    if (!this.curve) return s;

    const prevDist = this._distance;
    const nextDist = this._normalizeDistance(prevDist + speed * dt);
    const rawYaw = this._evaluate(nextDist, this._yaw);
    const dYaw = dt > 0 ? wrapAngle(rawYaw - this._yaw) : 0;

    this._distance = nextDist;
    this._yaw += dYaw;

    s.x = this._pos.x;
    s.z = this._pos.z;
    s.yaw = this._yaw;
    s.speed = !this.closed && dt > 0 ? (nextDist - prevDist) / dt : speed;
    s.distance = nextDist;
    s.turnRate = dt > 0 ? dYaw / dt : 0;
    return s;
  }

  dispose() {
    this.curve = null;
  }
}
