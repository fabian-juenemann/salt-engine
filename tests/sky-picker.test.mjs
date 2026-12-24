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

test('A rank judges every row in the disc before the limit applies', () => {
  const data = catalogue(20000, 3), spec = { stride: 3, scale: .02 };
  const camera = new PerspectiveCamera(52, 16 / 9, .1, 2000);
  camera.position.z = 900;
  camera.updateMatrixWorld();
  const picker = createSkyPicker(data, spec), w = 1280, h = 720;
  // Some rows are large symbols: they come first, but only inside their outline.
  const size = index => index % 97 ? 6 : 20 + index % 60;
  const rank = ({ index, distPx }) => distPx > size(index) ? Infinity : index % 97 ? 1 : 0;
  let behind = 0;
  for (const [nx, ny] of [[0, 0], [.1, -.2], [-.3, .15], [.02, .3]]) for (const limit of [1, 6]) {
    const all = reference(data, spec, camera, nx, ny, w, h, 80, { limit: Infinity });
    const wanted = all.filter(hit => rank(hit) < Infinity).sort((a, b) => rank(a) - rank(b) || a.distPx - b.distPx).slice(0, limit);
    const hits = picker.pick(camera, nx, ny, w, h, 80, { limit, rank });
    assert.deepEqual(hits.map(p => p.index), wanted.map(p => p.index));
    assert.ok(hits.length && hits.every(hit => hit.rank === rank(hit) && Math.abs(hit.x - data[hit.index * 3] * .02) < 1e-12));
    behind = Math.max(behind, all.findIndex(hit => hit.index === hits[0].index));
  }
  assert.ok(behind > 24, 'a symbol behind ' + behind + ' closer centres');
  for (const nothing of [NaN, null, undefined, '0', false]) assert.deepEqual(picker.pick(camera, 0, 0, w, h, 80, { rank: () => nothing }), []);
  assert.deepEqual(picker.pick(camera, 0, 0, w, h, 80, { rank: 1 }), []);
  // Without a rank the records and their order stay as they were, also in reused ones.
  assert.ok(!('rank' in picker.pick(camera, 0, 0, w, h, 80)[0]));
  const out = picker.pick(camera, 0, 0, w, h, 80, { rank }), first = out[0];
  assert.ok(out.length && out.every(hit => 'rank' in hit), out.length + ' hits');
  assert.deepEqual(picker.pick(camera, .1, -.2, w, h, 80, { out }), picker.pick(camera, .1, -.2, w, h, 80));
  assert.ok(out.includes(first) && out.every(hit => !('rank' in hit)), out.length + ' reused hits');
});

test('A rank function may ask the same picker about another place', () => {
  const data = catalogue(20000, 3), camera = new PerspectiveCamera(52, 16 / 9, .1, 2000);
  camera.position.z = 900;
  camera.updateMatrixWorld();
  const picker = createSkyPicker(data, { scale: .02 }), w = 1280, h = 720;
  const plain = ({ index, distPx }) => distPx + index % 7;
  const wanted = picker.pick(camera, 0, 0, w, h, 80, { limit: 6, rank: plain });
  const there = picker.pick(camera, .6, -.5, w, h, 40, { rank: plain }), near = picker.pick(camera, .6, -.5, w, h, 40);
  assert.ok(wanted.length === 6 && there.length && near.length);
  let calls = 0;
  const nested = hit => {
    const { index, distPx, depth, x, y, z } = hit;
    // One query with a rank of its own and one without.
    if (calls++ % 50 === 0) {
      assert.deepEqual(picker.pick(camera, .6, -.5, w, h, 40, { rank: plain }), there);
      assert.deepEqual(picker.pick(camera, .6, -.5, w, h, 40), near);
    }
    assert.deepEqual(hit, { index, distPx, depth, x, y, z });
    return plain(hit);
  };
  assert.deepEqual(picker.pick(camera, 0, 0, w, h, 80, { limit: 6, rank: nested }), wanted);
  assert.ok(calls > 60);
});

