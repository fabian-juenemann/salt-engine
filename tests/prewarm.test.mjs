import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { createStagePrewarmer } from '../engine/prewarm.js';

function setup() {
  const handles = new Set(), tasks = new Set(), canvas = new EventTarget();
  const stage = {
    canvas, camera:{}, scene:{}, renderer:{ compileAsync() {} },
    own(h) { handles.add(h); return h; },
    use(fn) { tasks.add(fn); return () => tasks.delete(fn); },
    draw() { for (const fn of tasks) fn(); },
    loss(value) {
      this.lost = value;
      canvas.dispatchEvent(new Event(value ? 'webglcontextlost' : 'webglcontextrestored'));
    },
    dispose() {
      this.disposed = true;
      for (const h of handles) h.dispose();
      handles.clear();
    }
  };
  const items = ['one', 'two'].map(key => ({ key, object:{ visible:false }, parent:{ visible:false } }));
  return { stage, items, handles, tasks };
}
function timers(t) {
  const queue = new Map(), idle = new Map();
  let tick = 0, id = 0;
  function replace(name, value) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]);
    globalThis[name] = value;
  }
  replace('setTimeout', (fn, delay) => { queue.set(tick, {fn, delay}); return tick++; });
  replace('clearTimeout', key => queue.delete(key));
  replace('requestIdleCallback', fn => { idle.set(id, fn); return id++; });
  replace('cancelIdleCallback', key => idle.delete(key));
  function run(list) {
    const [key, task] = list.entries().next().value;
    list.delete(key);
    (task.fn || task)();
    return task.delay;
  }
  return {queue, idle, tick:() => run(queue), fire:() => run(idle)};
}

test('an immediate yield, empty queue or synchronous link cannot trap the next run', async () => {
  const { stage, items } = setup();
  let calls = 0;
  const p = createStagePrewarmer(stage, { pauseMs:0, compileFn() { calls++; } });
  assert.equal(await p.run(items, {shouldYield:() => true}), false);
  assert.equal(await p.run(items), true);
  assert.equal(calls, 2);
  p.reset();
  assert.equal(await p.run([]), true);
  p.reset();
  assert.equal(await p.run(items), true);
  assert.equal(calls, 4);
  assert.deepEqual(p.state, {done:true, count:2, total:2});
  stage.dispose();
});

test('loss releases all callers without waiting for an obsolete link and invalidates completed keys', async () => {
  const { stage, items } = setup();
  let finish, calls = 0;
  const p = createStagePrewarmer(stage, { pauseMs:0, compileFn(_, obj) {
    assert.equal(obj.visible, true);
    if (++calls === 1) return new Promise(resolve => { finish = resolve; });
  } });
  const a = p.run(items), b = p.run(items);
  assert.equal(items[0].object.visible, false);
  assert.equal(items[0].parent.visible, false);
  stage.loss(true);
  assert.deepEqual(await Promise.all([a, b]), [false, false]);
  assert.equal(await p.run(items), false);
  assert.equal(calls, 1);
  stage.loss(false);
  assert.equal(await p.run(items), true);
  finish();
  await Promise.resolve();
  assert.equal(calls, 3);
  assert.deepEqual(p.state, {done:true, count:2, total:2});
  stage.loss(true);
  stage.loss(false);
  assert.deepEqual(p.state, {done:false, count:0, total:0});
  assert.equal(await p.run(items), true);
  assert.equal(calls, 5);
  stage.dispose();
});

test('manual reset detaches the old link and concurrent reads cannot publish stale success', async () => {
  const { stage, items } = setup();
  let reject, count = 0;
  const p = createStagePrewarmer(stage, {pauseMs:0, compileFn() {
    if (++count === 1) return new Promise((_, no) => { reject = no; });
  } });
  const first = p.run(items);
  p.reset();
  const second = p.run(items), third = p.run(items);
  p.reset();
  reject(Error('old context'));
  assert.deepEqual(await Promise.all([first, second, third]), [false, false, false]);
  assert.equal(p.state.count, 0);
  assert.equal(await p.run(items), true);
  stage.dispose();
});

test('only consecutive real links need a timer and disposal releases a pending wait', async t => {
  const { stage, items } = setup(), clock = timers(t);
  const p = createStagePrewarmer(stage, {pauseMs:80, compileFn:() => null});
  const run = p.run([...items, items[1], {key:'empty'}]);
  assert.equal(clock.tick(), 80);
  assert.equal(await run, true);
  assert.equal(clock.queue.size, 0);
  p.reset();
  const pending = p.run(items);
  stage.dispose();
  assert.equal(await pending, false);
  assert.equal(clock.queue.size, 0);
});

test('scheduled work waits for a live frame without polling and respects cancellation', async t => {
  const { stage, tasks } = setup(), clock = timers(t);
  const p = createStagePrewarmer(stage);
  let calls = 0;
  const cancel = p.schedule(() => calls++);
  cancel();
  assert.equal(clock.queue.size, 0);
  stage.hidden = true;
  p.schedule(() => calls++, {delayMs:80});
  assert.equal(clock.queue.size, 0);
  assert.equal(tasks.size, 1);
  stage.hidden = false;
  stage.draw();
  await Promise.resolve();
  assert.equal(clock.tick(), 80);
  stage.loss(true);
  clock.fire();
  assert.equal(calls, 0);
  assert.equal(clock.queue.size, 0);
  stage.loss(false);
  stage.draw();
  await Promise.resolve();
  clock.fire();
  assert.equal(calls, 1);
  assert.equal(tasks.size, 0);
  stage.dispose();
});

test('temporary queues share listeners and Stage disposal cancels idle and delayed work', t => {
  const { stage, handles } = setup(), clock = timers(t);
  for (let i = 0; i < 32; i++) createStagePrewarmer(stage);
  const p = createStagePrewarmer(stage), fail = () => assert.fail('obsolete work');
  p.schedule(fail); clock.tick();
  p.schedule(fail);
  assert.equal(handles.size, 1);
  assert.equal(getEventListeners(stage.canvas, 'webglcontextlost').length, 1);
  stage.dispose();
  assert.equal(getEventListeners(stage.canvas, 'webglcontextlost').length, 0);
  assert.equal(getEventListeners(stage.canvas, 'webglcontextrestored').length, 0);
  assert.equal(clock.queue.size + clock.idle.size, 0);
  p.schedule(fail);
  assert.equal(clock.queue.size + clock.idle.size, 0);
});
