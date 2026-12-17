import { passTarget } from './context.js';
import { createPacing30 } from './pacing30.js';
import { holdStrictUnits } from './material-hooks.js';

// Four render modes for a Stage. A mode decides in which order the engine gives
// something up when the graphics processor runs out of time:
//
//   performance  60 frames. Resolution gives way first, then effects.
//   cinema       60 frames, or a steady 30. Then rays, AO and mirrors give way.
//                Resolution comes last and never drops below 0.85.
//   cinema30     Always a steady 30 frames, with 33.3 ms for a sharp picture.
//                Displays without a multiple of 30 Hz use the next steady rate above it.
//   eco          Only on request. No post-processing pass at all, 30 frames.
//
// photoreal30 (Salt 2.0 frame core, PHOTOREAL_MODES) is a fifth mode kept apart
// from the four above:
//   photoreal30  A steady 30 frames from a whole number of refreshes,
//                ceil(hz / 30.5): 30.0 fps at 60 and 120 Hz, 28.8 at 144 Hz.
//                Internal scale 0.67 to 0.85 (0.83 nominal), moved by a GPU-p90
//                governor inside targets allocated once (subrect, no
//                reallocation), a depth prepass with EQUAL shading, and a cap of
//                14 fragment texture units per material.
//
// Without a mode the Stage keeps the behaviour of 1.3.2.

const preset = values => Object.freeze({
  fps: 60, steady: false, minScale: 1, lastScale: 1, maxScale: 1, dense: false,
  post: true, effectsFirst: true, mirrorRate: 1, mirrorResolution: 1, ...values
});

export const RENDER_MODES = /* @__PURE__ */ Object.freeze({
  performance: /* @__PURE__ */ preset({ minScale: 0.62, lastScale: 0.62, effectsFirst: false }),
  cinema: /* @__PURE__ */ preset({ steady: true, lastScale: 0.85, dense: true }),
  cinema30: /* @__PURE__ */ preset({ fps: 30, minScale: 0.75, lastScale: 0.75, dense: true }),
  eco: /* @__PURE__ */ preset({
    fps: 30, minScale: 0.5, lastScale: 0.5, maxScale: 0.8, post: false, effectsFirst: false,
    mirrorRate: 0.5, mirrorResolution: 0.75
  })
});

/** Modes of the Salt 2.0 frame core. Separate from RENDER_MODES, whose four names stay as they are. */
export const PHOTOREAL_MODES = /* @__PURE__ */ Object.freeze({
  photoreal30: /* @__PURE__ */ preset({
    fps: 30, minScale: 0.67, lastScale: 0.67, maxScale: 0.85, nominal: 0.83, effectsFirst: false,
    photoreal: true, divisor: true, subrect: true, prepass: true, strictUnits: true, maxPixels: 1.5e6
  })
});

/** The plan of a mode name: a RENDER_MODES or PHOTOREAL_MODES entry, null for 'default', undefined when unknown. */
export function modePlan(name) {
  if (name === 'default') return null;
  if (Object.hasOwn(RENDER_MODES, name)) return RENDER_MODES[name];
  if (Object.hasOwn(PHOTOREAL_MODES, name)) return PHOTOREAL_MODES[name];
  return undefined;
}

/** Effects a mode may fade out, in this order. */
export const EFFECT_ORDER = /* @__PURE__ */ Object.freeze(['rays', 'ao', 'mirrors']);

const WINDOW = 375;        // Milliseconds of frames per decision.
const OVER = 0.93;         // Share of the frame time that counts as full.
const ROOM = 0.8;          // Share that must remain free before an effect returns.
const FADE = 0.5;          // Seconds for an effect to fade.
const SETTLE = 750;        // Queued frames and the fade pass before the next decision.
const TRIAL = 0.8;         // Share of the 30-frame time under which cinema tries 60 again.
const HOLD = 6000;         // Milliseconds a return to 60 must hold to count as passed.
const PAUSE_MAX = 128000;  // Longest pause between two trials.
const LOG = 32;            // Budget steps kept for reports.

/** Sharpening for an enlarged image. Zero at full resolution. */
export function upscaleSharpness(ratio) {
  if (!(ratio > 0) || ratio >= 0.995) return 0;
  return Math.min(0.55, 0.16 + 1.6 * (1 - ratio));
}

