import test from 'node:test';
import assert from 'node:assert/strict';
import { FrameStats, Stage } from '../engine/runtime.js';
import { createGpuSampleCursor } from '../engine/gpu-samples.js';

function drain(reader) {
  const values = [];
  for (let count = 0; count <= 300; count++) {
    const ms = reader.read();
    if (!ms) return values;
    values.push(ms);
  }
  assert.fail('the reader must stop at the live end');
}

test('one result is never counted again and a missing timer never reports CPU time', () => {
  const stats = new FrameStats();
  const reader = createGpuSampleCursor(stats);
  for (const empty of [null, undefined, {}, { lastGpu: 21 }]) {
    const absent = createGpuSampleCursor(empty);
    absent.reset();
    assert.equal(absent.read(), 0);
  }
  for (const ms of [NaN, Infinity, -10, 0, 5000]) stats.gpuSample(ms);
  for (let i = 0; i < 80; i++) stats.add(16, 8);
  assert.equal(reader.read(), 0);
  stats.gpuSample(21);
  assert.equal(reader.read(), 21);
  for (let i = 0; i < 132; i++) assert.equal(reader.read(), 0);
  assert.equal(stats.lastGpu, 21);
  stats.gpuSample(21);
  assert.equal(reader.read(), 21);
});

test('batches retain order, real repetitions and independent reader positions', () => {
  const stats = new FrameStats(8);
  stats.gpuSample(31);
  const a = createGpuSampleCursor(stats), b = createGpuSampleCursor(stats);
  assert.equal(a.read(), 0);
  for (const ms of [4, 4, 4, 23]) stats.gpuSample(ms);
  assert.equal(a.read(), 4);
  assert.deepEqual(drain(b), [4, 4, 4, 23]);
  assert.deepEqual(drain(a), [4, 4, 23]);
  stats.gpuSample(16.2000001);
  assert.equal(a.read(), 16.2000001);
  b.reset();
  assert.equal(b.read(), 0);
  assert.equal(stats.j, 6);
});

test('a late reader skips overwritten entries and tracks a wrapped ring', () => {
  const stats = new FrameStats(3), reader = createGpuSampleCursor(stats);
  for (let i = 1; i <= 8; i++) stats.gpuSample(i);
  assert.equal(reader.read(), 6);
  stats.gpuSample(9);
  assert.deepEqual(drain(reader), [7, 8, 9]);
  for (let i = 10; i <= 17; i++) stats.gpuSample(i);
  assert.deepEqual(drain(reader), [15, 16, 17]);
});

test('invalidation keeps history for reports but never replays it to a controller', () => {
  const stats = new FrameStats(5), reader = createGpuSampleCursor(stats);
  for (const ms of [30, 31, 32]) stats.gpuSample(ms);
  assert.equal(reader.read(), 30);
  stats.invalidate();
  assert.equal(stats.j, 3);
  assert.equal(stats.gpuStart, 3);
  assert.equal(stats.lastGpu, 0);
  assert.equal(stats.read().gpu.mean, 31);
  stats.gpuSample(9);
  stats.gpuSample(8);
  assert.deepEqual(drain(reader), [9, 8]);
  stats.gpuSample(32);
  stats.reset();
  assert.equal(stats.gpuStart, 0);
  for (const ms of [6, 6, 5]) stats.gpuSample(ms);
  assert.deepEqual(drain(reader), [6, 6, 5]);
  stats.invalidate();
  assert.equal(reader.read(), 0);
});

test('a skipped frame drops queued timings without changing another reader', () => {
  const stats = new FrameStats(5), a = createGpuSampleCursor(stats), b = createGpuSampleCursor(stats);
  stats.gpuSample(15);
  stats.gpuSample(40);
  assert.equal(a.read(false), 0);
  assert.equal(a.read(), 0);
  stats.gpuSample(5);
  assert.deepEqual(drain(a), [5]);
  assert.deepEqual(drain(b), [15, 40, 5]);
});

test('older statistics without an epoch boundary safely drop the first unknown batch', () => {
  const stats = new FrameStats(), reader = createGpuSampleCursor(stats);
  stats.gpuSample(40);
  stats.invalidate();
  delete stats.gpuStart;
  stats.gpuSample(5);
  assert.equal(reader.read(), 0);
  stats.gpuSample(7);
  assert.equal(reader.read(), 7);
});

test('a bounded reference queue agrees under irregular arrivals, resets and pauses', () => {
  const stats = new FrameStats(7), reader = createGpuSampleCursor(stats), pending = [];
  for (let i = 1; i <= 384; i++) {
    if (i % 23 === 0) { stats.invalidate(); pending.length = 0; }
    if (i % 59 === 0) { stats.reset(); pending.length = 0; }
    const n = i % 9 === 0 ? 8 : i % 4 === 0 ? 2 : 0;
    for (let j = 0; j < n; j++) {
      const ms = (i * 13 + j) % 42 + 1;
      stats.gpuSample(ms);
      pending.push(ms);
      if (pending.length > stats.capacity) pending.shift();
    }
    const valid = i % 19 !== 0;
    if (!valid) pending.length = 0;
    assert.equal(reader.read(valid), pending.shift() ?? 0);
  }
  assert.deepEqual(drain(reader), pending);
});

test('Stage forwards delayed queries once and clears them on disjoint or timer loss', () => {
  const ext = { TIME_ELAPSED_EXT:1, GPU_DISJOINT_EXT:2 };
  const canvas = new EventTarget(), samples = [];
  let ready = false, disjoint = false, enabled = true, duration = 0, reads = 0;
  const gl = {
    QUERY_RESULT_AVAILABLE:3, QUERY_RESULT:4,
    isContextLost: () => false, getExtension: () => enabled ? ext : null,
    createQuery: () => ({}), endQuery() {}, deleteQuery() {},
    // Two timing segments per draw, setup and scene.
    beginQuery(_, query) { query.ns = duration * 500000; },
    getQueryParameter(query, key) {
      if (key === this.QUERY_RESULT_AVAILABLE) return ready;
      assert.ok(ready && !disjoint);
      reads++;
      return query.ns;
    },
    getParameter(key) { assert.equal(key, ext.GPU_DISJOINT_EXT); return disjoint; }
  };
  const renderer = {
    domElement:canvas, getContext:() => gl, info:{ render:{}, reset() {} },
    setSize() {}, setPixelRatio() {}, render() {}
  };
  const stage = new Stage({ renderer, width:64, height:64, measure:true, adaptive:false,
    autoResize:false, autoHide:false });
  try {
    const reader = createGpuSampleCursor(stage.stats);
    stage.use(() => samples.push(reader.read()));
    function draw(ms) { duration = ms; stage.draw(1 / 60); }
    draw(5); draw(7); draw(9);
    assert.equal(reads, 0);
    ready = true;
    draw(11);
    ready = false;
    draw(13); draw(15); draw(17);
    assert.equal(reads, 6);
    assert.deepEqual(samples, [0, 0, 0, 5, 7, 9, 0]);
    ready = disjoint = true;
    draw(19);
    assert.equal(reads, 6);
    assert.equal(samples.at(-1), 0);
    disjoint = false;
    draw(20);
    assert.equal(samples.at(-1), 19);
    canvas.dispatchEvent(new Event('webglcontextlost'));
    enabled = false;
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    draw(21); draw(22);
    assert.deepEqual(samples.slice(-2), [0, 0]);
    canvas.dispatchEvent(new Event('webglcontextlost'));
    enabled = true;
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    draw(23); draw(24);
    assert.deepEqual(samples.slice(-2), [0, 23]);
  } finally { stage.dispose(); }
});
