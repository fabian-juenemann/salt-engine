const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function wrapAngle(a) {
  a = (a + Math.PI) % TAU;
  return a < 0 ? a + Math.PI : a - Math.PI;
}

export class SeaMotion {
  constructor({
    length = 24,
    beam = 8,
    draft = 0,
    heave = 0.33,
    pitch = 0.65,
    roll = 0.77,
  } = {}) {
    if (!Number.isFinite(length+beam+draft+heave+pitch+roll) || length<=0 || beam<=0 || heave<0 || pitch<0 || roll<0)
      throw new RangeError('Bad vessel dimensions or damping');
    this.length = length;
    this.beam = beam;
    this.draft = draft;
    this.heaveTau = heave;
    this.pitchTau = pitch;
    this.rollTau = roll;

    this._hl = this.length * 0.4;
    this._hb = this.beam * 0.38;
    // Analytic critically damped DOF state: [0]=heave, [1]=pitch, [2]=roll
    this._q = new Float64Array(3);
    this._v = new Float64Array(3);
    this._probe = { y: 0, height: 0, dx: 0, dz: 0 };
    this._state = {
      x: 0, y: 0, z: 0,
      yaw: 0, pitch: 0, roll: 0,
      heave: 0, vY: 0,
      slam: 0, port: 0, starboard: 0,
    };
    this.reset();
  }

  reset() {
    this._init = false;
    this._q.fill(0);
    this._v.fill(0);
    this._prevYaw = 0;
    this._yawRate = 0;
    this._prevBowSub = 0;
    this._slam = 0;
    this._port = 0;
    this._starboard = 0;
    const s = this._state;
    s.x = s.y = s.z = s.yaw = s.pitch = s.roll = 0;
    s.heave = s.vY = s.slam = s.port = s.starboard = 0;
    return s;
  }

  _sample(sea, x, z) {
    const p = this._probe;
    p.y = undefined;
    p.height = undefined;
    p.dx = 0;
    p.dz = 0;
    if (!sea || typeof sea.sample !== 'function') {
      p.y = 0;
      return p;
    }
    const r = sea.sample(x, z, p) || p;
    const rawY = r.y !== undefined ? r.y : r.height;
    p.y = Number.isFinite(rawY) ? rawY : 0;
    p.dx = Number.isFinite(r.dx) ? r.dx : 0;
    p.dz = Number.isFinite(r.dz) ? r.dz : 0;
    return p;
  }

  _spring(i, target, tau, dt) {
    if (tau <= 1e-4) {
      this._q[i] = target;
      this._v[i] = 0;
      return;
    }
    const w = 2 / tau;
    const e = Math.exp(-w * dt);
    const d = this._q[i] - target;
    const v = this._v[i];
    const t = (v + w * d) * dt;
    this._q[i] = target + (d + t) * e;
    this._v[i] = (v - w * t) * e;
  }

