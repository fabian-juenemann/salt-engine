export interface WorldClockOptions {
  time?: number;
  scale?: number;
  /** Earliest reachable time. Reversing stops here. Default 0. */
  min?: number;
  max?: number;
}

/**
 * Time of the simulated world with pause, slow motion and reverse.
 * `stage.time` stays strictly forward. Read `clock.time` and the signed `clock.dt` for world state.
 */
export class WorldClock {
  constructor(options?: WorldClockOptions);
  min: number;
  max: number;
  readonly time: number;
  /** Signed world seconds of the last step. Negative while time runs backwards. */
  readonly dt: number;
  /** Last step without its negative part, for particles and physics that only run forward. */
  readonly forwardDt: number;
  /** Current speed. Assigning changes it at once. */
  scale: number;
  readonly target: number;
  readonly changing: boolean;
  readonly paused: boolean;
  readonly reversed: boolean;
  /** True while the clock rests against min or max. */
  readonly stopped: boolean;
  /** Change speed smoothly over real seconds. Negative values reverse time. */
  to(scale: number, seconds?: number): this;
  pause(seconds?: number): this;
  /** Continue at the speed and direction used before pause(). */
  resume(seconds?: number): this;
  slow(factor?: number, seconds?: number): this;
  reverse(speed?: number, seconds?: number): this;
  forward(speed?: number, seconds?: number): this;
  seek(time: number): this;
  /** Advance by real seconds. A Stage calls this once per frame when `stage.clock` is set. */
  advance(realDt: number): number;
}
