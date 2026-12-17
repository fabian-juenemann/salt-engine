export interface FrameAuditOptions {
  /** Minimum frame rate to evaluate. Default 30. */
  minFps?: number;
  /** Extra milliseconds for the second count of slow frames. Default 2/3 ms. */
  tolerance?: number;
}
export interface FrameAuditReport {
  samples: number;
  duration: number;
  fps: number | null;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
  budget: number;
  tolerance: number;
  overBudget: number;
  overTolerance: number;
  /** Fewest completions in any full second, null for a shorter trace. */
  minFps1s: number | null;
  /** Start in milliseconds relative to the first retained interval. */
  worstStart: number | null;
  /** Longest consecutive run exceeding budget plus tolerance. */
  longestRun: number;
}
/** One long frame and the likely reasons for it. */
export interface FrameSpike {
  /** Length of the frame in milliseconds. */
  ms: number;
  /** stage.frame and stage.time of the frame that took long. */
  frame: number;
  time: number;
  cpu: number;
  gpu: number;
  /** For example '+3 programs', '+1 texture', 'frame script 45 ms', 'graphics 38 ms', 'outside the frame 60 ms'. */
  causes: string[];
}
export interface SpikeLogOptions {
  /** Number of worst frames to keep. Default 8. */
  keep?: number;
  /** A spike is longer than factor times the expected frame. Default 1.6. */
  factor?: number;
  /** It must also be this many milliseconds longer. Default 8. */
  margin?: number;
}
/** Names the causes of single long frames. A Stage has one as stage.spikes. */
export class SpikeLog {
  constructor(options?: SpikeLogOptions);
  readonly count: number;
  readonly worst: readonly FrameSpike[];
  reset(): this;
  /** Forget the open frame after a pause. */
  cut(): this;
  /** True when the interval was a spike. */
  interval(ms: number, expected?: number, gpu?: number): boolean;
  /** Call after a frame was submitted. info is renderer.info. */
  work(frame: number, time: number, cpuMs: number, info?: { programs?: unknown[] | null; memory?: { textures: number; geometries: number } } | null): void;
  read(): FrameSpike[];
}
export function frameAudit(intervals: Iterable<number> | ArrayLike<number>, options?: FrameAuditOptions): FrameAuditReport;
export class FrameAudit {
  constructor(capacity?: number);
  readonly total: number;
  readonly samples: number;
  readonly data: Float64Array;
  readonly last: number | null;
  reset(): this;
  add(ms: number): this;
  tick(timestamp: number): this;
  intervals(): Float64Array;
  report(options?: FrameAuditOptions): FrameAuditReport & {discarded: number};
}
