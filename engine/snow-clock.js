// Fixed-period snow weather and drift clock with Float64 residual accumulation.
// Units: dt, period, maxCatchup in s; windX, windZ, snowfall, melt, freeze in m/s;
// snow/ice depths and flush quanta in m; bed.pack is dimensionless in [0, 1].
// Power-of-two quanta (>= 2 ULPs of peak Float32 depth) keep deep-layer updates exact
// and cut full-grid weather passes and dirty uploads >99% at <=1 cm/h without extra arrays.

const EMPTY = Object.freeze({});
const BASE_QUANTUM = 2 ** -16; // ~0.0153 mm; exact in Float32 for layers < 128 m

function quantumFor(peak) {
  return peak >= 128 ? 2 ** (Math.floor(Math.log2(peak)) - 22) : BASE_QUANTUM;
}

export class SnowClock {
  constructor(bed, opts = EMPTY) {
    if (!bed || typeof bed !== 'object' || typeof bed.weather !== 'function' ||
        !bed.snow || typeof bed.snow.length !== 'number' || !Number.isFinite(bed.revision)) {
      throw new TypeError('Invalid snow bed');
    }
    if (opts === null || typeof opts !== 'object') throw new TypeError('Invalid options');
    const { drift = null, period = 0.25, maxCatchup = 2 } = opts;
    if (drift !== null && (typeof drift !== 'object' || typeof drift.step !== 'function')) {
      throw new TypeError('Invalid snow drift');
    }
    if (typeof period !== 'number' || !Number.isFinite(period) || period < .001 || !Number.isFinite(1 / period)) {
      throw new RangeError('Invalid period');
    }
    if (typeof maxCatchup !== 'number' || !Number.isFinite(maxCatchup) || maxCatchup <= 0) {
      throw new RangeError('Invalid maxCatchup');
    }

    this.bed = bed;
    this.drift = drift;
    this.period = period;
    this.maxCatchup = maxCatchup;
    this._cap = Math.min(256*period,Math.max(period,maxCatchup));
    this._invPeriod = 1 / period;
    this._weather = { snowfall: 0, melt: 0, freeze: 0 };
    this.clear();
    this._scanPeaks();
  }

  clear() {
    this._accum = 0;
    this._wx = 0;
    this._wz = 0;
    this._snow = 0;
    this._melt = 0;
    this._freeze = 0;
    this._hadWind = false;
    this._snowPeak = 0;
    this._icePeak = 0;
    this._snowQ = BASE_QUANTUM;
    this._iceQ = BASE_QUANTUM;
    this._peakRev = -1;
  }

  step(dt, opts = EMPTY) {
    if (typeof dt !== 'number' || !Number.isFinite(dt) || dt < 0) {
      throw new RangeError('Invalid dt');
    }
    if (opts === null || typeof opts !== 'object') throw new TypeError('Invalid options');
    const { windX = 0, windZ = 0, snowfall = 0, melt = 0, freeze = 0 } = opts;
    if (typeof windX !== 'number' || !Number.isFinite(windX) ||
        typeof windZ !== 'number' || !Number.isFinite(windZ)) {
      throw new RangeError('Invalid wind');
    }
    if (typeof snowfall !== 'number' || !Number.isFinite(snowfall) || snowfall < 0 ||
        typeof melt !== 'number' || !Number.isFinite(melt) || melt < 0 ||
        typeof freeze !== 'number' || !Number.isFinite(freeze) || freeze < 0) {
      throw new RangeError('Invalid weather rates');
    }
    if (dt === 0) return false;

    const period = this.period;
    const invPeriod = this._invPeriod;
    const maxRem = this._cap - this._accum;
    let rem = dt < maxRem ? dt : maxRem;
    if (!Number.isFinite((this._wx + windX * rem) * invPeriod) ||
        !Number.isFinite((this._wz + windZ * rem) * invPeriod) ||
        !Number.isFinite(this._snow + snowfall * rem) ||
        !Number.isFinite(this._melt + melt * rem) ||
        !Number.isFinite(this._freeze + freeze * rem)) {
      throw new RangeError('Non-finite step delta');
    }

    const rev0 = this.bed.revision;
    while (rem > 0) {
      if (this._accum + rem < period) {
        this._accum += rem;
        this._wx += windX * rem;
        this._wz += windZ * rem;
        this._snow += snowfall * rem;
        this._melt += melt * rem;
        this._freeze += freeze * rem;
        break;
      }
      let need = period - this._accum;
      if (need > rem) need = rem;
      const wx = this._accum === 0 ? windX : (this._wx + windX * need) * invPeriod;
      const wz = this._accum === 0 ? windZ : (this._wz + windZ * need) * invPeriod;
      this._snow += snowfall * need;
      this._melt += melt * need;
      this._freeze += freeze * need;
      this._accum = 0;
      this._wx = 0;
      this._wz = 0;
      rem -= need;
      this._tick(wx, wz);
    }
    return this.bed.revision !== rev0;
  }

  _tick(wx, wz) {
    this._flushWeather();
    const drift = this.drift;
    if (drift === null) return;
    if (wx !== 0 || wz !== 0) {
      drift.step(this.period, wx, wz);
      this._hadWind = true;
    } else if (this._hadWind) {
      drift.step(this.period, 0, 0);
      this._hadWind = false;
    }
  }

  _flushWeather() {
    let sq = this._snowQ, iq = this._iceQ, mq = sq > iq ? sq : iq;
    if (this._snow < sq && this._melt < mq && this._freeze < iq) return;

    if (this.bed.revision !== this._peakRev) {
      this._scanPeaks();
      sq = this._snowQ; iq = this._iceQ; mq = sq > iq ? sq : iq;
      if (this._snow < sq && this._melt < mq && this._freeze < iq) return;
    }

    let add = 0, mel = 0, frz = 0;
    if (this._snow >= sq) { add = Math.floor(this._snow / sq) * sq; this._snow -= add; }
    if (this._melt >= mq) { mel = Math.floor(this._melt / mq) * mq; this._melt -= mel; }
    if (this._freeze >= iq) { frz = Math.floor(this._freeze / iq) * iq; this._freeze -= frz; }

    const w = this._weather;
    w.snowfall = add; w.melt = mel; w.freeze = frz;
    this.bed.weather(1, w);

    if ((mel > 0 && (this._snowPeak >= 128 || this._icePeak >= 128)) ||
        this._snowPeak + add > 1e38 || this._icePeak + frz > 1e38) {
      this._scanPeaks();
    } else {
      if (add > 0) { this._snowPeak += add; this._snowQ = quantumFor(this._snowPeak); }
      if (frz > 0) { this._icePeak += frz; this._iceQ = quantumFor(this._icePeak); }
      this._peakRev = this.bed.revision;
    }
  }

  _scanPeaks() {
    const { snow, ice } = this.bed;
    let sPeak = 0, iPeak = 0;
    for (let i = 0; i < snow.length; i++) if (snow[i] > sPeak) sPeak = snow[i];
    if (ice && typeof ice.length === 'number') {
      for (let i = 0; i < ice.length; i++) if (ice[i] > iPeak) iPeak = ice[i];
    }
    this._snowPeak = sPeak;
    this._icePeak = iPeak;
    this._snowQ = quantumFor(sPeak);
    this._iceQ = quantumFor(iPeak);
    this._peakRev = this.bed.revision;
  }
}
