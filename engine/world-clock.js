// Story time for a Stage. The stage's own time always runs forward and keeps
// driving cameras, interface motion, shaders and audio. WorldClock is the time
// of the simulated world: it can pause, slow down and run backwards.

const finite = (value, name) => {
  if (!Number.isFinite(value)) throw RangeError(`WorldClock ${name} must be finite`);
  return value;
};
const duration = seconds => {
  if (!(seconds >= 0 && Number.isFinite(seconds))) throw RangeError('WorldClock ramp seconds must be zero or more');
  return seconds;
};
// Area under the smoothstep curve x * x * (3 - 2 * x) from 0 to x.
const area = x => x * x * x * (1 - 0.5 * x);

export class WorldClock {
  constructor({ time = 0, scale = 1, min = 0, max = Infinity } = {}) {
    if (!(min < max)) throw RangeError('WorldClock needs min < max');
    this.min = min;
    this.max = max;
    this._time = Math.min(max, Math.max(min, finite(time, 'time')));
    this._scale = this._from = this._to = finite(scale, 'scale');
    this._at = this._length = 0;
    this._resume = scale || 1;
    /** Signed world seconds of the last step. Negative while time runs backwards. */
    this.dt = 0;
  }

  get time() { return this._time; }

  /** Current speed. Assigning changes it at once. Use to() for a smooth change. */
  get scale() { return this._scale; }
  set scale(value) { this.to(value, 0); }

  /** Speed at the end of the running change. */
  get target() { return this._to; }
  get changing() { return this._at < this._length; }
  get paused() { return this._scale === 0 && this._to === 0; }
  get reversed() { return this._scale < 0; }

  /** Last step without its negative part, for particles and physics that only run forward. */
  get forwardDt() { return this.dt > 0 ? this.dt : 0; }

  /** True while the clock rests against min or max. */
  get stopped() {
    return this._scale < 0 && this._time <= this.min || this._scale > 0 && this._time >= this.max;
  }

  /** Change speed smoothly over real seconds. Passing through zero into reverse is seamless. */
  to(scale, seconds = 0.35) {
    finite(scale, 'scale');
    duration(seconds);
    this._to = scale;
    this._at = 0;
    this._length = seconds;
    this._from = this._scale;
    if (!seconds) this._scale = this._from = scale;
    if (scale !== 0) this._resume = scale;
    return this;
  }

  pause(seconds = 0) { return this.to(0, seconds); }

  /** Continue at the speed and direction used before pause(). */
  resume(seconds = 0) { return this.to(this._resume, seconds); }

  slow(factor = 0.25, seconds = 0.35) {
    if (!(factor > 0)) throw RangeError('WorldClock slow factor must be above zero');
    return this.to(factor, seconds);
  }

  reverse(speed = 1, seconds = 0.35) {
    if (!(speed > 0)) throw RangeError('WorldClock reverse speed must be above zero');
    return this.to(-speed, seconds);
  }

  forward(speed = 1, seconds = 0.35) {
    if (!(speed > 0)) throw RangeError('WorldClock forward speed must be above zero');
    return this.to(speed, seconds);
  }

  /** Jump to a world time. The jump is not reported as a step. */
  seek(time) {
    this._time = Math.min(this.max, Math.max(this.min, finite(time, 'time')));
    this.dt = 0;
    return this;
  }

  /** Called once per drawn frame with real seconds. The ramp integral does not depend on frame rate. */
  advance(realDt) {
    const real = Number.isFinite(realDt) && realDt > 0 ? realDt : 0;
    let step = 0, left = real;
    if (this._at < this._length && real > 0) {
      const length = this._length, a = this._at, b = Math.min(length, a + real), span = this._to - this._from;
      step = this._from * (b - a) + span * length * (area(b / length) - area(a / length));
      left = real - (b - a);
      this._at = b;
      const x = b / length;
      this._scale = b >= length ? this._to : this._from + span * x * x * (3 - 2 * x);
    }
    step += left * this._scale;
    const before = this._time;
    this._time = Math.min(this.max, Math.max(this.min, before + step));
    this.dt = this._time - before;
    return this.dt;
  }
}
