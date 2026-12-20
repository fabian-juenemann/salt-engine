// CPU checks only. These exercise Salt with the optional features a browser reports.
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  DataTexture, HalfFloatType, RGBAFormat, RGBFormat, UnsignedByteType, UnsignedInt101111Type
} from 'three';
import { LensPass } from '../engine/lens.js';
import { createRestFrame } from '../engine/rest-frame.js';
import { Stage, settled } from '../engine/runtime.js';
import { watchDevicePixelRatio } from '../engine/viewport.js';

function canvasStage() {
  const renderer = {
    isCanvasRenderer: true, domElement: new EventTarget(),
    setSize() {}, setPixelRatio() {}
  };
  return new Stage({ renderer, width: 256, height: 144, autoResize: false, autoHide: false });
}

test('a texture delivered by a pending load is released after stage disposal', async () => {
  const stage = canvasStage();
  const map = new DataTexture(new Uint8Array(4), 1, 1);
  let releases = 0;
  map.addEventListener('dispose', () => releases++);
  const pending = Promise.resolve(map).then(texture => stage.own(texture));
  stage.dispose();
  assert.equal(await pending, map);
  assert.equal(releases, 1);
  assert.equal(stage.own(map), map);
  stage.dispose();
  assert.equal(releases, 1);
  assert.equal(stage.handles.size, 0);
});

test('repeated and nested ownership releases each handle once and preserves its receiver', () => {
  const stage = canvasStage(), events = [];
  const nested = { dispose() { events.push(this); } };
  const first = { dispose() {
    events.push(this);
    stage.own(this);
    stage.own(nested);
  } };
  assert.equal(stage.own(first), first);
  stage.own(first);
  stage.own(nested);
  assert.equal(stage.handles.size, 2);
  assert.deepEqual(events, []);
  stage.dispose();
  stage.own(first);
  stage.own(nested);
  assert.deepEqual(events, [first, nested]);
  assert.equal(stage.own(0), 0);
  assert.equal(stage.own(null), null);
  assert.equal(stage.handles.size, 0);
});

test('a failed late release does not keep the resource or conceal its error', () => {
  const stage = canvasStage();
  stage.dispose();
  const error = new Error('test release');
  const handle = { dispose() { throw error; } };
  assert.throws(() => stage.own(handle), e => e === error);
  assert.equal(stage.handles.size, 0);
});

test('one failed release cannot skip later handles, nested cleanup or an owned renderer', () => {
  const stage = canvasStage(), events = [], first = new Error('test release');
  stage.ownsRenderer = true;
  stage.renderer.dispose = () => { events.push('renderer'); throw Error('later renderer error'); };
  const failed = stage.own({ dispose() { events.push('first'); throw first; } });
  stage.own({ dispose() {
    events.push('second');
    stage.own(failed);
    stage.own({ dispose() { events.push('nested'); } });
    throw Error('later handle error');
  } });
  stage.own({ dispose() { events.push('last'); } });
  assert.throws(() => stage.dispose(), e => e === first);
  assert.equal(stage.handles.size, 0);
  assert.equal(getEventListeners(stage.canvas, 'webglcontextlost').length, 0);
  stage.dispose();
  assert.deepEqual(events, ['first', 'second', 'nested', 'last', 'renderer']);
});

test('a failed activity callback still leaves no scheduled frames, listeners or owned handles', t => {
  const queue = suspendedFrames(t), stage = canvasStage();
  let released = 0, rendererReleases = 0;
  stage.renderer.dispose = () => rendererReleases++;
  stage.own({ dispose() { released++; throw Error('late error'); } });
  stage.start();
  stage.onActivity = () => { throw null; };
  assert.equal(queue.size, 1);
  assert.throws(() => stage.dispose(), error => error === null);
  assert.equal(queue.size, 0);
  assert.equal(released, 1);
  assert.equal(rendererReleases, 0);
  assert.equal(stage.handles.size, 0);
  assert.equal(getEventListeners(stage.canvas, 'webglcontextrestored').length, 0);
});

function rasterStage(limits, options = {}, defaultView = { devicePixelRatio: 2 }) {
  const reads = [], canvas = new EventTarget();
  canvas.ownerDocument = Object.assign(new EventTarget(), { defaultView });
  const gl = {
    MAX_TEXTURE_SIZE: 'texture', MAX_RENDERBUFFER_SIZE: 'buffer', MAX_VIEWPORT_DIMS: 'viewport',
    getParameter(key) { reads.push(key); return limits[key]; }
  };
  const renderer = {
    domElement: canvas, getContext: () => gl, capabilities: { maxTextureSize: limits.texture },
    setSize(w, h) { this.size = [w, h]; }, setPixelRatio() {}
  };
  const stage = new Stage({ renderer, width: 320, height: 1280, maxPixels: 1382400,
    autoResize: false, autoHide: false, adaptive: false, ...options });
  stage.pass = {
    subrect: true, enlarges: true, setSubrect() {}, resize(w, h) { this.size = [w, h]; }
  };
  return { stage, renderer, reads };
}

