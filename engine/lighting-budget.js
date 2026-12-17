import {clamp} from './math.js';

const finite = v => typeof v === 'number' && Number.isFinite(v);
const ramp = (x, a, b) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

function parseDist(v, positive) {
  if (v == null) return {ok: true, value: null};
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || (positive ? v <= 0 : v < 0)) return {ok: false, value: null};
    return {ok: true, value: {mean: null, p50: v, p95: v, p99: v, max: v}};
  }
  if (typeof v !== 'object') return {ok: false, value: null};
  if (v.samples != null) {
    if (!Number.isSafeInteger(v.samples) || v.samples < 0) return {ok: false, value: null};
    if (v.samples === 0) return {ok: true, value: null};
  }
  for (const k of ['p50', 'p95', 'p99', 'max', 'mean']) {
    if (v[k] != null && (!finite(v[k]) || v[k] < 0)) return {ok: false, value: null};
  }
  if (v.mean != null && positive && v.mean <= 0) return {ok: false, value: null};
  const p50 = v.p50 ?? v.mean;
  if (p50 == null || (positive ? p50 <= 0 : p50 < 0)) return {ok: false, value: null};
  const mean = v.mean ?? null;
  const p95 = Math.max(p50, v.p95 ?? p50);
  const p99 = Math.max(p95, v.p99 ?? p95);
  return {ok: true, value: {mean, p50, p95, p99, max: Math.max(p99, v.max ?? p99, mean ?? 0)}};
}

function parseReport(r, fallbackScale) {
  if (!r || typeof r !== 'object') return null;
  const frame = parseDist(r.frame, true), gpu = parseDist(r.gpu, false), cpu = parseDist(r.cpu, false);
  if (!frame.ok || !gpu.ok || !cpu.ok) return null;
  const scale = r.scale == null ? fallbackScale : r.scale;
  if (!finite(scale) || scale <= 0) return null;
  let fps = r.fps;
  if (fps != null) {
    if (!finite(fps) || fps <= 0 || !Number.isFinite(1000/fps)) return null;
  } else if (frame.value) {
    fps = 1000 / (frame.value.mean ?? frame.value.p50);
    if (!Number.isFinite(fps)) return null;
  } else return null;
  const f = frame.value ?? {mean: 1000 / fps, p50: 1000 / fps, p95: 1000 / fps, p99: 1000 / fps, max: 1000 / fps};
  // Explicit mean bounds average FPS; a median over twice the mean is contradictory.
  if (f.mean != null && f.mean > 1000 / fps) fps = 1000 / f.mean;
  if (f.p50 > 2 * (1000 / fps)) fps = 1000 / f.p50;
  const g = gpu.value && gpu.value.p95 > 0 ? gpu.value : null;
  return {fps, frame: f, gpu: g, cpu: cpu.value, scale};
}

function weightsFor(scale, known, heavy) {
  if (!known || scale <= 0) return {shadows: 1, indirect: 0, gi: 0, reflection: 0, ray: 0};
  // Preserve baseline shadows; layer extra passes smoothly by cost.
  return {
    shadows: 1,
    indirect: ramp(scale, 0, .35),
    gi: heavy ? ramp(scale, .2, .65) : 0,
    reflection: heavy ? ramp(scale, .4, .85) : 0,
    ray: heavy ? ramp(scale, .6, 1) : 0
  };
}

export class LightBudget {
  #loss; #floor; #downWindows; #upWindows; #smoothing; #stepDown; #stepUp;
  #known; #baseFps; #targetFps; #referenceMs; #allowedMs; #deltaMs;
  #baseFrame; #baseGpu; #baseCpu; #baseScale; #vsyncBase;
  #scale; #target; #ceiling; #heavyEnabled;
  #downStreak; #upStreak; #floorStreak; #calmUp; #windows;
  #last; #worstFrame; #worstGpu; #worstCpu; #windowWorst;

