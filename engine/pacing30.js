// A 30 fps frame cadence and a GPU-p90 resolution governor for photoreal30.
// Salt's own code. The cadence uses a whole number of display refreshes,
// n = ceil(hz / 30.5): 30.0 fps at 60 and 120 Hz, 28.8 fps at 144 Hz.
// The governor moves the internal axis scale inside [min, max] from the 90th
// percentile of the last 30 GPU frame times. It cuts fast to a predicted fit
// and climbs slowly in small steps. Announced cuts suspend both decisions and
// the drop count. No allocation happens per frame: a frame loop writes its
// readings into input and calls feed(), so no double crosses a call boundary
// (V8 boxes such doubles into fresh heap numbers).

const DISJOINT_LIMIT = 3, QUERIES = 4;
// Clock 'stage' without a GPU reading for this many frames (a disjoint or lost timer)
// switches to the fence clock. Divisor hysteresis around each 30.5 Hz boundary: a step up
// needs the rate 1.5 Hz past it, a step down 0.4 Hz below it (a 60 Hz display that once
// read 63 Hz returns to 2 refreshes, a 30 Hz display to 1). A fence reading older than
// FENCE_LIMIT ms is dropped.
const STARVED_LIMIT = 90, HYSTERESIS_UP = 1.5, HYSTERESIS_DOWN = 0.4, FENCE_LIMIT = 5000;

export const PACING30_DEFAULTS = Object.freeze({
  min: 0.67, max: 0.85, nominal: 0.83, target: 1000 / 30, headroom: 2,
  window: 30, spikeMs: 28, p90High: 26, p90Low: 21, holdMs: 4000, step: 0.03,
  margin: 0.1, dropMs: 34, cutFrames: 8, trialMs: 2000, maxHold: 24, settle: 4
});

/**
 * Refreshes per frame at a display rate in hertz: ceil(hz / 30.5), at least 1. With the
 * current divisor a step up needs the rate 1.5 Hz past the boundary (a measured 61.2 Hz
 * keeps 2 refreshes of a 60 Hz display instead of dropping to 20 fps) and a step down
 * 0.4 Hz below it (60 Hz leaves 3 refreshes, 30 Hz leaves 2).
 */
export function divisorFor(hz, current = 0) {
  // hz < Infinity instead of Number.isFinite: the builtin call would box a double argument.
  if (!(hz > 0 && hz < Infinity)) return current >= 1 ? current : 2;
  const n = Math.max(1, Math.ceil(hz / 30.5));
  if (current >= 1 && (n === current + 1 || n === current - 1) &&
    Math.max(1, Math.ceil((n > current ? hz - HYSTERESIS_UP : hz + HYSTERESIS_DOWN) / 30.5)) !== n) return current;
  return n;
}

/** The cadence at a display rate: divisor, frames per second and frame interval in ms. */
export function paceFor(hz) {
  const rate = hz > 0 && Number.isFinite(hz) ? hz : 60, divisor = divisorFor(rate);
  return { hz: rate, divisor, fps: rate / divisor, intervalMs: 1000 * divisor / rate };
}

const round2 = v => Math.round(v * 100) / 100;
const bounded = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
function number(value, name, lo, hi) {
  if (!(Number.isFinite(value) && value >= lo && value <= hi)) throw RangeError(`Bad pacing30 ${name}: ${value}`);
  return value;
}

// Default poll driver of the fence clock. post() runs the first poll as a MessageChannel
// task right after submit; later() runs the next polls as 1 ms timers, which browsers
// clamp to 4 ms after a few nested calls. So a frame costs about a dozen polls, not a busy
// task loop, and a reading is the middle between the last open and the first signalled poll.
// One poll is pending at a time; close() closes both ports and clears the pending timer.
function defaultTick() {
  let timer = null, closed = false;
  const later = run => {
    if (closed) return;
    timer = setTimeout(() => { timer = null; run(); }, 1);
  };
  const stop = () => { closed = true; if (timer !== null) clearTimeout(timer); timer = null; };
  if (typeof MessageChannel === 'function') {
    const channel = new MessageChannel();
    let job = null;
    channel.port1.onmessage = () => { const run = job; job = null; run?.(); };
    channel.port1.unref?.(); channel.port2.unref?.();
    return {
      post(run) { if (!closed) { job = run; channel.port2.postMessage(0); } }, later,
      close() { stop(); job = null; channel.port1.onmessage = null; channel.port1.close(); channel.port2.close(); }
    };
  }
  return { post: later, later, close: stop };
}