function display(legacy = false) {
  const targets = [], queries = [];
  const win = Object.assign(new EventTarget(), {
    devicePixelRatio: 1,
    matchMedia(query) {
      queries.push(query);
      const target = new EventTarget();
      targets.push(target);
      return legacy ? {
        addListener: fn => target.addEventListener('change', fn),
        removeListener: fn => target.removeEventListener('change', fn)
      } : target;
    }
  });
  return {
    win, queries,
    listeners: () => targets.flatMap(t => getEventListeners(t, 'change')),
    change(ratio) {
      win.devicePixelRatio = ratio;
      targets.at(-1).dispatchEvent(new Event('change'));
    }
  };
}

test('resolution changes rearm before notifying and unsubscribe on both media query APIs', () => {
  for (const legacy of [false, true]) {
    const { win, listeners, change, queries } = display(legacy);
    const ratios = [];
    const stop = watchDevicePixelRatio(win, dpr => {
      ratios.push(dpr);
      assert.equal(listeners().length, 1);
      if (dpr === 1.25) stop();
    });
    const [queued] = listeners();
    for (const ratio of [1, 2, 1.5, 1.25, 1]) change(ratio);
    stop();
    queued();
    assert.deepEqual(ratios, [2, 1.5, 1.25]);
    assert.deepEqual(queries, [1, 1, 2, 1.5, 1.25].map(d => '(resolution: ' + d + 'dppx)'));
    assert.equal(listeners().length, 0);
  }
  for (const win of [null, {}, { matchMedia() { throw Error('unavailable'); } }]) {
    const stop = watchDevicePixelRatio(win, () => assert.fail('unexpected resolution change'));
    stop();
  }
});

test('a parked subrect redraws once per effective resolution change without a CSS resize', t => {
  const queue = suspendedFrames(t), screen = display();
  const { stage, renderer, reads } = rasterStage({ texture: 4096 }, {
    autoResize: true, autoHide: true, width: 800, height: 450, maxPixels: 1920000
  }, screen.win);
  const doc = stage.canvas.ownerDocument, draws = [];
  renderer.info = { autoReset: true, reset() {}, render: { calls: 1 }, memory: {}, programs: [] };
  stage.pass.render = s => draws.push(s.dimensions.toArray());
  stage.setSubrect({ max: 1, scale: 1 });
  let time = 0;
  const rest = stage.own(createRestFrame(stage, { fineMs: 0, idleMs: 0, now: () => time }));
  function drain() {
    const before = draws.length;
    for (let i = 0; queue.size; i++) {
      assert.ok(i < 6, 'the view must return to rest');
      const [key, frame] = queue.entries().next().value;
      queue.delete(key);
      frame(time += 17);
    }
    return draws.length - before;
  }
  try {
    stage.start(() => { stage.continuous = !rest.update(true); });
    drain();
    assert.ok(rest.idle);
    assert.deepEqual(draws.at(-1), [800, 450]);
    screen.change(2);
    assert.equal(drain(), 1);
    assert.deepEqual(draws.at(-1), [1600, 900]);
    assert.deepEqual(stage.pass.size, [1600, 900]);
    screen.change(3);
    assert.equal(drain(), 0);
    screen.change(1);
    assert.equal(drain(), 1);
    assert.deepEqual(draws.at(-1), [800, 450]);
    assert.deepEqual(reads, ['buffer', 'viewport']);

    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    stage.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    screen.change(1.5);
    assert.deepEqual(renderer.size, [800, 450]);
    stage.canvas.dispatchEvent(new Event('webglcontextrestored'));
    assert.equal(queue.size, 0);
    assert.deepEqual(renderer.size, [1200, 676]);
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    drain();
    assert.ok(rest.idle);
    assert.deepEqual(draws.at(-1), [1200, 676]);
    assert.equal(stage.camera.aspect, 800 / 450);
  } finally { stage.dispose(); }
  screen.change(2);
  assert.equal(screen.listeners().length, 0);
  assert.equal(getEventListeners(screen.win, 'resize').length, 0);
  assert.equal(getEventListeners(doc, 'visibilitychange').length, 0);
  assert.equal(getEventListeners(stage.canvas, 'webglcontextrestored').length, 0);
  assert.deepEqual(renderer.size, [1200, 676]);
  assert.equal(queue.size, 0);
});

