const TAU = Math.PI * 2;
const SOUND_SPEED = 343;
const MIN_GAP = 1.6;
const FLASH_TAU = 0.09;
const SEA_LEVEL_HPA = 1013.25;
const INV_UINT32 = 1 / 4294967296;

function clamp01(x) {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

// Reproducible 32-bit integer hash for cross-device determinism.
function hash(seed, index, salt) {
  let h = (seed ^ Math.imul(index | 0, 0x9e3779b1) ^ Math.imul(salt | 0, 0x7feb352d)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function unit(seed, index, salt) {
  return hash(seed, index, salt) * INV_UINT32;
}

// Aperiodic C2-smooth 1D value noise; stable across zero and large timestamps.
function noise1(seed, x, salt) {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const a = unit(seed, i, salt);
  const b = unit(seed, i + 1, salt);
  return a + (b - a) * u;
}

// Pure deterministic, seekable storm driver with zero per-sample allocations.
export class Tempest {
  constructor({
    seed = 1,
    bearing = 0,
    wind = 16,
    gust = 18,
    rate = 5,
    radius = 900,
    flashScale = 0.25,
    strikeBearing = Math.PI,
    strikeSpread = TAU,
    pulseSeconds = FLASH_TAU
  } = {}) {
    if (
      !(
        Number.isFinite(seed) &&
        Number.isFinite(bearing) &&
        Number.isFinite(wind) && wind >= 0 && wind <= 300 &&
        Number.isFinite(gust) && gust >= 0 && gust <= 300 &&
        Number.isFinite(rate) && (rate===0 || (rate>=0.001 && rate<=24)) &&
        Number.isFinite(radius) && radius > 0 && radius <= 20000 &&
        Number.isFinite(strikeBearing) && Number.isFinite(strikeSpread) && strikeSpread>=0 && strikeSpread<=TAU &&
        Number.isFinite(pulseSeconds) && pulseSeconds>=.05 && pulseSeconds<=.25 &&
        Number.isFinite(flashScale) && flashScale >= 0 && flashScale <= 1
      )
    ) {
      throw new RangeError('Invalid tempest configuration');
    }
    this.seed = seed;
    this.bearing = bearing;
    this.wind = wind;
    this.gust = gust;
    this.rate = rate;
    this.radius = radius;
    this.flashScale = flashScale;
    this.strikeBearing=strikeBearing;
    this.strikeSpread=strikeSpread;
    this.pulseSeconds=pulseSeconds;

    const mixed = (Math.imul(Math.trunc(seed) | 0, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
    this._seed = (mixed ^ (mixed >>> 16)) >>> 0;
    this._slot = rate > 0 ? 60 / rate : 0;
    this._jitter = rate > 0 ? Math.min(0.66, Math.max(0, 1 - MIN_GAP / this._slot)) : 0;
    this._margin = (1 - this._jitter) * 0.5;

    this.state = {
      windX: 0,
      windZ: 0,
      gust: 0,
      flash: 0,
      strike: -1,
      strikeX: 0,
      strikeZ: 0,
      age: 0,
      distance: 0,
      thunderDelay: 0,
      rumble: 0,
      pressure: SEA_LEVEL_HPA
    };
    this.sample(0, 1);
  }

  _strikeTime(k) {
    return (k + this._margin + this._jitter * unit(this._seed, k, 11)) * this._slot;
  }

  sample(seconds, intensity = 1) {
    if (!Number.isFinite(seconds) || seconds<0 || seconds>1e9 || !Number.isFinite(intensity)) {
      throw new RangeError('Invalid tempest sample');
    }
    const t = seconds + 0;
    const level = clamp01(intensity);
    const seed = this._seed;
    const s = this.state;

    // Slow rolling storm front (47 s / 103 s) and long gust envelopes (13 s / 29 s).
    const frontRaw = 0.62 * noise1(seed, t / 47, 1) + 0.38 * noise1(seed, t / 103, 2);
    const front = smoothstep(0.16, 0.84, frontRaw);
    const gustRaw =
      0.48 * noise1(seed, t / 13, 3) +
      0.36 * noise1(seed, t / 29, 4) +
      0.16 * noise1(seed, t / 5.3, 5);
    const gust = clamp01(smoothstep(0.18, 0.86, gustRaw) * (0.45 + 0.55 * front) * level);

    const speed = this.wind * (0.75 + 0.25 * front) * level + this.gust * gust;
    const veer =
      (noise1(seed, t / 37, 6) - 0.5) * 0.42 +
      (noise1(seed, t / 17, 7) - 0.5) * 0.18;
    const dir = this.bearing + veer * (0.35 + 0.65 * level);

    s.windX = Math.cos(dir) * speed + 0;
    s.windZ = Math.sin(dir) * speed + 0;
    s.gust = gust;
    s.intensity = level;
    // Barometric pressure in hPa dropping smoothly across the passing front.
    s.pressure = SEA_LEVEL_HPA - level * (14 + 12 * front);

    if (this._slot > 0 && t >= this._strikeTime(0)) {
      let k = Math.floor(t / this._slot);
      let tStrike = this._strikeTime(k);
      if (tStrike > t) {
        k -= 1;
        tStrike = this._strikeTime(k);
      }
      const age = t > tStrike ? t - tStrike : 0;
      const normDist = Math.sqrt(0.0225 + 0.9775 * unit(seed, k, 12));
      const distance = this.radius * normDist;
      const angle = (this.strikeBearing-.5*this.strikeSpread) + unit(seed, k, 13) * this.strikeSpread;
      const thunderDelay = distance / SOUND_SPEED;
      const power = 0.65 + 0.35 * unit(seed, k, 14);

      // Critically damped single soft pulse: unimodal, non-strobing, zero when flashScale=0.
      let flash = 0;
      if (level > 0 && this.flashScale > 0 && age > 0 && age < this.pulseSeconds * 14) {
        const x = age / this.pulseSeconds;
        const pulse = x * Math.exp(1 - x);
        const proximity = 1 / (1 + 1.4 * normDist * normDist);
        flash = clamp01(pulse * this.flashScale * level * proximity * power);
      }

      // Rolling thunder starts strictly after 343 m/s acoustic propagation delay.
      let rumble = 0;
      const ta = age - thunderDelay;
      if (level > 0 && ta > 0) {
        const rise = 0.14 + 0.26 * normDist;
        const decay = 1.15 + 0.85 * normDist;
        if (ta < decay * 8) {
          const attack = smoothstep(0, rise, ta);
          const tail = Math.exp(-Math.max(0, ta - rise * 0.4) / decay);
          const rollSeed = (seed ^ Math.imul(k | 0, 0x45d9f3b)) >>> 0;
          const roll = 0.74 + 0.26 * noise1(rollSeed, ta * 1.15, 15);
          const distGain = 1 / (1 + 1.1 * normDist * normDist);
          rumble = clamp01(attack * tail * roll * distGain * power * level);
        }
      }

      s.strike = k;
      s.strikeX = Math.cos(angle) * distance;
      s.strikeZ = Math.sin(angle) * distance;
      s.age = age;
      s.distance = distance;
      s.thunderDelay = thunderDelay;
      s.flash = flash;
      s.rumble = rumble;
    } else {
      s.strike = -1;
      s.strikeX = 0;
      s.strikeZ = 0;
      s.age = 0;
      s.distance = 0;
      s.thunderDelay = 0;
      s.flash = 0;
      s.rumble = 0;
    }

    return s;
  }
}