export class Pacing30 {
  constructor(renderer, options = {}) {
    const o = { ...PACING30_DEFAULTS, ...options };
    this.renderer = renderer ?? null;
    this.gl = renderer?.getContext?.() ?? null;
    this.min = number(o.min, 'min', 0.25, 2);
    this.max = number(o.max, 'max', this.min, 2);
    this.nominal = bounded(number(o.nominal, 'nominal', 0.25, 2), this.min, this.max);
    this.targetMs = number(o.target, 'target', 4, 200);
    this.headroom = number(o.headroom, 'headroom', 0, 50);
    this.spikeMs = o.spikeMs; this.p90High = o.p90High; this.p90Low = o.p90Low;
    this.holdMs = o.holdMs; this.step = o.step; this.margin = o.margin; this.dropMs = o.dropMs;
    // Without options.dropMs the drop line follows the cadence (setRefresh).
    this._autoDrop = options?.dropMs === undefined;
    this.cutFrames = o.cutFrames | 0; this.trialMs = o.trialMs; this.maxHold = o.maxHold;
    // GPU readings skipped after a scale step: timer results still in flight describe the old size.
    this.settle = Math.max(0, o.settle | 0);
    this.size = Math.max(8, o.window | 0);
    this.scale = this.nominal;
    /** Readings of the current frame for feed(): gpuMs, frameMs, cpuMs. */
    this.input = new Float64Array(3);
    this._ring = new Float32Array(this.size); this._sorted = new Float32Array(this.size);
    this._n = this._at = 0;
    this._over = 0; this._good = 0; this._hold = 1; this._failures = 0;
    this._trial = 0; this._trialFrom = 0; this._sinceChange = this.settle; this._starved = 0;
    this._fixed = -1; this._lastScale = 0; this._lastP90 = 0;
    this._cut = 0; this.p90 = 0;
    this.budget = { targetMs: this.targetMs, gpuMs: 0, cpuMs: 0, utilisation: 0 };
    this.stats = { frames: 0, drops: 0, cutDrops: 0, cuts: 0, steps: 0, downs: 0, ups: 0, failures: 0, worstMs: 0 };
    // No divisor yet: the first setRefresh picks one without hysteresis (30 Hz gets 1, not 2).
    this.hz = 0; this.divisor = 0; this.fps = 30; this.intervalMs = 1000 / 30;
    this.setRefresh(o.hz ?? 60);
    // Clock. 'stage' takes GPU totals from Stage.draw (one TIME_ELAPSED query is
    // allowed at a time, so the governor never opens its own next to a Stage timer).
    const gl = this.gl;
    const timer = gl?.getExtension?.('EXT_disjoint_timer_query_webgl2') ?? null;
    let clock = o.clock ?? 'auto';
    if (clock === 'auto') clock = o.stage ? 'stage' : timer ? 'timer' : gl?.fenceSync ? 'fence' : 'none';
    if (clock === 'timer' && !timer) clock = gl?.fenceSync ? 'fence' : 'none';
    if (clock === 'fence' && !gl?.fenceSync) clock = 'none';
    if (!['stage', 'timer', 'fence', 'none'].includes(clock)) throw RangeError(`Unknown pacing30 clock "${clock}"`);
    this.clock = clock; this._ext = timer;
    this._queries = []; this._qRead = this._qCount = 0; this._qActive = false; this._disjoint = 0;
    this._fence = null; this._fenceAt = 0; this._pollAt = 0; this._fenceMs = 0; this._polling = false;
    this._userTick = o.tick ?? null;
    this._tick = clock === 'fence' ? (this._userTick ?? defaultTick()) : null;
    this._ownTick = clock === 'fence' && !this._userTick;
    this._poll = () => this._pollFence();
    this._latest = 0;
  }