test('a narrow screen fits the hardware after the pixel budget and device ratio', () => {
  const { stage, renderer, reads } = rasterStage({ texture: 2048, buffer: 4096, viewport: [8192, 8192] });
  try {
    stage.setSubrect({ min: .55, max: 1, scale: 1, maxPixels: 1396224 });
    for (const [w, h, expected] of [
      [320, 1280, [512, 2048]], [4096, 768, [2048, 384]],
      [393, 852, [786, 1704]], [1920, 1080, [1568, 882]]
    ]) {
      stage.resize(w, h);
      assert.deepEqual(stage.output.toArray(), expected);
      assert.deepEqual(renderer.size, expected);
      assert.deepEqual(stage.ceiling.toArray(), expected);
      assert.deepEqual(stage.pass.size, expected);
      assert.deepEqual(stage.dimensions.toArray(), expected);
      assert.equal(stage.camera.aspect, w / h);
    }
    stage.quality(.55);
    assert.deepEqual(stage.dimensions.toArray(), [862, 486]);
    assert.deepEqual(stage.pass.size, [1568, 882]);
    assert.deepEqual(reads, ['buffer', 'viewport']);
  } finally { stage.dispose(); }
});

test('the viewport and renderbuffer independently constrain the two even edges', () => {
  const limits = { texture: 8192, buffer: 4097, viewport: new Int32Array([2049, 6000]) };
  const { stage, reads } = rasterStage(limits, { maxPixels: 64e6 });
  try {
    stage.resize(6000, 3000);
    assert.deepEqual(stage.output.toArray(), [2048, 1024]);
    stage.resize(3000, 6000);
    assert.deepEqual(stage.output.toArray(), [2048, 4096]);
    stage.resize(1500, 6000);
    assert.deepEqual(stage.output.toArray(), [1024, 4096]);
    stage.resize(2048.8, 1501.1);
    assert.deepEqual(stage.output.toArray(), [2048, 1502]);
    stage.resize(2049, 1501.1);
    assert.deepEqual(stage.output.toArray(), [2048, 1500]);
    assert.deepEqual(reads, ['buffer', 'viewport']);
  } finally { stage.dispose(); }
});

test('internal scaling keeps a fitting view and constrains its enlarged canvas', () => {
  const { stage } = rasterStage({ texture: 2048 }, { maxPixels: 16e6 });
  try {
    stage.scaling = 'internal';
    stage.quality(.75);
    stage.resize(2560, 1440);
    assert.deepEqual(stage.output.toArray(), [2048, 1152]);
    assert.deepEqual(stage.dimensions.toArray(), [1920, 1080]);
    assert.deepEqual(stage.pass.size, [1920, 1080]);
    stage.quality(1);
    assert.deepEqual(stage.dimensions.toArray(), [2048, 1152]);
    stage.resize(1280, 720);
    assert.deepEqual(stage.output.toArray(), [1280, 720]);
  } finally { stage.dispose(); }
});

test('restoring the context refreshes hardware limits before allocating targets', () => {
  const limits = { texture: 4096, buffer: 4096, viewport: [4096, 4096] };
  const { stage, reads } = rasterStage(limits);
  try {
    stage.setSubrect({ scale: 1, max: 1 });
    assert.deepEqual(stage.ceiling.toArray(), [588, 2352]);
    stage.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    limits.viewport = [4096, 2048];
    stage.resize(300, 1200);
    assert.deepEqual(reads, ['buffer', 'viewport']);
    stage.canvas.dispatchEvent(new Event('webglcontextrestored'));
    assert.deepEqual(stage.output.toArray(), [512, 2048]);
    assert.deepEqual(stage.pass.size, [512, 2048]);
    assert.deepEqual(reads, ['buffer', 'viewport', 'buffer', 'viewport']);
  } finally { stage.dispose(); }
});