  step(dt, sea, x = 0, z = 0, yaw = 0, speed = 0) {
    const s = this._state;
    if (!Number.isFinite(x+z+yaw)) throw new RangeError('Bad vessel pose');
    const stepDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    const spd = Number.isFinite(speed) ? speed : 0;

    // Three.js YXZ basis: bow local +Z, port local +X, starboard local -X
    const sy = Math.sin(yaw);
    const cy = Math.cos(yaw);
    const lx = sy * this._hl;
    const lz = cy * this._hl;
    const bx = cy * this._hb;
    const bz = -sy * this._hb;

    // 5-point hull waterplane probes (center + 4 shoulders)
    const c = this._sample(sea, x, z);
    const yC = c.y;
    const dxC = c.dx;
    const dzC = c.dz;
    const yBP = this._sample(sea, x + lx + bx, z + lz + bz).y;
    const yBS = this._sample(sea, x + lx - bx, z + lz - bz).y;
    const ySP = this._sample(sea, x - lx + bx, z - lz + bz).y;
    const ySS = this._sample(sea, x - lx - bx, z - lz - bz).y;

    const yBow = 0.5 * (yBP + yBS);
    const yStern = 0.5 * (ySP + ySS);
    const yPort = 0.5 * (yBP + ySP);
    const yStbd = 0.5 * (yBS + ySS);

    const targetY = yC * 0.36 + (yBP + yBS + ySP + ySS) * 0.16;
    const chordZ = (yBow - yStern) / (2 * this._hl);
    const chordX = (yPort - yStbd) / (2 * this._hb);
    const hasGrad = dxC !== 0 || dzC !== 0;
    const slopeZ = hasGrad ? chordZ * 0.82 + (dxC * sy + dzC * cy) * 0.18 : chordZ;
    const slopeX = hasGrad ? chordX * 0.82 + (dxC * cy - dzC * sy) * 0.18 : chordX;

    // Subtle bow-up hydrodynamic trim under forward speed
    const trim = spd > 0 ? -0.035 * Math.min(1, (spd / 14) * (spd / 14)) : 0;
    const targetPitch = clamp(-Math.atan(slopeZ) + trim, -0.55, 0.55);

    if (!this._init) {
      const targetRoll = clamp(Math.atan(slopeX), -0.6, 0.6);
      this._q[0] = targetY;
      this._q[1] = targetPitch;
      this._q[2] = targetRoll;
      this._v.fill(0);
      this._prevYaw = yaw;
      this._yawRate = 0;
      this._prevBowSub = yBow - (targetY - this._hl * Math.sin(targetPitch));
      this._slam = 0;
      const initWake = clamp(Math.abs(spd) / 10, 0, 1.2) * 0.65 * clamp(1 + targetPitch * 3.2, 0.45, 1.8);
      this._port = clamp(initWake, 0, 1);
      this._starboard = clamp(initWake, 0, 1);
      this._init = true;
    } else if (stepDt > 0) {
      // Smooth turn rate and displacement-hull outward heel
      const rawRate = clamp(wrapAngle(yaw - this._prevYaw) / stepDt, -2, 2);
      this._yawRate += (rawRate - this._yawRate) * (1 - Math.exp(-stepDt / 0.25));
      const heel = clamp(this._yawRate * spd * 0.085, -0.28, 0.28);
      const targetRoll = clamp(Math.atan(slopeX) + heel, -0.6, 0.6);

      this._spring(0, targetY, this.heaveTau, stepDt);
      this._spring(1, targetPitch, this.pitchTau, stepDt);
      this._spring(2, targetRoll, this.rollTau, stepDt);

      const heaveY = this._q[0];
      const curPitch = this._q[1];
      const curRoll = this._q[2];
      const sinP = Math.sin(curPitch);
      const cosP = Math.cos(curPitch);
      const sinR = Math.sin(curRoll);

      // Bow slam from measured bow plunge into water
      const bowY = heaveY - this._hl * sinP;
      const vBow = this._v[0] - this._hl * cosP * this._v[1];
      const bowSub = yBow - bowY;
      const entryRate = Math.max(0, (bowSub - this._prevBowSub) / stepDt);
      const bowDown = Math.max(0, -vBow);
      const rawSlam = bowSub > -0.15
        ? clamp((entryRate * 0.35 + bowDown * 0.25) * (1 + Math.max(0, spd) * 0.05) - 0.18, 0, 1)
        : 0;

      if (rawSlam > this._slam) {
        if (bowSub > 0) this._v[1] -= (rawSlam - this._slam) * 0.35;
        this._slam = rawSlam;
      } else {
        this._slam *= Math.exp(-stepDt / 0.35);
      }

      // Port and starboard wake signals from measured pitch, roll, speed, and slam
      const portSub = yPort - (heaveY + this._hb * sinR * cosP);
      const stbdSub = yStbd - (heaveY - this._hb * sinR * cosP);
      const bowBias = clamp((yBP - yBS) * 0.25, -0.3, 0.3);
      const pitchWake = clamp(1 + curPitch * 3.2, 0.45, 1.8);
      const baseWake = clamp(Math.abs(spd) / 10, 0, 1.2) * 0.65 * pitchWake;
      const portBias = clamp(1 + portSub * 0.45 - curRoll * 1.2, 0.2, 1.6);
      const stbdBias = clamp(1 + stbdSub * 0.45 + curRoll * 1.2, 0.2, 1.6);
      const pTarget = clamp(baseWake * portBias + Math.max(0, portSub) * 0.25 + this._slam * (0.45 + bowBias), 0, 1);
      const sTarget = clamp(baseWake * stbdBias + Math.max(0, stbdSub) * 0.25 + this._slam * (0.45 - bowBias), 0, 1);
      const wakeAlpha = 1 - Math.exp(-stepDt / 0.12);
      this._port += (pTarget - this._port) * wakeAlpha;
      this._starboard += (sTarget - this._starboard) * wakeAlpha;

      this._prevBowSub = bowSub;
      this._prevYaw = yaw;
    }

    s.x = x;
    s.y = this._q[0] - this.draft;
    s.z = z;
    s.yaw = yaw;
    s.pitch = this._q[1];
    s.roll = this._q[2];
    s.heave = this._q[0];
    s.vY = this._v[0];
    s.slam = this._slam;
    s.port = this._port;
    s.starboard = this._starboard;
    return s;
  }
}
