// CPU only. Compare the spatial search with an independent Three.js projection.
import test from 'node:test';
import assert from 'node:assert/strict';
import { OrthographicCamera, PerspectiveCamera, Vector3, WebGPUCoordinateSystem } from 'three';
import { createSkyPicker } from '../engine/sky-picker.js';

function catalogue(count, stride) {
  const data = new Int16Array(count * stride);
  let seed = 177;
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    data[i] = seed >> 16;
  }
  return data;
}

function reference(data, spec, camera, nx, ny, w, h, radius, options = {}) {
  const { stride, scale, accept } = spec;
  const { origin = new Vector3(), minDepth = 0, limit = 5 } = options;
  const hits = [], point = new Vector3();
  for (let k = 0; k < data.length; k += stride) {
    const index = k / stride;
    if (accept && !accept(index)) continue;
    point.fromArray(data, k).multiplyScalar(scale).add(origin);
    const { x, y, z } = point;
    point.applyMatrix4(camera.matrixWorldInverse);
    const depth = -point.z;
    if (depth <= minDepth) continue;
    point.applyMatrix4(camera.projectionMatrix);
    if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || point.z > 1 ||
        point.z < (camera.coordinateSystem === WebGPUCoordinateSystem ? 0 : -1)) continue;
    const distPx = Math.hypot((point.x - nx) * w * .5, (point.y - ny) * h * .5);
    if (distPx <= radius) hits.push({ index, distPx, depth, x, y, z });
  }
  hits.sort((a, b) => a.distPx - b.distPx || a.depth - b.depth || a.index - b.index);
  return hits.slice(0, limit);
}

test('Invalid dimensions, empty data and disposal leave no spatial allocation', () => {
  const a = new Int16Array(12);
  assert.throws(() => createSkyPicker(new Uint16Array(3)), TypeError);
  for (const stride of [0, 2, 3.5, 5]) assert.throws(() => createSkyPicker(a, { stride }), RangeError);
  for (const scale of [0, -1, NaN, Infinity, '2']) assert.throws(() => createSkyPicker(a, { scale }), RangeError);
  assert.throws(() => createSkyPicker(a, { accept: true }), TypeError);
  const cam = new PerspectiveCamera(), empty = createSkyPicker(new Int16Array());
  assert.deepEqual(empty.pick(cam, 0, 0, 640, 320, 8), []);
  assert.equal(empty.byteLength, 0);
  const picker = createSkyPicker(a);
  for (const args of [
    [null, 0, 0, 640, 320, 8], [cam, NaN, 0, 640, 320, 8],
    [cam, 0, 0, 0, 320, 8], [cam, 0, 0, 640, 320, -1],
    [cam, 0, 0, 640, 320, 8, { limit: 0 }], [cam, 0, 0, 640, 320, 8, { origin: {} }]
  ]) assert.deepEqual(picker.pick(...args), []);
  assert.equal(picker.built, false);
  assert.equal(picker.byteLength, 0);
  picker.dispose();
  picker.dispose();
  assert.deepEqual(picker.pick(cam, 0, 0, 640, 320, 8), []);
});

test('Depth, ties, exact duplicates, a closed pixel radius and the viewport boundary', () => {
  const data = new Int16Array([
    0, 0, -40, 0, 0, -8, 0, 0, -8, 0, 0, 8, 0, 0, -160,
    1, 0, -4, 0, 2, -4, 8, 8, -8, 9, 8, -8, 0, 0, -1
  ]);
  const camera = new OrthographicCamera(-1, 1, 1, -1, .2, 10);
  const picker = createSkyPicker(data, { scale: .125 });
  const pick = (x, y, radius, options) => picker.pick(camera, x, y, 640, 320, radius, options);
  assert.deepEqual(pick(0, 0, 0).map(p => p.index), [1, 2, 0]);
  assert.deepEqual(pick(0, 0, 40).map(p => p.index), [1, 2, 0, 5, 6]);
  assert.deepEqual(pick(1, 1, 60).map(p => p.index), [7]);
  assert.deepEqual(pick(0, 0, 0, { minDepth: 1 }).map(p => p.index), [0]);
  assert.deepEqual(pick(0, 0, 0, { limit: 1, origin: [0, 0, -1] }),
    [{ index: 9, x: 0, y: 0, z: -1.125, distPx: 0, depth: 1.125 }]);
  const out = pick(0, 0, 40);
  const previous = new Set(out);
  assert.equal(pick(.03, 0, 60, { out }), out);
  assert.equal(out.length, 5);
  assert.equal(new Set(out).size, 5);
  assert.ok(out.every(hit => previous.has(hit)));
});