export class RenderModes {
  constructor(stage, { mode = null, density = () => globalThis.devicePixelRatio } = {}) {
    if (!stage?.budget || !stage.pacer) throw TypeError('RenderModes expects a Stage');
    this.stage = stage;
    this.effects = new Map();
    /** Resolves when shaders for the chosen mode are ready. */
    this.ready = Promise.resolve();
    this._density = density;
    this._name = 'default';
    this._plan = null;
    this._base = null;
    this._epoch = 0;
    this._post = true;
    this._pass = null;
    this._seen = this._query = -1;
    this._requested = 'default';
    this._reason = null;
    this._log = [];
    this._failures = 0;
    this._trialActive = false;
    this._probed = false;
    this._photo = null;
    this._ladder = [];
    this._window();
    stage.modes = this;
    this._off = stage.use?.((s, dt) => this.update(s, dt));
    if (mode !== null && mode !== undefined) this.set(mode);
  }

  get name() { return this._name; }
  /** The name of the last set() call. */
  get requested() { return this._requested; }
  /** Why the mode runs at fps now, null at its planned rate. */
  get reason() { return this._reason; }
  /** Recent budget steps, oldest first. */
  get downshifts() { return this._log; }
  /** The pass the modes manage: stage.pass with post-processing, the parked one in eco mode. */
  get lens() { return this._post ? this.stage.pass ?? null : this._pass ?? null; }
  get trial() {
    return { active: this._trialActive, failures: this._failures, cooldownMs: this._plan ? this._probe : 0 };
  }
  /** Frames per second the mode aims for now. Cinema moves between 60 and 30. */
  get fps() { return this._plan ? this._fps : this.stage.pacer.fps; }
  /** Names of effects that are faded out at the moment. */
  get dropped() { return [...this.effects].filter(([, e]) => e.dropped).map(([name]) => name); }

  set(name) {
    const plan = modePlan(name);
    if (plan === undefined) {
      const names = [...Object.keys(RENDER_MODES), ...Object.keys(PHOTOREAL_MODES)];
      throw RangeError(`Unknown render mode "${name}". Use ${names.join(', ')} or default`);
    }
    this._requested = name;
    if (name === this._name) return this;
    this._rangeBase = null;
    const { stage } = this, { budget, pacer } = stage, before = this.fps;
    if (!this._plan) this._base = {
      fps: pacer.fps, locked: pacer.locked, ms: budget.ms, min: budget.min, max: budget.max,
      scale: budget.scale, adaptive: stage.adaptive, scaling: stage.scaling
    };
    this._name = name;
    this._plan = plan;
    this._open = false;
    this._wait = this._firstWait = 4000;
    this._probe = 8000;
    this._raised = -Infinity;
    this._clock = this._calm = this._strikes = 0;
    this._stack = [];
    this._measure = null;
    for (const effect of this.effects.values()) {
      effect.dropped = false;
      effect.cost = 0;
      effect.returned = -Infinity;
      effect.mode?.(plan ?? RENDER_MODES.performance);
    }
    // Leaving photoreal30 gives the subrect, prepass, governor and unit cap back first.
    if (!plan?.photoreal) this._photoreal(null);
    if (plan) {
      stage.scaling = plan.post ? 'internal' : 'canvas';
      this._cadence(plan.fps);
      this._limits();
      stage.quality(plan.photoreal ? plan.nominal : budget.max, true);
      if (plan.photoreal) this._photoreal(plan);
    } else {
      const base = this._base;
      stage.scaling = base.scaling;
      pacer.fps = base.fps;
      pacer.locked = base.locked;
      pacer.divisor = false;
      budget.ms = base.ms;
      budget.min = base.min;
      budget.max = base.max;
      stage.quality(base.scale, base.adaptive);
    }
    this._settle = stage.frame > 0 ? SETTLE : 2 * SETTLE;
    this._reason = null;
    this._failures = 0;
    this._trialActive = false;
    this._window();
    this._switchPost(plan ? plan.post : true);
    const after = this.fps;
    this._event('mode', after > 0 && (before === 0 || after < before) ? 'down' : 'up', before, after, null, 'request');
    return this;
  }

