import type { Walk, WalkId, WalkVertex } from './walk.js';

export type LadderDirection = 'up' | 'down';
export interface LadderOptions {
  /** World-space foot anchors. Both must be free, even with the rails in place. */
  bottom: WalkVertex;
  top: WalkVertex;
  /** WalkWorld blockers to skip only between the two anchors. */
  pass?: readonly WalkId[];
  /** Independent horizontal radius and vertical tolerance, in meters. Default .95. */
  reach?: number;
  /** Average meters per second along each full leg. Default 1.55. */
  speed?: number;
}

export class Ladder {
  constructor(rig: Walk, options: LadderOptions);
  /** Borrowed Walk or Swim. */
  readonly rig: Walk;
  /** Null unless both the approach and the entire route are currently free. */
  readonly available: LadderDirection | null;
  readonly active: boolean;
  readonly direction: LadderDirection | null;
  /** Retracing the path after cancellation or an obstructed destination. */
  readonly returning: boolean;
  /** Holding still until the path clears. */
  readonly blocked: boolean;
  readonly disposed: boolean;
  /** Returns false when unavailable or another ladder owns the same rig. */
  start(): boolean;
  /** Advance seconds. Skip rig.update if true, including the last climb frame. */
  update(dt: number): boolean;
  /** Request a smooth return if the full route is clear. Continue calling update. */
  cancel(): boolean;
  /** Release synchronously at a clear pose if possible. Does not dispose the rig. */
  dispose(): void;
}