test('the packed lens requires full float renderability and uses byte targets without it', () => {
  for (const [extension, packed, expected] of [
    [null, true, UnsignedByteType],
    ['EXT_color_buffer_half_float', true, UnsignedByteType],
    ['EXT_color_buffer_float', true, UnsignedInt101111Type],
    ['EXT_color_buffer_float', false, HalfFloatType]
  ]) {
    const renderer = {
      domElement: new EventTarget(), getDrawingBufferSize: size => size.set(256, 144),
      extensions: { has: name => name === extension }
    };
    const lens = new LensPass(renderer, {
      packed, temporal: true, autoExposure: true, aperture: .4, blurScale: .5, blurPrefilter: true
    });
    try {
      const hdr = extension === 'EXT_color_buffer_float';
      assert.equal(lens.hdr, hdr);
      for (const target of [lens.main, lens.halo, lens.temporal.read, lens.temporal.write]) {
        assert.equal(target.texture.type, expected);
        assert.equal(target.texture.format, hdr && packed ? RGBFormat : RGBAFormat);
      }
      assert.equal(lens.autoExposure.read.texture.type, UnsignedByteType);
      assert.equal(lens.autoExposure.write.texture.type, UnsignedByteType);
      assert.equal(lens.blur?.texture.type, hdr ? HalfFloatType : undefined);
      assert.equal(lens.blurInput?.texture.type, hdr ? HalfFloatType : undefined);
    } finally { lens.dispose(); }
  }
});

const source = name => readFileSync(new URL('../engine/' + name + '.js', import.meta.url), 'utf8');

test('space shaders use increasing literal smoothstep edges', () => {
  const errors = [];
  const pair = /\bsmoothstep\s*\(\s*([+-]?\s*[\d.]+(?:e[+-]?\d+)?)\s*,\s*([+-]?\s*[\d.]+(?:e[+-]?\d+)?)\s*,/gi;
  for (const name of ['deep-field', 'galaxy-warped', 'stellar', 'globe', 'giant', 'glare', 'lens']) {
    const text = source(name).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, s => s.replace(/[^\n]/g, ' '));
    for (const match of text.matchAll(pair)) {
      const [a, b] = match.slice(1).map(n => Number(n.replace(/\s/g, '')));
      if (!(a < b)) errors.push({ name, line: text.slice(0, match.index).split('\n').length, a, b });
    }
  }
  assert.deepEqual(errors, []);
});

