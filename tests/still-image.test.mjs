// Run with node --test tests/still-image.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CustomBlending, HalfFloatType, NoBlending, PerspectiveCamera, Scene, Vector2, Vector3 } from 'three';
import { LensPass } from '../engine/lens.js';
import { LensGlare } from '../engine/glare.js';
import { ToneCurve, toneFunction } from '../engine/tone.js';
import { STILL_SAMPLES, StillImage, stillPattern } from '../engine/still-image.js';
import { settling } from '../engine/steady-marks.js';
import { Recede } from '../engine/recede.js';
import { beginCapture, captureGuardCount, endCapture } from '../engine/capture-scope.js';

const tick = () => new Promise(resolve => setImmediate(resolve));

// A real LensPass on a renderer that only writes down its draws, in a loop that counts frames as Stage does.
function fixture(t, { parallel = true, float = true, rests = true } = {}) {
  let target = null;
  const jobs = [], log = [], canvas = new EventTarget(), camera = new PerspectiveCamera(65, 16 / 9, .1, 200);
  const names = new Set([float && 'EXT_color_buffer_float', parallel && 'KHR_parallel_shader_compile']);
  const gl = { LINK_STATUS: 1, linked: true, getProgramParameter() { return this.linked; } };
  const programs = new WeakMap();
  const renderer = {
    isWebGLRenderer: true, domElement: canvas, getDrawingBufferSize: size => size.set(256, 144),
    extensions: { has: name => names.has(name) }, getContext: () => gl,
    properties: { get: material => ({ currentProgram: programs.get(material) }) },
    xr: { enabled: false }, toneMapping: 4, outputColorSpace: 'srgb', autoClear: true, autoClearDepth: true, autoClearColor: true,
    getRenderTarget: () => target, setRenderTarget(value) { target = value; },
    getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    render(object, view) {
      const m = object.material;
      log.push({ target, material: m, blending: m?.blending, alpha: m?.blendAlpha, dither: lens.uniforms.lensFilm.value.x,
        shift: lens.jitter.toArray(), settling: settling.value, look: still && m === still._show ? m.uniforms.stillLook.value.toArray() : null,
        projection: object === stage.scene ? view.projectionMatrix.toArray() : null });
    },
    compileAsync(mesh) {
      const material = mesh.material;
      return new Promise((resolve, reject) => jobs.push({ material, reject, resolve() { programs.set(material, { program: {} }); resolve(); } }));
    }
  };
  let still = null;
  const lens = new LensPass(renderer, { bloom: .2 });
  const stage = {
    renderer, scene: new Scene(), camera, canvas, pass: lens, dimensions: new Vector2(256, 144), output: new Vector2(256, 144),
    time: 0, frame: 0, remaining: 0, requests: 0, continuous: false, lost: false, disposed: false, step: null, tasks: new Set(), governor: null, _cut: 0, _frameCut: false,
    request(n = 1) { this.requests++; this.remaining = Math.max(this.remaining, n); return this; },
    _wake() {},
    draw(dt = 0) { this.frame++; this.time += dt; this.step?.(dt); for (const task of this.tasks) task(this, dt); lens.render(this); this._frameCut = this._cut > 0; if (this._cut > 0) this._cut--; this.governor?.skip(); }
  };
  camera.position.z = 5; camera.updateMatrixWorld();
  if (rests) still = new StillImage(stage);
  const view = { rest: true, steps: 0, more: [] };
  stage.step = () => { view.steps++; if (still) view.more.push(still.update(view.rest)); };
  // Draw like the Stage loop until nothing is left. Returns the number of frames.
  const run = (limit = 200) => { let n = 0; while (stage.remaining && n < limit) { stage.remaining--; stage.draw(1 / 60); n++; } return n; };
  const ready = async () => { while (jobs.length) { jobs.shift().resolve(); await tick(); } await tick(); };
  t?.after(() => { still?.dispose(); lens.dispose(); });
  return { renderer, lens, stage, still, view, jobs, log, names, gl, canvas, run, ready, camera,
    scenes: () => log.filter(e => e.projection), shown: () => log.filter(e => e.target === null && !e.projection) };
}

test('the offsets have the centre as mean and use every row and column of the pixel once', () => {
  assert.equal(STILL_SAMPLES, 13);
  for (const n of [5, 9, 13, 17]) {
    const q = stillPattern(n), x = [], y = [];
    assert.deepEqual([...q.slice(0, 2)], [0, 0], 'the first frame is the live picture');
    for (let i = 0; i < n; i++) { x.push(Math.round(q[2 * i] * n)); y.push(Math.round(q[2 * i + 1] * n)); }
    const all = Array.from({ length: n }, (_, i) => i - (n - 1) / 2);
    assert.deepEqual(x.toSorted((a, b) => a - b), all);
    assert.deepEqual(y.toSorted((a, b) => a - b), all);
    for (let i = 1; i < n; i += 2) {
      assert.equal(q[2 * i], -q[2 * i + 2]);
      assert.equal(q[2 * i + 1], -q[2 * i + 3]);
    }
  }
  assert.throws(() => stillPattern(8), /5, 9, 13 or 17/);
});