  /** Same as stage.onBudget(): called on every step down or recovery and on set(). */
  onBudget(listener) {
    if (typeof this.stage.onBudget === 'function') return this.stage.onBudget(listener);
    if (typeof listener !== 'function') throw TypeError('onBudget expects a function');
    (this._listeners ??= new Set()).add(listener);
    return () => this._listeners.delete(listener);
  }

  _event(kind, direction, from, to, effect, reason) {
    const { stage } = this, pace = stage.pacer.interval;
    const event = {
      time: stage.time ?? 0, kind, direction, from, to, effect, reason, mode: this._name, requestedMode: this._requested,
      modeFps: this.fps, targetFps: pace > 0 ? Math.round(1e4 / pace) / 10 : 0, scale: stage.budget.scale, effects: this.dropped
    };
    this._log.push(event);
    if (this._log.length > LOG) this._log.shift();
    if (typeof stage._emitBudget === 'function') stage._emitBudget(event);
    else if (this._listeners) for (const listener of this._listeners) listener(event);
    return event;
  }

  /**
   * Register something a mode may fade out. set(amount) receives 1 for full and
   * 0 for off. mode(plan) is optional and runs when the mode changes.
   */
  effect(name, set, { mode = null } = {}) {
    if (typeof set !== 'function') throw TypeError('An effect needs a set(amount) function');
    if (this.effects.has(name)) throw Error(`Effect "${name}" is already registered`);
    const entry = { set, mode, amount: 1, dropped: false, cost: 0, before: 0, returned: -Infinity };
    this.effects.set(name, entry);
    if (this._plan) mode?.(this._plan);
    return () => {
      if (this.effects.get(name) !== entry) return false;
      if (entry.amount !== 1) set(1);
      return this.effects.delete(name);
    };
  }

  // Post-processing on or off changes the shader variants of every material.
  // Compile them first on a running stage, then switch without a stall. now: switch at once.
  _switchPost(post, now = false) {
    const epoch = ++this._epoch, { stage } = this;
    if (post === this._post) return;
    const apply = () => {
      if (epoch !== this._epoch || stage.disposed) return;
      this._post = post;
      const lens = post ? this._pass : stage.pass;
      if (post) {
        stage.pass ??= lens;
        if (this._exposure !== undefined) stage.renderer.toneMappingExposure = this._exposure;
        lens?.cut?.();
        // A lens that comes back from eco takes the photoreal30 parts it missed.
        if (this._photo) this._photoAttach(this._plan);
      } else {
        this._pass = lens;
        this._exposure = stage.renderer.toneMappingExposure;
        stage.pass = null;
      }
      stage.resize(stage.width, stage.height);
      stage.request?.();
    };
    const target = post ? passTarget({ pass: this._pass }) ?? null : null;
    if (!now && stage.frame > 0 && stage.warmup) this.ready = this._warmPost(post, target).then(apply, apply);
    else apply();
  }

  // The programs the switch needs. A lens that returns into photoreal30 also needs its prepass hooks
  // and variants and its subrect (SALT_VIEW) passes, so those link here and not on the first frame.
  async _warmPost(post, target) {
    const { stage } = this, state = this._photo, lens = this._pass;
    const pre = post && state ? lens?.prepass ?? null : null;
    if (!pre) return stage.warmup(target);
    if (stage.scene) pre.materials(stage.scene);
    if (!lens.subrect && typeof lens.setSubrect === 'function') {
      try { lens.setSubrect(true); state.presubrect = lens; } catch { /* apply() records the reason */ }
    }
    const jobs = [stage.warmup(target)];
    if (stage.scene) jobs.push(pre.compile(stage.scene, stage.camera, target, null, { main: false }));
    if (typeof lens.warmup === 'function') jobs.push(lens.warmup(stage, { prepass: false }));
    return Promise.all(jobs);
  }

  _cadence(fps) {
    const { pacer, budget } = this.stage;
    this._fps = fps;
    pacer.fps = fps;
    pacer.locked = true;
    pacer.divisor = !!this._plan?.divisor;
    budget.ms = this._goal();
    budget.clear(true);
  }

