// The application decides when its view is still. In the Stage step, use
// stage.continuous = !rest.update(still). Call rest.wake() on changes that
// do not come from user input. The Stage owns scheduling and pixel limits.
export function createRestFrame(stage, {
  canvas = stage?.canvas, doc = canvas?.ownerDocument ?? globalThis.document,
  windowRef = doc?.defaultView ?? globalThis.window, now = () => performance.now(),
  fineMs = 720, idleMs = 1200, refine = true, idleDelay, onIdle
} = {}) {
  if (typeof stage?.request !== 'function') throw TypeError('Expected a Stage');
  if (!Number.isFinite(fineMs) || !Number.isFinite(idleMs) || fineMs < 0 || idleMs < fineMs)
    throw RangeError('Expected 0 <= fineMs <= idleMs');
  if (typeof now !== 'function' || typeof refine !== 'boolean') throw TypeError('Invalid rest options');
  if ((idleDelay !== undefined || onIdle !== undefined) &&
      (typeof idleDelay !== 'function' || typeof onIdle !== 'function'))
    throw TypeError('Supply both idleDelay and onIdle');
  for (const source of [windowRef, doc, canvas]) {
    if (source != null && (typeof source.addEventListener !== 'function' || typeof source.removeEventListener !== 'function'))
      throw TypeError('Expected an event target');
  }

  const timers = windowRef?.setTimeout && windowRef?.clearTimeout ? windowRef : globalThis;
  let changed = null, previous = null, timer = null, latest, generation = 0;
  let parked = null;
  let idle = false, fine = false, disposed = false, lost = false, pageHidden = false, pendingWake = false;
  const active = () => !disposed && !stage.disposed && !lost && !stage.lost && !stage.paused &&
    !stage.holds && stage.running !== false && !stage.outside && !stage.hidden && !pageHidden && !doc?.hidden;

  function reset() {
    if (timer !== null) timers.clearTimeout(timer);
    timer = changed = previous = null;
    latest = undefined;
    parked = null;
    idle = fine = false;
    generation++;
  }
  function wake() {
    // Remember a parked view through overlapping page and context suspensions.
    pendingWake ||= idle;
    reset();
    if (!active()) return;
    changed = previous = now();
    if (pendingWake) {
      pendingWake = false;
      stage.request(2);
    }
  }
  function input(e) {
    if (e.type === 'pointermove' && !e.buttons && e.pointerType !== 'touch') return;
    if (e.type === 'pagehide' || e.type === 'pageshow') pageHidden = e.type === 'pagehide';
    if (e.type === 'webglcontextlost' || e.type === 'webglcontextrestored') lost = e.type === 'webglcontextlost';
    // Storage alone never starts a draw. A change in another tab rules out
    // returning directly to rest on the next focus or visibility change.
    if (e.type === 'storage') {
      if (parked?.confirm) reset();
      else parked = null;
      return;
    }
    const p = parked;
    const returning = p && (e.type === 'visibilitychange' || e.type === 'pagehide' ||
      e.type === 'pageshow' || (e.type === 'focus' && e.target === windowRef));
    // Stage requests one draw when its own visibility changes. Any other
    // request may have changed the scene, including work while hidden.
    const expected = returning && p.requests + Number(e.type === 'visibilitychange' && p.hidden !== stage.hidden);
    const keep = returning && stage.requests === expected && stage.continuous === false &&
      stage.running && !stage.paused && !stage.holds && !stage.outside && !stage.lost && !stage.disposed;
    wake();
    if (keep && (previous === null || (Number.isFinite(previous) && previous >= p.time))) {
      p.time = previous ?? p.time;
      p.hidden = stage.hidden;
      p.requests = stage.requests;
      parked = p;
    }
  }

  // Optional work while the last frame stays in the compositor. A callback
  // may wake or dispose the view, so check again before scheduling its successor.
  function schedule(first) {
    if (!idleDelay || timer !== null || !idle || !active()) return;
    const delay = idleDelay(latest, now() - changed, first);
    if (idle && active() && Number.isFinite(delay) && delay >= 1 && delay <= 2147483647)
      timer = timers.setTimeout(tick, delay);
  }
  function tick() {
    timer = null;
    if (!idle || !active()) return;
    onIdle(latest);
    schedule(false);
  }

  function target() {
    const b = stage.budget;
    if (!refine || !stage.adaptive || !b || typeof stage.quality !== 'function') return 0;
    const max = Math.min(b.max, stage.governor?.max ?? b.max);
    return Number.isFinite(max) && Number.isFinite(b.scale) && b.scale > 0 && b.scale < max &&
      max >= (b.min ?? 0) ? max : 0;
  }
  function update(eligible, frame, viewKey) {
    if (eligible !== true) { wake(); return false; }
    if (!active()) { reset(); return false; }
    pendingWake = false;
    const time = now();
    if (!Number.isFinite(time) || time < 0) { reset(); return false; }
    if (!Number.isFinite(changed) || changed < 0 || time < previous) {
      reset();
      changed = time;
    }
    // A previous decision is only a candidate. Recheck the live application
    // after its step, with the current viewport, camera and render pass.
    let key;
    if (parked && (!idle || parked.confirm)) {
      const p = parked;
      parked = null;
      if (stage.continuous === false && stage.requests === p.requests && time >= p.time &&
          stage.width === p.width && stage.height === p.height && stage.budget?.scale === p.scale &&
          stage.dimensions?.x === p.x && stage.dimensions?.y === p.y && stage.pass === p.pass &&
          stage.camera === p.camera && stage.scene === p.scene && !target() &&
          typeof viewKey === 'function' && (key = viewKey()) === p.key) {
        changed = p.changed;
        fine = true;
        // Recheck the second requested draw as well. Work can finish
        // between frames without generating a browser input event.
        p.confirm = !idle && stage.remaining > 0;
        p.time = time;
        parked = p;
      } else {
        if (idle) { wake(); return false; }
        changed = time;
      }
    }
    previous = time;
    const elapsed = time - changed;
    if (!fine && elapsed >= fineMs) {
      fine = true;
      if (target()) {
        // A resize during a draw can clear its unpresented image. Recheck
        // the current bounds after the draw and discard stale refinements.
        const token = generation;
        queueMicrotask(() => {
          if (token !== generation || !active()) return;
          const scale = target();
          if (scale) stage.quality(scale, true);
        });
      }
      stage.request(3);
    }
    if (elapsed < idleMs) return false;
    if (!idle && !parked && typeof viewKey === 'function' && Number.isSafeInteger(stage.requests) && !target()) {
      key ??= viewKey();
      if (typeof key === 'string' || Number.isFinite(key)) {
        parked = { key, changed, time, requests: stage.requests, hidden: stage.hidden,
          width: stage.width, height: stage.height, scale: stage.budget?.scale,
          x: stage.dimensions?.x, y: stage.dimensions?.y, pass: stage.pass,
          camera: stage.camera, scene: stage.scene };
      }
    }
    idle = true;
    if (idleDelay) latest = frame;
    schedule(true);
    return true;
  }

  // Stage registers its context and visibility listeners first. Run after
  // those listeners so a restored stage is ready to accept the wake request.
  const inputs = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'wheel',
    'keydown', 'keyup', 'click', 'resize', 'focus', 'pagehide', 'pageshow', 'storage'];
  if (!windowRef?.PointerEvent) inputs.push('touchstart', 'touchmove', 'touchend', 'touchcancel');
  const passive = { passive: true };
  const events = [
    [windowRef, inputs, { passive: true, capture: true }],
    [doc, ['visibilitychange'], passive],
    [canvas, ['webglcontextlost', 'webglcontextrestored'], passive]
  ];
  function listen(method) {
    for (const [source, names, options] of events) {
      if (!source) continue;
      for (const name of names) source[method](name, input, options);
    }
  }
  if (!stage.disposed) listen('addEventListener');
  return {
    wake, update,
    get idle() { return idle && active(); },
    get fine() { return fine && active(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      reset();
      listen('removeEventListener');
    }
  };
}