test('a view at rest draws its frames once and then none', async t => {
  const { stage, still, view, log, lens, run, ready, scenes, shown } = fixture(t);
  await Promise.all([still.prepare(), ready()]);
  const requests = stage.requests;
  stage.request();
  assert.equal(run(), 13);
  assert.equal(stage.remaining, 0);
  assert.equal(stage.requests, requests + 1, 'its own frames are not requests of the application');
  assert.deepEqual(view.more, [...Array(12).fill(true), false]);
  assert.equal(still.settled, true);
  assert.equal(still.settling, false);
  assert.equal(still.bytes, 0, 'the canvas has the picture, the buffer is free');
  assert.deepEqual(lens.jitter.toArray(), [0, 0]);
  assert.deepEqual(scenes().map(e => e.settling), [0, ...Array(12).fill(1)], 'a view that was not on the canvas yet starts with its live look');
  assert.equal(settling.value, 0);
  assert.ok(log.every(e => e.projection || !e.settling), 'only the scene is drawn that way');
  // One draw into the mean and one onto the canvas per frame.
  const means = log.filter(e => e.material?.name.endsWith('at rest'));
  assert.equal(means.length, 13);
  assert.equal(shown().length, 13);
  assert.equal(means[0].blending, NoBlending);
  assert.ok(means.slice(1).every((e, i) => e.blending === CustomBlending && Math.abs(e.alpha - 1 / (i + 2)) < 1e-12));
  assert.equal(new Set(means.map(e => e.target)).size, 1);
  assert.equal(means[0].target.texture.type, HalfFloatType);
  assert.equal(means[0].target.depthBuffer, false);
  assert.ok(means.every(e => e.dither === 0), 'the mean holds no dither');
  assert.ok(lens.uniforms.lensFilm.value.x > 0);
  assert.ok(shown().every(e => e.look[0] === lens.uniforms.lensFilm.value.x));
  // The first picture is the live one. The sharpening grows with the mean.
  assert.equal(shown()[0].look[1], 0);
  assert.ok(shown().every((e, i, a) => !i || e.look[1] > a[i - 1].look[1]));
  assert.deepEqual(scenes().map(e => e.shift), Array.from({ length: 13 }, (_, i) => [...stillPattern().slice(2 * i, 2 * i + 2)]));
  // Another request, for example from a focus event: the picture starts again and ends the same.
  stage.request(2);
  assert.equal(run(), 14, 'the first of two requested frames is live');
  assert.equal(still.settled, true);
});

test('steady points leave the smoothing of every frame to the mean once the view has been shown', async t => {
  const { stage, still, run, ready, scenes, camera } = fixture(t);
  await Promise.all([still.prepare(), ready()]);
  const drawn = draw => { const from = scenes().length; draw(); return scenes().slice(from).map(e => e.settling); };
  // Two frames, as after an input: the live one, then a picture without a steady frame in it.
  assert.deepEqual(drawn(() => { stage.request(2); run(); }), [0, ...Array(13).fill(1)]);
  assert.deepEqual(drawn(() => { stage.request(); run(); }), Array(13).fill(1), 'the same again after one request');
  // An application that asks for one frame per step of a movement sees steady points in each of them.
  assert.deepEqual(drawn(() => { for (let i = 0; i < 3; i++) { camera.position.x += .01; camera.updateMatrixWorld(); stage.request(); stage.remaining--; stage.draw(1 / 60); } }), [0, 0, 0]);
  run();
  // A saved image never holds one, also of a view that nobody saw.
  camera.position.x += .01; camera.updateMatrixWorld();
  assert.deepEqual(drawn(() => assert.equal(still.take(), true)), Array(13).fill(1));
  assert.equal(settling.value, 0);
});

