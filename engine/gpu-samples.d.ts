import type { FrameStats } from './runtime.js';

export interface GpuSampleCursor {
  /** Return the oldest unread GPU duration in milliseconds, or zero when none is available.
   * Passing false discards pending readings. Call once per frame for a frame-based controller
   * or read until zero to consume a batch. No CPU timing is substituted.
   */
  read(eligible?: boolean): number;
  /** Discard pending readings for this reader only. */
  reset(): void;
}

/** Start at the current end of the Stage statistics. Each reader is independent.
 * A missing timer produces no readings. A reset or invalidation skips obsolete history.
 */
export function createGpuSampleCursor(stats?: FrameStats | null): GpuSampleCursor;
