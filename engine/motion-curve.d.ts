import type {Lane,LanePose} from './traffic.js';
export interface MotionCurveOptions {
  /** Requested maximum distance between control points, in world units. */
  spacing?: number;
  /** Forward tangent at each join. Defaults to the first and last segment. */
  start?: readonly [number, number, number];
  end?: readonly [number, number, number];
}
export class MotionCurve {
  constructor(lane: Pick<Lane,'sample'|'length'>, options?: MotionCurveOptions);
  readonly length: number;
  readonly step: number;
  readonly count: number;
  readonly points: Float64Array;
  /** Distance on the original lane. Beyond each end, follow the endpoint tangent. */
  sample(distance: number, out?: Partial<LanePose>): LanePose;
}