test('a cut, another size and a lost context start with a live look again', async t => {
  const { stage, still, lens, run, ready, scenes, canvas } = fixture(t);
  await Promise.all([still.prepare(), ready()]);
  const first = change => { stage.request(); run(); change(); const from = scenes().length; stage.request(); run(); return scenes().slice(from).map(e => e.settling); };
  assert.deepEqual(first(() => {}), Array(13).fill(1));
  assert.deepEqual(first(() => lens.cut()), [0, ...Array(12).fill(1)], 'another picture from the same camera');
  // The same projection in another number of pixels: of the frames, and of the canvas alone.
  assert.deepEqual(first(() => lens.view.set(200, 112)), [0, ...Array(12).fill(1)]);
  assert.deepEqual(first(() => stage.output.set(512, 288)), [0, ...Array(12).fill(1)]);
  assert.deepEqual(first(() => {}), Array(13).fill(1));
  assert.equal(still.settled, true);
  // The canvas is empty after a loss. The programs link first, so that a frame of 13 is the first one that counts.
  stage.request(); run(); stage.lost = true; canvas.dispatchEvent(new Event('webglcontextlost'));
  stage.lost = false; canvas.dispatchEvent(new Event('webglcontextrestored'));
  await Promise.all([still.prepare(), ready()]);
  const from = scenes().length; stage.remaining = 0; stage.request(); run();
  assert.deepEqual(scenes().slice(from).map(e => e.settling), [0, ...Array(12).fill(1)]);
});

test('a view drawn inside a shifted frame has steady points of its own', async t => {
  const guards = captureGuardCount(), outer = fixture(t), inner = fixture(t);
  for (const f of [outer, inner]) await Promise.all([f.still.prepare(), f.ready()]);
  const seen = [], { render } = outer.renderer; let inside = null;
  outer.renderer.render = (object, view) => { if (object === outer.stage.scene) { const before = settling.value; inside(); seen.push([before, settling.value]); } render(object, view); };
  const frames = draw => { inside = draw; seen.length = 0; const from = inner.log.length; outer.stage.request(); assert.equal(outer.run(), 13); assert.equal(settling.value, 0); return inner.log.slice(from).filter(e => e.projection).map(e => e.settling); };
  outer.stage.request(); inside = () => {}; outer.run();
  // A mirror, a probe or a second picture reads its points as in motion. Nothing averages it.
  const captured = []; frames(() => { beginCapture(); beginCapture(); captured.push(settling.value); endCapture(); captured.push(settling.value); endCapture(); });
  assert.deepEqual(captured, Array(26).fill(0)); assert.deepEqual(seen, Array(13).fill([1, 1]), 'the frame goes on as it was');
  // A second Stage with a still image, live and finished at once.
  inner.view.rest = false; assert.deepEqual(frames(() => inner.stage.draw(0)), Array(13).fill(0)); assert.deepEqual(seen, Array(13).fill([1, 1]));
  assert.deepEqual(frames(() => assert.equal(inner.still.take(), true)), Array(169).fill(1)); assert.deepEqual(seen, Array(13).fill([1, 1]));
  // A frame that fails leaves nothing behind.
  outer.stage.request(); inside = () => { throw Error('lost'); }; assert.throws(() => outer.run(), /lost/); assert.equal(settling.value, 0);
  assert.equal(captureGuardCount(), guards + 1, 'one switch, one guard'); outer.still.dispose(); inner.still.dispose(); assert.equal(captureGuardCount(), guards);
});

test('nothing that happens inside a shifted frame changes how it reads its points', async t => {
  // What is done there, and the switch as each picture inside saw it. first: the other still image is older than the one that draws.
  for (const [name, first, other, act] of [
    ['a picture without a still image', false, { rests: false }, f => f.stage.draw(0)],
    ['the same inside a mirror', false, { rests: false }, f => { beginCapture(); f.stage.draw(0); assert.equal(settling.value, 0); endCapture(); }],
    ['an older still image goes inside a mirror', true, {}, f => { beginCapture(); f.still.dispose(); assert.equal(settling.value, 0); endCapture(); }],
    ['a newer one goes inside a mirror', false, {}, f => { beginCapture(); f.still.dispose(); assert.equal(settling.value, 0); endCapture(); }],
    ['one comes inside a mirror', false, { rests: false }, f => { beginCapture(); const more = new StillImage(f.stage); assert.equal(settling.value, 0); endCapture(); assert.equal(settling.value, 1); more.dispose(); }]
  ]) {
    const early = first ? fixture(t, other) : null, outer = fixture(t), inner = early ?? fixture(t, other), { render } = outer.renderer; let done = 0;
    for (const f of [outer, inner]) await Promise.all([f.still?.prepare(), f.ready()]);
    outer.renderer.render = (object, view) => {
      if (object === outer.stage.scene && settling.value && done++ < 1) { act(inner); assert.equal(settling.value, 1, `${name}: the frame goes on as it was`); }
      render(object, view);
    };
    outer.stage.request(); assert.equal(outer.run(), 13); assert(done > 0); assert.equal(settling.value, 0, name);
    assert(inner.scenes().every(e => e.settling === 0), `${name}: nothing averages the picture inside`);
    outer.still.dispose(); inner.still?.dispose();
  }
});

