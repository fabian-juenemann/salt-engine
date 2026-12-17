import {LightBudget} from './lighting-budget.js';

const MIN_SAMPLES = 6;
const MIN_GPU_SAMPLES = 4;
const MIN_SLOW_SAMPLES = 2;
const MAX_WARMUP_STEP_MS = 100;
const MAX_RAMP_UP_DT = 0.1;
const MAX_RAMP_DOWN_DT = 0.5;

// In-place Knuth Shellsort on a[0..n-1] to avoid per-frame and per-window allocations.
function sortPrefix(a, n) {
  let h = 1;
  while (h < n / 3) h = h * 3 + 1;
  while (h >= 1) {
    for (let i = h; i < n; i++) {
      const v = a[i];
      let j = i;
      while (j >= h && a[j - h] > v) {
        a[j] = a[j - h];
        j -= h;
      }
      a[j] = v;
    }
    h = (h - 1) / 3;
  }
}

// Consume disjoint windows of Stage statistics without mutating shared stats.
function distribution(values, end, start, scratch, positive) {
  const len = values.length;
  const total = Math.min(end - start, len);
  if (total <= 0) return null;
  let n = 0;
  let sum = 0;
  const base = end - total;
  for (let i = 0; i < total; i++) {
    const v = values[(base + i) % len];
    if (!Number.isFinite(v) || (positive ? v <= 0 : v < 0)) continue;
    scratch[n++] = v;
    sum += v;
  }
  if (n === 0) return null;
  sortPrefix(scratch, n);
  return {
    samples: n,
    mean: sum / n,
    p50: scratch[Math.ceil(n * 0.5) - 1],
    p95: scratch[Math.ceil(n * 0.95) - 1],
    p99: scratch[Math.ceil(n * 0.99) - 1],
    max: scratch[n - 1]
  };
}

export class LightScheduler {
  constructor(stage, options = {}) {
    const opts = options ?? {};
    const {
      budget = new LightBudget(opts), windowMs = 1000, warmupMs = 650,
      onWeight = null, rampUpRate = 0.58, rampDownRate = 1.8
    } = opts;
    if (!(stage?.stats?.frame?.length > 0) || typeof stage.use !== 'function') {
      throw TypeError('Expected Stage');
    }
    if (onWeight != null && typeof onWeight !== 'function') {
      throw TypeError('Expected weight callback');
    }
    if (typeof budget?.baseline !== 'function' || typeof budget?.sample !== 'function' ||
        typeof budget?.reset !== 'function' || typeof budget?.report !== 'function') {
      throw TypeError('Expected LightBudget');
    }
    if (![windowMs, warmupMs, rampUpRate, rampDownRate].every(Number.isFinite) ||
        windowMs < 200 || warmupMs < 0 || rampUpRate <= 0 || rampDownRate <= 0) {
      throw RangeError('Bad light scheduler settings');
    }
    this.stage = stage;
    this.budget = budget;
    this.onWeight = onWeight;
    this.windowMs = windowMs;
    this.warmupMs = warmupMs;
    this.rampUpRate = rampUpRate;
    this.rampDownRate = rampDownRate;
    this._maxElapsedStep = Math.max(50, Math.min(250, windowMs * 0.25));
    this._slowFrameMs = Math.min(200, Math.max(100, windowMs * 0.5));
    this._scratch = new Float32Array(stage.stats.frame.length);
    this.disposed = false;
    this._remove = null;
    this._applied = NaN;
    this._onFrame = (_, dt) => { if (dt > 0) this.tick(); };
    this.reset();
  }

  get budgetMS() { return this.budget.budgetMS; }
  get targetWeight() { return this._target; }

  _scratchFor(len) {
    if (this._scratch.length < len) this._scratch = new Float32Array(len);
    return this._scratch;
  }

  _startWindow() {
    const a = this.stage.stats;
    const buf = a.frame;
    const ai = a.i;
    const aj = a.j ?? 0;
    this._frameBuf = buf;
    this._first = this._last = ai;
    this._firstGpu = this._lastGpu = aj;
    this._epoch = a.epoch;
    this._lastSample = ai > 0 && buf.length > 0 ? buf[(ai - 1) % buf.length] : NaN;
    this._elapsed = 0;
    this._wallElapsed = 0;
    this._slowCount = 0;
    this._stale = false;
  }

  start() {
    if (!this._remove && !this.disposed && !this.stage.disposed) {
      this._startWindow();
      this._remove = this.stage.use(this._onFrame);
      this._emit();
    }
    return this;
  }

  stop() {
    this._remove?.();
    this._remove = null;
    return this;
  }

  reset() {
    if (this.disposed) return this;
    this.budget.reset();
    this.weight = this._target = 0;
    this._warming = this.warmupMs > 0;
    this._startWindow();
    if (this._remove || Number.isFinite(this._applied)) this._emit();
    return this;
  }