test('A margin reaches symbols whose centre lies just outside the viewport', () => {
  const data = catalogue(20000, 3), spec = { stride: 3, scale: .02 }, w = 1280, h = 720;
  const camera = new PerspectiveCamera(52, w / h, .1, 2000);
  camera.position.z = 700;
  camera.updateMatrixWorld();
  const picker = createSkyPicker(data, spec), rank = ({ distPx }) => distPx <= 12 ? 0 : Infinity;
  // The same place in a larger window sees everything around the smaller one.
  const m = 200, wide = camera.clone();
  wide.setViewOffset(w, h, -m, -m, w + 2 * m, h + 2 * m);
  let outside = 0;
  for (const [x, y] of [[1, 100], [1279, 350], [600, 1], [900, 719], [2, 2], [1278, 718], [640, 360]]) for (const margin of [0, 12, 60]) for (const limit of [3, 400]) {
    const nx = 2 * x / w - 1, ny = 1 - 2 * y / h, W = w + 2 * m, H = h + 2 * m;
    const across = index => { const p = new Vector3().fromArray(data, 3 * index).multiplyScalar(.02).project(camera); return Math.abs(p.x) <= 1 + 2 * margin / w && Math.abs(p.y) <= 1 + 2 * margin / h; };
    const all = reference(data, spec, wide, 2 * (x + m) / W - 1, 1 - 2 * (y + m) / H, W, H, 60, { limit: Infinity }).filter(hit => across(hit.index));
    outside += margin && all.some(hit => { const p = new Vector3(hit.x, hit.y, hit.z).project(camera); return Math.max(Math.abs(p.x), Math.abs(p.y)) > 1; }) ? 1 : 0;
    assert.deepEqual(picker.pick(camera, nx, ny, w, h, 60, { margin, limit }).map(p => p.index), all.slice(0, limit).map(p => p.index), [x, y, margin, limit].join());
    const near = all.filter(hit => hit.distPx <= 12).slice(0, limit);
    assert.deepEqual(picker.pick(camera, nx, ny, w, h, 60, { margin, limit, rank }).map(p => p.index), near.map(p => p.index), 'ranked ' + [x, y, margin, limit].join());
  }
  assert.ok(outside > 10, outside + ' views with a centre outside');
  // A symbol of 12 px, two pixels outside the left edge, under a tap one pixel inside.
  const one = createSkyPicker(new Int16Array([-642, 0, -10]), { scale: 1 }), flat = new OrthographicCamera(-640, 640, 360, -360, 1, 100);
  const tap = margin => one.pick(flat, -639 / 640, 0, w, h, 14, { margin, rank }).map(p => Math.round(p.distPx));
  assert.deepEqual([tap(undefined), tap(0), tap(1), tap(12)], [[], [], [], [3]]);
  for (const margin of [-1, NaN, Infinity, '12']) assert.deepEqual(tap(margin), []);
});

const wideView = () => {
  const camera = new PerspectiveCamera(52, 16 / 9, .1, 2000);
  camera.position.z = 900;
  camera.updateMatrixWorld();
  return camera;
};
const plain = ({ index, distPx }) => distPx + index % 7;

test('A nested query may use the output array of the outer one', () => {
  const data = catalogue(20000, 3), camera = wideView(), w = 1280, h = 720;
  const picker = createSkyPicker(data, { scale: .02 }), wanted = picker.pick(camera, 0, 0, w, h, 80, { limit: 6, rank: plain });
  const out = [];
  let calls = 0;
  const hits = picker.pick(camera, 0, 0, w, h, 80, { limit: 6, out, rank(hit) {
    const value = plain(hit);
    if (calls++ % 9 === 0) assert.ok(picker.pick(camera, .6, -.5, w, h, 40, { out, ...calls % 2 && { rank: plain } }).length);
    return value;
  } });
  assert.equal(hits, out);
  assert.deepEqual(hits, wanted);
  // The records of the array are used again.
  const before = new Set(out);
  assert.ok(picker.pick(camera, .1, 0, w, h, 80, { limit: 6, out, rank: plain }).every(hit => before.has(hit)));
});

test('A disposal inside the ranking ends the query with an empty result', () => {
  const data = catalogue(20000, 3), camera = wideView();
  for (const last of [1, 2, 40]) {
    const gone = createSkyPicker(data, { scale: .02 }), kept = [{ index: 1 }];
    let judged = 0;
    const result = gone.pick(camera, 0, 0, 1280, 720, 80, { out: kept, rank(hit) { if (++judged === last) gone.dispose(); return plain(hit); } });
    assert.deepEqual([result === kept, result.length, judged, gone.built], [true, 0, last, false]);
  }
});