test('stellar profiles square signed displacements in both fragment shaders', () => {
  const text = source('stellar');
  for (const name of ['BODY_FS', 'CORONA_FS']) {
    const fragment = text.split('const ' + name + ' =')[1].split('\x60')[1];
    assert.match(fragment, /float stellarProfile\(float offset\)\s*\{\s*return exp\(-offset \* offset\);/);
    assert.match(fragment, /void main\(\)[\s\S]*stellarProfile\(\(/);
    assert.match(fragment, /uniform highp sampler3D uField;/);
  }
  assert.match(text, /exp\(-impactOffset \* impactOffset\)/);
  assert.doesNotMatch(text, /\bexp\s*\(\s*-\s*pow\s*\([^;\n]*,\s*2\.0\s*\)\s*\)/);
});

test('both photon ring profiles square signed offsets for either ray budget', async t => {
  const { buildBlackHoleStage } = await import('../engine/black-hole.js');
  const track = object => { t.after(() => object.dispose()); return object; };
  for (const lean of [true, false]) {
    const { group } = buildBlackHoleStage(lean, track);
    const fragment = group.children[0].material.fragmentShader;
    // A dormant ray at sc.x = 134/555, sc.y = 0 and uDist = 23.6 reaches
    // minR near 1.259 in 30 steps without crossing the horizon.
    const ring = fragment.slice(fragment.indexOf('float horizonAA'), fragment.indexOf('vec3 ringCol'));
    assert.doesNotMatch(ring, /\bpow\s*\(/);
    assert.match(ring, /float ringOffset = \(minR - 1\.50\) \* 6\.2;/);
    assert.match(ring, /float pr = exp\(-ringOffset \* ringOffset\);/);
    assert.match(ring, /float sharpOffset = \(minR - 1\.50\) \* 18\.0;/);
    assert.match(ring, /float prSharp = exp\(-sharpOffset \* sharpOffset\) \* 0\.65;/);
  }
});

function fenceRenderer() {
  const sync = {}, calls = { created: 0, polls: 0, released: 0, flushed: 0 };
  const gl = {
    canvas: new EventTarget(), lost: false, status: 0,
    SYNC_GPU_COMMANDS_COMPLETE: 10, ALREADY_SIGNALED: 1, CONDITION_SATISFIED: 2, WAIT_FAILED: 3,
    isContextLost() { return this.lost; },
    fenceSync(type, flags) {
      assert.equal(type, this.SYNC_GPU_COMMANDS_COMPLETE);
      assert.equal(flags, 0);
      calls.created++;
      return sync;
    },
    flush() { calls.flushed++; },
    clientWaitSync(fence, flags, timeout) {
      assert.equal(fence, sync);
      assert.equal(flags, 0);
      assert.equal(timeout, 0);
      calls.polls++;
      return this.status;
    },
    deleteSync(fence) { assert.equal(fence, sync); calls.released++; }
  };
  return { getContext: () => gl, calls, gl };
}

// A hidden page can keep a queued callback without ever running it.
function suspendedFrames(t) {
  const queue = new Map();
  let id = 0;
  for (const [name, callback] of [
    ['requestAnimationFrame', fn => { queue.set(id, fn); return id++; }],
    ['cancelAnimationFrame', key => queue.delete(key)]
  ]) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, name);
    globalThis[name] = callback;
    t.after(() => {
      if (saved) Object.defineProperty(globalThis, name, saved);
      else delete globalThis[name];
    });
  }
  return queue;
}

test('a hidden page releases a timed out fence without another GPU poll', { timeout: 2000 }, async t => {
  const queue = suspendedFrames(t), renderer = fenceRenderer();
  const result = settled(renderer, { timeout: 20 });
  assert.equal(queue.size, 1);
  assert.equal(await result, false);
  assert.equal(queue.size, 0);
  assert.deepEqual(renderer.calls, { created: 1, polls: 1, released: 1, flushed: 1 });
  assert.equal(getEventListeners(renderer.gl.canvas, 'webglcontextlost').length, 0);
});

test('abort and context loss reject even while animation frames are suspended', { timeout: 2000 }, async t => {
  const queue = suspendedFrames(t);
  for (const abort of [true, false]) {
    const renderer = fenceRenderer(), controller = new AbortController();
    const result = settled(renderer, { signal: controller.signal, timeout: 1000 });
    const reason = new Error('test cancellation');
    assert.equal(queue.size, 1);
    if (abort) controller.abort(reason);
    else {
      renderer.gl.lost = true;
      renderer.gl.canvas.dispatchEvent(new Event('webglcontextlost'));
      renderer.gl.lost = false;
    }
    await assert.rejects(result, abort ? e => e === reason : /Graphics context lost/);
    assert.equal(renderer.calls.released, 1);
    assert.equal(renderer.calls.polls, 1);
    assert.equal(queue.size, 0);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    assert.equal(getEventListeners(renderer.gl.canvas, 'webglcontextlost').length, 0);
  }
});

test('settled uses a zero wait and checks the fence again only on the next frame', async t => {
  const queue = suspendedFrames(t), renderer = fenceRenderer();
  const waiting = settled(renderer);
  assert.equal(renderer.calls.polls, 1);
  const [id, frame] = queue.entries().next().value;
  queue.delete(id);
  renderer.gl.status = renderer.gl.CONDITION_SATISFIED;
  frame();
  assert.equal(await waiting, true);
  assert.equal(renderer.calls.polls, 2);
  assert.equal(renderer.calls.released, 1);
  assert.equal(queue.size, 0);
});

test('pre-existing cancellation and loss avoid allocation, and all exit paths release their fence', async () => {
  const renderer = fenceRenderer();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(settled(renderer, { signal: controller.signal }), { name: 'AbortError' });
  renderer.gl.lost = true;
  await assert.rejects(settled(renderer), /Graphics context lost/);
  assert.equal(renderer.calls.created, 0);
  assert.equal(await settled({ getContext: () => ({}) }), false);
  renderer.gl.lost = false;
  renderer.gl.status = renderer.gl.WAIT_FAILED;
  assert.equal(await settled(renderer), false);
  renderer.gl.status = renderer.gl.ALREADY_SIGNALED;
  assert.equal(await settled(renderer), true);
  renderer.gl.flush = () => { throw Error('test flush'); };
  await assert.rejects(settled(renderer), /test flush/);
  assert.equal(renderer.calls.created, 3);
  assert.equal(renderer.calls.released, renderer.calls.created);
});

function measuredStage(options = {}) {
  const ext = { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 };
  const live = new Set(), canvas = new EventTarget();
  const gl = {
    QUERY_RESULT_AVAILABLE: 3, QUERY_RESULT: 4, active: null, queries: 0, reads: 0, lookups: 0,
    isContextLost: () => false,
    getExtension(name) {
      assert.equal(name, 'EXT_disjoint_timer_query_webgl2');
      this.lookups++;
      if (options.denied) throw Error('test restriction');
      return options.disabled ? null : ext;
    },
    createQuery() {
      if (++this.queries === options.failAt) {
        if (options.throws) throw Error('test allocation');
        return null;
      }
      const handle = {};
      live.add(handle);
      return handle;
    },
    beginQuery(type, handle) {
      assert.equal(type, ext.TIME_ELAPSED_EXT);
      assert.ok(live.has(handle));
      assert.equal(this.active, null);
      this.active = handle;
    },
    endQuery(type) {
      assert.equal(type, ext.TIME_ELAPSED_EXT);
      assert.ok(this.active);
      this.active = null;
    },
    getQueryParameter(handle, key) {
      assert.ok(live.has(handle));
      if (key === this.QUERY_RESULT_AVAILABLE) return !options.wait;
      assert.equal(key, this.QUERY_RESULT);
      assert.ok(!options.wait && !options.disjoint);
      this.reads++;
      return options.nanoseconds ?? 1500000;
    },
    getParameter(key) { assert.equal(key, ext.GPU_DISJOINT_EXT); return !!options.disjoint; },
    deleteQuery(handle) { assert.notEqual(handle, this.active); assert.ok(live.delete(handle)); }
  };
  const renderer = {
    domElement: canvas, setSize() {}, setPixelRatio() {}, render() {}, getContext: () => gl,
    info: { autoReset: true, memory: {}, render: { calls: 1 }, programs: [] }
  };
  const stage = new Stage({ renderer, width: 256, height: 144,
    autoResize: false, autoHide: false, measure: true, adaptive: false });
  return { stage, gl, live, draw: () => stage.draw(1 / 60) };
}

function parkedStage(t, options = { disabled: true }) {
  const queue = suspendedFrames(t), { stage, live } = measuredStage(options);
  let time = 0;
  const frame = () => {
    assert.equal(queue.size, 1);
    const [key, fn] = queue.entries().next().value;
    queue.delete(key);
    fn(time += 17);
  };
  stage.renderer.info.reset = () => {};
  stage.continuous = false;
  stage.start();
  frame();
  assert.equal(queue.size, 0);
  return { stage, queue, frame, live };
}

function revealObject(stage, count) {
  const links = [];
  const meshes = Array.from({ length: count }, () => ({ isMesh: true, material: {} }));
  const object = { isObject3D: true, visible: true, traverse: visit => meshes.forEach(visit) };
  stage.renderer.compileAsync = function () {
    this.info.programs.push({});
    return new Promise(resolve => links.push(resolve));
  };
  return { object, links };
}

test('a parked reveal wakes for each complete batch without polling pending links', async t => {
  const { stage, queue, frame } = parkedStage(t);
  const { object, links } = revealObject(stage, 3);
  try {
    const pending = stage.reveal(object, { perFrame: 2 });
    assert.equal(object.visible, false);
    frame();
    assert.equal(links.length, 2);
    assert.equal(queue.size, 0);
    links[1]();
    await Promise.resolve();
    assert.equal(queue.size, 0);
    links[0]();
    await Promise.resolve();
    frame();
    assert.equal(links.length, 3);
    assert.equal(object.visible, false);
    assert.equal(queue.size, 0);
    links[2]();
    await Promise.resolve();
    frame();
    assert.equal(object.visible, true);
    const result = await pending;
    assert.equal(result.frames, 3);
    assert.equal(result.compiled, 3);
    assert.equal(stage.tasks.size, 0);
    assert.equal(queue.size, 0);
  } finally { stage.dispose(); }
});

test('a context loss restarts a parked reveal and ignores the old link', async t => {
  const { stage, queue, frame } = parkedStage(t);
  const { object, links } = revealObject(stage, 1);
  try {
    const pending = stage.reveal(object);
    frame();
    stage.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    stage.renderer.info.programs.length = 0;
    stage.canvas.dispatchEvent(new Event('webglcontextrestored'));
    frame();
    assert.equal(links.length, 2);
    links[0]();
    await Promise.resolve();
    assert.equal(queue.size, 0);
    assert.equal(object.visible, false);
    links[1]();
    await Promise.resolve();
    frame();
    assert.equal(object.visible, true);
    assert.equal((await pending).compiled, 1);
    assert.equal(queue.size, 0);
  } finally { stage.dispose(); }
});

test('a long scan of cached materials continues and preserves the original visibility', async t => {
  const { stage, queue, frame } = parkedStage(t);
  const { object } = revealObject(stage, 257);
  try {
    object.visible = false;
    let scans = 0;
    stage.renderer.compileAsync = () => { scans++; };
    const pending = stage.reveal(object);
    frame();
    assert.equal(scans, 256);
    frame();
    assert.equal(scans, 257);
    assert.equal((await pending).compiled, 0);
    assert.equal(object.visible, false);
    assert.equal(queue.size, 0);
  } finally { stage.dispose(); }
});

test('disposal finishes a pending reveal and detaches its late completion', async t => {
  const { stage, queue, frame } = parkedStage(t);
  const { object, links } = revealObject(stage, 1);
  const pending = stage.reveal(object);
  frame();
  stage.dispose();
  await pending;
  assert.equal(object.visible, true);
  const requests = stage.requests;
  links[0]();
  await Promise.resolve();
  assert.equal(stage.requests, requests);
  assert.equal(queue.size, 0);
});

test('a parked stage spends only the requested CPU probe frames and restores its pace', async t => {
  const { stage, queue, frame } = parkedStage(t);
  try {
    stage.pacer.fps = 30;
    stage.pacer.locked = true;
    const start = stage.frame, pending = stage.measureUnlocked(2);
    assert.equal(stage.measureUnlocked(5), pending);
    frame();
    frame();
    const sample = await pending;
    assert.equal(sample.frames, 2);
    assert.equal(sample.passSource, 'cpu');
    assert.equal(stage.frame - start, 2);
    assert.equal(stage.pacer.fps, 30);
    assert.equal(stage.pacer.locked, true);
    assert.equal(stage.remaining, 0);
    assert.equal(queue.size, 0);
  } finally { stage.dispose(); }
});

test('probe completion preserves ordinary frame requests before and during the probe', async t => {
  const { stage, queue, frame } = parkedStage(t);
  try {
    stage.request(5);
    const pending = stage.measureUnlocked(2);
    frame();
    assert.equal(stage.remaining, 4);
    stage.request(6);
    frame();
    assert.equal((await pending).frames, 2);
    assert.equal(stage.remaining, 5);
    for (let i = 0; i < 5; i++) frame();
    assert.equal(queue.size, 0);
  } finally { stage.dispose(); }
});

test('a timed out probe cancels only its own queued frame', async t => {
  const { stage, queue, frame } = parkedStage(t);
  const schedule = globalThis.setTimeout;
  let expire;
  try {
    for (const requested of [0, 1]) {
      globalThis.setTimeout = callback => { expire = callback; return undefined; };
      const pending = stage.measureUnlocked(2);
      globalThis.setTimeout = schedule;
      if (requested) stage.request();
      assert.equal(queue.size, 1);
      expire();
      assert.equal((await pending).frames, 0);
      assert.equal(queue.size, requested);
      if (requested) frame();
      assert.equal(queue.size, 0);
    }
  } finally {
    globalThis.setTimeout = schedule;
    stage.dispose();
  }
});

test('a parked probe survives a hold and restarts after context loss with no excess draws', async t => {
  const { stage, queue, frame } = parkedStage(t);
  try {
    const pending = stage.measureUnlocked(2);
    frame();
    const release = stage.hold();
    assert.equal(queue.size, 0);
    stage.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    release();
    assert.equal(queue.size, 0);
    stage.canvas.dispatchEvent(new Event('webglcontextrestored'));
    frame();
    assert.ok(stage.probing);
    frame();
    assert.equal((await pending).frames, 2);
    assert.equal(stage.frame, 2);
    assert.equal(queue.size, 0);
  } finally { stage.dispose(); }
});

test('GPU probes stop on the last available sample or at the delayed query limit', async t => {
  const options = { wait: false };
  const { stage, queue, frame, live } = parkedStage(t, options);
  try {
    const first = stage.measureUnlocked(2);
    frame();
    frame();
    assert.equal(stage.probing, true);
    frame();
    assert.equal((await first).gpu.mean, 3);
    assert.equal(queue.size, 0);
    options.wait = true;
    const waiting = stage.measureUnlocked(2);
    for (let i = 0; i < 18; i++) frame();
    const sample = await waiting;
    assert.equal(sample.frames, 0);
    assert.equal(sample.gpu, null);
    assert.equal(queue.size, 0);
  } finally { stage.dispose(); }
  assert.equal(live.size, 0);
});

test('absent or blocked optional timers keep rendering with CPU measurements', () => {
  for (const options of [{ disabled: true }, { denied: true }, { failAt: 1 }, { failAt: 2, throws: true }]) {
    const { stage, gl, live, draw } = measuredStage(options);
    try {
      draw();
      draw();
      assert.equal(stage.frame, 2);
      assert.equal(stage.report().passSource, 'cpu');
      assert.equal(stage.report().gpu, null);
      assert.equal(gl.lookups, 1);
      assert.equal(gl.queries, options.failAt ?? 0);
      assert.equal(gl.reads, 0);
      assert.equal(gl.active, null);
      assert.equal(live.size, 0);
    } finally { stage.dispose(); }
  }
});

test('a late timer allocation failure drops partial GPU readings from an unlocked probe', async () => {
  const { stage, gl, live, draw } = measuredStage({ failAt: 4 });
  try {
    const pending = stage.measureUnlocked(2);
    draw();
    draw();
    assert.equal(gl.reads, 2);
    assert.equal(stage.probing, true);
    draw();
    const sample = await pending;
    assert.equal(sample.frames, 2);
    assert.equal(sample.passSource, 'cpu');
    assert.equal(sample.gpu, null);
    assert.equal(gl.queries, 4);
    assert.equal(live.size, 0);
  } finally { stage.dispose(); }
});

test('an allocation failure retires stale GPU statistics on the first CPU frame', () => {
  const { stage, gl, live, draw } = measuredStage({ failAt: 6 });
  try {
    draw();
    draw();
    assert.equal(stage.report().gpu.mean, 3);
    draw();
    assert.equal(stage.stats.lastGpu, 0);
    assert.equal(stage.report().gpu, null);
    assert.equal(stage.report().passSource, 'cpu');
    draw();
    assert.equal(gl.queries, 6);
    assert.equal(live.size, 0);
  } finally { stage.dispose(); }
});

test('context restoration can reacquire a timer without mixing CPU and GPU samples', async () => {
  const options = { disabled: true };
  const { stage, gl, live, draw } = measuredStage(options);
  try {
    const pending = stage.measureUnlocked(2);
    draw();
    const loss = new Event('webglcontextlost', { cancelable: true });
    stage.canvas.dispatchEvent(loss);
    assert.ok(loss.defaultPrevented && stage.lost);
    options.disabled = false;
    stage.canvas.dispatchEvent(new Event('webglcontextrestored'));
    assert.equal(stage.frame, 0);
    assert.equal(gl.lookups, 2);
    draw();
    draw();
    assert.equal(stage.probing, true);
    draw();
    const sample = await pending;
    assert.equal(sample.passSource, 'gpu');
    assert.equal(sample.frames, 2);
    assert.equal(sample.gpu.mean, 3);
    assert.equal(sample.passMs.total, 3);
  } finally { stage.dispose(); }
  assert.equal(live.size, 0);
});

test('a restored context reports no previous GPU times before its first CPU frame', () => {
  const options = {};
  const { stage, live, draw } = measuredStage(options);
  try {
    draw();
    draw();
    assert.equal(stage.report().passMs.total, 3);
    stage.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    live.clear();
    options.disabled = true;
    stage.canvas.dispatchEvent(new Event('webglcontextrestored'));
    const report = stage.report();
    assert.equal(report.passSource, null);
    assert.equal(report.passMs, null);
    assert.equal(report.gpu, null);
    draw();
    assert.equal(stage.report().passSource, 'cpu');
    assert.equal(stage.report().gpu, null);
  } finally { stage.dispose(); }
});

test('an active GPU probe restarts its sample window across a restored context', async () => {
  const options = {};
  const { stage, live, gl, draw } = measuredStage(options);
  try {
    const pending = stage.measureUnlocked(2);
    draw();
    draw();
    assert.equal(gl.reads, 2);
    stage.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    live.clear();
    stage.remaining = 1;
    options.nanoseconds = 2500000;
    stage.canvas.dispatchEvent(new Event('webglcontextrestored'));
    assert.equal(stage.remaining, 1);
    draw();
    draw();
    assert.equal(stage.probing, true);
    draw();
    const sample = await pending;
    assert.equal(sample.frames, 2);
    assert.equal(sample.passSource, 'gpu');
    assert.equal(sample.gpu.mean, 5);
    assert.equal(sample.passMs.total, 5);
  } finally { stage.dispose(); }
  assert.equal(live.size, 0);
});

test('timer queries wait for availability and discard disjoint results before sampling', () => {
  const options = { wait: true };
  const { stage, gl, live, draw } = measuredStage(options);
  try {
    draw();
    draw();
    assert.equal(gl.reads, 0);
    options.wait = false;
    options.disjoint = true;
    draw();
    assert.equal(gl.reads, 0);
    assert.equal(stage.stats.lastGpu, 0);
    options.disjoint = false;
    draw();
    assert.equal(stage.stats.lastGpu, 3);
    assert.equal(stage.report().passSource, 'gpu');
  } finally { stage.dispose(); }
  assert.equal(live.size, 0);
});