test('a shift moves the image by that part of a pixel', async t => {
  const { stage, still, lens, run, ready, scenes, camera: c } = fixture(t);
  await Promise.all([still.prepare(), ready()]);
  const before = c.projectionMatrix.clone(), inverse = c.projectionMatrixInverse.clone();
  stage.request(); run();
  assert.ok(c.projectionMatrix.equals(before) && c.projectionMatrixInverse.equals(inverse), 'the camera of the application is untouched');
  for (const p of [new Vector3(.3, -.2, -4), new Vector3(-2, 1, -90)]) {
    const at = matrix => { const q = p.clone().applyMatrix4(matrix); return [(q.x * .5 + .5) * lens.view.x, (q.y * .5 + .5) * lens.view.y]; };
    const [x, y] = at(before);
    for (const e of scenes()) {
      const [u, v] = at(c.projectionMatrix.clone().fromArray(e.projection));
      assert.ok(Math.abs(x - u - e.shift[0]) < 1e-6 && Math.abs(y - v - e.shift[1]) < 1e-6);
    }
  }
});

test('movement, requests and cuts show the live picture at once', async t => {
  const { stage, still, view, lens, run, ready, log, camera } = fixture(t);
  await Promise.all([still.prepare(), ready()]);
  const settleTo = n => { stage.request(); while (still.count < n) { stage.remaining--; stage.draw(1 / 60); } };
  const live = () => log.at(-1).target === null && log.at(-1).material.name !== 'Salt still image' && lens.jitter.lengthSq() === 0;
  // The scene moves again.
  settleTo(5); assert.ok(still.bytes > 0);
  view.rest = false; stage.draw(1 / 60);
  assert.ok(live()); assert.equal(still.count, 0); assert.equal(still.bytes, 0);
  view.rest = true; stage.remaining = 0;
  // Input asks for two frames: the first is live, the second starts a new picture.
  settleTo(5); stage.request(2);
  stage.remaining--; stage.draw(1 / 60);
  assert.ok(live()); assert.equal(still.count, 0);
  stage.remaining--; stage.draw(1 / 60);
  assert.equal(still.count, 1); assert.equal(log.at(-1).look[1], 0);
  assert.equal(run(), 12);
  // The camera moved and nobody asked for a frame: this frame starts again and the rest follows.
  settleTo(4); camera.position.x += .1; camera.updateMatrixWorld();
  stage.remaining--; stage.draw(1 / 60);
  assert.equal(still.count, 1); assert.equal(log.at(-1).look[1], 0);
  assert.equal(run(), 12); assert.equal(still.settled, true);
  // Another size.
  settleTo(4); stage.output.set(300, 170); lens.resize?.(256, 144);
  stage.remaining--; stage.draw(1 / 60);
  assert.equal(still.count, 1); assert.equal(still.target.width, 300);
  run();
  settleTo(4); lens.cut();
  assert.equal(still.count, 0); assert.equal(still.bytes, 0);
});

test('a view that never quite stops ends as a live picture', async t => {
  const { stage, still, run, ready, camera, view } = fixture(t);
  await Promise.all([still.prepare(), ready()]);
  const step = stage.step;
  stage.step = dt => { camera.position.x += 1e-3; camera.updateMatrixWorld(); step(dt); };
  stage.request();
  const n = run();
  assert.ok(n <= 2 * still.samples + 1, n + ' frames');
  assert.equal(stage.remaining, 0);
  assert.equal(still.count, 0);
  assert.equal(view.more.at(-1), false);
});

test('programs link in the background, and the picture settles once they are ready', async t => {
  const { stage, still, run, jobs, ready, log } = fixture(t);
  stage.request();
  assert.equal(run(), 1, 'one live frame, no waiting loop');
  assert.equal(still.count, 0);
  assert.equal(jobs.length, 2);
  await ready();
  assert.equal(stage.remaining, 1, 'the finished programs ask for one frame');
  assert.equal(run(), 13);
  assert.ok(log.length > 13);
});

test('a program that fails to link leaves the live picture and asks for nothing', async t => {
  const { stage, still, run, gl, ready } = fixture(t);
  gl.linked = false;
  stage.request(); run(); await ready();
  assert.equal(stage.remaining, 0);
  stage.request();
  assert.equal(run(), 1);
  assert.equal(still.count, 0);
  assert.equal(await still.prepare(), false);
  assert.equal(still.take(), false);
});

