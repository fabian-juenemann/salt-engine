import type { WebGLRenderer } from 'three';

export interface FrameBudget {
  readonly targetMs: number;
  readonly gpuMs: number;
  readonly cpuMs: number;
  readonly utilisation: number;
}

/**
 * Where GPU frame times come from. 'stage' means Stage.draw feeds the Stage timer totals;
 * after 90 frames without a reading (a disjoint or lost timer) it switches to 'fence'.
 */
export type Pacing30Clock = 'stage' | 'timer' | 'fence' | 'none';

/**
 * Poll driver of the fence clock. post() runs the first poll soon after submit (the default
 * uses a MessageChannel task); later() runs each further poll after a short delay (the
 * default uses a 1 ms timer, which browsers clamp to 4 ms after a few nested calls). Without
 * later() every poll goes through post(). A reading is the middle between the last open
 * and the first signalled poll.
 */
export interface Pacing30Tick {
  post(run: () => void): void;
  later?(run: () => void): void;
  close(): void;
}

export interface Pacing30Options {
  /** Target frame time in ms. Default 33.3 (30 fps). */
  target?: number;
  /** Milliseconds reserved for OS/compositor overhead. Default 2. */
  headroom?: number;
  /** Lowest internal axis scale. Default 0.67. */
  min?: number;
  /** Highest internal axis scale. Default 0.85. */
  max?: number;
  /** Starting axis scale. Default 0.83. */
  nominal?: number;
  /** Display rate in hertz for the divisor. Default 60. */
  hz?: number;
  /** 'auto' picks 'stage' with a stage, else the timer query, else the fence clock. */
  clock?: Pacing30Clock | 'auto';
  /** The Stage feeds GPU totals (true or the Stage). The governor then opens no timer query of its own. */
  stage?: boolean | object | null;
  /** GPU samples in the percentile window. Default 30. */
  window?: number;
  /** Three consecutive frames over this GPU time cut at once. Default 28. */
  spikeMs?: number;
  /** A p90 over this value cuts. Default 26. */
  p90High?: number;
  /** A p90 under this value for holdMs steps up. Default 21. */
  p90Low?: number;
  /** Calm time before one step up, in ms. Default 4000. */
  holdMs?: number;
  /** Axis scale added per step up. Default 0.03. */
  step?: number;
  /** Safety margin of the predicted fit. Default 0.1. */
  margin?: number;
  /**
   * A presented interval over this counts as a drop. Default: 34 while frames are 30 fps or
   * faster, else the interval plus half a refresh, at most 4 ms (38.2 at 144 Hz). It follows setRefresh().
   */
  dropMs?: number;
  /** Frames an announced cut lasts by default. Default 8. */
  cutFrames?: number;
  /** A step up that fails within this time is rolled back. Default 2000. */
  trialMs?: number;
  /** Largest hold multiplier after failed climbs. Default 24. */
  maxHold?: number;
  /** GPU readings skipped after a scale step, since results in flight belong to the old size. Default 4. */
  settle?: number;
  /** Custom fence poll driver, for tests or hosts with their own task loop. */
  tick?: Pacing30Tick;
}

export interface Pacing30Stats {
  frames: number;
  /** Intervals over dropMs outside announced cuts. */
  drops: number;
  /** Intervals over dropMs inside announced cuts. */
  cutDrops: number;
  cuts: number;
  steps: number;
  downs: number;
  ups: number;
  failures: number;
  /** Longest interval outside cuts, ms. */
  worstMs: number;
}

export interface Pacing30 {
  readonly budget: FrameBudget;
  /** Sample the latest frame timings and update the budget. Call once per frame. */
  update(): void;
  /** True when the remaining budget can absorb an additional costMs of GPU work. */
  canAfford(costMs: number): boolean;
  dispose(): void;
  /** Current internal axis scale inside [min, max]. */
  readonly scale: number;
  readonly min: number;
  readonly max: number;
  readonly nominal: number;
  readonly hz: number;
  /** Refreshes per frame: ceil(hz / 30.5); a step up needs 1.5 Hz past a boundary, a step down 0.4 Hz. */
  readonly divisor: number;
  /** Frames an announced cut lasts by default. */
  readonly cutFrames: number;
  /** A presented interval over this counts as a drop. */
  readonly dropMs: number;
  /** GPU readings skipped after a scale step. */
  readonly settle: number;
  readonly fps: number;
  readonly intervalMs: number;
  readonly clock: Pacing30Clock;
  /** 90th percentile of the GPU window, ms. */
  readonly p90: number;
  readonly inCut: boolean;
  readonly stats: Readonly<Pacing30Stats>;
  setRefresh(hz: number): this;
  /** A planned cut: the next frames neither move the scale nor count as drops. Forgets the cost model and the climb backoff. */
  announceCut(frames?: number): this;
  /** A drawn frame without a reading: counts down an announced cut (Stage.draw calls it). */
  skip(): this;
  /** Feed one frame. Returns the axis scale for the next frame. */
  sample(gpuMs?: number, frameMs?: number, cpuMs?: number): number;
  /** Readings of the current frame for feed(): [gpuMs, frameMs, cpuMs]. */
  readonly input: Float64Array;
  /** Allocation-free sample() for frame loops: reads input, returns true when scale changed. */
  feed(): boolean;
  /** Standalone clock: call before the frame's GPU work. No-op for 'stage'. */
  beginFrame(): void;
  /** Standalone clock: call after the frame's GPU work. No-op for 'stage'. */
  endFrame(): void;
  /** Poll the standalone clock now. Never starts a second fence poll chain. */
  poll(): void;
  /** Forget samples and hold state. */
  reset(scale?: number): this;
}

export const PACING30_DEFAULTS: Readonly<Required<Omit<Pacing30Options, 'hz' | 'clock' | 'stage' | 'tick'>>>;
/**
 * Refreshes per frame: ceil(hz / 30.5), at least 1. With the current divisor a step up needs
 * the rate 1.5 Hz past the boundary (61.2 Hz keeps 2 of a 60 Hz display), a step down 0.4 Hz
 * below it (60 Hz leaves 3, 30 Hz leaves 2).
 */
export function divisorFor(hz: number, current?: number): number;
export function paceFor(hz: number): { hz: number; divisor: number; fps: number; intervalMs: number };
export const Pacing30: { new (renderer: WebGLRenderer | null, options?: Pacing30Options): Pacing30 };
export function createPacing30(renderer: WebGLRenderer | null, options?: Pacing30Options): Pacing30;
