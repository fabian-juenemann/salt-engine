// Selects nearest onscreen vehicles for finite street-lamp shadow slots.
// Crossfades replacements, teleports at zero weight, allocates nothing per frame.

const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
const smooth = (t) => t * t * (3 - 2 * t);
const copy3 = (v, o) => {
  const obj = v.x !== undefined;
  o[0] = obj ? v.x : v[0]; o[1] = obj ? v.y : v[1]; o[2] = obj ? v.z : v[2];
};

export class VehicleLights {
  constructor(target = null, opts = null) {
    if (target && typeof target.set !== 'function') { opts = target; target = opts.target ?? null; }
    const o = opts || {};
    this.target = target;
    this.capacity = o.capacity ?? target?.capacity ?? 3;
    if(!Number.isInteger(this.capacity)||this.capacity<1||this.capacity>16||this.capacity>target?.capacity)
      throw RangeError('Bad vehicle light capacity');
    this._extent = [0.91, 0.78, 2.25];
    if (o.halfExtents) copy3(o.halfExtents, this._extent);
    this._hx = this._extent[0]; this._hy = this._extent[1]; this._hz = this._extent[2];
    this._centerY = o.centerY ?? this._hy;
    this._fadeIn = Math.max(0, o.fadeIn ?? 0.25); this._fadeOut = Math.max(0, o.fadeOut ?? 0.2);
    this._hystSq = clamp01(o.hysteresis ?? 0.88) ** 2;
    this._maxDistSq = o.maxDistance > 0 ? o.maxDistance * o.maxDistance : Infinity;
    this._snapDist = Math.max(0.5, o.snapDistance ?? 4); this._snapSpeed = Math.max(0, o.snapSpeed ?? 45);
    if(![this._hx,this._hy,this._hz,this._centerY,this._fadeIn,this._fadeOut,this._hystSq,this._snapDist,this._snapSpeed].every(Number.isFinite))
      throw RangeError('Bad vehicle dimensions or fade');
    this._eye = [0, 0, 0]; this._center = [0, 0, 0]; this._zero = [0, 0, 0];
    this._pass = 0; this._candCount = 0;
    this._slots = Array.from({ length: this.capacity }, () => (
      { id: null, x: 0, y: 0, z: 0, hx: 0, hz: 0, heading: 0, alpha: 0, seen: 0, jumpSq: 0, keep: false, wasEmpty: true }
    ));
    this._cand = Array.from({ length: this.capacity }, () => (
      { id: null, score: 0, x: 0, y: 0, z: 0, hx: 0, hz: 0, heading: 0, claimed: false }
    ));
  }

  begin(eye) {
    if (eye) copy3(eye, this._eye);
    this._pass++; this._candCount = 0;
    return this;
  }