test('without parallel compilation only prepare() links, so a rest never stalls', async t => {
  const { stage, still, run, jobs, ready } = fixture(t, { parallel: false });
  stage.request();
  assert.equal(run(), 1);
  assert.equal(jobs.length, 0);
  await Promise.all([still.prepare(), ready()]);
  stage.request();
  run();
  assert.equal(still.settled, true);
});

test('without a float buffer the picture stays live', async t => {
  const { stage, still, run, jobs, names } = fixture(t, { float: false });
  assert.equal(still.supported, false);
  assert.equal(await still.prepare(), false);
  stage.request();
  assert.equal(run(), 1);
  assert.equal(still.take(), false);
  assert.equal(jobs.length, 0);
  names.add('EXT_color_buffer_half_float');
  assert.equal(still.supported, true);
});

test('grain and a curtain keep the picture live', async t => {
  const { stage, still, lens, run, ready } = fixture(t);
  await Promise.all([still.prepare(), ready()]);
  const stays = () => { stage.request(); const n = run(); assert.equal(still.count, 0); assert.equal(n, 1); };
  lens.grain.enabled = true; lens.grain.amount = .1; stays();
  lens.grain.enabled = false;
  lens.uniforms.lensCurtain.value.y = .3; stays();
  lens.uniforms.lensCurtain.value.y = 0;
  stage.request(); assert.equal(run(), 13);
});

test('take() draws the finished picture at once and leaves the step out', async t => {
  const { stage, still, view, ready, shown } = fixture(t);
  assert.equal(still.take(), false, 'no program, no waiting');
  await Promise.all([still.prepare(), ready()]);
  const { steps } = view, { time, step } = stage, before = shown().length;
  view.rest = false;
  assert.equal(still.take(), true);
  assert.equal(view.steps, steps); assert.equal(stage.time, time); assert.equal(stage.step, step);
  assert.equal(shown().length - before, 1, 'only the finished picture goes to the canvas');
  assert.equal(shown().at(-1).material.name, 'Salt still image');
  assert.equal(still.count, 0); assert.equal(still.bytes, 0); assert.equal(stage.remaining, 0);
  const render = stage.pass.render;
  stage.pass.render = () => { throw Error('lost'); };
  assert.throws(() => still.take(), /lost/);
  stage.pass.render = render;
  assert.equal(stage.step, step); assert.equal(still.count, 0);
});

test('take() runs no frame tasks and keeps a cut that was announced', async t => {
  const { stage, still, ready } = fixture(t);
  let ran = 0;
  const task = () => { ran++; }, tasks = stage.tasks.add(task);
  await Promise.all([still.prepare(), ready()]);
  stage._cut = 3;
  const governor = stage.governor = { cut: 3, skip() { if (this.cut) this.cut--; } };
  stage.draw(0);
  assert.equal(ran, 1);
  assert.equal(still.take(), true);
  assert.equal(ran, 1); assert.equal(stage.tasks, tasks); assert.equal(stage._cut, 2);
  assert.equal(stage.governor, governor); assert.equal(governor.cut, 2); assert.equal(stage._frameCut, true);
  const render = stage.pass.render;
  stage.pass.render = () => { throw Error('lost'); };
  assert.throws(() => still.take(), /lost/);
  stage.pass.render = render;
  assert.equal(stage.tasks, tasks); assert.equal(stage._cut, 2);
  assert.equal(stage.governor, governor); assert.equal(governor.cut, 2); assert.equal(stage._frameCut, true);
  stage.draw(0);
  assert.equal(ran, 2);
});

test('take() links the programs again after a lost context, also in a view that never rests', async t => {
  const { stage, still, view, canvas, jobs, ready } = fixture(t, { parallel: false });
  await Promise.all([still.prepare(), ready()]);
  view.rest = false;
  assert.equal(still.take(), true);
  stage.lost = true; canvas.dispatchEvent(new Event('webglcontextlost'));
  stage.lost = false; canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(still.take(), false, 'the programs still link');
  assert.equal(jobs.length, 2);
  await ready();
  assert.equal(still.take(), true);
});

test('the copy follows the final material and the tone curve', async t => {
  const { stage, still, lens, renderer, run, ready } = fixture(t);
  await Promise.all([still.prepare(), ready()]);
  const copy = () => still._entries.get(lens.final).material;
  const first = copy();
  assert.match(first.fragmentShader, /ACESFilmicToneMapping\(light\)/);
  assert.equal(first.uniforms, lens.final.uniforms, 'one set of values for both');
  assert.equal(still._show.toneMapped, false);
  renderer.toneMapping = 6;
  stage.request(); assert.equal(run(), 1); await ready(); run();
  assert.notEqual(copy(), first);
  assert.match(copy().fragmentShader, /AgXToneMapping\(light\)/);
  assert.equal(still.settled, true);
  lens.final.needsUpdate = true;
  const second = copy();
  stage.request(); run(); await ready(); run();
  assert.notEqual(copy(), second);
  // A patch that three applies at compile time cannot be copied.
  lens.final.onBeforeCompile = () => {};
  stage.request(); assert.equal(run(), 1); assert.equal(still.count, 0);
  assert.equal(await still.prepare(), false);
});

