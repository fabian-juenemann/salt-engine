const MODES = {
  planar: {
    minInterval: 1 / 30, baseInterval: 0.05, maxInterval: 0.5, costMS: 1.5,
    posThreshold: 0.04, rotThreshold: 0.025, speedThreshold: 0.25,
    teleportDistance: 3, teleportAngle: 0.85
  },
  probe: {
    minInterval: 1 / 12, baseInterval: 1 / 6, maxInterval: 1.5, costMS: 3.5,
    posThreshold: 0.25, rotThreshold: 0.15, speedThreshold: 0.5,
    teleportDistance: 5, teleportAngle: 1.4
  }
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);

// Shortest-arc quaternion angle in radians; invariant to q / -q sign flip.
function quatAngle(ax, ay, az, aw, bx, by, bz, bw) {
  const la = ax * ax + ay * ay + az * az + aw * aw;
  const lb = bx * bx + by * by + bz * bz + bw * bw;
  if (!(la > 1e-12 && lb > 1e-12)) return 0;
  const d = Math.abs(ax * bx + ay * by + az * bz + aw * bw) / Math.sqrt(la * lb);
  return d >= 1 ? 0 : 2 * Math.acos(d);
}

function readLightVer(s, b) {
  if (s && s.lightVersion !== undefined) return s.lightVersion;
  if (s && s.lightingVersion !== undefined) return s.lightingVersion;
  if (b && b.version !== undefined) return b.version;
  return b && b.epoch !== undefined ? b.epoch : undefined;
}

// Drives cacheable planar reflection and ReflectionProbe update cadence from
// LightBudget.report() (budgetMS, weight), camera pose/motion, roughness,
// world speed, and lighting changes without per-frame allocations.
export class ReflectionClock {
  constructor(options = {}) {
    const probe = options.probe || null;
    const mode = options.mode || (probe ? 'probe' : 'planar');
    const preset = MODES[mode];
    if (!preset) throw RangeError('Unknown reflection mode');
    const minI = num(options.minInterval, preset.minInterval);
    const maxI = num(options.maxInterval, Math.max(preset.maxInterval, minI));
    const baseI = options.baseInterval === undefined
      ? clamp(preset.baseInterval, minI, maxI)
      : num(options.baseInterval, preset.baseInterval);
    this.mode = mode;
    this.probe = probe;
    this.minInterval = minI;
    this.baseInterval = baseI;
    this.maxInterval = maxI;
    this.costMS = num(options.costMS, preset.costMS);
    this.posThreshold = num(options.posThreshold, preset.posThreshold);
    this.rotThreshold = num(options.rotThreshold, preset.rotThreshold);
    this.speedThreshold = num(options.speedThreshold, preset.speedThreshold);
    this.teleportDistance = num(options.teleportDistance, preset.teleportDistance);
    this.teleportAngle = num(options.teleportAngle, preset.teleportAngle);
    this.roughness = clamp(num(options.roughness, 0), 0, 1);
    this.roughnessScale = num(options.roughnessScale, 5);
    this.lightThreshold = num(options.lightThreshold, 0.01);
    this.lightJump = num(options.lightJump, 0.5);
    this.attackTau = num(options.attackTau, 0.12);
    this.releaseTau = num(options.releaseTau, 0.45);
    if (!(minI >= 0 && baseI >= minI && maxI >= baseI && this.costMS > 0 &&
        this.posThreshold > 0 && this.rotThreshold > 0 && this.speedThreshold > 0 &&
        this.teleportDistance > 0 && this.teleportAngle > 0 &&
        this.roughnessScale >= 0 && this.attackTau > 0 && this.releaseTau > 0)) {
      throw RangeError('Invalid reflection clock options');
    }
    this._cx = 0; this._cy = 0; this._cz = 0;
    this._cqx = 0; this._cqy = 0; this._cqz = 0; this._cqw = 1;
    this._mx = 0; this._my = 0; this._mz = 0;
    this._mqx = 0; this._mqy = 0; this._mqz = 0; this._mqw = 1;
    this._ox = 0; this._oy = 0; this._oz = 0;
    this._oqx = 0; this._oqy = 0; this._oqz = 0; this._oqw = 1;
    this._hasCP = false; this._hasCQ = false;
    this._hasMP = false; this._hasMQ = false;
    this._hasOP = false; this._hasOQ = false;
    this._hasObs = false; this._hasBudget = false;
    this._hasLightVer = false; this._hasObsLightVer = false;
    this._markLightVer = undefined; this._obsLightVer = undefined;
    this._markTime = 0; this._obsTime = 0;
    this._afford = 1; this._costMS = this.costMS; this._interval = baseI;
    this._elapsed = 0; this._posDelta = 0; this._rotDelta = 0;
    this._camSpeed = 0; this._angSpeed = 0; this._worldSpeed = 0;
    this._budgetMS = this.costMS; this._weight = 1; this._roughness = this.roughness;
    this._lightAccum = 0;
    this._dirty = true; this._lightDirty = false; this._teleportPending = false;
    this._count = 0; this._skipped = 0; this._teleports = 0; this._starvations = 0;
    this._due = false; this._reason = 'cold';
    this._report = {
      mode, due: false, reason: 'cold', updates: 0, skipped: 0, teleports: 0, starvations: 0,
      interval: baseI, hz: baseI > 0 ? 1 / baseI : 0, elapsed: 0,
      affordability: 1, budgetMS: this.costMS, weight: 1, costMS: this.costMS,
      roughness: this.roughness, worldSpeed: 0, posDelta: 0, rotDelta: 0,
      dirty: true, lastUpdate: null
    };
  }