  /**
   * Narrow or widen the scale range of the current mode: { min, max, nominal = max }, all in
   * [0.25, 1]. The budget, the photoreal30 governor and the subrect follow at once; null gives the
   * plan's own range back. set() of another mode drops it.
   */
  setScaleRange(range = null) {
    const current = this._plan;
    if (!current) throw Error('setScaleRange needs a render mode');
    const base = this._rangeBase ?? current;
    let plan = base;
    if (range !== null) {
      if (!range || typeof range !== 'object' || Array.isArray(range)) throw TypeError('setScaleRange expects { min, max } or null');
      const { min, max } = range, nominal = range.nominal ?? max;
      if (![min, max, nominal].every(Number.isFinite) || !(min >= 0.25 && min <= max && max <= 1)) {
        throw RangeError('Bad scale range: 0.25 <= min <= max <= 1');
      }
      plan = Object.freeze({
        ...base, minScale: min, lastScale: Math.min(base.lastScale, min), maxScale: max,
        nominal: Math.min(max, Math.max(min, nominal))
      });
    }
    this._rangeBase = range === null ? null : base;
    this._plan = plan;
    const { stage } = this, state = this._photo;
    this._limits();
    if (state) {
      const g = state.governor;
      g.min = plan.minScale; g.max = plan.maxScale; g.nominal = plan.nominal;
      if (state.subrect) {
        stage.setSubrect({ min: plan.minScale, max: plan.maxScale, maxPixels: plan.maxPixels, scale: stage.budget.scale });
      }
      g.reset(stage.budget.scale);
    }
    return this;
  }

  /** The scale range in use: { min, max, nominal }, null without a mode. */
  get scaleRange() {
    const plan = this._plan;
    return plan ? { min: plan.minScale, max: plan.maxScale, nominal: plan.nominal ?? plan.maxScale } : null;
  }

  // Fast displays use a whole number of refreshes, so the real interval can differ a little.
  _goal() { return this.stage.pacer.interval || 1000 / this._fps; }

  // Rendering may follow the physical pixels of the display in the cinema
  // modes, but never beyond the pixel limit of the Stage.
  _limits() {
    const { stage, _plan: plan } = this, { budget } = stage;
    const area = stage.width * stage.height;
    const wanted = plan.dense ? Number(this._density()) || 1 : 1;
    const room = area > 0 ? Math.sqrt(stage.maxPixels / area) : 1;
    const max = plan.maxScale * Math.max(1, Math.min(2, wanted, room));
    const min = Math.min(max, this._open ? plan.lastScale : plan.minScale);
    this._area = area;
    this._wanted = wanted;
    if (budget.max === max && budget.min === min) return false;
    budget.max = max;
    budget.min = min;
    const before = budget.scale;
    budget.scale = Math.min(max, Math.max(min, before));
    budget.clear(true);
    return budget.scale !== before;
  }

  // photoreal30 owns the subrect view, the prepass, the GPU-p90 governor and the strict unit cap.
  // plan null gives all of them back. Parts the lens cannot take are listed in report().photoreal.
  _photoreal(plan) {
    const { stage } = this, state = this._photo;
    if (!plan) {
      if (!state) return;
      this._photo = null;
      if (stage.governor === state.governor) stage.governor = null;
      state.governor.dispose();
      if (state.subrect) stage.setSubrect(null);
      // A subrect switched on for a return from eco that never happened.
      else if (state.presubrect?.subrect === true) state.presubrect.setSubrect(false);
      if (state.prepass) state.lens?.setPrepass(false);
      this._ladderReset();
      state.strict();
      return;
    }
    if (state) return;
    const pacer = stage.pacer, timed = !!stage.timer?.ext;
    // The panel rate, not the raw rAF reading: a slow draw must not move the governor's refresh.
    const hz = 1000 / pacer.period;
    const governor = createPacing30(stage.renderer, {
      min: plan.minScale, max: plan.maxScale, nominal: plan.nominal, hz, clock: timed ? 'stage' : 'fence', stage: timed
    });
    governor.reset(stage.budget.scale);
    // Counted hold: a second Stage that leaves photoreal30 never lifts this Stage's 14-unit cap.
    this._photo = {
      lens: null, governor, subrect: false, presubrect: null, prepass: false, strict: holdStrictUnits(), reasons: [],
      climb: { frames: 0, high: 0, low: 0 }
    };
    stage.governor = governor;
    this._photoAttach(plan);
  }

