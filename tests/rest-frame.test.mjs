import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { createRestFrame } from '../engine/rest-frame.js';
import { Stage } from '../engine/runtime.js';

class Target {
  listeners = [];
  addEventListener(name, fn, options) {
    this.listeners.push({ name, fn, capture: !!options?.capture });
  }
  removeEventListener(name, fn, options) {
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    this.listeners = this.listeners.filter(x => x.name !== name || x.fn !== fn || x.capture !== capture);
  }
  send(type, fields = {}) {
    for (const x of this.listeners) if (x.name === type) x.fn({ type, ...fields });
  }
}

function fixture(options = {}) {
  const win = new Target(), doc = new Target(), canvas = new Target();
  canvas.ownerDocument = doc;
  doc.defaultView = win;
  let time = 0, id = 0;
  const timers = new Map(), requests = [], changes = [];
  win.setTimeout = (fn, delay) => { timers.set(id, { fn, at: time + delay }); return id++; };
  win.clearTimeout = key => timers.delete(key);
  const stage = {
    canvas, adaptive: true, continuous: true, budget: { min: .5, scale: .6, max: .9 },
    request: n => requests.push(n),
    quality(scale, adaptive) { changes.push([scale, adaptive]); this.budget.scale = scale; }
  };
  const rest = createRestFrame(stage, { now: () => time, ...options });
  function at(ms, eligible = true, frame) {
    time = ms;
    return rest.update(eligible, frame);
  }
  function tick() {
    assert.equal(timers.size, 1);
    const [key, job] = timers.entries().next().value;
    timers.delete(key);
    time = job.at;
    job.fn();
    return time;
  }
  return { at, tick, win, doc, canvas, stage, requests, changes, timers, rest };
}

test('one refinement between draws, current adaptive cap and no background timer', async () => {
  const { at, stage, rest, requests, changes, timers } = fixture();
  assert.equal(at(0), false);
  assert.equal(at(719), false);
  assert.equal(rest.fine, false);
  assert.equal(at(720), false);
  assert.equal(rest.fine, true);
  assert.deepEqual(changes, []);
  stage.budget.max = .8;
  stage.governor = { max: .75 };
  await Promise.resolve();
  assert.deepEqual(changes, [[.75, true]]);
  assert.equal(at(1199), false);
  assert.equal(at(1200), true);
  assert.equal(at(9000), true);
  assert.equal(stage.continuous, true);
  assert.equal(timers.size, 0);
  assert.deepEqual(requests, [3]);
  assert.equal(at(9001, false), false);
  assert.deepEqual(requests, [3, 2]);
  assert.equal(rest.fine, false);
  assert.equal(rest.idle, false);
});

test('input, teardown and stage state invalidate pending quality changes', async () => {
  for (const invalidate of [
    x => x.rest.wake(), x => x.rest.dispose(), x => x.canvas.send('webglcontextlost'),
    x => x.win.send('pagehide'), x => { x.doc.hidden = true; },
    x => { x.stage.budget.max = .6; }, x => { x.stage.budget.scale = .9; },
    x => { x.stage.adaptive = false; }, x => { x.stage.running = false; },
    ...['paused', 'lost', 'outside', 'hidden', 'holds', 'disposed'].map(k => x => { x.stage[k] = true; })
  ]) {
    const x = fixture();
    x.at(0); x.at(720);
    invalidate(x);
    await Promise.resolve();
    assert.deepEqual(x.changes, []);
    x.rest.dispose();
  }
});

test('hover is free, while drag, touch, keyboard and window changes wake once', () => {
  for (const [type, fields] of [
    ['pointermove', { buttons: 1 }], ['pointermove', { pointerType: 'touch', buttons: 0 }],
    ...['pointerdown', 'pointerup', 'pointercancel', 'click', 'keydown', 'keyup', 'resize', 'focus', 'wheel',
      'touchstart', 'touchmove', 'touchend', 'touchcancel'].map(t => [t])
  ]) {
    const { at, rest, win, requests } = fixture({ refine: false });
    at(0); at(1200);
    win.send('pointermove', { pointerType: 'mouse', buttons: 0 });
    assert.equal(rest.idle, true);
    win.send(type, fields);
    win.send(type, fields);
    assert.deepEqual(requests, [3, 2]);
    assert.equal(rest.idle, false);
    assert.equal(rest.fine, false);
  }
});

test('optional idle work sees the latest frame and never draws or rearms after wake', () => {
  const seen = [];
  const { at, rest, tick, timers, requests } = fixture({
    refine: false,
    idleDelay: (_, elapsed, first) => first ? 30 : elapsed < 1300 ? 100 : 500,
    onIdle(frame) { seen.push(frame); if (seen.length === 3) rest.wake(); }
  });
  at(0); at(1200, true, 'first'); at(1220, true, 'latest');
  assert.equal(tick(), 1230);
  assert.equal(tick(), 1330);
  assert.deepEqual(requests, [3]);
  assert.equal(tick(), 1830);
  assert.deepEqual(seen, ['latest', 'latest', 'latest']);
  assert.deepEqual(requests, [3, 2]);
  assert.equal(timers.size, 0);
});

test('page and context suspension cancel idle work, including timer id zero', () => {
  const { at, win, doc, canvas, timers, requests, rest } = fixture({
    refine: false, idleDelay: () => 10, onIdle: () => assert.fail('inactive tick')
  });
  let time = 0;
  for (const [target, stop, start] of [
    [doc, 'visibilitychange', 'visibilitychange'], [win, 'pagehide', 'pageshow'],
    [canvas, 'webglcontextlost', 'webglcontextrestored']
  ]) {
    at(time); at(time += 1200);
    assert.equal(timers.size, 1);
    doc.hidden = target === doc;
    target.send(stop);
    assert.equal(timers.size, 0);
    assert.equal(at(time += 12000), false);
    assert.equal(rest.idle, false);
    doc.hidden = false;
    target.send(start);
    assert.equal(requests.at(-1), 2);
    assert.equal(at(time), false);
  }
  at(time + 1200);
  rest.dispose(); rest.dispose();
  assert.equal(timers.size, 0);
  assert.equal(at(time + 3000), false);
  for (const t of [win, doc, canvas]) assert.equal(t.listeners.length, 0);
});