  _readCamera(camera) {
    const p = camera ? camera.position : null, q = camera ? camera.quaternion : null;
    this._hasCP = this._hasCQ = false;
    if (p != null) {
      const x = p.x !== undefined ? p.x : p[0], y = p.y !== undefined ? p.y : p[1], z = p.z !== undefined ? p.z : p[2];
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        this._cx = x; this._cy = y; this._cz = z; this._hasCP = true;
      }
    }
    if (q != null) {
      const x = q.x !== undefined ? q.x : q[0], y = q.y !== undefined ? q.y : q[1],
        z = q.z !== undefined ? q.z : q[2], w = q.w !== undefined ? q.w : q[3];
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) && Number.isFinite(w)) {
        this._cqx = x; this._cqy = y; this._cqz = z; this._cqw = w; this._hasCQ = true;
      }
    }
  }

  _finish(due, reason) {
    this._due = due;
    this._reason = reason;
    if (!due) this._skipped++;
    return due;
  }

  invalidate(probe = this.probe) {
    this._dirty = true;
    if (probe && typeof probe.invalidate === 'function') probe.invalidate();
    return this;
  }

  due(timeSeconds, camera, budget, state) {
    if (!Number.isFinite(timeSeconds)) return this._finish(false, 'invalid');
    const b = budget && typeof budget.report === 'function' ? budget.report() : budget;
    const s = state || b;
    const probe = (state && state.probe) || this.probe;
    if (probe && (probe.enabled === false || probe.busy === true)) return this._finish(false, 'blocked');

    if (this._hasObs && timeSeconds < this._obsTime) this._hasObs = false;
    if (this._count > 0 && timeSeconds < this._markTime) this._dirty = true;
    const elapsed = this._count > 0 ? Math.max(0, timeSeconds - this._markTime) : Infinity;
    const isNewStep = !this._hasObs || timeSeconds > this._obsTime;
    const dt = this._hasObs && timeSeconds > this._obsTime ? timeSeconds - this._obsTime : 0;
    this._elapsed = Number.isFinite(elapsed) ? elapsed : 0;

    // Asymmetric budget smoothing: tighten fast to protect 30 FPS floor, release gently to avoid flicker.
    const budgetMS = Math.max(0, num(b && b.budgetMS, this._costMS));
    const weight = Math.max(0, num(b && b.weight, 1));
    this._budgetMS = budgetMS;
    this._weight = weight;
    const rawAfford = clamp((budgetMS * weight) / this._costMS, 0, 2);
    if (!this._hasBudget) {
      this._afford = rawAfford;
      this._hasBudget = true;
    } else if (dt > 0) {
      const tau = rawAfford < this._afford ? this.attackTau : this.releaseTau;
      this._afford += (rawAfford - this._afford) * (1 - Math.exp(-Math.min(dt, 1) / tau));
    }

    this._readCamera(camera);
    const posDelta = this._hasCP && this._hasMP
      ? Math.sqrt((this._cx - this._mx) ** 2 + (this._cy - this._my) ** 2 + (this._cz - this._mz) ** 2) : 0;
    const rotDelta = this._hasCQ && this._hasMQ
      ? quatAngle(this._cqx, this._cqy, this._cqz, this._cqw, this._mqx, this._mqy, this._mqz, this._mqw) : 0;
    this._posDelta = posDelta;
    this._rotDelta = rotDelta;

    if (isNewStep) {
      let stepDist = 0, stepAngle = 0;
      if (this._hasCP && this._hasOP) {
        stepDist = Math.sqrt((this._cx - this._ox) ** 2 + (this._cy - this._oy) ** 2 + (this._cz - this._oz) ** 2);
        this._camSpeed = dt > 1e-4 ? stepDist / dt : 0;
      } else {
        this._camSpeed = 0;
      }
      if (this._hasCQ && this._hasOQ) {
        stepAngle = quatAngle(this._cqx, this._cqy, this._cqz, this._cqw, this._oqx, this._oqy, this._oqz, this._oqw);
        this._angSpeed = dt > 1e-4 ? stepAngle / dt : 0;
      } else {
        this._angSpeed = 0;
      }
      if (stepDist >= this.teleportDistance || stepAngle >= this.teleportAngle) this._teleportPending = true;
      if (this._hasCP) { this._ox = this._cx; this._oy = this._cy; this._oz = this._cz; this._hasOP = true; }
      if (this._hasCQ) { this._oqx = this._cqx; this._oqy = this._cqy; this._oqz = this._cqz; this._oqw = this._cqw; this._hasOQ = true; }
      this._obsTime = timeSeconds;
      this._hasObs = true;
    }
    if (posDelta >= this.teleportDistance * 2 || rotDelta >= Math.min(Math.PI, this.teleportAngle * 2)) {
      this._teleportPending = true;
    }

    const rough = clamp(num(s && s.roughness, this.roughness), 0, 1);
    const roughScale = 1 + rough * rough * this.roughnessScale;
    const worldSpeed = Math.max(0, num(s && s.worldSpeed, 0));
    this._roughness = rough;
    this._worldSpeed = worldSpeed;

    const lv = readLightVer(s, b);
    if (lv !== undefined) { this._obsLightVer = lv; this._hasObsLightVer = true; }
    const lightDelta = Math.max(0, num(s && s.lightDelta, num(b && b.lightDelta, 0)));
    if (isNewStep && lightDelta > 0) this._lightAccum += lightDelta;
    const lightChanged = Boolean(
      (s && (s.lightChanged || s.lightingChanged)) || (b && (b.changed || b.dirty)) ||
      (lv !== undefined && this._hasLightVer && lv !== this._markLightVer)
    );
    if (lightChanged || this._lightAccum >= this.lightThreshold * roughScale) this._lightDirty = true;

    const budgetScale = this._afford > 0.05 ? clamp(1 / this._afford, 0.5, 16) : 16;
    const speedFactor = clamp(1 + Math.max(
      this._camSpeed / (this.posThreshold * 20),
      this._angSpeed / (this.rotThreshold * 20),
      worldSpeed / (this.speedThreshold * 4)
    ), 1, 2.5);
    const interval = clamp((this.baseInterval * budgetScale * roughScale) / speedFactor, this.minInterval, this.maxInterval);
    this._interval = interval;

    if (this._count === 0 || (probe && probe.count === 0)) return this._finish(true, 'cold');
    if (this._dirty || (probe && probe.dirty === true)) return this._finish(true, 'invalidated');
    if (this._teleportPending) return this._finish(true, 'teleport');

    const hasMotion = posDelta >= this.posThreshold * roughScale ||
      rotDelta >= this.rotThreshold * roughScale ||
      worldSpeed * elapsed >= this.speedThreshold * roughScale;
    const hasLight = this._lightDirty;
    if (!hasLight && !hasMotion && worldSpeed <= 1e-4 && this._camSpeed <= 1e-3 && this._angSpeed <= 1e-3) {
      return this._finish(false, 'idle');
    }
    if (elapsed < this.minInterval) return this._finish(false, 'cooldown');
    if (lightDelta >= this.lightJump) return this._finish(true, 'lighting');
    if (elapsed >= this.maxInterval && (hasLight || hasMotion || worldSpeed > 1e-4)) {
      return this._finish(true, 'starvation');
    }
    if (elapsed >= interval && (hasLight || hasMotion)) {
      return this._finish(true, hasLight && !hasMotion ? 'lighting' : 'motion');
    }
    return this._finish(false, elapsed >= (this.baseInterval * roughScale) / speedFactor ? 'budget' : 'cached');
  }

  mark(timeSeconds, camera, budget, state) {
    const t = Number.isFinite(timeSeconds) ? timeSeconds : this._obsTime;
    const b = budget && typeof budget.report === 'function' ? budget.report() : budget;
    const s = state || (budget && typeof budget === 'object' ? budget : null);
    this._readCamera(camera);
    if (this._hasCP) {
      this._mx = this._ox = this._cx; this._my = this._oy = this._cy; this._mz = this._oz = this._cz;
      this._hasMP = this._hasOP = true;
    }
    if (this._hasCQ) {
      this._mqx = this._oqx = this._cqx; this._mqy = this._oqy = this._cqy;
      this._mqz = this._oqz = this._cqz; this._mqw = this._oqw = this._cqw;
      this._hasMQ = this._hasOQ = true;
    }
    const lv = readLightVer(s, b);
    if (lv !== undefined) {
      this._markLightVer = this._obsLightVer = lv;
      this._hasLightVer = this._hasObsLightVer = true;
    } else if (this._hasObsLightVer) {
      this._markLightVer = this._obsLightVer;
      this._hasLightVer = true;
    }
    const cost = typeof budget === 'number' ? budget : (s && s.costMS);
    if (Number.isFinite(cost) && cost > 0) this._costMS += (clamp(cost, 0.05, 50) - this._costMS) * 0.2;
    if (this._teleportPending) this._teleports++;
    if (this._due && this._reason === 'starvation') this._starvations++;
    this._markTime = this._obsTime = t; this._hasObs = true;
    this._elapsed = 0; this._posDelta = 0; this._rotDelta = 0; this._lightAccum = 0;
    this._dirty = false; this._lightDirty = false; this._teleportPending = false;
    this._due = false; this._count++;
    return this;
  }

  // Compatible with engine/reflections.js ReflectionProbe.capture(renderer, scene, force).
  capture(renderer, scene, timeSeconds, camera, budget, state) {
    const probe = (state && state.probe) || this.probe;
    if (!probe || !this.due(timeSeconds, camera, budget, state)) return false;
    if (!probe.capture(renderer, scene, true)) return false;
    this.mark(timeSeconds, camera, budget, state);
    return true;
  }

  report() {
    const r = this._report;
    r.due = this._due; r.reason = this._reason;
    r.updates = this._count; r.skipped = this._skipped;
    r.teleports = this._teleports; r.starvations = this._starvations;
    r.interval = this._interval; r.hz = this._interval > 0 ? 1 / this._interval : 0;
    r.elapsed = this._elapsed; r.affordability = this._afford;
    r.budgetMS = this._budgetMS; r.weight = this._weight; r.costMS = this._costMS;
    r.roughness = this._roughness; r.worldSpeed = this._worldSpeed;
    r.posDelta = this._posDelta; r.rotDelta = this._rotDelta;
    r.dirty = this._dirty || this._lightDirty || this._teleportPending;
    r.lastUpdate = this._count > 0 ? this._markTime : null;
    return r;
  }
}
