// No renderer or GPU. Exercise the same before/after callback order as Three.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { attachPointVisibility } from '../engine/point-visibility.js';

function cloud(data, stride = 3) {
  const geo = new T.BufferGeometry();
  const attr = stride === 3 ? new T.BufferAttribute(data, 3, true)
    : new T.InterleavedBufferAttribute(new T.InterleavedBuffer(data, stride), 3, 0, true);
  geo.setAttribute('position', attr);
  geo.setDrawRange(0, attr.count);
  return new T.Points(geo);
}

function draw(points, camera, w = 800, h = 480) {
  const renderer = { getCurrentViewport: target => target.set(0, 0, w, h) };
  const geometry = points.geometry;
  camera.updateMatrixWorld();
  points.updateWorldMatrix(true, false);
  const count = geometry.drawRange.count;
  points.onBeforeRender(renderer, null, camera, geometry, points.material, null);
  const drawn = geometry.drawRange.count;
  points.onAfterRender(renderer, null, camera, geometry, points.material, null);
  assert.equal(geometry.drawRange.count, count);
  return drawn;
}

test('A point just beyond the frame can contribute in either target orientation', () => {
  const data = new Int16Array([0, 0, -20000]);
  const obj = cloud(data);
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, .1, 10);
  const handle = attachPointVisibility(obj, data, { scale: 1 / 32767, maxDiameterPx: 8 });
  assert.equal(handle.ready, true);
  camera.position.x = -1.075;
  assert.equal(draw(obj, camera, 100, 400), 1);
  assert.equal(draw(obj, camera, 400, 100), 0);
  camera.position.set(0, -1.075, 0);
  assert.equal(draw(obj, camera, 400, 100), 1);
  assert.equal(draw(obj, camera, 100, 400), 0);
  camera.position.y = -1.25;
  assert.equal(draw(obj, camera, 100, 100), 0);
  assert.equal(draw(obj, camera, 0, 100), 1);
  camera.projectionMatrix.elements[5] = NaN;
  assert.equal(draw(obj, camera), 1);
  handle.dispose();
  assert.equal(draw(obj, camera), 1);
});

test('Approach, fly past and retreat keep every projected footprint, including shifted parent frames', () => {
  const data = new Int16Array(96 * 4);
  for (let i = 0; i < 96; i++) {
    data[i * 4] = Math.round(5000 * Math.cos(i * .6));
    data[i * 4 + 1] = Math.round(3900 * Math.sin(i * .4));
    data[i * 4 + 2] = (i * 177) % 12000 - 6000;
    data[i * 4 + 3] = i;
  }
  const obj = cloud(data, 4), group = new T.Group();
  group.add(obj);
  group.position.set(36, 12, -14);
  group.rotation.set(.16, .43, -.26);
  obj.scale.set(.9, 1.3, .77);
  const camera = new T.PerspectiveCamera(54, 4 / 3, .02, 5000);
  const bound = attachPointVisibility(obj, data, { scale: 600 / 32767, stride: 4, maxDiameterPx: 8 });
  const point = new T.Vector3(), pos = obj.geometry.attributes.position;
  let visible = 0, empty = 0;
  for (const [w, h] of [[1280, 720], [390, 844]]) {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    for (let i = 0; i <= 48; i++) {
      const t = Math.abs(i - 24) / 24;
      camera.position.set(36 + Math.sin(i * .34) * 90, 12, -210 + t * 740);
      if (i === 6) camera.setViewOffset(w * 2, h, w, 0, w, h);
      if (i === 16) { camera.clearViewOffset(); camera.aspect = w / h; camera.updateProjectionMatrix(); }
      const n = draw(obj, camera, w, h);
      if (!n) empty++;
      for (let row = 0; row < pos.count; row++) {
        point.fromBufferAttribute(pos, row).multiplyScalar(600).applyMatrix4(obj.matrixWorld).project(camera);
        if (Math.abs(point.z) > 1 || Math.abs(point.x) > 1 + 8 / w || Math.abs(point.y) > 1 + 8 / h) continue;
        visible++;
        assert.equal(n, pos.count);
      }
    }
  }
  assert.ok(visible > 100 && empty > 8);
  assert.ok(bound.byteLength <= 66 * pos.count + 160);
  obj.geometry.dispose();
  assert.equal(bound.byteLength, 0);
});

test('Signed endpoints, custom draw ranges, prior hooks, invalidation and cleanup', () => {
  const data = new Int16Array([-32768, 0, -30000, 32767, 0, -30000, 32767, 32767, -1]);
  const obj = cloud(data), camera = new T.OrthographicCamera(-1, 1, 1, -1, .01, 4);
  obj.geometry.setDrawRange(1, 2);
  let calls = 0;
  const before = obj.onBeforeRender = function () { assert.equal(this, obj); calls++; };
  const after = obj.onAfterRender = function () {
    assert.equal(this, obj);
    assert.deepEqual(this.geometry.drawRange, { start: 1, count: 2 });
    calls++;
  };
  const handle = attachPointVisibility(obj, data, { scale: 1 / 32767, maxDiameterPx: 2 });
  assert.equal(draw(obj, camera), 2);
  camera.position.x = 8;
  assert.equal(draw(obj, camera), 0);
  obj.geometry.attributes.position.needsUpdate = true;
  assert.equal(draw(obj, camera), 2);
  assert.equal(calls, 6);
  handle.dispose();
  handle.dispose();
  assert.equal(obj.onBeforeRender, before);
  assert.equal(obj.onAfterRender, after);
});