  /**
   * Measured or known display rate. Updates divisor, fps and intervalMs, and without
   * options.dropMs the drop line: 34 ms while frames are 30 fps or faster, else the interval
   * plus half a refresh, at most 4 ms (38.2 ms at 144 Hz, where a frame lasts 34.7 ms).
   */
  setRefresh(hz) {
    if (!(hz > 0 && hz < Infinity) || hz === this.hz) return this;
    this.hz = hz; this.divisor = divisorFor(hz, this.divisor);
    this.fps = hz / this.divisor; this.intervalMs = 1000 * this.divisor / hz;
    if (this._autoDrop) this.dropMs = this.intervalMs < 34 ? 34 : this.intervalMs + Math.min(4, 500 / hz);
    return this;
  }

  /** True while an announced cut suppresses decisions and drop counting. */
  get inCut() { return this._cut > 0; }

  /** Announce a planned cut. The next frames neither move the scale nor count as drops. */
  announceCut(frames = this.cutFrames) {
    this._cut = Math.max(this._cut, Math.max(1, frames | 0));
    this.stats.cuts++;
    // The new shot has its own cost. Measure it from scratch: samples, the cost model and
    // the climb backoff of the old shot do not describe it.
    this._n = this._at = 0; this._over = 0; this._good = 0; this._trial = 0;
    this._fixed = -1; this._lastScale = 0; this._lastP90 = 0; this._hold = 1; this._failures = 0;
    this.p90 = 0;
    return this;
  }

  /** A drawn frame without a reading (the first frame, a probe frame): counts down an announced cut. */
  skip() {
    if (this._cut) this._cut--;
    return this;
  }

