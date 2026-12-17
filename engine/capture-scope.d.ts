/** suspend runs when the outermost capture begins, resume when it ends. */
export interface CaptureGuard {
  suspend(): void;
  resume(): void;
}
/**
 * Register a guard for secondary views (planar mirrors, water, cube probes). Returns a function that
 * removes it (false when it was already removed).
 */
export function registerCaptureGuard(guard: CaptureGuard): () => boolean;
/** Enter a capture. Returns the new depth. */
export function beginCapture(): number;
/** Leave a capture. Unbalanced calls are ignored. Returns the new depth. */
export function endCapture(): number;
/** Number of nested captures running now (0 in the main view). */
export function captureDepth(): number;
/** Registered guards, for audits. */
export function captureGuardCount(): number;