test('glare reads the shift of the frame', t => {
  const { lens, camera } = fixture(t), offset = new Vector2(.2, -.1);
  const glare = new LensGlare({ maxLights: 1 }).attach(lens), read = () => glare.update(camera, []).uniforms.saltGlareJitter.value;
  assert.equal(glare.uniforms.saltGlareJitter.value, lens.jitter);
  // Temporal antialiasing owns the shift only while it is on.
  const { temporal } = lens;
  lens.temporal = { enabled: true, offset };
  assert.equal(read(), offset);
  lens.temporal.enabled = false;
  assert.equal(read(), lens.jitter);
  lens.temporal = temporal;
  glare.dispose();
  assert.equal(glare.uniforms.saltGlareJitter.value.lengthSq(), 0);
});

test('two final materials with one set of defines both follow a change', async t => {
  const { stage, still, lens, run, ready } = fixture(t);
  const first = lens.final, second = first.clone(), shared = Object.assign(Object.create({ INHERITED: 1 }), first.defines);
  first.defines = second.defines = shared;
  await Promise.all([still.prepare(first), still.prepare(second), ready()]);
  assert.equal(still._entries.get(second).material.defines.INHERITED, 1);
  // The change goes through the first one, so the version of the second stays.
  shared.SALT_TEST = 2; first.needsUpdate = true;
  lens.final = second;
  stage.request();
  assert.equal(run(), 1, 'the old program is not shown');
  await ready(); run();
  assert.equal(still.settled, true);
  assert.equal(still._entries.get(second).material.defines.SALT_TEST, 2);
  lens.final = first;
});

test('a program that goes away while the picture settles leaves no half picture behind', async t => {
  const { stage, still, renderer, run, ready, view } = fixture(t);
  await Promise.all([still.prepare(), ready()]);
  stage.request(); for (let i = 0; i < 4; i++) { stage.remaining--; stage.draw(1 / 60); }
  assert.equal(still.count, 4);
  renderer.toneMapping = 6;
  stage.remaining--; stage.draw(1 / 60);
  assert.equal(view.more.at(-1), false);
  assert.equal(still.count, 0, 'the time of the scene runs on');
  assert.equal(still.settling, false); assert.equal(still.bytes, 0);
  await ready();
  assert.equal(run(), 13, 'the finished program asks for the picture');
  assert.equal(still.settled, true);
});

test('another size of the frames starts the mean again', async t => {
  const { stage, still, lens, run, ready, log } = fixture(t);
  await Promise.all([still.prepare(), ready()]);
  stage.request(); for (let i = 0; i < 4; i++) { stage.remaining--; stage.draw(1 / 60); }
  // A governor changes the resolution of the scene without a request. The canvas keeps its size.
  lens.view.set(200, 112);
  stage.remaining--; stage.draw(1 / 60);
  assert.equal(still.count, 1); assert.equal(log.at(-1).look[1], 0);
  assert.equal(run(), 12); assert.equal(still.settled, true);
});

test('a cut before the first frame, or after a failed one, frees the shift and the buffer', async t => {
  const { stage, still, lens, renderer, ready } = fixture(t);
  await Promise.all([still.prepare(), ready()]);
  assert.equal(still.update(true), true);
  lens.cut();
  assert.equal(still._armed, false);
  const { render } = renderer;
  renderer.render = (object, view) => { if (object.material === still._show) throw Error('lost'); render(object, view); };
  stage.remaining = 0;
  assert.throws(() => stage.draw(1 / 60), /lost/);
  renderer.render = render;
  assert.equal(still.count, 0); assert.equal(still.bytes, 0); assert.equal(still._armed, false);
  assert.deepEqual(lens.jitter.toArray(), [0, 0]);
});

test('take() takes back the frame that a picture at rest had asked for', async t => {
  const { stage, still, ready } = fixture(t), cancelled = [], { cancelAnimationFrame: old } = globalThis;
  globalThis.cancelAnimationFrame = id => cancelled.push(id);
  t.after(() => { globalThis.cancelAnimationFrame = old; });
  await Promise.all([still.prepare(), ready()]);
  stage.draw(0); stage.raf = 7;
  assert.equal(stage.remaining, 1);
  assert.equal(still.take(), true);
  assert.equal(stage.remaining, 0); assert.equal(stage.raf, null); assert.deepEqual(cancelled, [7]);
  // A frame that the application asked for stays.
  stage.draw(0); stage.raf = 8; stage.request();
  assert.equal(still.take(), true);
  assert.equal(stage.remaining, 1); assert.equal(stage.raf, 8);
});

