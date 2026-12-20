// Resumable shader preparation for the Stage render target.
import { compileForTarget, passTarget } from './context.js';

// One listener pair per Stage, including short-lived preparation queues.
// Completed queues are never retained by the Stage.
const stages = new WeakMap();
function lifecycle(stage) {
  const prior = stages.get(stage);
  if (prior) return prior;
  const life = { epoch:0, lost:false, runs:new Set(), timers:new Set() };
  if (!stage || stage.disposed) return life;
  stages.set(stage, life);
  function lose() {
    life.lost = true;
    life.epoch++;
    for (const stop of life.runs) stop();
  }
  function restore() { life.lost = false; }
  const canvas = stage.canvas;
  canvas?.addEventListener?.('webglcontextlost', lose);
  canvas?.addEventListener?.('webglcontextrestored', restore);
  stage.own?.({ dispose() {
    canvas?.removeEventListener?.('webglcontextlost', lose);
    canvas?.removeEventListener?.('webglcontextrestored', restore);
    lose();
    for (const cancel of life.timers) cancel();
  } });
  return life;
}

// Only the detachable slot remains in an old driver's promise chain.
function watchLink(link, slot) {
  const finish = () => slot.resume?.();
  Promise.resolve(link).then(finish, finish);
}
function wait(work, link, ms) {
  return new Promise(resolve => {
    let timer = null;
    const slot = {};
    work.cancel = slot.resume = () => {
      slot.resume = work.cancel = null;
      if (timer !== null) clearTimeout(timer);
      resolve();
    };
    if (link) watchLink(link, slot);
    else timer = setTimeout(slot.resume, ms);
  });
}

export function createStagePrewarmer(stage, { pauseMs = 45, compileFn = compileForTarget } = {}) {
  const life = lifecycle(stage), warmed = new Set();
  let epoch = life.epoch, inflight = null, total = 0, done = false;
  const lost = () => life.lost || stage?.lost || stage?.disposed;
  function reset() {
    inflight?.stop();
    warmed.clear();
    epoch = life.epoch;
    done = false;
    total = 0;
  }
  function sync() {
    if (epoch !== life.epoch || lost()) reset();
  }

  async function runQueue(items, { camera, scene, shouldYield, target } = {}) {
    sync();
    const renderer = stage?.renderer;
    const cam = camera || stage?.camera;
    if (done || lost() || !renderer?.compileAsync || !cam) return done;
    if (inflight) return inflight.promise ?? false;
    total = items.length;
    const rt = target === undefined ? passTarget(stage) : target;
    const work = { stop, cancel:null, promise:null };
    const valid = () => inflight === work && !lost();
    function stop() {
      if (inflight === work) inflight = null;
      life.runs.delete(stop);
      work.cancel?.();
    }
    async function prepare() {
      let linked = false;
      for (const item of items) {
        const key = item.key;
        if (warmed.has(key)) continue;
        const obj = item.object;
        // Space actual links only. The last item needs no trailing timer.
        if (linked && obj && pauseMs > 0) await wait(work, null, pauseMs);
        if (!valid() || (shouldYield && (shouldYield() || !valid()))) return false;
        if (!obj) { warmed.add(key); continue; }
        const parent = item.parent || null;
        const wasVis = obj.visible, wasParentVis = parent?.visible;
        let job = null;
        try {
          if (parent) parent.visible = true;
          obj.visible = true;
          job = compileFn(renderer, obj, cam, scene || stage?.scene, rt);
        } catch { /* tolerate drivers without parallel linking */ }
        finally {
          obj.visible = item.keepVisible?.() ? true : wasVis;
          if (parent) parent.visible = item.keepParentVisible?.() ? true : wasParentVis;
        }
        if (job) {
          if (!valid()) { watchLink(job, {}); return false; }
          await wait(work, job);
        }
        if (!valid()) return false;
        warmed.add(key);
        linked = true;
      }
      return valid() && items.every(it => warmed.has(it.key));
    }
    inflight = work;
    life.runs.add(stop);
    try {
      // Install the owner before compiling and release it even when the
      // queue completes synchronously or yields before its first item.
      work.promise = prepare().then(complete => {
        if (!valid()) return false;
        done = complete;
        return done;
      });
      return await work.promise;
    } finally { stop(); }
  }

  function schedule(fn, { delayMs = 900, idleTimeoutMs = 1200 } = {}) {
    let timer = null, idleId = null, off = null, cancelled = false, delayed = false;
    function cancel() {
      if (cancelled) return;
      cancelled = true;
      life.timers.delete(cancel);
      if (timer !== null) clearTimeout(timer);
      if (idleId !== null && typeof cancelIdleCallback === 'function') cancelIdleCallback(idleId);
      off?.();
      off = null;
    }
    function blocked() {
      if (cancelled || stage?.disposed) { cancel(); return true; }
      if (!lost() && !stage?.hidden && !stage?.outside && !stage?.paused && !stage?.holds) return false;
      if (!stage?.use) { cancel(); return true; }
      off ??= stage.use(() => {
        if (blocked()) return;
        off();
        off = null;
        queueMicrotask(delayed ? kick : arm);
      });
      return true;
    }
    function fire() {
      idleId = null;
      if (blocked()) return;
      cancel();
      fn();
    }
    function kick() {
      timer = null;
      delayed = true;
      if (blocked()) return;
      if (typeof requestIdleCallback === 'function' && typeof cancelIdleCallback === 'function') {
        try { idleId = requestIdleCallback(fire, { timeout:idleTimeoutMs }); return; }
        catch { /* use the timeout when idle callbacks are unavailable */ }
      }
      fire();
    }
    function arm() {
      if (!blocked()) timer = setTimeout(kick, delayMs);
    }
    life.timers.add(cancel);
    arm();
    return cancel;
  }

  return {
    run:runQueue, schedule, reset,
    get state() { sync(); return { done, count:warmed.size, total }; }
  };
}