  _photoAttach(plan) {
    const { stage } = this, state = this._photo, lens = stage.pass ?? this._pass ?? null;
    if (!state || !plan) return;
    state.reasons.length = 0;
    if (lens && state.lens && lens !== state.lens) {
      if (state.subrect) { stage.setSubrect(null); state.subrect = false; }
      if (state.prepass) { state.lens.setPrepass(false); state.prepass = false; }
    }
    state.lens = lens;
    if (!state.prepass) {
      if (typeof lens?.setPrepass === 'function') {
        try { lens.setPrepass(true); state.prepass = true; } catch (error) { state.reasons.push(`prepass: ${error.message}`); }
      } else state.reasons.push('prepass: no LensPass');
    }
    if (!state.subrect) {
      if (typeof lens?.setSubrect === 'function' && stage.pass === lens && typeof stage.setSubrect === 'function') {
        try {
          stage.setSubrect({ min: plan.minScale, max: plan.maxScale, maxPixels: plan.maxPixels, scale: stage.budget.scale });
          state.subrect = true;
        } catch (error) { state.reasons.push(`subrect: ${error.message}`); }
      } else if (!(plan.post && this._post === false && lens && lens === this._pass)) {
        state.reasons.push('subrect: no LensPass on the Stage');
      }
      // else: the parked lens returns with the pending post switch, whose apply() attaches the subrect.
    }
    // Without subrect every governor step resizes the targets; without prepass there is no EQUAL
    // pass. Say so once instead of only in report().photoreal.reasons.
    if (state.reasons.length && !state.warned) {
      state.warned = true;
      console.warn(`Salt photoreal30 runs without parts of its frame core: ${state.reasons.join('; ')}`);
    }
  }

  /**
   * A rung of the photoreal30 degradation ladder below the resolution governor. steps runs from
   * best to cheapest; set(step) receives one of them. When the governor sits at its minimum scale
   * and the GPU p90 stays over its high mark for two windows, the first slot that is not at its
   * last step steps down. A calm p90 (under the low mark) for three windows steps the last
   * lowered slot back up. Leaving photoreal30 and dispose() put every slot back on steps[0].
   * Slots work in registration order. Returns a handle whose remove() restores steps[0].
   */
  ladderSlot(name, options = {}) {
    if (typeof name !== 'string' || !name) throw new TypeError('RenderModes.ladderSlot: name must be a non-empty string');
    if (options === null || typeof options !== 'object') throw new TypeError('RenderModes.ladderSlot: options must be an object');
    for (const key of Object.keys(options)) {
      if (key !== 'steps' && key !== 'set') throw new TypeError(`RenderModes.ladderSlot: unknown option "${key}"`);
    }
    const { steps, set } = options;
    if (!Array.isArray(steps) || steps.length < 2) throw new TypeError('RenderModes.ladderSlot: steps needs at least two entries');
    if (typeof set !== 'function') throw new TypeError('RenderModes.ladderSlot: set must be a function');
    if (this._ladder.some(slot => slot.name === name)) throw new Error(`RenderModes.ladderSlot: "${name}" is already registered`);
    const slot = { name, steps: [...steps], set, step: 0 };
    this._ladder.push(slot);
    const ladder = this._ladder;
    return {
      name,
      get step() { return slot.step; },
      get value() { return slot.steps[slot.step]; },
      remove: () => {
        const at = ladder.indexOf(slot);
        if (at < 0) return false;
        ladder.splice(at, 1);
        if (slot.step !== 0) { slot.step = 0; slot.set(slot.steps[0]); }
        return true;
      }
    };
  }

  _ladderStep(slot, step) {
    const from = slot.step, down = step > from, last = slot.steps.length - 1;
    slot.step = step;
    slot.set(slot.steps[step]);
    // An 'effect' event keeps the 1.5 BudgetEvent union: amount 1 is the top step, 0 the bottom.
    this._event('effect', down ? 'down' : 'up', 1 - from / last, 1 - step / last, `ladder:${slot.name}`, down ? 'gpu-budget' : 'headroom');
  }