test('only a parked view requests extra frames after all suspensions end', () => {
  const { at, requests, win, doc, canvas } = fixture({ refine: false });
  win.send('pageshow');
  doc.send('visibilitychange');
  assert.deepEqual(requests, []);
  at(0); at(1200);
  win.send('pagehide');
  canvas.send('webglcontextlost');
  win.send('pageshow');
  win.send('keydown');
  assert.deepEqual(requests, [3]);
  canvas.send('webglcontextrestored');
  doc.send('visibilitychange');
  assert.deepEqual(requests, [3, 2]);
});

test('dispose removes capture and bubble listeners from native EventTargets', () => {
  const windowRef = new EventTarget(), doc = new EventTarget(), canvas = new EventTarget();
  const rest = createRestFrame({ canvas, request() {} }, { windowRef, doc });
  const listeners = () => [[windowRef, 'keydown'], [windowRef, 'pointermove'],
    [doc, 'visibilitychange'], [canvas, 'webglcontextlost']].map(([t, k]) => getEventListeners(t, k).length);
  assert.deepEqual(listeners(), [1, 1, 1, 1]);
  rest.dispose();
  assert.deepEqual(listeners(), [0, 0, 0, 0]);
});

test('a pending callback never runs or re-arms while rendering is blocked', () => {
  for (const key of ['paused', 'holds', 'lost', 'outside', 'hidden', 'disposed']) {
    const { at, tick, timers, stage, rest } = fixture({
      refine: false, idleDelay: () => 1, onIdle: () => assert.fail('inactive work')
    });
    at(0); at(1200);
    stage[key] = true;
    tick();
    assert.equal(timers.size, 0);
    assert.equal(rest.idle, false);
    rest.dispose();
  }
});

test('invalid inputs cannot cause a retry loop or premature sleep', () => {
  assert.throws(() => createRestFrame(null), TypeError);
  const win = new Target();
  assert.throws(() => fixture({ windowRef: win, canvas: {} }), TypeError);
  assert.equal(win.listeners.length, 0);
  for (const bad of [{ fineMs: -1 }, { idleMs: 1 }, { fineMs: NaN }, { idleMs: Infinity }])
    assert.throws(() => fixture(bad), RangeError);
  for (const bad of [{ now: 1 }, { refine: 1 }, { onIdle() {} }, { idleDelay: 1 }])
    assert.throws(() => fixture(bad), TypeError);
  for (const delay of [0, -1, .2, '100', NaN, Infinity, 2147483648]) {
    const { at, timers, rest } = fixture({ refine: false, idleDelay: () => delay, onIdle() {} });
    at(0); at(1200);
    assert.equal(timers.size, 0);
    assert.equal(at(0), false);
    assert.equal(rest.idle, false);
    assert.equal(rest.fine, false);
    assert.equal(at(720), false);
    assert.equal(at(5000, -1), false);
    assert.equal(at(NaN), false);
    assert.equal(at(-1), false);
  }
});

test('a Stage with immediate rest for reduced motion stops and resumes without polling', t => {
  const win = new Target(), doc = new Target(), canvas = new Target();
  Object.assign(canvas, { ownerDocument: doc, clientWidth: 360, clientHeight: 800 });
  doc.defaultView = win;
  const frames = new Map();
  let time = 0, id = 0, draws = 0;
  for (const name of ['requestAnimationFrame', 'cancelAnimationFrame']) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]);
  }
  globalThis.requestAnimationFrame = fn => { frames.set(++id, fn); return id; };
  globalThis.cancelAnimationFrame = key => frames.delete(key);
  const renderer = {
    isCanvasRenderer: true, domElement: canvas, info: { render: {} },
    setPixelRatio() {}, setSize() {}, render() { draws++; }
  };
  const stage = new Stage({ renderer });
  t.after(() => stage.dispose());
  const rest = stage.own(createRestFrame(stage, { fineMs: 0, idleMs: 0, now: () => time }));
  function settle() {
    const before = draws;
    for (let i = 0; i < 10 && frames.size; i++) {
      assert.equal(frames.size, 1);
      const [key, fn] = frames.entries().next().value;
      frames.delete(key);
      fn(time += 17);
    }
    assert.ok(draws > before);
    assert.equal(rest.idle, true);
    assert.equal(frames.size, 0);
  }
  stage.start(() => { stage.continuous = !rest.update(true); });
  settle();
  time += 60000;
  win.send('pointermove', { buttons: 0, pointerType: 'mouse' });
  assert.equal(frames.size, 0);
  win.send('pointerdown', { pointerType: 'touch' });
  settle();
  stage.pause();
  rest.wake();
  assert.equal(frames.size, 0);
  stage.pause(false);
  settle();
  const release = stage.hold();
  rest.wake();
  assert.equal(frames.size, 0);
  release();
  settle();
  canvas.send('webglcontextlost', { preventDefault() {} });
  win.send('keydown');
  assert.equal(frames.size, 0);
  canvas.send('webglcontextrestored');
  settle();
  stage.dispose();
  win.send('click');
  assert.equal(frames.size, 0);
  for (const target of [win, doc, canvas]) assert.equal(target.listeners.length, 0);
});