  offer(id, m, visible = true, halfExtents = null) {
    if (id === null || id === undefined || !m) return this;
    const e = m.elements || m;
    const x = e[12], y = e[13] + this._centerY, z = e[14];
    const dx = x - this._eye[0], dy = y - this._eye[1], dz = z - this._eye[2];
    const distSq = dx * dx + dy * dy + dz * dz;
    if (!Number.isFinite(distSq)) return this;
    const slots = this._slots, cand = this._cand, cap = this.capacity, pass = this._pass;
    let slot = null, count = this._candCount, score = distSq;
    for (let i = 0; i < cap; i++) if (slots[i].id === id) { slot = slots[i]; break; }
    if (slot) {
      if (slot.seen !== pass) {
        const jx = x - slot.x, jy = y - slot.y, jz = z - slot.z;
        slot.jumpSq = jx * jx + jy * jy + jz * jz; slot.seen = pass;
      }
      if (slot.keep && slot.alpha > 0 && slot.jumpSq <= this._snapDist * this._snapDist) score *= this._hystSq;
    }
    const want = !!visible && distSq <= this._maxDistSq && (count < cap || score < cand[cap - 1].score);
    if (!slot && !want) return this;
    const c = e[0], s = -e[2], sx = Math.hypot(c, s) || 1, sz = Math.hypot(e[8], e[10]) || 1;
    const bx = halfExtents ? (halfExtents.x !== undefined ? halfExtents.x : halfExtents[0]) : this._hx;
    const bz = halfExtents ? (halfExtents.z !== undefined ? halfExtents.z : halfExtents[2]) : this._hz;
    const hx = bx * sx, hz = bz * sz, heading = Math.atan2(s, c);
    if (slot) { slot.x = x; slot.y = y; slot.z = z; slot.hx = hx; slot.hz = hz; slot.heading = heading; }
    if (!want) return this;
    for (let i = 0; i < count; i++) if (cand[i].id === id) return this;
    let pos = count;
    while (pos > 0 && score < cand[pos - 1].score) pos--;
    const last = count < cap ? count++ : cap - 1, dst = cand[last];
    for (let i = last; i > pos; i--) cand[i] = cand[i - 1];
    cand[pos] = dst;
    dst.id = id; dst.score = score; dst.x = x; dst.y = y; dst.z = z;
    dst.hx = hx; dst.hz = hz; dst.heading = heading; dst.claimed = false;
    this._candCount = count;
    return this;
  }

  end(dt = 0, weight = 1, target = this.target) {
    const step = dt > 0 && Number.isFinite(dt) ? dt : 0;
    const inStep = this._fadeIn > 0 ? step / this._fadeIn : 1, outStep = this._fadeOut > 0 ? step / this._fadeOut : 1;
    const limit = Math.max(this._snapDist, this._snapSpeed * step), limitSq = limit * limit;
    const gWeight = clamp01(weight), slots = this._slots, cand = this._cand;
    const cap = this.capacity, count = this._candCount, pass = this._pass;
    for (let i = 0; i < cap; i++) {
      const s = slots[i];
      s.wasEmpty = s.id === null; s.keep = false;
      if (s.wasEmpty) continue;
      if (s.seen !== pass) { s.id = null; s.alpha = 0; continue; }
      for (let j = 0; j < count; j++) if (cand[j].id === s.id) { s.keep = true; cand[j].claimed = true; break; }
      const jumped = s.jumpSq > limitSq;
      if (jumped) s.alpha = 0;
      if (s.keep) { if (!jumped) s.alpha = Math.min(1, s.alpha + inStep); }
      else if ((s.alpha = Math.max(0, s.alpha - outStep)) <= 0) s.id = null;
    }
    for (let j = 0; j < count; j++) {
      const c = cand[j];
      if (c.claimed) continue;
      for (let i = 0; i < cap; i++) {
        const s = slots[i];
        if (s.id !== null) continue;
        s.id = c.id; s.x = c.x; s.y = c.y; s.z = c.z; s.hx = c.hx; s.hz = c.hz;
        s.heading = c.heading; s.seen = pass; s.jumpSq = 0; s.keep = true;
        s.alpha = s.wasEmpty ? Math.min(1, inStep) : 0;
        break;
      }
    }
    if (!target) return this;
    const center = this._center, extent = this._extent, zero = this._zero;
    for (let i = 0; i < cap; i++) {
      const s = slots[i], w = s.id !== null ? smooth(s.alpha) * gWeight : 0;
      if (w > 0) {
        center[0] = s.x; center[1] = s.y; center[2] = s.z;
        extent[0] = s.hx; extent[1] = this._hy; extent[2] = s.hz;
        target.set(i, center, extent, s.heading, w);
      } else target.set(i, zero, zero, 0, 0);
    }
    return this;
  }

  reset(target = this.target) {
    for (let i = 0; i < this.capacity; i++) {
      const s = this._slots[i];
      s.id = null; s.alpha = 0; s.seen = 0; s.jumpSq = 0; s.keep = false;
      if (target) target.set(i, this._zero, this._zero, 0, 0);
    }
    this._candCount = 0;
    return this;
  }
}