test('Every spatial level agrees with a full projected sort, including shifted and asymmetric cameras', () => {
  const perspective = new PerspectiveCamera(52, 16 / 9, .1, 1200);
  const portrait = new PerspectiveCamera(81, 390 / 844, 1, 960);
  portrait.setViewOffset(780, 844, 390, 0, 390, 844);
  const ortho = new OrthographicCamera(-415, 390, 280, -300, 60, 920);
  ortho.coordinateSystem = WebGPUCoordinateSystem;
  ortho.updateProjectionMatrix();
  for (const [count, stride] of [[255, 3], [257, 4], [4096, 3], [65535, 4], [65536, 3]]) {
    const data = catalogue(count, stride);
    const spec = { stride, scale: 600 / 32767, accept: i => i % 7 !== 2 };
    let calls = 0;
    const picker = createSkyPicker(data, { ...spec, accept: i => { calls++; return spec.accept(i); } });
    assert.equal(calls, 0);
    for (const [camera, w, h, cx, cy, cz] of [
      [perspective, 1280, 720, 117, 92, 175],
      [portrait, 390, 844, -235, 143, 764],
      [ortho, 844, 390, 285, 96, 330]
    ]) {
      camera.position.set(cx, cy, cz);
      camera.lookAt(12, -43, 61);
      camera.rotateZ(.24);
      camera.updateMatrixWorld();
      const options = { origin: new Vector3(-12.2, 56.4, -13), limit: 7, minDepth: .02 };
      for (const [x, y, r] of [[0, 0, 11], [-.97, .94, 37], [.43, -.73, 79], [.1, -.2, 420]]) {
        const args = [camera, x, y, w, h, r, options];
        assert.deepEqual(picker.pick(...args), reference(data, spec, ...args));
      }
    }
    assert.equal(calls, count);
    assert.equal(picker.size, count - Math.floor((count + 4) / 7));
    picker.dispose();
    assert.equal(picker.built, false);
    assert.equal(picker.size, 0);
    assert.equal(picker.byteLength, 0);
  }
});

test('Sparse matches on octant boundaries retain the original row numbers and all signed words', () => {
  const data = catalogue(70000, 4);
  data.set([-32768, 0, -1024, 5], 0);
  data.set([0, 0, -1024, 8], 4 * 65432);
  data.set([32767, -32768, -1024, 7], 4 * 69999);
  const saved = data.slice();
  const camera = new OrthographicCamera(-32768, 32768, 32768, -32768, 1, 32769);
  const picker = createSkyPicker(data, { stride: 4 });
  for (const [x, y, index] of [[-1, 0, 0], [0, 0, 65432], [32767 / 32768, -1, 69999]]) {
    const hits = picker.pick(camera, x, y, 1280, 720, 0);
    assert.equal(hits[0].index, index);
  }
  assert.deepEqual(data, saved);
});

test('The index stores one row number per accepted point and fixed tables, with no XYZ copy', () => {
  const data = catalogue(300017, 3);
  const picker = createSkyPicker(data, { scale: 600 / 32767 });
  assert.equal(picker.byteLength, 0);
  picker.pick(new PerspectiveCamera(), 0, 0, 1280, 720, 8);
  assert.equal(picker.size, 300017);
  assert.ok(picker.byteLength <= picker.size * 4 + 132000);
  const rejected = createSkyPicker(data, { accept: () => false });
  assert.deepEqual(rejected.pick(new PerspectiveCamera(), 0, 0, 1280, 720, 8), []);
  assert.equal(rejected.size, 0);
});

test('A crowded ray may reduce the search radius to zero without losing equal-distance hits', () => {
  const data = new Int16Array(8192 * 3);
  for (let i = 0; i < data.length; i += 3) data[i + 2] = -(1 + (i * 47) % 31000);
  data[2] = data[5001 * 3 + 2] = data[8000 * 3 + 2] = -1;
  const camera = new PerspectiveCamera(65, 1, .1, 33000);
  const spec = { stride: 3, scale: 1 };
  const picker = createSkyPicker(data, spec);
  const args = [camera, 0, 0, 640, 640, 100, { limit: 5 }];
  assert.deepEqual(picker.pick(...args), reference(data, spec, ...args));
});
