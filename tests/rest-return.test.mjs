import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { Stage } from '../engine/runtime.js';
import { createRestFrame } from '../engine/rest-frame.js';

// Count real Stage renders. The controlled clock represents elapsed time,
// never CPU execution time, GPU time or energy.
function fixture(t, hz = 60) {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { defaultView: win, hidden: false });
  const canvas = Object.assign(new EventTarget(), { ownerDocument: doc, clientWidth: 360, clientHeight: 800 });
  const frames = new Map(), timers = new Map(), work = [];
  let time = 0, id = 0, draws = 0;
  win.setTimeout = fn => { timers.set(id, fn); return id++; };
  win.clearTimeout = key => timers.delete(key);
  for (const name of ['requestAnimationFrame', 'cancelAnimationFrame']) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]);
  }
  globalThis.requestAnimationFrame = fn => { frames.set(++id, fn); return id; };
  globalThis.cancelAnimationFrame = key => frames.delete(key);
  const renderer = {
    isCanvasRenderer: true, domElement: canvas, info: { render: {}, reset() {} },
    setPixelRatio() {}, setSize() {}, render() { draws++; }
  };
  const stage = new Stage({ renderer });
  t.after(() => stage.dispose());
  const rest = stage.own(createRestFrame(stage, {
    now: () => time, idleDelay: () => 400, onIdle: frame => work.push(frame)
  }));
  const view = { eligible: true, key: 0, reads: 0, enabled: true, frame: 'first' };
  const read = () => { view.reads++; return view.key; };
  stage.start(() => {
    stage.continuous = !rest.update(view.eligible, view.frame, view.enabled ? read : undefined);
  });
  const send = (target, type) => target.dispatchEvent(new Event(type));
  function visible(value) { doc.hidden = !value; send(doc, 'visibilitychange'); }
  function step() {
    assert.equal(frames.size, 1);
    const [key, fn] = frames.entries().next().value;
    frames.delete(key);
    fn(time += 1000 / hz);
  }
  function settle() {
    const before = draws;
    for (let i = 0; i < 400 && frames.size; i++) step();
    assert.equal(frames.size, 0);
    assert.equal(rest.idle, true);
    assert.equal(rest.fine, true);
    assert.equal(timers.size, 1);
    return draws - before;
  }
  return { stage, rest, view, timers, frames, work, canvas, win, send, step, settle, visible,
    advance(ms) { time += ms; }, focus() { send(win, 'focus'); } };
}

for (const hz of [60, 120]) test('unchanged views get two checked draws at ' + hz + ' Hz', t => {
  const { win, view, rest, timers, work, send, settle, advance, focus, visible } = fixture(t, hz);
  assert.ok(settle() >= hz);
  assert.equal(view.reads, 1);
  advance(30000);
  focus();
  assert.equal(rest.idle, false);
  assert.equal(rest.fine, false);
  assert.equal(timers.size, 0);
  assert.equal(settle(), 2);
  assert.equal(view.reads, 3);
  visible(false);
  assert.equal(timers.size, 0);
  advance(30000);
  visible(true);
  assert.equal(settle(), 2);
  send(win, 'pagehide');
  visible(false);
  advance(30000);
  focus();
  visible(true);
  assert.equal(timers.size, 0);
  send(win, 'pageshow');
  focus();
  view.frame = 'latest';
  assert.equal(settle(), 2);
  const [key, tick] = timers.entries().next().value;
  timers.delete(key);
  tick();
  assert.deepEqual(work, ['latest']);
  assert.equal(timers.size, 1);
  send(win, 'keydown');
  assert.ok(settle() >= hz);
});

test('storage, explicit requests and interaction invalidate a sleeping view', t => {
  const { stage, rest, win, send, visible, focus, frames, settle } = fixture(t);
  settle();
  send(win, 'storage');
  assert.equal(frames.size, 0);
  focus();
  assert.ok(settle() >= 60);
  for (const invalidate of [
    () => send(win, 'storage'), () => stage.request(2), () => send(win, 'resize'),
    () => send(win, 'click'), () => rest.wake(), () => { stage.scene = stage.scene.clone(); },
    () => { stage.camera = stage.camera.clone(); }, () => stage.resize(428, 820, false)
  ]) {
    visible(false);
    invalidate();
    assert.equal(frames.size, 0);
    visible(true);
    assert.ok(settle() >= 60);
  }
});

test('both returning draws require a still scene and the same view key', t => {
  const { view, rest, stage, focus, settle, step, send, win } = fixture(t);
  settle();
  for (const late of [false, true]) {
    for (const invalidate of [
      () => { view.key++; }, () => { view.eligible = false; }, () => { view.enabled = false; },
      () => { view.key = undefined; }, () => { view.key = NaN; }, () => stage.request(),
      () => send(win, 'storage')
    ]) {
      focus();
      if (late) step();
      invalidate();
      step();
      assert.equal(rest.idle, false);
      assert.equal(rest.fine, false);
      view.key = 0;
      view.enabled = view.eligible = true;
      assert.ok(settle() >= 60);
    }
  }
});

test('the shortcut is optional and cannot survive suspension, loss or a clock reset', t => {
  const { stage, view, win, canvas, send, focus, advance, settle, frames, timers } = fixture(t);
  view.enabled = false;
  settle();
  view.enabled = true;
  focus();
  assert.ok(settle() >= 60);
  stage.pause();
  focus();
  assert.equal(frames.size, 0);
  stage.pause(false);
  assert.ok(settle() >= 60);
  const release = stage.hold();
  focus();
  release();
  assert.ok(settle() >= 60);
  send(win, 'pagehide');
  send(canvas, 'webglcontextlost');
  send(win, 'pageshow');
  assert.equal(frames.size, 0);
  send(canvas, 'webglcontextrestored');
  assert.ok(settle() >= 60);
  advance(-1000);
  focus();
  assert.ok(settle() >= 60);
  assert.equal(getEventListeners(win, 'storage').length, 1);
  stage.dispose();
  focus();
  assert.equal(timers.size, 0);
  assert.equal(frames.size, 0);
  assert.equal(getEventListeners(win, 'storage').length, 0);
});
