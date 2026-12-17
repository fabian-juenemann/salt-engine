// Secondary views (planar mirrors, water, cube probes) draw the same materials as the main view. State
// that belongs to the main view only must be off while they draw: the visibility buffer (its pixels
// are the main camera's) and the prepass EQUAL depth function. A guard registers suspend and resume;
// every capture wraps its draw in beginCapture() / endCapture(). Nested captures suspend once.

// One record per registered guard. `suspended` is true while this guard has been suspended and not yet
// resumed, so every guard gets exactly one resume per suspend, whenever it registered or left.
const entries = [];
// Reused snapshots: a guard that registers or leaves during the loop does not shift the iteration.
const beginScratch = [];
const endScratch = [];
let depth = 0;

function suspendEntry(e) {
  if (!e.live || e.suspended) return;
  try { e.guard.suspend(); e.suspended = true; } catch (error) { console.error('[salt] capture guard suspend threw', error); }
}

function resumeEntry(e) {
  if (!e.suspended) return;
  e.suspended = false;
  try { e.guard.resume(); } catch (error) { console.error('[salt] capture guard resume threw', error); }
}

/**
 * Register { suspend(), resume() }. suspend runs when the outermost capture begins (at once when a capture
 * is running already), resume when it ends, in reverse registration order. Returns a function that
 * removes the guard (resuming it first if it is suspended).
 */
export function registerCaptureGuard(guard) {
  if (!guard || typeof guard.suspend !== 'function' || typeof guard.resume !== 'function')
    throw TypeError('registerCaptureGuard expects { suspend(), resume() }');
  let e = entries.find(x => x.guard === guard);
  if (!e) {
    e = { guard, live: true, suspended: false };
    entries.push(e);
    if (depth > 0) suspendEntry(e);
  }
  const entry = e;
  return () => {
    const i = entries.indexOf(entry);
    if (i < 0) return false;
    entries.splice(i, 1);
    entry.live = false;
    resumeEntry(entry);
    return true;
  };
}

/** Enter a capture. Returns the new depth. */
export function beginCapture() {
  if (depth++ === 0) {
    beginScratch.length = 0;
    for (let i = 0; i < entries.length; i++) beginScratch.push(entries[i]);
    for (let i = 0; i < beginScratch.length; i++) suspendEntry(beginScratch[i]);
    beginScratch.length = 0;
  }
  return depth;
}

/** Leave a capture. Unbalanced calls are ignored. Returns the new depth. */
export function endCapture() {
  if (depth === 0) return 0;
  if (--depth === 0) {
    endScratch.length = 0;
    for (let i = 0; i < entries.length; i++) endScratch.push(entries[i]);
    for (let i = endScratch.length - 1; i >= 0; i--) resumeEntry(endScratch[i]);
    endScratch.length = 0;
  }
  return depth;
}

/** Number of nested captures running now (0 in the main view). */
export function captureDepth() { return depth; }

/** Registered guards, for audits. */
export function captureGuardCount() { return entries.length; }
