import type {Camera} from 'three';
import type {Stage} from './runtime.js';

export interface PreflightOptions {
  /** Fraction of the time budget to leave unused after a necessary downscale. Default 0.2. */
  headroom?: number;
  /** Deadline for asynchronous timer results. Default 1,000 ms. */
  timeoutMs?: number;
  /**
   * Time of the post-processing passes in milliseconds at full size, which the probe cannot measure.
   * Default: an estimate for LensPass from its size and effects, 0 without a pass.
   */
  postMs?: number;
  /** Cancel the measurement. Already submitted GPU work cannot be interrupted. */
  signal?: AbortSignal;
}

export type PreflightStatus = 'scaled' | 'fits' | 'fixed' | 'flat' | 'busy' |
  'unsupported' | 'lost' | 'stale' | 'timeout' | 'disjoint' | 'invalid';

export interface PreflightResult {
  readonly status: PreflightStatus;
  readonly startScale: number;
  /** Stage scale when the probe finished. Only 'scaled' commits a change. */
  readonly scale: number;
  readonly frameMs: number;
  readonly headroom: number;
  /** Fractional area of the smaller test viewport. Zero when no size was selected. */
  readonly area: number;
  /** GPU milliseconds in full, reduced, full order. A good first sample ends the probe. */
  readonly samples: readonly number[];
  /** Estimated scale-independent GPU time when a change was committed. */
  readonly fixedMs?: number;
  /** Time that was reserved for post-processing. */
  readonly postMs?: number;
  readonly elapsedMs: number;
}

/**
 * Probe a prepared scene before the first draw. Works for direct WebGL and for a Stage
 * with LensPass, including createStageRig(). Leaves pacing unchanged.
 */
export function preflight<R,C extends Camera>(
  stage: Stage<R,C>, options?: PreflightOptions
): Promise<PreflightResult>;