  _ladderReset() {
    for (const slot of this._ladder) if (slot.step !== 0) { slot.step = 0; slot.set(slot.steps[0]); }
    if (this._photo) this._photo.climb = { frames: 0, high: 0, low: 0 };
  }

  // One photoreal30 frame. The ladder decides once per governor window.
  _climb() {
    const photo = this._photo, ladder = this._ladder;
    if (!photo || !ladder.length) return;
    const g = photo.governor, climb = photo.climb;
    if (++climb.frames < (g.size || 30)) return;
    climb.frames = 0;
    const p90 = g.p90;
    // Only a full window of the current scale and shot: a p90 from before a step or a cut is stale.
    if (!(p90 > 0) || (g._n ?? g.size) < g.size || g.inCut) { climb.high = climb.low = 0; return; }
    if (g.scale <= g.min + 0.005 && p90 > g.p90High) {
      climb.low = 0;
      if (++climb.high < 2) return;
      climb.high = 0;
      const slot = ladder.find(s => s.step < s.steps.length - 1);
      if (slot) this._ladderStep(slot, slot.step + 1);
    } else if (p90 < g.p90Low) {
      climb.high = 0;
      if (++climb.low < 3) return;
      climb.low = 0;
      const slot = ladder.findLast(s => s.step > 0);
      if (slot) this._ladderStep(slot, slot.step - 1);
    } else climb.high = climb.low = 0;
  }

  /** Why photoreal30 runs without subrect or prepass, [] when complete, null outside photoreal30. */
  get photorealReasons() { return this._photo ? [...this._photo.reasons] : null; }

  _window() {
    this._n = this._gpuN = this._late = 0;
    this._time = this._gpu = this._gpuPeak = this._cpu = this._cpuPeak = 0;
  }

  /** Runs once per drawn frame, as a Stage task. */
  update(stage = this.stage, dt = 0) {
    const plan = this._plan;
    for (const effect of this.effects.values()) {
      const goal = effect.dropped ? 0 : 1;
      if (effect.amount === goal) continue;
      const step = dt / FADE;
      effect.amount = goal ? Math.min(1, effect.amount + step) : Math.max(0, effect.amount - step);
      effect.set(effect.amount);
    }
    const lens = stage.pass;
    if (!plan) {
      if (lens && this._sharpened) { lens.autoSharpness = 0; this._sharpened = false; }
      return;
    }
    if (!this._post && this._pass) stage.renderer.toneMappingExposure = this._exposure * (this._pass.exposure ?? 1);
    const density = plan.dense ? Number(this._density()) || 1 : 1;
    if (stage.width * stage.height !== this._area || density !== this._wanted) {
      this._limits();
      stage.resize(stage.width, stage.height, false);
    }
    const goal = this._goal();
    if (Math.abs(goal - stage.budget.ms) > 0.02 * goal) { stage.budget.ms = goal; stage.budget.clear(); }
    if (lens && stage.output && 'autoSharpness' in lens) {
      lens.autoSharpness = stage.scaling === 'internal' ? upscaleSharpness(stage.dimensions.x / stage.output.x) : 0;
      this._sharpened = true;
    }
    const { stats } = stage;
    // Frames of stage.measureUnlocked() run without the frame limit. They are no load.
    if (stage.probing) { this._probed = true; return; }
    if (this._probed) {
      this._probed = false;
      this._window();
      this._seen = stats?.i ?? -1;
      this._query = stats?.j ?? -1;
      this._settle = Math.max(this._settle, 300);
      return;
    }
    // The newest stats are those of the frame before, so the cut state of that frame decides,
    // also when a task announced the cut during that frame's draw.
    const cutBefore = stage.lastFrameCut === true;
    if (!stats || !stats.i || stats.i === this._seen) return;
    this._seen = stats.i;
    const at = (stats.i - 1) % stats.capacity;
    const fresh = stats.j !== this._query ? stats.lastGpu : 0;
    this._query = stats.j;
    // Frames of an announced camera cut are no load either.
    if (!cutBefore) this.sample(stats.frame[at], fresh, stats.cpu[at]);
  }