  constructor({loss = 5, floor = 30, windows = 3, upWindows = 5, smoothing = .25} = {}) {
    if (!finite(loss) || loss < 0 || !finite(floor) || floor <= 0 || !Number.isFinite(1000/floor)) throw RangeError('Bad light budget limits');
    if (!Number.isSafeInteger(windows) || windows < 1 || !Number.isSafeInteger(upWindows) || upWindows < 1) throw RangeError('Bad hysteresis windows');
    if (!finite(smoothing) || smoothing <= 0 || smoothing > 1) throw RangeError('Bad smoothing factor');
    this.#loss = loss; this.#floor = floor;
    this.#downWindows = windows; this.#upWindows = upWindows;
    this.#smoothing = smoothing; this.#stepDown = .18; this.#stepUp = .08;
    this.reset();
  }

  get known() { return this.#known; }
  get budgetMS() { return this.#deltaMs; }
  get scale() { return this.#scale; }
  get weight() { return this.#scale; }
  get weights() { return weightsFor(this.#scale, this.#known, this.#heavyEnabled); }

  reset() {
    this.#known = false; this.#vsyncBase = false; this.#heavyEnabled = false;
    this.#baseFps = this.#targetFps = this.#referenceMs = this.#allowedMs = null;
    this.#deltaMs = 0; this.#baseFrame = this.#baseGpu = this.#baseCpu = this.#last = null;
    this.#baseScale = 1; this.#scale = this.#target = 0; this.#ceiling = 1;
    this.#downStreak = this.#upStreak = this.#floorStreak = this.#calmUp = this.#windows = 0;
    this.#worstFrame = 0; this.#worstGpu = this.#worstCpu = null; this.#windowWorst = 0;
    return this;
  }

  baseline(report) {
    const p = parseReport(report, 1);
    this.reset();
    if (!p) return this.report();
    this.#known = true;
    this.#baseFps = p.fps;
    this.#referenceMs = 1000 / p.fps;
    this.#targetFps = Math.max(this.#floor, p.fps - this.#loss);
    this.#allowedMs = 1000 / this.#targetFps;
    // Float32 timing quantization must not turn a zero budget into a probe.
    this.#deltaMs = this.#allowedMs-this.#referenceMs>1e-5 ? this.#allowedMs-this.#referenceMs : 0;
    this.#baseFrame = p.frame; this.#baseGpu = p.gpu; this.#baseCpu = p.cpu; this.#baseScale = p.scale;
    this.#worstFrame = p.frame.max; this.#worstGpu = p.gpu ? p.gpu.max : null; this.#worstCpu = p.cpu ? p.cpu.max : null;
    this.#windowWorst = Math.max(p.frame.max, p.gpu?.max ?? 0, p.cpu?.max ?? 0);
    const safety = Math.min(1.5, this.#referenceMs * .08);
    this.#vsyncBase = Boolean(p.gpu && p.gpu.p95 < this.#referenceMs * .88);
    const floorMet = p.fps >= this.#floor - 1e-6 && p.frame.p50 <= 1000 / this.#floor + .25;
    let init = 0;
    if (this.#deltaMs > 0 && floorMet && p.frame.p95 <= this.#allowedMs * 1.15 && (!p.cpu || p.cpu.p95 < this.#allowedMs)) {
      if (p.gpu) {
        const cap = this.#vsyncBase ? this.#referenceMs - safety : this.#allowedMs - safety * .5;
        const room = Math.max(0, cap - p.gpu.p95);
        if (room > 0) init = clamp(room / Math.max(3, this.#referenceMs * .45), .15, .8);
      } else if (this.#deltaMs > 0) {
        // Without GPU timing, probe conservatively instead of assuming headroom.
        init = clamp(this.#deltaMs / Math.max(1, this.#referenceMs * .25), .15, .35);
      }
    }
    this.#heavyEnabled = floorMet && init > 0;
    this.#scale = this.#target = init;
    return this.report();
  }

  sample(report) {
    if (!this.#known) return this.report();
    const p = parseReport(report, this.#baseScale);
    if (!p) return this.report();
    this.#windows++; this.#last = p;
    this.#worstFrame = Math.max(this.#worstFrame, p.frame.max);
    if (p.gpu) this.#worstGpu = this.#worstGpu == null ? p.gpu.max : Math.max(this.#worstGpu, p.gpu.max);
    if (p.cpu) this.#worstCpu = this.#worstCpu == null ? p.cpu.max : Math.max(this.#worstCpu, p.cpu.max);
    this.#windowWorst = Math.max(p.frame.max, p.gpu?.max ?? 0, p.cpu?.max ?? 0);

    const safety = Math.min(1.5, this.#referenceMs * .08);
    const floorMet = p.fps >= this.#floor - 1e-6 && p.frame.p50 <= 1000 / this.#floor + .25;
    const gpuLimit = this.#vsyncBase ? this.#referenceMs - safety * .5 : this.#allowedMs;
    const gpuUpCap = this.#vsyncBase ? this.#referenceMs - safety * 1.5 :
      this.#allowedMs - Math.min(safety, this.#deltaMs * .5);
    const resRatio = p.scale / this.#baseScale, resPressure = resRatio < .98;
    const tol = Math.min(.5, this.#allowedMs * .015);
    const fpsOver = !floorMet || p.frame.p50 > this.#allowedMs + tol || p.fps < this.#targetFps - Math.min(.5, this.#loss * .1);
    // A lower render resolution is not an FPS win. Count tail pressure
    // even when a compositor still hands us regularly spaced frames.
    const tail = p.frame.p95 > this.#allowedMs * 1.12 ||
      p.frame.p99 > Math.max(this.#baseFrame.p99 * 1.2, this.#allowedMs * 1.5);
    const over = !floorMet || fpsOver || tail || Boolean(p.gpu && p.gpu.p95 > gpuLimit) ||
      Boolean(p.cpu && p.cpu.p95 > this.#allowedMs) || (resPressure && this.#scale > 0);

    const upFps = Math.min(1.5, (this.#baseFps - this.#targetFps) * .25);
    const upMs = this.#deltaMs > 0 ? Math.min(.75, this.#deltaMs * .25) : -.05;
    const fpsOk = floorMet && p.fps >= this.#targetFps + upFps && p.frame.p50 <= this.#allowedMs - upMs && p.frame.p95 <= this.#allowedMs * 1.08;
    const gpuOk = p.gpu ? p.gpu.p95 <= gpuUpCap && p.gpu.p99 <= (this.#vsyncBase ? this.#referenceMs : this.#allowedMs * 1.05) : this.#deltaMs > 0 && !this.#baseGpu;
    const good = this.#deltaMs > 0 && !over && fpsOk && gpuOk && (!p.cpu || p.cpu.p95 <= gpuLimit - safety * .5) && p.frame.p99 <= this.#allowedMs * 1.25 && !resPressure;

    if (!floorMet) { this.#floorStreak++; this.#downStreak++; this.#upStreak = this.#calmUp = 0; }
    else if (over) { this.#floorStreak = 0; this.#downStreak++; this.#upStreak = this.#calmUp = 0; }
    else if (good) { this.#floorStreak = 0; this.#downStreak=Math.max(0,this.#downStreak-1); this.#upStreak++; this.#calmUp++; }
    else { this.#floorStreak = this.#upStreak = this.#calmUp = 0; this.#downStreak=Math.max(0,this.#downStreak-1); }

    if (this.#floorStreak >= 1) {
      this.#heavyEnabled = false;
      if(this.#floorStreak===1)this.#ceiling = Math.min(this.#ceiling, Math.max(.12, this.#scale - .1));
      this.#target = 0;
    } else if (this.#downStreak >= this.#downWindows) {
      const fEx = Math.max(0, p.frame.p50 - this.#allowedMs) / Math.max(.05, this.#deltaMs || this.#referenceMs * .1);
      const gEx = p.gpu ? Math.max(0, p.gpu.p95 - gpuLimit) / Math.max(1, this.#referenceMs * .15) : 0;
      const sev = clamp(Math.max(fEx, gEx, resPressure ? (1 - resRatio) * 2 : 0, .25), .25, 1);
      this.#ceiling = Math.min(this.#ceiling, Math.max(0, this.#scale - .03));
      this.#target = clamp(Math.min(this.#target, this.#ceiling) - Math.min(this.#stepDown, .06 + .12 * sev), 0, 1);
      if (this.#target === 0) this.#heavyEnabled = false;
      this.#downStreak = 0;
    } else if (this.#upStreak >= this.#upWindows) {
      if (this.#calmUp >= this.#upWindows * 2) this.#ceiling = Math.min(1, this.#ceiling + this.#stepUp);
      let rise = Math.min(this.#stepUp, Math.max(0, this.#ceiling - this.#target));
      if (p.gpu && this.#baseGpu && this.#scale >= .1) {
        const cost = Math.max(0, p.gpu.p95 - this.#baseGpu.p95);
        if (cost > .2) rise = Math.min(rise, Math.max(0, gpuUpCap - p.gpu.p95) / (cost / this.#scale));
      }
      this.#target = clamp(this.#target + rise, 0, this.#ceiling);
      this.#heavyEnabled = this.#target > 0;
      this.#upStreak = 0;
    }

    const diff = this.#target - this.#scale;
    if (Math.abs(diff) < .005) this.#scale = this.#target;
    else if (diff < 0) this.#scale -= Math.min(-diff, Math.max(.02, -diff * this.#smoothing * (this.#heavyEnabled ? 1.5 : 2.5)));
    else this.#scale += Math.min(diff, Math.max(.01, diff * this.#smoothing));
    this.#scale = clamp(this.#scale, 0, 1);
    return this.report();
  }

  report() {
    const s = this.#last, gpu = s ? s.gpu : this.#baseGpu;
    const f = s ? s.frame : this.#baseFrame, fps = s ? s.fps : this.#baseFps;
    const floorMet = this.#known && fps >= this.#floor - 1e-6 && (!f || f.p50 <= 1000 / this.#floor + .25);
    const atVsync = !s || (s.frame.p50 <= this.#referenceMs + 1 && s.fps >= this.#baseFps * .95);
    const gpuHeadroomMs = this.#known && gpu ? Math.max(0, this.#allowedMs - gpu.p95) : null;
    const vsyncHeadroomMs = this.#known && gpu ? Math.max(0, this.#referenceMs - gpu.p95) : null;
    const gpuCostMs = s?.gpu && this.#baseGpu ? Math.max(0, s.gpu.p50 - this.#baseGpu.p50) : null;
    const gpuCostP95Ms = s?.gpu && this.#baseGpu ? Math.max(0, s.gpu.p95 - this.#baseGpu.p95) : null;
    const worstOutlierMs = this.#known ? Math.max(this.#worstFrame, this.#worstGpu ?? 0, this.#worstCpu ?? 0) : null;
    return {
      known: this.#known, floorMet, heavyEnabled: this.#heavyEnabled,
      scale: this.#scale, weight: this.#scale, target: this.#target,
      weights: weightsFor(this.#scale, this.#known, this.#heavyEnabled),
      baseFps: this.#baseFps, targetFps: this.#targetFps,
      displayedFps: s ? s.fps : this.#baseFps,
      fpsLoss: s && this.#known ? Math.max(0, this.#baseFps - s.fps) : 0,
      referenceMs: this.#referenceMs, allowedMs: this.#allowedMs, deltaMs: this.#deltaMs,
      budgetMS: this.#deltaMs, gpuHeadroomMs, vsyncHeadroomMs, gpuCostMs, gpuCostP95Ms,
      vsyncLimited: Boolean(this.#vsyncBase && atVsync && gpu && gpu.p95 < this.#referenceMs),
      resolutionRatio: s ? s.scale / this.#baseScale : 1,
      worstOutlierMs,
      outliers: {frameMs: this.#worstFrame || null, gpuMs: this.#worstGpu, cpuMs: this.#worstCpu, windowMs: this.#windowWorst || null},
      windows: this.#windows
    };
  }
}
