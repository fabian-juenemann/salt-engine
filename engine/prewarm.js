// Resumable idle shader prewarmer targeting the active LensPass linear HDR render target.
// Toggles visibility only across the synchronous compile() kick so scene lights are gathered
// without risking a visible flash on any interleaved animation frame.

import { compileForTarget, passTarget } from './context.js';

export function createStagePrewarmer(stage, { pauseMs = 45, compileFn = compileForTarget } = {}) {
  const warmed = new Set();
  let inflight = null;
  let total = 0;
  let done = false;

  async function runQueue(items, { camera, scene, shouldYield, target } = {}) {
    const renderer = stage?.renderer;
    const cam = camera || stage?.camera;
    if (done || stage?.disposed || !renderer?.compileAsync || !cam) return done;
    if (inflight) return inflight;
    total = items.length;
    const rt = target === undefined ? passTarget(stage) : target;

    inflight = (async () => {
      try {
        for (const item of items) {
          const key = item.key;
          if (warmed.has(key)) continue;
          if (stage?.disposed || shouldYield?.()) return false;
          const obj = item.object;
          if (!obj) { warmed.add(key); continue; }
          const parent = item.parent || null;
          const wasVis = obj.visible;
          const wasParentVis = parent ? parent.visible : true;
          let job = null;
          try {
            if (parent) parent.visible = true;
            obj.visible = true;
            job = compileFn(renderer, obj, cam, scene || stage?.scene, rt);
          } catch {
            job = null;
          } finally {
            obj.visible = item.keepVisible?.() ? true : wasVis;
            if (parent) parent.visible = item.keepParentVisible?.() ? true : wasParentVis;
          }
          if (job) {
            try { await job; } catch { /* ignore on drivers lacking parallel compile */ }
          }
          warmed.add(key);
          if (pauseMs > 0) await new Promise(r => setTimeout(r, pauseMs));
        }
        done = items.every(it => warmed.has(it.key));
        return done;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  function schedule(fn, { delayMs = 900, idleTimeoutMs = 1200 } = {}) {
    let timer = null;
    let idleId = null;
    let cancelled = false;
    const fire = () => {
      if (cancelled || stage?.disposed) return;
      fn();
    };
    const kick = () => {
      if (cancelled || stage?.disposed) return;
      if (typeof requestIdleCallback === 'function') {
        idleId = requestIdleCallback(fire, { timeout: idleTimeoutMs });
      } else {
        fire();
      }
    };
    timer = setTimeout(kick, delayMs);
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
      if (idleId !== null && typeof cancelIdleCallback === 'function') cancelIdleCallback(idleId);
    };
  }

  return {
    run: runQueue,
    schedule,
    reset() { warmed.clear(); done = false; },
    get state() { return { done, count: warmed.size, total }; }
  };
}