test('a frame that the application draws while the picture settles takes the place of the queued one', async t => {
  const { stage, still, run, ready } = fixture(t), cancelled = [], { cancelAnimationFrame: old } = globalThis;
  globalThis.cancelAnimationFrame = id => cancelled.push(id);
  t.after(() => { globalThis.cancelAnimationFrame = old; });
  await Promise.all([still.prepare(), ready()]);
  stage.request(); for (let i = 0; i < 4; i++) { stage.remaining--; stage.draw(1 / 60); }
  stage.raf = 7; stage.draw(0);
  assert.equal(still.count, 5); assert.equal(stage.remaining, 1);
  assert.equal(run(), 8); assert.equal(still.settled, true);
  // A saved image in the middle of it: no second picture afterwards, also after two draws.
  for (const draws of [1, 2]) {
    stage.request(); for (let i = 0; i < 4; i++) { stage.remaining--; stage.draw(1 / 60); }
    stage.raf = 8; for (let i = 0; i < draws; i++) stage.draw(0);
    stage.raf = 9;
    assert.equal(still.take(), true);
    assert.equal(stage.remaining, 0); assert.equal(stage.raf, null); assert.equal(cancelled.at(-1), 9);
  }
});

test('the tasks of a frame see no shift, and one that changes the lens gets a live picture', async t => {
  const { stage, still, lens, run, ready, log, scenes } = fixture(t), seen = [];
  await Promise.all([still.prepare(), ready()]);
  stage.tasks.add(() => seen.push(lens.jitter.lengthSq()));
  stage.request(); assert.equal(run(), 13);
  assert.ok(seen.length === 13 && seen.every(v => v === 0));
  // Another final material without a program, set after the step in every frame.
  const first = lens.final, step = stage.step;
  stage.step = dt => { lens.final = first; step(dt); };
  stage.tasks.add(() => { lens.final = first.clone(); });
  const from = scenes().length;
  stage.request();
  const n = run();
  assert.ok(n <= 2 * still.samples + 1, n + ' frames');
  assert.ok(scenes().slice(from).every(e => e.shift[0] === 0 && e.shift[1] === 0));
  assert.notEqual(log.at(-1).material.name, 'Salt still image');
  assert.equal(stage.remaining, 0); assert.equal(still.count, 0);
  lens.final = first;
});

test('a part that steps back is in no mean on its way, and the picture then rests with it dimmed', async t => {
  const { stage, still, run, ready, renderer, scenes } = fixture(t), recede = new Recede({ seconds: .2 }), light = [];
  await Promise.all([still.prepare(), ready()]);
  recede.assign([[{}, 'near'], [{}, 'far']]);
  // As an application does it: once per frame in a task, after the step has asked for the still image.
  stage.tasks.add((_, dt) => { if (recede.update(dt, renderer)) stage.request(1); light.push(recede.presence('far')); });
  const rests = level => {
    const last = light.slice(-13), shifts = scenes().slice(-13).map(e => e.shift);
    assert.ok(last.every(value => Math.abs(value - level) < 1e-12), `every frame of the mean at ${level}: ${last}`);
    assert.deepEqual(shifts, Array.from({ length: 13 }, (_, i) => [...stillPattern().slice(2 * i, 2 * i + 2)]));
    assert.equal(still.settled, true); assert.equal(stage.remaining, 0);
  };
  stage.request(); assert.equal(run(), 13); rests(1);
  for (const [focus, level] of [['near', .1], [null, 1]]) {
    const from = scenes().length;
    recede.setFocus(focus); stage.request();
    const frames = run();
    assert.ok(frames >= 24 && frames <= 26, frames + ' frames: twelve for the fade and one still image');
    assert.ok(scenes().slice(from, -13).every(e => !e.shift[0] && !e.shift[1]), 'no shifted frame during the fade');
    rests(level);
    // Whoever asks for a frame later finds the same light, and the view comes to rest again.
    stage.request(); assert.equal(run(), 13); rests(level);
  }
  recede.setFocus('near'); stage.request(); run();
  const before = light.length;
  assert.equal(still.take(), true);
  assert.equal(light.length, before, 'a saved picture leaves the tasks out');
  assert.ok(Math.abs(recede.presence('far') - .1) < 1e-12, 'and shows what is on the screen');
});

