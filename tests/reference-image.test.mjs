import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PerspectiveCamera } from 'three';
import { ReferenceImage, sampleOffsets } from '../engine/reference-image.js';
import { Stage } from '../engine/runtime.js';

// Records what the accumulator asks of WebGL. The pictures themselves need a browser.
function fake({ float = true } = {}) {
  const moves = [], live = new Set(), stores = [], copies = [];
  const gl = new Proxy({ drawingBufferWidth: 8, drawingBufferHeight: 4,
    getExtension: () => float ? {} : null, getProgramParameter: () => true, getProgramInfoLog: () => '',
    uniform2i: (_, x, y) => moves.push([x, y]),
    texImage2D: (...a) => stores.push(a), copyTexImage2D: (...a) => stores.push(a), copyTexSubImage2D: (...a) => copies.push(a),
    readPixels: (x, y, w, h, f, t, out) => { for (let i = 0; i < w * h; i++) out.set([(i / w | 0) * 2, 2, 4, 4], 4 * i); }
  }, { get: (o, k) => k in o ? o[k] : /^create/.test(k) ? () => { const x = { k }; live.add(x); return x; } : /^delete/.test(k) ? x => live.delete(x) : /^[A-Z]/.test(k) ? k : () => ({}) });
  const camera = new PerspectiveCamera(50, 2, .1, 100), draws = [];
  camera.position.set(1, 2, 3); camera.updateMatrixWorld();
  const stage = { camera, time: 5, frame: 40, adaptive: true, step() { throw Error('The frame script must rest'); }, renderer: { getContext: () => gl, resetState() {} },
    draw(dt, ms) { if (this.step) this.step(); const c = this.camera; draws.push([dt, ms, c.projectionMatrix.elements[8], c.projectionMatrix.elements[9], c.projectionMatrix.clone().multiply(c.projectionMatrixInverse).elements[0]]); this.time += 1; this.frame++; } };
  return { stage, draws, moves, live, camera, gl, stores, copies };
}
test('offsets fill the pixel evenly around its centre', () => {
  for (const n of [1, 16, 64, 256]) {
    const q = sampleOffsets(n), cells = new Set(), side = Math.sqrt(n);
    let x = 0, y = 0;
    for (let i = 0; i < n; i++) { x += q[2 * i]; y += q[2 * i + 1]; assert.ok(Math.abs(q[2 * i]) < .54 && Math.abs(q[2 * i + 1]) < .54); cells.add((q[2 * i] * side + 99 | 0) + ',' + (q[2 * i + 1] * side + 99 | 0)); }
    assert.ok(Math.abs(x) + Math.abs(y) < 1e-9);
    if (n >= 64) assert.ok(cells.size > .6 * n, n + ': ' + cells.size);
  }
  assert.throws(() => sampleOffsets(0), RangeError);
});
test('samples move the projection, rest the frame script and restore the view', async () => {
  const { stage, draws, moves, live, camera } = fake(), before = camera.projectionMatrix.clone(), inverse = camera.projectionMatrixInverse.clone(), step = stage.step;
  const image = new ReferenceImage(stage, { samples: 49 }), calls = [];
  const picture = await image.take({ block: 10, each: n => calls.push(n) });
  assert.equal(draws.length, 49);
  assert.deepEqual(calls, [10, 20, 30, 40, 49]);
  assert.ok(draws.every(d => d[0] === 0 && d[1] === 0 && Math.abs(d[4] - 1) < 1e-9));
  assert.ok(camera.projectionMatrix.equals(before) && camera.projectionMatrixInverse.equals(inverse) && stage.step === step && stage.time === 5);
  // Every whole step within three pixels once. What is left of the projection is a part of a pixel with mean zero.
  assert.equal(new Set(moves.map(String)).size, 49);
  assert.ok(moves.flat().every(v => Math.abs(v) <= 3));
  let x = 0;
  draws.forEach((d, i) => { const part = -(d[2] - before.elements[8]) * 8 / 2 - moves[i][0]; assert.ok(Math.abs(part) < .54); x += part; });
  assert.ok(Math.abs(x) < 1e-9);
  // Sums are divided by their count and the first row is the top.
  assert.deepEqual([picture.width, picture.height, ...picture.data.slice(0, 3), picture.data.at(-3)], [8, 4, 1.5, .5, 1, 0]);
  image.dispose(); image.dispose();
  assert.equal([...live].filter(x => !/Shader/.test(x.k)).length, 0);
  await assert.rejects(image.take(), /disposed/);
});
test('halves, failed frames and wrong settings', async () => {
  const { stage, draws, camera } = fake(), image = new ReferenceImage(stage, { samples: 8, spread: 0 }), before = camera.projectionMatrix.clone();
  await image.take({ from: 0, to: 4 }); await image.take({ from: 4, to: 8 });
  assert.equal(new Set(draws.map(d => d[2])).size, 8);
  stage.draw = () => { throw Error('lost'); };
  await assert.rejects(image.take(), /lost/);
  assert.ok(camera.projectionMatrix.equals(before) && typeof stage.step === 'function');
  await assert.rejects(image.take({ from: 4, to: 4 }), RangeError);
  assert.throws(() => new ReferenceImage(stage, { samples: 0 }), RangeError);
  assert.throws(() => new ReferenceImage(stage, { spread: 40 }), RangeError);
  assert.throws(() => new ReferenceImage({}), TypeError);
  assert.throws(() => new ReferenceImage(fake({ float: false }).stage), /float/);
});
test('the canvas is copied into one texture without alpha', async () => {
  const { stage, stores, copies } = fake(), image = new ReferenceImage(stage, { samples: 16 });
  await image.take(); await image.take();
  // The frame and the two sums, once for both captures. An opaque canvas cannot be copied into RGBA.
  assert.deepEqual(stores.map(a => a[2]), ['RGB8', 'RGBA32F', 'RGBA32F']);
  assert.equal(copies.length, 32);
  assert.deepEqual(copies[0].slice(1), [0, 0, 0, 0, 0, 8, 4]);
});
test('a canvas without pixels or with a new size ends the capture and leaves the Stage as it was', async () => {
  const { stage, gl, camera } = fake(), image = new ReferenceImage(stage, { samples: 8 }), before = camera.projectionMatrix.clone();
  gl.drawingBufferWidth = 0;
  await assert.rejects(image.take(), /no pixels/);
  gl.drawingBufferWidth = 8;
  await assert.rejects(image.take({ block: 2, each: n => { if (n === 4) gl.drawingBufferWidth = 16; } }), /changed its size/);
  assert.ok(camera.projectionMatrix.equals(before) && stage.adaptive === true && stage.frame === 40 && stage.time === 5);
  assert.equal((await image.take()).width, 16);
});
test('a pending change of resolution waits until the capture is over', async () => {
  const { stage, gl } = fake(), image = new ReferenceImage(stage, { samples: 8 }), draw = stage.draw;
  stage.draw = function (...a) { if (this.adaptive) gl.drawingBufferWidth = 6; return draw.apply(this, a); };
  assert.equal((await image.take()).width, 8);
  assert.equal(stage.adaptive, true);
});
test('dispose during a capture and a second capture of the Stage are refused', async () => {
  const { stage, draws } = fake(), image = new ReferenceImage(stage, { samples: 8 }), other = new ReferenceImage(stage, { samples: 4 });
  let go; const first = image.take({ block: 2, each: () => new Promise(f => { go = f; }) });
  await assert.rejects(image.take(), /under way/);
  await assert.rejects(other.take(), /under way/);
  assert.equal(draws.length, 2);
  image.dispose(); go();
  await assert.rejects(first, /disposed/);
  assert.equal(draws.length, 2);
  assert.equal(stage.adaptive, true);
  assert.equal((await other.take()).width, 8);
});
test('the frame number returns, and a camera moved by before() still gets its shift', async () => {
  const { stage, draws, moves, camera } = fake(), image = new ReferenceImage(stage, { samples: 8 }), seen = [], draw = stage.draw;
  stage.draw = function (...a) { seen.push(this.frame); return draw.apply(this, a); };
  await image.take({ before: () => camera.updateProjectionMatrix() });
  assert.equal(stage.frame, 40);
  assert.equal(new Set(seen).size, 8);
  const plain = camera.projectionMatrix.elements[8];
  draws.forEach((d, i) => assert.ok(Math.abs(-(d[2] - plain) * 4 - moves[i][0]) < .54));
  assert.ok(moves.some(m => m[0] !== 0));
});
test('dispose inside before() or a task of the Stage ends the capture before the next sample is added', async () => {
  for (const inside of ['before', 'draw']) {
    const { stage, gl, moves, copies, draws } = fake(), image = new ReferenceImage(stage, { samples: 8 }), draw = stage.draw;
    if (inside === 'draw') stage.draw = function (...a) { draw.apply(this, a); if (this.frame === 43) { image.dispose(); gl.drawingBufferWidth++; } };
    await assert.rejects(image.take({ before: n => { if (inside === 'before' && n === 2) image.dispose(); } }), /disposed/);
    assert.deepEqual([moves.length, copies.length, draws.length], [2, 2, inside === 'draw' ? 3 : 2], inside);
    assert.ok(stage.adaptive === true && stage.frame === 40 && stage.time === 5);
  }
});
test('a camera that before() puts in place gets the shift and is restored', async () => {
  const { stage, draws, moves, camera } = fake(), image = new ReferenceImage(stage, { samples: 8 }), next = new PerspectiveCamera(30, 2, .1, 100);
  const old = camera.projectionMatrix.clone(), fresh = next.projectionMatrix.clone(), inverse = next.projectionMatrixInverse.clone();
  await image.take({ before: () => { stage.camera = next; } });
  draws.forEach((d, i) => assert.ok(Math.abs(-(d[2] - fresh.elements[8]) * 4 - moves[i][0]) < .54 && Math.abs(d[4] - 1) < 1e-9));
  assert.ok(new Set(draws.map(d => d[2])).size === 8);
  assert.ok(camera.projectionMatrix.equals(old) && next.projectionMatrix.equals(fresh) && next.projectionMatrixInverse.equals(inverse));
  await assert.rejects(image.take({ before: () => { stage.camera = {}; } }), /perspective camera/);
  assert.equal(stage.frame, 40);
});
test('the documented way frees the timer of a Stage for good', () => {
  const text = readFileSync(new URL('../docs/picture-proof.md', import.meta.url), 'utf8');
  assert.ok(text.includes('stage.quality(1)') && !/stage\.timer\s*=/.test(text));
  const live = new Set(), canvas = new EventTarget();
  const gl = { isContextLost: () => false, getExtension: () => ({ TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 }), getParameter: () => false, getQueryParameter: () => 0,
    createQuery() { const q = {}; live.add(q); return q; }, deleteQuery: q => live.delete(q), beginQuery() {}, endQuery() {} };
  const stage = new Stage({ width: 64, height: 64, autoResize: false, autoHide: false,
    renderer: { domElement: canvas, getContext: () => gl, info: { render: {}, reset() {} }, setSize() {}, setPixelRatio() {}, render() {} } });
  try {
    stage.draw(1 / 60);
    assert.ok(stage.timer && live.size > 0);
    stage.quality(1);
    assert.equal(stage.timer, null);
    assert.equal(live.size, 0);
    canvas.dispatchEvent(new Event('webglcontextlost')); canvas.dispatchEvent(new Event('webglcontextrestored'));
    assert.equal(stage.timer, null);
  } finally { stage.dispose(); }
});