  tick() {
    const s = this.stage;
    if (this.disposed || s.disposed) return this.weight;
    if (s.lost || s.paused) {
      this._stale = true;
      return this.weight;
    }
    const a = s.stats;
    const buf = a?.frame;
    const cap = buf?.length ?? 0;
    if (cap <= 0) return this.weight;
    const ai = a.i;
    const aj = a.j ?? 0;
    const epoch = a.epoch;
    // Discard partial windows on reset, resize invalidation, pause/loss or ring wrap.
    const statsInvalid =
      this._stale || buf !== this._frameBuf || epoch !== this._epoch ||
      ai < this._last || aj < this._lastGpu || aj < this._firstGpu ||
      ai - this._last >= cap ||
      (this._last > 0 && !Object.is(buf[(this._last - 1) % cap], this._lastSample));
    if (statsInvalid) {
      this._startWindow();
      return this.weight;
    }
    if (ai === this._last) return this.weight;

    let stepMs = 0;
    let lastDt = 0;
    for (let i = this._last; i < ai; i++) {
      const v = buf[i % cap];
      if (!Number.isFinite(v) || v <= 0) continue;
      lastDt = v;
      stepMs += v;
      if (this._warming) {
        this._elapsed += Math.min(v, MAX_WARMUP_STEP_MS);
      } else {
        this._elapsed += Math.min(v, this._maxElapsedStep);
        this._wallElapsed += v;
        if (v >= this._slowFrameMs) this._slowCount++;
      }
    }
    this._last = ai;
    this._lastGpu = aj;
    this._lastSample = buf[(ai - 1) % cap];

    if (this._warming) {
      if (this._elapsed >= this.warmupMs) {
        this._warming = false;
        this._startWindow();
      }
      return this.weight;
    }

    const count = ai - this._first;
    const minSamples = Math.min(MIN_SAMPLES, cap);
    const fullBuffer = count >= cap && count >= minSamples;
    const normalClose = this._elapsed >= this.windowMs && count >= minSamples;
    const slowClose = this._wallElapsed >= this.windowMs &&
      this._slowCount >= MIN_SLOW_SAMPLES && count >= MIN_SLOW_SAMPLES;

    if (normalClose || slowClose || fullBuffer) {
      const frame = distribution(buf, ai, this._first, this._scratchFor(cap), true);
      const minValid = slowClose && !normalClose && !fullBuffer ? MIN_SLOW_SAMPLES : minSamples;
      let win = null;
      if (frame && frame.samples >= minValid) {
        const fps = 1000 / frame.mean;
        if (Number.isFinite(fps) && fps > 0) {
          const cpuBuf = a.cpu;
          const cpu = cpuBuf?.length > 0
            ? distribution(cpuBuf, ai, this._first, this._scratchFor(cpuBuf.length), false)
            : null;
          let gpu = null;
          if (epoch === this._epoch && aj - this._firstGpu >= MIN_GPU_SAMPLES) {
            const gpuBuf = a.gpu;
            if (gpuBuf?.length > 0) {
              gpu = distribution(gpuBuf, aj, this._firstGpu, this._scratchFor(gpuBuf.length), false);
              if (gpu && gpu.samples < MIN_GPU_SAMPLES) gpu = null;
            }
          }
          const rawScale = s.budget?.scale;
          const scale = Number.isFinite(rawScale) && rawScale > 0 ? rawScale : 1;
          win = {frame, cpu, gpu, fps, scale};
        }
      }
      this._startWindow();
      if (win) {
        const next = this.budget.known ? this.budget.sample(win) : this.budget.baseline(win);
        if (this.disposed) return this.weight;
        const rawTarget = next?.heavyEnabled ? next.weight : 0;
        this._target = Number.isFinite(rawTarget) ? Math.min(1, Math.max(0, rawTarget)) : 0;
      }
    }

    const diff = this._target - this.weight;
    if (diff !== 0 && stepMs > 0 && (diff < 0 || lastDt < this._slowFrameMs)) {
      const rate = diff > 0 ? this.rampUpRate : this.rampDownRate;
      const maxDt = diff > 0 ? MAX_RAMP_UP_DT : MAX_RAMP_DOWN_DT;
      const step = rate * Math.min(maxDt, stepMs * 0.001);
      this.weight = Math.abs(diff) <= step ? this._target : this.weight + Math.sign(diff) * step;
      this._emit();
    }
    return this.weight;
  }

  _emit() {
    if (this.onWeight && this.weight !== this._applied) {
      this._applied = this.weight;
      this.onWeight(this.weight, this);
    }
  }

  report() {
    return {
      ...this.budget.report(),
      weight: this.weight,
      targetWeight: this._target,
      warm: this.budget.known,
      active: Boolean(this._remove)
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    if (this.stage.lightScheduler === this) delete this.stage.lightScheduler;
    const cb = this.onWeight;
    this.onWeight = null;
    this.weight = this._target = 0;
    if (cb && Number.isFinite(this._applied) && this._applied !== 0) {
      this._applied = 0;
      cb(0, this);
    }
  }
}

export function scheduleLight(stage, options) {
  if (!stage) throw TypeError('Expected Stage');
  if (stage.lightScheduler) throw Error('Stage already has a light scheduler');
  const scheduler = new LightScheduler(stage, options);
  stage.lightScheduler = scheduler;
  try {
    scheduler.start();
    stage.own?.(scheduler);
    return scheduler;
  } catch (error) {
    scheduler.dispose();
    throw error;
  }
}