  /** One frame in milliseconds. Use 0 for a missing graphics time. */
  sample(frame, gpu = 0, cpu = 0) {
    // photoreal30: the pacing30 governor owns the scale and its ladder slots own the effects
    // (AO is never cut). So the legacy load path does not run.
    if (!this._plan) return;
    if (this._plan.photoreal) { if (frame > 0 && frame <= 1000) this._climb(); return; }
    if (!(frame > 0 && frame <= 1000)) { this._window(); this._calm = this._strikes = 0; return; }
    this._clock += frame;
    if (this._settle > 0) { this._settle -= frame; return; }
    this._n++;
    this._time += frame;
    if (frame > 1.3 * this._goal()) this._late++;
    this._cpu += cpu;
    this._cpuPeak = Math.max(this._cpuPeak, cpu);
    if (gpu > 0) { this._gpuN++; this._gpu += gpu; this._gpuPeak = Math.max(this._gpuPeak, gpu); }
    if (this._time < WINDOW || this._n < 6) return;
    // One spike per window is a hitch, not a load.
    const mean = (sum, peak, n) => n > 2 ? (sum - peak) / (n - 1) : n ? sum / n : 0;
    const g = mean(this._gpu, this._gpuPeak, this._gpuN), c = mean(this._cpu, this._cpuPeak, this._n);
    const late = Math.max(0, this._late - 1) / this._n, time = this._time;
    this._window();
    this._decide(g, c, late, time);
  }

  _decide(gpu, cpu, late, time) {
    const { _plan: plan, stage } = this, { budget } = stage;
    const goal = this._goal(), work = Math.max(gpu, cpu);
    const timed = gpu > 0;
    const over = work > OVER * goal || late > 0.2 && (!timed || work > 0.7 * goal);
    if (this._measure) {
      this._measure.cost = Math.max(0, this._measure.before - work);
      this._measure = null;
    }
    // A return to 60 that held long enough has passed.
    if (this._trialActive && this._clock - this._raised >= HOLD) { this._trialActive = false; this._failures = 0; }
    if (over) {
      this._calm = 0;
      // Fewer pixels or effects cannot help a frame that waits for script work.
      const script = timed ? gpu < cpu : cpu > OVER * goal;
      // The resolution budget reacts within a few frames. Give it time to finish.
      const scaling = stage.adaptive && budget.scale > budget.min + 0.005;
      if (++this._strikes < (scaling && !script ? 8 : 2)) return;
      this._strikes = 0;
      const reason = work > OVER * goal ? (timed && gpu >= cpu ? 'gpu-budget' : 'cpu-budget') : 'late-frames';
      if (plan.steady && this._fps === plan.fps) {
        // A failed return to 60 waits twice as long before the next one.
        const failed = this._clock - this._raised < HOLD;
        if (failed) {
          this._wait = Math.min(64000, this._wait * 2);
          this._probe = Math.min(PAUSE_MAX, this._probe * 2);
          this._failures++;
        }
        const from = this._fps;
        this._cadence(30);
        this._settle = SETTLE;
        this._trialActive = false;
        this._reason = failed ? 'trial-failed' : reason;
        this._event('fps', 'down', from, 30, null, this._reason);
        return;
      }
      if (script || this._drop(work, reason)) return;
      if (!this._open && plan.lastScale < plan.minScale) {
        this._open = true;
        this._limits();
        this._settle = SETTLE;
        this._event('resolution', 'down', plan.minScale, plan.lastScale, null, reason);
      }
      return;
    }
    this._strikes = 0;
    this._calm += time;
    this._recover(work, goal, timed);
  }

  _drop(work, reason = 'gpu-budget') {
    for (const name of EFFECT_ORDER) if (this._fade(name, work, reason)) return true;
    for (const name of this.effects.keys()) if (!EFFECT_ORDER.includes(name) && this._fade(name, work, reason)) return true;
    return false;
  }

  _fade(name, work, reason = 'gpu-budget') {
    const effect = this.effects.get(name);
    if (!effect || effect.dropped) return false;
    if (this._clock - effect.returned < 6000) this._wait = Math.min(64000, this._wait * 2);
    effect.dropped = true;
    effect.before = work;
    effect.cost = 0;
    this._measure = effect;
    this._stack.push(name);
    this._settle = SETTLE;
    this._event('effect', 'down', 1, 0, name, reason);
    return true;
  }