test('Reject a mismatched input, a non-positive scale or a missing diameter bound', () => {
  const data = new Int16Array(6), obj = cloud(data);
  assert.throws(() => attachPointVisibility(obj, data.slice(), { maxDiameterPx: 1 }), TypeError);
  const partial = new Int16Array(4);
  assert.throws(() => attachPointVisibility(cloud(partial), partial, { maxDiameterPx: 1 }), RangeError);
  for (const options of [{}, { scale: 0, maxDiameterPx: 1 }, { maxDiameterPx: Infinity },
    { sliceMs: -1, maxDiameterPx: 1 }, { sliceMs: Infinity, maxDiameterPx: 1 },
    { stride: 4, maxDiameterPx: 1 }]) assert.throws(() => attachPointVisibility(obj, data, options), RangeError);
});

// Inject a clock that reaches the soft budget at every batch boundary. No
// wall-clock timing, renderer, or asynchronous test ordering is required.
function taskQueue(t) {
  const jobs = new Map();
  let time = 0, next = 0;
  t.mock.method(performance, 'now', () => (time += 2));
  t.mock.method(globalThis, 'setTimeout', (task, delay) => {
    assert.equal(delay, 0);
    assert.equal(jobs.size, 0);
    jobs.set(next, task);
    return next++;
  });
  t.mock.method(globalThis, 'clearTimeout', id => jobs.delete(id));
  return {
    get size() { return jobs.size; },
    peek() { return jobs.values().next().value; },
    step() {
      const [id, task] = jobs.entries().next().value;
      jobs.delete(id);
      task();
    }
  };
}

function deferred(lastVisible = false) {
  const data = new Int16Array(3073 * 3);
  for (let k = 0; k < data.length; k += 3) {
    data[k] = 30000;
    data[k + 2] = -16384;
  }
  if (lastVisible) data[data.length - 3] = 0;
  const obj = cloud(data), camera = new T.OrthographicCamera(-.25, .25, .25, -.25, .01, 2);
  const handle = attachPointVisibility(obj, data, { scale: 1 / 32767, maxDiameterPx: 8, sliceMs: 2 });
  return { obj, camera, handle, count: data.length / 3 };
}

test('A partial grid never hides the cloud and the final batch is included', t => {
  const queue = taskQueue(t);
  for (const lastVisible of [false, true]) {
    const { obj, camera, handle, count } = deferred(lastVisible);
    for (let i = 0; i < 4; i++) {
      assert.equal(queue.size, 1);
      assert.equal(handle.ready, false);
      assert.equal(draw(obj, camera), count);
      queue.step();
    }
    assert.equal(queue.size, 0);
    assert.equal(handle.ready, true);
    assert.equal(draw(obj, camera), lastVisible ? count : 0);
    obj.geometry.attributes.position.array = null;
    assert.equal(draw(obj, camera), count);
    assert.equal(handle.ready, false);
    assert.equal(handle.byteLength, 0);
  }
});

test('Disposal cancels the sole scheduled task, even before the first slice', t => {
  const queue = taskQueue(t);
  for (const early of [true, false]) {
    const { obj, camera, handle, count } = deferred();
    if (!early) queue.step();
    const stale = queue.peek();
    if (early) handle.dispose();
    else obj.geometry.dispose();
    assert.equal(queue.size, 0);
    stale();
    assert.equal(handle.ready, false);
    assert.equal(handle.byteLength, 0);
    assert.equal(queue.size, 0);
    assert.equal(draw(obj, camera), count);
    handle.dispose();
  }
});

test('Dropped, detached, replaced or updated source arrays cancel unfinished work', t => {
  const queue = taskQueue(t);
  for (const drop of [
    attr => { attr.array = null; },
    attr => { structuredClone(attr.array.buffer, { transfer: [attr.array.buffer] }); },
    attr => { attr.array = attr.array.slice(); },
    attr => { attr.needsUpdate = true; },
    (attr, geo) => geo.deleteAttribute('position')
  ]) {
    const { obj, camera, handle, count } = deferred();
    queue.step();
    assert.ok(handle.byteLength > 160);
    drop(obj.geometry.attributes.position, obj.geometry);
    queue.step();
    assert.equal(handle.ready, false);
    assert.equal(handle.byteLength, 0);
    assert.equal(queue.size, 0);
    assert.equal(draw(obj, camera), count);
  }
});