  // Standalone clocks. With clock 'stage' both are no-ops.
  beginFrame() {
    if (this.clock !== 'timer') return;
    const gl = this.gl, ext = this._ext;
    if (!gl || gl.isContextLost?.() || this._qActive) return;
    this._readQueries();
    if (this.clock !== 'timer' || this._qCount === QUERIES) return;
    const slot = (this._qRead + this._qCount) % QUERIES;
    let q = this._queries[slot];
    if (!q) { q = gl.createQuery(); if (!q) return; this._queries[slot] = q; }
    gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
    this._qActive = true;
  }
  endFrame() {
    const gl = this.gl;
    if (!gl || gl.isContextLost?.()) return;
    if (this.clock === 'timer') {
      if (!this._qActive) return;
      gl.endQuery(this._ext.TIME_ELAPSED_EXT);
      this._qActive = false; this._qCount++;
    } else if (this.clock === 'fence' && !this._fence) {
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!fence) return;
      gl.flush?.();
      this._fence = fence; this._fenceAt = this._pollAt = performance.now();
      if (!this._polling) { this._polling = true; this._tick.post(this._poll); }
    }
  }
  _readQueries() {
    const gl = this.gl, ext = this._ext;
    while (this._qCount) {
      const q = this._queries[this._qRead];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
      const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) * 1e-6;
      this._qRead = (this._qRead + 1) % QUERIES; this._qCount--;
      if (disjoint) {
        // Repeated disjoint readings: the timer cannot be trusted on this device.
        if (++this._disjoint >= DISJOINT_LIMIT) { this._toFence(); return; }
        continue;
      }
      this._disjoint = 0;
      if (ms > 0 && ms < 5000) this._latest = ms;
    }
  }
  _toFence() {
    const gl = this.gl;
    // A query still open (poll() between beginFrame and endFrame) ends before it is deleted.
    if (this._qActive && gl && !gl.isContextLost?.()) gl.endQuery(this._ext.TIME_ELAPSED_EXT);
    for (const q of this._queries) if (q) gl.deleteQuery(q);
    this._queries.length = 0; this._qRead = this._qCount = 0; this._qActive = false;
    if (gl?.fenceSync) {
      this.clock = 'fence';
      if (!this._tick) { this._tick = this._userTick ?? defaultTick(); this._ownTick = !this._userTick; }
    } else this.clock = 'none';
  }
  // One poll chain at a time: chain is true only for the chain itself, which alone schedules
  // the next poll and ends with _polling false. poll() checks without scheduling.
  _pollFence(chain = true) {
    const gl = this.gl, fence = this._fence;
    if (!fence || !gl || !this._tick) { if (chain) this._polling = false; return; }
    if (gl.isContextLost?.()) { this._fence = null; if (chain) this._polling = false; return; }
    const status = gl.clientWaitSync(fence, 0, 0), now = performance.now();
    if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
      // The GPU finished between the last open poll and this one: take the middle.
      const ms = 0.5 * (this._pollAt + now) - this._fenceAt;
      gl.deleteSync(fence); this._fence = null; if (chain) this._polling = false;
      if (ms > 0 && ms < FENCE_LIMIT) { this._fenceMs = ms; this._latest = ms; }
      return;
    }
    // A failed wait or a fence open for longer than FENCE_LIMIT gives no reading: stop polling it.
    if (status === gl.WAIT_FAILED || now - this._fenceAt > FENCE_LIMIT) {
      gl.deleteSync(fence); this._fence = null; if (chain) this._polling = false; return;
    }
    this._pollAt = now;
    if (!chain) return;
    const tick = this._tick;
    if (tick.later) tick.later(this._poll); else tick.post(this._poll);
  }
  /** Poll the fence clock now, for hosts that drive their own task loop. Never starts a second poll chain. */
  poll() { if (this.clock === 'fence' && this._fence) this._pollFence(false); else if (this.clock === 'timer') this._readQueries(); }

  // Stores the 90th percentile of the window in p90. It returns nothing: a returned double
  // is boxed whenever V8 does not inline this call.
  _p90() {
    const n = this._n, a = this._sorted;
    if (!n) { this.p90 = 0; return; }
    for (let i = 0; i < n; i++) {
      const v = this._ring[i];
      let j = i - 1;
      while (j >= 0 && a[j] > v) { a[j + 1] = a[j]; j--; }
      a[j + 1] = v;
    }
    const k = Math.ceil(0.9 * n) - 1;
    this.p90 = a[k < n - 1 ? k : n - 1];
  }
  _set(scale, up) {
    const s = bounded(round2(scale), this.min, this.max);
    if (s === this.scale) return false;
    this._lastScale = this.scale; this._lastP90 = this.p90;
    this.scale = s; this.stats.steps++;
    if (up) { this.stats.ups++; this._trial = this.trialMs; this._trialFrom = this._lastScale; }
    else { this.stats.downs++; this._trial = 0; }
    // Samples of the old size no longer describe the new one, nor does their p90.
    this._n = this._at = 0; this._over = 0; this._good = 0; this._sinceChange = 0; this.p90 = 0;
    return true;
  }
  // Cost model gpu = fixed + k * s^2. Two sizes with readings separate the
  // fixed part; without them assume 12 percent of the frame is fixed.
  _fit(p90) {
    const s = this.scale;
    let fixed = this._fixed >= 0 ? this._fixed : 0.12 * p90;
    if (this._lastScale && this._lastP90 > 0 && this._lastScale !== s) {
      const a = this._lastScale * this._lastScale, b = s * s;
      const k = (p90 - this._lastP90) / (b - a);
      if (k > 0) { fixed = bounded(p90 - k * b, 0, 0.6 * p90); this._fixed = fixed; }
    }
    const goal = this.p90High * (1 - this.margin);
    const ratio = bounded((goal - fixed) / Math.max(1e-3, p90 - fixed), 0.25, 0.98);
    return s * Math.sqrt(ratio);
  }

  /**
   * Feed one frame. gpuMs is a fresh GPU reading or 0, frameMs the presented
   * interval, cpuMs the script time. Returns the axis scale for the next frame.
   */
  sample(gpuMs = 0, frameMs = 0, cpuMs = 0) {
    const input = this.input;
    input[0] = gpuMs; input[1] = frameMs; input[2] = cpuMs;
    this.feed();
    return this.scale;
  }

  /**
   * Allocation-free form of sample() for frame loops: reads input (gpuMs, frameMs,
   * cpuMs) and returns true when the scale changed. The new scale is in scale.
   */
  feed() {
    const st = this.stats, b = this.budget, input = this.input, old = this.scale;
    let gpuMs = input[0];
    const frameMs = input[1], cpuMs = input[2];
    st.frames++;
    if (!(gpuMs > 0 && gpuMs < 5000)) gpuMs = 0;
    if (!gpuMs && this._latest > 0 && this.clock !== 'stage') gpuMs = this._latest;
    this._latest = 0;
    if (cpuMs >= 0 && cpuMs < Infinity) b.cpuMs = cpuMs;
    if (frameMs > 0 && frameMs < Infinity) {
      if (frameMs > st.worstMs && !this._cut) st.worstMs = frameMs;
      if (frameMs > this.dropMs) { if (this._cut) st.cutDrops++; else st.drops++; }
    }
    if (this._cut) { this._cut--; return false; }
    if (!gpuMs) {
      // A Stage timer that stays disjoint or lost starves the governor: measure with fences.
      if (this.clock === 'stage' && ++this._starved >= STARVED_LIMIT) this._toFence();
      return false;
    }
    this._starved = 0;
    b.gpuMs = gpuMs; b.utilisation = gpuMs / this.targetMs;
    // Readings still in flight after a scale step belong to the old size.
    if (this._sinceChange < this.settle) { this._sinceChange++; return false; }
    this._ring[this._at] = gpuMs; this._at = (this._at + 1) % this.size;
    if (this._n < this.size) this._n++;
    this._p90();
    const p90 = this.p90;
    const dt = frameMs > 0 && frameMs < 1000 ? frameMs : this.intervalMs;
    // Down fast: three frames in a row over the spike limit, or a high p90.
    this._over = gpuMs > this.spikeMs ? this._over + 1 : 0;
    const spike = this._over >= 3, high = this._n >= 10 && p90 > this.p90High;
    if (spike || high) {
      if (this._trial > 0) {
        // A failed climb returns to the proven size. Every second failure doubles the hold.
        st.failures++;
        if (++this._failures % 2 === 0) this._hold = Math.min(this.maxHold, this._hold * 2);
        this._set(this._trialFrom, false);
        return this.scale !== old;
      }
      if (this.scale > this.min) this._set(this._fit(spike ? Math.max(p90, gpuMs) : p90), false);
      return this.scale !== old;
    }
    if (this._trial > 0) {
      this._trial -= dt;
      // The climb held for the whole trial: the backoff of earlier failed climbs halves.
      if (this._trial <= 0) { this._failures = 0; this._hold = Math.max(1, this._hold / 2); }
    }
    // Up slow: a calm p90 for the hold time steps up once.
    if (this._n >= this.size && p90 < this.p90Low && this.scale < this.max) {
      this._good += dt;
      if (this._good >= this.holdMs * this._hold) this._set(this.scale + this.step, true);
    } else this._good = 0;
    return this.scale !== old;
  }

  /** Legacy per-frame call: poll the standalone clock and refresh the budget. */
  update() {
    if (this.clock === 'timer') this._readQueries();
    const gpu = this._latest;
    if (gpu > 0) this.sample(gpu, 0, this.budget.cpuMs);
  }
  /** True when the remaining budget can absorb costMs more GPU work. */
  canAfford(costMs) {
    return this.budget.gpuMs + Math.max(0, costMs) <= this.targetMs - this.headroom;
  }
  /** Forget samples and the hold state, keep the scale. */
  reset(scale = this.scale) {
    const next = bounded(scale, this.min, this.max);
    // A new size makes the readings in flight stale, so they settle first.
    this._sinceChange = next === this.scale ? this.settle : 0; this._starved = 0;
    this.scale = next;
    this._n = this._at = 0; this._over = 0; this._good = 0; this._hold = 1; this._failures = 0;
    this._trial = 0; this._lastScale = 0; this._lastP90 = 0; this._fixed = -1; this._cut = 0; this.p90 = 0;
    return this;
  }
  dispose() {
    const gl = this.gl;
    if (gl) {
      if (this._qActive) { gl.endQuery(this._ext.TIME_ELAPSED_EXT); this._qActive = false; }
      for (const q of this._queries) if (q) gl.deleteQuery(q);
      if (this._fence) gl.deleteSync(this._fence);
    }
    this._queries.length = 0; this._fence = null; this._polling = false;
    if (this._ownTick) this._tick?.close();
    this._tick = null; this.clock = 'none';
  }
}

export function createPacing30(renderer, options) {
  return new Pacing30(renderer, options);
}