  // The reverse order: resolution, effects, then 60 frames.
  _recover(work, goal, timed) {
    const { _plan: plan, stage } = this, { budget } = stage;
    if (this._open) {
      if (budget.scale < Math.min(budget.max, plan.minScale) - 0.005 || this._calm < 3000) return;
      this._open = false;
      this._limits();
      this._calm = 0;
      this._event('resolution', 'up', plan.lastScale, plan.minScale, null, 'calm');
      return;
    }
    const stack = this._stack;
    let name;
    while (stack.length && !this.effects.get(name = stack.at(-1))?.dropped) stack.pop();
    if (stack.length) {
      const effect = this.effects.get(name);
      const ready = !stage.adaptive || plan.effectsFirst || budget.scale >= Math.min(budget.max, budget.min + 0.12);
      if (!ready || timed && work + 1.15 * effect.cost > ROOM * goal) { this._calm = 0; return; }
      if (this._calm < this._wait) return;
      stack.pop();
      effect.dropped = false;
      effect.returned = this._clock;
      this._calm = 0;
      this._settle = SETTLE;
      this._event('effect', 'up', 0, 1, name, 'headroom');
      return;
    }
    if (!plan.steady || this._fps === plan.fps) {
      if (this._calm > 30000) { this._wait = this._firstWait; this._probe = 8000; }
      return;
    }
    // At 30 frames the processors clock down, so their times look longer than they
    // would be at 60, and a time above 16.7 ms does not prove that 60 fails. A clear
    // margin returns after the usual wait. A time comfortably inside the 30-frame
    // budget earns a short trial at 60 after a pause that doubles with each failure.
    const fast = 1000 / plan.fps;
    if (timed && work > TRIAL * goal) { this._calm = 0; return; }
    const clear = timed && work < 0.69 * fast;
    if (this._calm < (clear ? this._wait : this._probe)) return;
    const from = this._fps;
    this._cadence(plan.fps);
    this._raised = this._clock;
    this._calm = 0;
    this._settle = 300;
    this._trialActive = !clear;
    this._reason = null;
    this._event('fps', 'up', from, plan.fps, null, clear ? 'headroom' : 'trial');
  }

  report() {
    const { stage } = this, photo = this._photo;
    const report = {
      mode: this._name, requestedMode: this._requested, fps: this.fps, reason: this._reason, trial: this.trial,
      scale: stage.budget.scale, minScale: stage.budget.min, maxScale: stage.budget.max, dropped: this.dropped
    };
    if (photo) {
      const g = photo.governor;
      report.photoreal = {
        subrect: photo.subrect, prepass: photo.prepass, reasons: [...photo.reasons],
        governor: { scale: g.scale, p90: g.p90, clock: g.clock, hz: g.hz, divisor: g.divisor, fps: g.fps },
        ladder: this._ladder.map(slot => ({ name: slot.name, step: slot.step, value: slot.steps[slot.step] }))
      };
    }
    return report;
  }

  dispose() {
    const { stage } = this;
    this._off?.();
    this._off = null;
    if (stage.disposed) {
      this._epoch++;
      if (this._photo) {
        this._ladderReset();
        this._photo.governor.dispose();
        if (stage.governor === this._photo.governor) stage.governor = null;
        this._photo.strict();
        this._photo = null;
      }
      // A lens parked by eco mode is on no Stage. Stage.dispose() released only what it owns.
      const parked = this._post ? null : this._pass;
      if (parked && parked !== stage.pass && !stage.handles?.has(parked) && !parked.disposed) parked.dispose?.();
      this._pass = null;
    } else {
      // A stage that lives on gets its own settings back, the lens included: no deferred switch
      // may outlive the modes.
      this.set('default');
      if (this._post === false) this._switchPost(true, true);
      for (const effect of this.effects.values()) if (effect.amount !== 1) effect.set(effect.amount = 1);
      for (const lens of [this._pass, stage.pass]) if (this._sharpened && lens) lens.autoSharpness = 0;
      this._sharpened = false;
    }
    this._plan = null;
    this._ladderReset();
    this._ladder.length = 0;
    if (stage.modes === this) stage.modes = null;
    this.effects.clear();
  }
}