test('a failed way to the canvas does not stay failed for the next material', async t => {
  const { stage, still, lens, gl, run, ready } = fixture(t), first = lens.final;
  gl.linked = false;
  assert.deepEqual(await Promise.all([still.prepare(), ready()]).then(all => all[0]), false);
  gl.linked = true;
  lens.final = first.clone();
  assert.equal((await Promise.all([still.prepare(), ready()]))[0], true);
  stage.request(); run();
  assert.equal(still.settled, true);
  lens.final = first;
});

test('programs prepared while the Stage reports the context back are kept', async t => {
  const { stage, still, canvas, jobs, ready } = fixture(t, { parallel: false });
  await Promise.all([still.prepare(), ready()]);
  stage.lost = true; canvas.dispatchEvent(new Event('webglcontextlost'));
  // Stage listens before the lens does.
  stage.lost = false; const job = still.prepare();
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(jobs.length, 2);
  await ready();
  assert.equal(await job, true);
  assert.equal(still.take(), true);
  // The next loss drops them again.
  canvas.dispatchEvent(new Event('webglcontextlost'));
  assert.equal(still._entries.size, 0); assert.equal(still._showing, null);
});

test('a lost context drops the programs, and the next rest links them again', async t => {
  for (const parallel of [true, false]) {
    const { stage, still, canvas, run, jobs, ready } = fixture(t, { parallel });
    await Promise.all([still.prepare(), ready()]);
    stage.request(); for (let i = 0; i < 4; i++) { stage.remaining--; stage.draw(1 / 60); }
    assert.equal(still.count, 4);
    stage.lost = true; canvas.dispatchEvent(new Event('webglcontextlost'));
    assert.equal(still.count, 0); assert.equal(still.bytes, 0);
    stage.lost = false; canvas.dispatchEvent(new Event('webglcontextrestored'));
    stage.remaining = 0; stage.request(); assert.equal(run(), 1);
    assert.equal(jobs.length, 2);
    await ready();
    assert.equal(run(), 13);
    assert.equal(still.settled, true);
  }
});

test('programs asked for while the context is lost link after it is back', async t => {
  const { stage, still, canvas, run, jobs, ready, gl } = fixture(t, { parallel: false });
  stage.lost = true; canvas.dispatchEvent(new Event('webglcontextlost'));
  assert.equal(await still.prepare(), false);
  assert.equal(jobs.length, 0);
  // The context was lost a moment before the browser said so.
  stage.lost = false; gl.linked = false;
  await Promise.all([still.prepare(), ready()]);
  gl.linked = true; canvas.dispatchEvent(new Event('webglcontextrestored'));
  stage.request(); run(); await ready(); run();
  assert.equal(still.settled, true);
});

test('dispose frees the lens for another still image', async () => {
  const { stage, still, lens, run, ready } = fixture();
  await Promise.all([still.prepare(), ready()]);
  assert.throws(() => new StillImage(stage), /already has/);
  stage.request(); stage.remaining--; stage.draw(1 / 60);
  assert.equal(still.count, 1);
  still.dispose(); still.dispose();
  assert.equal(lens.still, null); assert.equal(still.bytes, 0);
  assert.equal(still.update(true), false);
  stage.remaining = 1; assert.equal(run(), 1);
  const next = new StillImage(stage);
  lens.dispose();
  assert.equal(next.disposed, true);
});

test('the picture at rest uses the tone curve of the lens', async t => {
  const { still, lens, ready, jobs, renderer } = fixture(t);
  const text = async () => { const job = still.prepare(), m = jobs.find(j => j.material.name.endsWith('at rest')).material; await ready(); assert.equal(await job, true); return m.fragmentShader; };
  const rest = (pars, call) => `#define main saltFinal\n${lens.final.fragmentShader}\n#undef main\n${pars}\nvoid main(){\n  saltFinal();\n  vec3 light=min(gl_FragColor.rgb,vec3(16384.));\n  gl_FragColor=vec4(clamp(${call},0.,1.),1.);\n}`;
  const pars = '#include <tonemapping_pars_fragment>', plain = rest(pars, 'ACESFilmicToneMapping(light)');
  assert.equal(await text(), plain, 'without a ToneCurve the text stays as it was');
  const tone = new ToneCurve(lens, { mode: 'hue' });
  assert.equal(await text(), rest(pars + '\n' + toneFunction(lens.final), 'saltTone(light)'));
  tone.mode = 'channel';
  assert.equal(await text(), plain);
  tone.mode = 'neutral'; renderer.toneMapping = 0;
  assert.equal(await text(), rest('', 'light'), 'without tone mapping the live picture has no curve either');
  tone.dispose();
});
