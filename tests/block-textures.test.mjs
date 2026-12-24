import test from 'node:test';
import assert from 'node:assert/strict';
import { CubeTexture, CubeTextureLoader, NoColorSpace, RED_RGTC1_Format, RepeatWrapping, RGBA_BPTC_Format, SRGBColorSpace, Texture } from 'three';
import { BlockEncoder, blockLevels, judgeBlocks } from '../engine/block-textures.js';
import { ImageBank } from '../engine/image-bank.js';
import { createCubemapSky } from '../engine/cubemap-sky.js';
import { AssetPool, textureBytes } from '../engine/lifetime.js';

// Real Three textures, targets and materials. The double of the graphics card keeps pixel buffers as bytes, answers a
// drawn target with a pattern and knows what it has carried out. The picture itself is checked in a browser.
const TIMER = 'EXT_disjoint_timer_query_webgl2';
function stage({ extensions = ['EXT_texture_compression_bptc', 'EXT_texture_compression_rgtc'], loss = () => [0, 0, 0, 0],
  incomplete = () => false, silent = () => false, delay = 0 } = {}) {
  const properties = new WeakMap(), canvas = new EventTarget();
  const log = { uploads: 0, faces: [], strips: [], stores: [], deleted: 0, buffers: 0, disposed: 0, draws: [], reads: 0, stalls: 0, keys: [],
    queries: 0, forgotten: 0, idle: 0, disjoint: 0, fences: 0, closed: 0, asked: [] };
  // `serial` counts what the page has queued, `done` what the graphics process is known to have carried out.
  let bound = null, lost = false, serial = 0, done = 0, target = null, drawn = null, pattern = 0, active = null, since = 0, life = 1, programs = 0;
  const wait = () => { log.stalls += done < serial; };
  const gl = new Proxy({
    getExtension: name => !lost && extensions.includes(name) ? { life, TIME_ELAPSED_EXT: 'TIME', GPU_DISJOINT_EXT: 'DISJOINT' } : null,
    isContextLost: () => lost, flush() {}, WAIT_FAILED: 9, TIMEOUT_EXPIRED: 8, FRAMEBUFFER_COMPLETE: 1,
    fenceSync: () => { log.fences++; return lost ? null : { serial, at: performance.now() + delay, number: log.fences }; },
    deleteSync(sync) { log.closed += !!sync; },
    clientWaitSync(sync) {
      if (!sync) throw TypeError('parameter 1 is not of type WebGLSync');
      if (lost) return 9;
      if (performance.now() < sync.at) return 8;
      done = Math.max(done, sync.serial);
      return 1;
    },
    checkFramebufferStatus() { log.asked.push(log.fences); wait(); return incomplete(target) ? 0 : 1; },
    getProgramParameter() { log.asked.push(log.fences); wait(); return true; },
    createQuery() { if (lost) return null; log.queries++; return {}; }, deleteQuery() { log.forgotten++; },
    getQuery: () => active, getQueryParameter: (_, key) => key === 'QUERY_RESULT' ? 1e6 : true,
    beginQuery(_, query) { if (!query || active) throw TypeError('no query'); active = query; since = log.draws.length; },
    endQuery() { log.idle += since === log.draws.length; active = null; },
    getParameter(key) { log.disjoint += key === 'DISJOINT'; return false; },
    createBuffer() { log.buffers++; return {}; }, deleteBuffer(buffer) { log.deleted += !!buffer; }, generateMipmap() { log.mips = (log.mips ?? 0) + 1; },
    bindBuffer(_, buffer) { bound = buffer; }, bufferData(_, size) { bound.bytes = new Uint8Array(size); },
    readPixels(x, y, w, h, format, type, offset) {
      const name = log.draws.at(-1).name;
      if (incomplete(target) || silent(target)) return;
      if (name !== 'reduce') { bound.bytes.fill(1 + pattern++ % 250, offset, offset + w * h * 16); return; }
      // Every texel of this target covers 64 texels of the blocks and says how many of them were drawn.
      let left = drawn;
      const out = new Uint32Array(bound.bytes.buffer, offset, w * h * 4);
      for (let i = 0; i < out.length; i += 4) {
        const [sum, max, over, clear] = loss(), n = Math.min(64, left);
        out.set([sum, max + n * 2 ** 22, over, clear], i); left -= n;
      }
    },
    getBufferSubData(_, offset, data, from = 0, count = data.length - from) {
      log.reads++; wait(); log.onRead?.();
      const size = data.BYTES_PER_ELEMENT;
      if (!lost) new Uint8Array(data.buffer, data.byteOffset + from * size).set(bound.bytes.subarray(offset, offset + count * size));
    },
    texSubImage2D(...a) { log.onStrip?.(); log.strips.push({ picture: a.at(-1), width: a[4], rows: a[5] }); serial++; },
    compressedTexSubImage2D(target, level, x, y, width, height, format, data) { log.faces.push([target, level, width, data.length, format]); serial++; }
  }, { get: (o, key) => key in o ? o[key] : key === String(key).toUpperCase() ? String(key) : undefined });
  gl.TEXTURE_CUBE_MAP_POSITIVE_X = 100;
  const info = { render: { calls: 7, frame: 3 }, memory: { textures: 1, geometries: 1 }, programs: [] };
  return { log, canvas, gl, extensions, lose(tell = true) { lost = true; if (tell) canvas.dispatchEvent(new Event('webglcontextlost')); },
    back() { lost = false; life++; canvas.dispatchEvent(new Event('webglcontextrestored')); },
    draw() { serial++; info.render.frame++; }, link() { serial++; info.programs.push({ id: programs++ }); },
    get bound() { return bound; }, get active() { return active; }, renderer: {
      autoClear: true, info, capabilities: { maxTextureSize: 8192 }, domElement: canvas,
      getContext: () => gl, getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
      setRenderTarget(to) { target = to; }, compile() {}, compileAsync: async () => {},
      render({ material }) {
        const values = Object.fromEntries(Object.entries(material.uniforms).map(([k, { value }]) => [k, value])), name = material.name.split(' / ')[1];
        serial++; info.render.calls++; info.render.frame++;
        if (values.job) drawn = incomplete(target) || silent(target) ? 0 : Math.ceil(values.job[2] / (values.pair === false ? 2 : 1));
        log.draws.push({ name, ...values });
      },
      state: { bindTexture() {}, activeTexture() {}, pixelStorei(key, value) { log.stores.push([key, value]); } },
      initTexture(texture) {
        serial++;
        // What Three compares before two textures with one source share their upload.
        const { wrapS, wrapT, magFilter, minFilter, anisotropy, internalFormat, format, type, generateMipmaps, mipmapsAutoUpdate, premultiplyAlpha,
          flipY, unpackAlignment, colorSpace } = texture;
        if (texture.isCompressedTexture) log.keys.push([wrapS, wrapT, magFilter, minFilter, anisotropy, internalFormat, format, type, generateMipmaps,
          mipmapsAutoUpdate, premultiplyAlpha, flipY, unpackAlignment, colorSpace].join());
        properties.set(texture, { __webglTexture: {} }); log.uploads += !!texture.isCompressedTexture;
        texture.addEventListener('dispose', () => log.disposed++);
      },
      properties: { get(key) { if (!properties.has(key)) properties.set(key, {}); return properties.get(key); } }
    } };
}
const until = async done => {
  for (const end = performance.now() + 2e4; !done(); await new Promise(next => setTimeout(next, 1))) {
    if (performance.now() > end) throw Error('Waited too long for ' + done);
  }
};
const rest = (ms = 80) => new Promise(done => setTimeout(done, ms));
const picture = (width, height = width) => ({ width, height, closed: 0, close() { this.closed++; } });

test('levels follow the block sizes down to one texel', () => {
  const levels = blockLevels(20, 8);
  assert.deepEqual(levels.map(l => [l.width, l.height, l.columns, l.rows, l.bytes]),
    [[20, 8, 5, 2, 160], [10, 4, 3, 1, 48], [5, 2, 2, 1, 32], [2, 1, 1, 1, 16], [1, 1, 1, 1, 16]]);
  assert.equal(blockLevels(4096, 2048).reduce((n, l) => n + l.bytes, 0), 11184848);
  for (const bad of [0, 1.5, -4, 32768, NaN]) assert.throws(() => blockLevels(bad, 4), RangeError);
});

test('the rule looks at the mean, at the share of poor blocks and at transparency', () => {
  const loss = { sum: 0, max: 0, over: 0, blocks: 10000, samples: 480000, clear: false };
  assert.deepEqual(judgeBlocks(loss), { passed: true, reason: null, psnr: Infinity, over: 0, worst: 0 });
  assert.equal(judgeBlocks({ ...loss, clear: true }).reason, 'transparent');
  assert.equal(judgeBlocks({ ...loss, sum: 480000 * 2.5 }).passed, true);
  assert.equal(judgeBlocks({ ...loss, sum: 480000 * 2.7 }).reason, 'mean error');
  assert.equal(judgeBlocks({ ...loss, sum: 1, over: 10 }).passed, true);
  assert.equal(judgeBlocks({ ...loss, sum: 1, over: 11 }).reason, 'block error');
  assert.equal(judgeBlocks({ ...loss, sum: 4800, max: 48 * 81 }).worst, 9);
  assert.equal(judgeBlocks({ ...loss, sum: 1, over: 11 }, { share: .01 }).passed, true);
});

test('slices cover every level once, keep the blocks and restore the renderer', async t => {
  const s = stage(), encoder = new BlockEncoder(s, { budgetMs: 1000 }), source = picture(2048, 1024);
  t.after(() => encoder.dispose());
  const result = await encoder.encode(source, { width: 2048, height: 1024, wrapX: true, anisotropy: 8, name: 'map' });
  const { texture } = result, levels = blockLevels(2048, 1024);
  assert.equal(result.passed, true);
  assert.equal(texture.isCompressedTexture, true);
  assert.deepEqual([texture.format, texture.colorSpace, texture.wrapS, texture.anisotropy, texture.name, texture.flipY],
    [RGBA_BPTC_Format, SRGBColorSpace, RepeatWrapping, 8, 'map', false]);
  assert.equal(result.bytes, levels.reduce((n, l) => n + l.bytes, 0));
  assert.equal(textureBytes(texture), result.bytes);
  levels.forEach((l, i) => assert.ok(texture.mipmaps[i].data.every(v => v > 0), 'level ' + i + ' is complete'));
  assert.equal(s.log.uploads, 1, 'one upload of the whole texture');
  assert.equal(s.log.strips.reduce((n, x) => n + x.rows, 0), 1024);
  assert.equal(s.log.mips, 1);
  assert.deepEqual(s.renderer.info.render, { calls: 7, frame: 3 });
  assert.equal(s.renderer.autoClear, true);
  assert.deepEqual(s.log.stores.at(-1), ['UNPACK_SKIP_ROWS', 0]);
  assert.equal(source.closed, 0, 'the caller owns the picture');
});

test('one channel takes half the bytes and stays linear', async t => {
  const s = stage(), encoder = new BlockEncoder(s);
  t.after(() => encoder.dispose());
  const { texture, bytes } = await encoder.encode(picture(256, 128), { width: 256, height: 128, channels: 1 });
  assert.deepEqual([texture.format, texture.colorSpace], [RED_RGTC1_Format, NoColorSpace]);
  assert.equal(bytes, blockLevels(256, 128, 8).reduce((n, l) => n + l.bytes, 0));
});

test('a poor or transparent picture ends early and leaves nothing behind', async t => {
  for (const [loss, reason] of [[[9e8, 5e4, 900, 0], 'mean error'], [[4000, 4000, 1, 0], 'block error'], [[0, 0, 0, 1], 'transparent']]) {
    const s = stage({ loss: () => loss }), encoder = new BlockEncoder(s, { budgetMs: .25 });
    t.after(() => encoder.dispose());
    const result = await encoder.encode(picture(2048), { width: 2048 });
    assert.deepEqual([result.texture, result.passed, result.reason], [null, false, reason]);
    assert.ok(s.log.strips.reduce((n, x) => n + x.rows, 0) < 2048, 'it did not read the whole picture');
    assert.equal(s.log.uploads, 0);
    assert.equal(encoder.report().refused, 1);
  }
});

test('missing formats and odd sizes are declined before any work', async () => {
  const s = stage({ extensions: ['EXT_texture_compression_bptc'] }), encoder = new BlockEncoder(s);
  assert.equal(encoder.supports({ width: 256 }), true);
  for (const view of [{ width: 256, channels: 1 }, { width: 255 }, { width: 256, height: 130 }, { width: 16384 }]) {
    assert.equal(encoder.supports(view), false);
    assert.equal((await encoder.encode(picture(view.width, view.height), view)).reason, 'unsupported');
  }
  encoder.dispose();
  assert.equal(encoder.supports({ width: 256 }), false);
  assert.equal(new BlockEncoder({ renderer: {} }).supports({ width: 256 }), false);
  assert.throws(() => new BlockEncoder(s, { budgetMs: 0 }), RangeError);
});

test('an abort throws its reason, a lost context resolves without a texture, and the next picture still works', async t => {
  const s = stage(), encoder = new BlockEncoder(s, { budgetMs: .25 });
  t.after(() => encoder.dispose());
  const stop = new AbortController(), first = encoder.encode(picture(2048), { width: 2048, signal: stop.signal });
  const second = encoder.encode(picture(2048), { width: 2048 });
  const reason = Error('left');
  setTimeout(() => stop.abort(reason), 20);
  await assert.rejects(first, error => error === reason);
  setTimeout(() => s.lose(), 20);
  assert.equal((await second).reason, 'context lost');
  s.back();
  assert.equal((await encoder.encode(picture(64), { width: 64 })).passed, true);
});

test('a program that does not link and a device that is too slow switch the encoder off', async t => {
  const s = stage(), encoder = new BlockEncoder(s);
  t.after(() => encoder.dispose());
  s.renderer.getContext().getProgramParameter = () => false;
  s.renderer.compileAsync = async mesh => { s.renderer.properties.get(mesh.material).currentProgram = { program: {} }; };
  assert.equal((await encoder.encode(picture(64), { width: 64 })).reason, 'unsupported');
  assert.equal(encoder.supports({ width: 64 }), false);
  const late = stage(), slow = new BlockEncoder(late, { limitMs: 30 });
  t.after(() => slow.dispose());
  // The page gets its answers until the first slices are on their way.
  let before = 0;
  late.gl.clientWaitSync = () => late.log.draws.length > before ? 8 : 1;
  assert.equal((await slow.encode(picture(2048), { width: 2048 })).reason, 'too slow');
  assert.equal(slow.supports({ width: 64 }), true, 'one picture can meet a card that compiles');
  before = late.log.draws.length;
  assert.equal((await slow.encode(picture(64), { width: 64 })).reason, 'too slow', 'the last slices never finish either');
  assert.equal(slow.supports({ width: 64 }), false);
});

test('many frames with a small share of each are not a slow device', async t => {
  const encoder = new BlockEncoder(stage(), { budgetMs: .25, limitMs: 100 });
  t.after(() => encoder.dispose());
  const result = await encoder.encode(picture(2048), { width: 2048 });
  assert.equal(result.passed, true);
  assert.ok(result.ms > 200, 'the picture took longer than the limit');
});

test('a budget of zero pauses the work before it begins and in the middle', async t => {
  let budget = 0;
  const s = stage(), encoder = new BlockEncoder(s, { budgetMs: () => budget, limitMs: 20 }), source = picture(2048);
  t.after(() => encoder.dispose());
  const run = encoder.encode(source, { width: 2048 });
  await rest();
  assert.equal(encoder.mesh, undefined, 'no program and no buffer yet');
  budget = .25;
  await until(() => s.log.strips.length > 2);
  budget = 0;
  await rest();
  const { length } = s.log.strips, { reads, draws: { length: draws } } = s.log;
  await rest();
  assert.deepEqual([s.log.strips.length, s.log.reads, s.log.draws.length], [length, reads, draws]);
  budget = 1000;
  assert.equal((await run).passed, true, 'a pause does not count against the limit');
  budget = 0;
  const stop = new AbortController(), waiting = encoder.encode(source, { width: 2048, signal: stop.signal });
  stop.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
  const last = encoder.encode(source, { width: 2048 });
  await rest();
  encoder.dispose();
  assert.equal((await last).reason, 'context lost');
});

test('programs that never finish because the context is gone do not hold up the queue', async t => {
  const s = stage(), encoder = new BlockEncoder(s);
  t.after(() => encoder.dispose());
  const { compileAsync } = s.renderer;
  s.renderer.compileAsync = () => new Promise(() => {});
  setTimeout(() => s.lose(), 5);
  assert.equal((await encoder.encode(picture(64), { width: 64 })).reason, 'context lost');
  s.back(); s.renderer.compileAsync = compileAsync;
  assert.equal((await encoder.encode(picture(64), { width: 64 })).passed, true);
});

test('a cube asks for one face at a time and closes it', async t => {
  const s = stage(), encoder = new BlockEncoder(s, { budgetMs: 1000 });
  t.after(() => encoder.dispose());
  const faces = Array.from({ length: 6 }, () => picture(256));
  let open = 0, most = 0;
  const { texture, bytes } = await encoder.encode(faces.map(face => async () => { most = Math.max(most, ++open); const close = face.close; face.close = () => { open--; close.call(face); }; return face; }), { width: 256 });
  assert.equal(texture.isCubeTexture && texture.isCompressedTexture, true);
  assert.equal(most, 1);
  assert.deepEqual(faces.map(f => f.closed), [1, 1, 1, 1, 1, 1]);
  assert.ok(texture.image.every(face => face.mipmaps.every(level => level.data.every(v => v > 0))));
  // Three allocates once, and every face goes up whole.
  assert.equal(s.log.uploads, 1);
  assert.deepEqual(s.log.faces, faces.flatMap((_, face) => blockLevels(256, 256).map((l, level) => [100 + face, level, l.width, l.bytes, 0x8E8D])));
  assert.equal(texture.source.dataReady, true);
  assert.equal(textureBytes(texture), bytes);
  await assert.rejects(encoder.encode(faces.slice(1), { width: 256 }), RangeError);
});

test('the blocks per frame follow the cost, fast upwards and slowly downwards', () => {
  let budget = 2;
  const encoder = new BlockEncoder(stage(), { budgetMs: () => budget });
  assert.equal(encoder._room(), 20000);
  encoder._learn('cpu', 20, 20000);
  const slow = encoder._room();
  assert.equal(slow, 6667, 'one outlier counts three times at most');
  encoder._learn('cpu', .5, 8);
  assert.equal(encoder._room(), slow, 'a handful of blocks says nothing');
  for (let i = 0; i < 40; i++) encoder._learn('cpu', encoder.room * 5e-5, encoder.room);
  assert.equal(encoder._room(), 20000, 'without a timer query the graphics card keeps its assumed cost');
  encoder.costs.gpu = 5e-5;
  assert.equal(encoder._room(), 40000);
  budget = 1;
  assert.equal(encoder._room(), 20000);
  encoder.dispose();
});

test('working buffers go when nothing waits', async () => {
  const s = stage(), encoder = new BlockEncoder(s, { idleMs: 5 });
  await encoder.encode(picture(256), { width: 256 });
  assert.ok(encoder.blocks);
  await new Promise(done => setTimeout(done, 40));
  assert.equal(encoder.blocks, null);
  assert.equal(s.log.deleted, s.log.buffers);
  encoder.dispose(); encoder.dispose();
});

test('a texture that shows the picture already takes over the blocks and keeps its filters', async t => {
  const s = stage(), encoder = new BlockEncoder(s, { budgetMs: 1000 }), source = picture(256), map = new Texture(source);
  t.after(() => encoder.dispose());
  Object.assign(map, { anisotropy: 8, wrapS: RepeatWrapping, colorSpace: SRGBColorSpace, flipY: false, needsUpdate: true });
  s.renderer.initTexture(map);
  const { version } = map, { texture, bytes } = await encoder.encode(source, { width: 256, into: map });
  assert.equal(texture, map);
  assert.deepEqual([map.isCompressedTexture, map.format, map.anisotropy, map.wrapS, map.colorSpace, map.generateMipmaps],
    [true, RGBA_BPTC_Format, 8, RepeatWrapping, SRGBColorSpace, false]);
  assert.deepEqual(map.image, { width: 256, height: 256 });
  assert.ok(map.version > version);
  assert.equal(textureBytes(map), bytes);
  assert.deepEqual([s.log.uploads, s.log.disposed, source.closed], [1, 1, 0], 'the old upload goes, the new one is the only one');
  const poor = stage({ loss: () => [9e8, 9e5, 64, 0] }), strict = new BlockEncoder(poor), kept = new Texture(source);
  t.after(() => strict.dispose());
  assert.equal((await strict.encode(source, { width: 256, into: kept })).texture, null);
  assert.deepEqual([kept.isCompressedTexture, kept.image, kept.version], [undefined, source, 0]);
});

test('a lease is ready with the picture, and the same texture takes over the blocks later', async t => {
  const old = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, blob: async () => new Blob(['image']) });
  t.after(() => { globalThis.fetch = old; });
  const s = stage(), encoder = new BlockEncoder(s), made = [];
  const bank = new ImageBank({ blocks: encoder, decodeImage: async (_, w, h) => { made.push(picture(w, h)); return made.at(-1); } });
  t.after(() => { bank.dispose(); encoder.dispose(); });
  const leases = [bank.acquire('a', { width: 256 }), bank.acquire('a', { width: 256, blocks: false }), bank.acquire('b', { width: 30 })];
  const maps = await Promise.all(leases.map(lease => lease.ready)), sum = () => maps.reduce((n, m) => n + textureBytes(m), 0), full = sum();
  assert.deepEqual(maps.map(m => !!m.isCompressedTexture), [false, false, false], 'nobody waits for the blocks');
  assert.equal(bank.report().used, full);
  await until(() => made.some(p => p.closed));
  assert.deepEqual(maps.map(m => !!m.isCompressedTexture), [true, false, false]);
  assert.equal(leases[0].value, maps[0]);
  assert.deepEqual(made.map(p => p.closed).sort(), [0, 0, 1]);
  assert.ok(sum() < full);
  assert.equal(bank.report().used, sum());
  for (const lease of leases) lease.release();
  assert.deepEqual(made.map(p => p.closed), [1, 1, 1]);
  assert.equal(bank.report().used, 0);
  const broken = new ImageBank({ blocks: { supports: () => true, encode: async () => { throw Error('no'); } }, decodeImage: async (_, w) => picture(w) });
  assert.equal((await broken.acquire('c', { width: 64 }).ready).isCompressedTexture, undefined);
  broken.dispose();
  assert.throws(() => new ImageBank({ blocks: {} }), TypeError);
});

test('a released lease ends the encoding and closes the picture', async t => {
  const old = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, blob: async () => new Blob(['image']) });
  t.after(() => { globalThis.fetch = old; });
  const s = stage(), encoder = new BlockEncoder(s, { budgetMs: .25 }), source = picture(2048);
  const bank = new ImageBank({ blocks: encoder, decodeImage: async () => source });
  t.after(() => { bank.dispose(); encoder.dispose(); });
  const lease = bank.acquire('a', { width: 2048 }), map = await lease.ready;
  await until(() => s.log.strips.length);
  lease.release();
  assert.equal(source.closed, 1);
  await until(() => !encoder.waiting);
  assert.deepEqual([encoder.done, map.isCompressedTexture, bank.report().used, bank.report().reserved], [0, undefined, 0, 0]);
});

test('the sky shows the pictures at once and takes over the blocks if they pass', async t => {
  const images = Array.from({ length: 6 }, (_, i) => ({ naturalWidth: 256, naturalHeight: 256, src: 'sky/' + i }));
  t.mock.method(CubeTextureLoader.prototype, 'load', (_, ready) => ready(new CubeTexture(images)));
  const { createImageBitmap, fetch } = globalThis, faces = [], sources = [];
  globalThis.createImageBitmap = async source => { sources.push(source); faces.push(picture(256)); return faces.at(-1); };
  t.after(() => Object.assign(globalThis, { createImageBitmap, fetch }));
  for (const passes of [true, false]) {
    faces.length = sources.length = 0;
    // The bytes decode beside the page. Without them, the loaded picture has to do.
    globalThis.fetch = async url => passes ? { ok: true, blob: async () => url } : { ok: false };
    const s = stage({ loss: () => passes ? [0, 0, 0, 0] : [9e8, 9e5, 64, 0] }), encoder = new BlockEncoder(s, { budgetMs: 1000 });
    let cube = null, times = 0;
    const sky = createCubemapSky({ path: 'sky/', blocks: encoder, onUpgrade: c => { cube = c; times++; } });
    t.after(() => sky.dispose());
    assert.equal(cube.isCompressedTexture, undefined);
    assert.equal(sky.isHiRes, true);
    await until(() => !encoder.waiting);
    assert.equal(!!cube.isCompressedTexture, passes);
    assert.equal(cube.image.length, 6);
    assert.equal(cube.image === images, !passes);
    assert.deepEqual([cube.colorSpace, times], [SRGBColorSpace, 1]);
    assert.equal(sources.length === 6 || !passes, true);
    sources.forEach((source, i) => assert.equal(source, passes ? images[i].src : images[i]));
    assert.ok(faces.every(f => f.closed === 1));
    encoder.dispose();
  }
});

test('a pool charges a value that became smaller for what it takes now', async () => {
  const pool = new AssetPool({ bytes: 100, strict: true });
  const lease = pool.acquire('a', () => ({}), 80);
  assert.equal(pool.shrink('a', 20), false, 'not loaded yet');
  await lease.ready;
  assert.deepEqual([pool.shrink('b', 1), pool.shrink('a', 90), pool.shrink('a', 80), pool.used], [false, false, false, 80]);
  assert.deepEqual([pool.shrink('a', 20), pool.used, pool.available], [true, 20, 80]);
  lease.release();
  assert.deepEqual([pool.shrink('a', 5), pool.idleBytes, pool.used], [true, 5, 5]);
  pool.dispose();
  assert.equal(pool.used, 0);
});

test('a target that the card does not draw into never replaces a picture', async t => {
  for (const [name, fault] of [['blocks', 'incomplete'], ['sums', 'incomplete'], ['half', 'incomplete'], ['blocks', 'silent'], ['sums', 'silent']]) {
    let encoder = null;
    const s = stage({ [fault]: target => target === encoder[name] }), source = picture(256), map = new Texture(source);
    encoder = new BlockEncoder(s);
    t.after(() => encoder.dispose());
    const { texture, passed, reason } = await encoder.encode(source, { width: 256, into: map });
    // Compare no whole textures: the message of a failure would list every byte.
    assert.deepEqual([!!texture, passed, reason], [false, false, 'unsupported'], name + ' ' + fault);
    assert.deepEqual([map.image === source, map.isCompressedTexture, encoder.supports({ width: 256 })], [true, undefined, false]);
    assert.equal(encoder.supports({ width: 256, channels: 1 }), true, 'the other formats may still work');
  }
});

test('a hidden page rests and does not count the time', async t => {
  const page = globalThis.document = { hidden: false };
  t.after(() => { delete globalThis.document; });
  let asked = 0;
  const s = stage(), encoder = new BlockEncoder(s, { budgetMs: () => { asked++; return .25; }, limitMs: 60 });
  t.after(() => encoder.dispose());
  let ended = false;
  const run = encoder.encode(picture(2048), { width: 2048 }).finally(() => { ended = true; });
  await until(() => s.log.strips.length > 1);
  page.hidden = true;
  await rest();
  const { strips: { length }, reads } = s.log;
  asked = 0;
  await rest(200);
  assert.deepEqual([s.log.strips.length, s.log.reads, ended], [length, reads, false]);
  assert.ok(asked < 20, 'no busy loop, but ' + asked + ' rounds');
  page.hidden = false;
  assert.equal((await run).passed, true);
});

test('an aborted signal rejects and never throws at the caller', async t => {
  const encoder = new BlockEncoder(stage()), reason = Error('left');
  t.after(() => encoder.dispose());
  let run;
  assert.doesNotThrow(() => { run = encoder.encode(picture(64), { width: 64, signal: AbortSignal.abort(reason) }); });
  await assert.rejects(run, error => error === reason);
  assert.equal(encoder.report().waiting, 0);
});

test('a sky that ends during its upgrade or its download starts no more work', async t => {
  const images = Array.from({ length: 6 }, (_, i) => ({ naturalWidth: 256, naturalHeight: 256, src: 'sky/' + i }));
  t.mock.method(CubeTextureLoader.prototype, 'load', (_, ready) => setTimeout(ready, 1, new CubeTexture(images)));
  const { createImageBitmap, fetch } = globalThis;
  let calls = 0, decoded = 0, asked = 0;
  globalThis.createImageBitmap = async () => { decoded++; return picture(256); };
  t.after(() => Object.assign(globalThis, { createImageBitmap, fetch }));
  const first = createCubemapSky({ path: 'sky/', onUpgrade: () => first.dispose(), blocks: { supports: () => true, encode: async () => { calls++; } } });
  await rest(20);
  assert.equal(calls, 0);
  const encoder = new BlockEncoder(stage()), second = createCubemapSky({ path: 'sky/', blocks: encoder });
  t.after(() => encoder.dispose());
  globalThis.fetch = async () => { asked++; second.dispose(); return { ok: false }; };
  await until(() => asked && !encoder.waiting);
  assert.equal(decoded, 0);
});

test('a face of the sky that does not come from the cache holds up no later picture', async t => {
  const images = Array.from({ length: 6 }, (_, i) => ({ naturalWidth: 256, naturalHeight: 256, src: 'sky/' + i,
    crossOrigin: i ? 'anonymous' : 'use-credentials', referrerPolicy: i ? '' : 'no-referrer' }));
  t.mock.method(CubeTextureLoader.prototype, 'load', (_, ready) => ready(new CubeTexture(images)));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { createImageBitmap, fetch } = globalThis, asked = [], turn = () => new Promise(setImmediate);
  let decode = null, given = 0;
  globalThis.createImageBitmap = async source => source;
  globalThis.fetch = (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(options.signal.reason));
    asked.push({ ...options, resolve });
  });
  t.after(() => Object.assign(globalThis, { createImageBitmap, fetch }));
  const sky = createCubemapSky({ path: 'sky/', blocks: { supports: () => true, encode: async faces => { decode = faces; } } });
  t.after(() => sky.dispose());
  // Silence before the answer, and silence in the middle of the bytes.
  for (const answers of [false, true]) {
    let face = null;
    void decode[0]().then(picture => { face = picture; });
    const request = asked.at(-1);
    if (answers) request.resolve({ ok: true, blob: () => new Promise((_, reject) => { request.signal.addEventListener('abort', () => reject(request.signal.reason)); }) });
    t.mock.timers.tick(4999); await turn();
    assert.equal(face, null);
    t.mock.timers.tick(1); await turn();
    assert.equal(face === images[0], true, 'the loaded picture has to do');
  }
  // The request is the one that filled the cache.
  void decode[1]().then(() => { given++; });
  assert.deepEqual(asked.map(o => [o.cache, o.credentials, o.referrerPolicy]),
    [['force-cache', 'include', 'no-referrer'], ['force-cache', 'include', 'no-referrer'], ['force-cache', 'same-origin', '']]);
  // Nobody reads the page of an error, so its connection does not stay open. A body may refuse that.
  let closed = 0;
  asked.at(-1).resolve({ ok: false, body: { cancel: async () => { closed++; throw Error('locked'); } } }); await turn();
  assert.deepEqual([closed, given], [1, 1]);
  // A face that came in time leaves no timer, and the end of the sky ends a request at once.
  const quick = decode[2]();
  asked.at(-1).resolve({ ok: true, blob: async () => 'bytes' });
  assert.equal(await quick, 'bytes');
  t.mock.timers.tick(5000);
  assert.equal(asked.at(-1).signal.aborted, false);
  const last = decode[3]();
  sky.dispose();
  await assert.rejects(last, { name: 'AbortError' });
  await assert.rejects(decode[4](), { name: 'AbortError' });
  assert.equal(asked.length, 5, 'nothing is asked for after the end');
});

test('a context that goes in the middle of a read ends the picture without an error', async t => {
  const s = stage({ extensions: ['EXT_texture_compression_bptc', TIMER] }), encoder = new BlockEncoder(s, { budgetMs: .25 });
  t.after(() => encoder.dispose());
  // The call itself finds the loss. The event comes later.
  s.log.onRead = () => { if (s.log.reads === 3) s.lose(false); };
  assert.equal((await encoder.encode(picture(1024), { width: 1024 })).reason, 'context lost');
  assert.equal(encoder.kinds.size, 1, 'the format is not to blame');
});

test('a restored context gets its extensions again, also without a canvas on the stage', async t => {
  const s = stage({ extensions: ['EXT_texture_compression_bptc', TIMER] });
  delete s.canvas;
  const { domElement } = s.renderer, encoder = new BlockEncoder({ renderer: s.renderer });
  t.after(() => encoder.dispose());
  assert.equal(encoder.timer.life, 1);
  const epoch = encoder.epoch;
  domElement.dispatchEvent(new Event('webglcontextlost'));
  assert.equal(encoder.epoch, epoch + 1);
  s.extensions.push('EXT_texture_compression_rgtc');
  s.back();
  assert.equal(encoder.timer.life, 2);
  assert.deepEqual([4, 2, 1].map(channels => encoder.supports({ width: 64, channels })), [true, true, true], 'the card can be another one');
});

test('a program that fails for one format leaves the others alone', async t => {
  const s = stage(), encoder = new BlockEncoder(s);
  t.after(() => encoder.dispose());
  s.gl.getProgramParameter = program => program.name !== 'Blocks / colour';
  s.renderer.compileAsync = async ({ material }) => { s.renderer.properties.get(material).currentProgram = { program: { name: material.name } }; };
  assert.equal((await encoder.encode(picture(64), { width: 64 })).reason, 'unsupported');
  for (const channels of [1, 2]) assert.equal((await encoder.encode(picture(64), { width: 64, channels })).passed, true);
  assert.deepEqual([4, 2, 1].map(channels => encoder.supports({ width: 64, channels })), [false, true, true]);
});

test('an error in the middle of a frame leaves no open query and no bound buffer', async t => {
  const s = stage({ extensions: ['EXT_texture_compression_bptc', TIMER] }), encoder = new BlockEncoder(s, { budgetMs: .25 });
  t.after(() => encoder.dispose());
  s.log.onStrip = () => { if (s.log.strips.length === 2) throw Error('the picture is closed'); };
  await assert.rejects(encoder.encode(picture(1024), { width: 1024 }), /closed/);
  assert.deepEqual([s.active, s.bound, s.log.queries - s.log.forgotten], [null, null, 0]);
  s.log.onStrip = null;
  s.log.idle = 0;
  assert.equal((await encoder.encode(picture(1024), { width: 1024 })).passed, true);
  assert.equal(s.log.queries, s.log.forgotten, 'no query of this picture stays for the next one');
  assert.equal(s.log.idle, 0, 'a frame without a draw measures nothing');
});

test('the marker of the timer queries stays for the profiler of the stage', async t => {
  const s = stage({ extensions: ['EXT_texture_compression_bptc', TIMER] }), encoder = new BlockEncoder(s, { budgetMs: .25 });
  t.after(() => encoder.dispose());
  const { gpuMs } = await encoder.encode(picture(1024), { width: 1024 });
  assert.ok(gpuMs > 0);
  assert.equal(s.log.disjoint, 0);
});

test('programs that fail after the context has gone leave no unhandled rejection', async t => {
  const s = stage(), encoder = new BlockEncoder(s), failed = [];
  t.after(() => encoder.dispose());
  const note = error => failed.push(error);
  process.on('unhandledRejection', note);
  t.after(() => process.off('unhandledRejection', note));
  let fail;
  s.renderer.compileAsync = () => new Promise((_, no) => { fail = no; });
  const run = encoder.encode(picture(64), { width: 64 });
  await until(() => fail);
  s.lose();
  assert.equal((await run).reason, 'context lost');
  fail(Error('late'));
  await rest(20);
  assert.deepEqual(failed, []);
});

test('a program that could not be compiled is asked for again by the next picture', async t => {
  const s = stage(), encoder = new BlockEncoder(s);
  t.after(() => encoder.dispose());
  s.renderer.compileAsync = async () => { throw Error('no memory'); };
  await assert.rejects(encoder.encode(picture(64), { width: 64 }), /no memory/);
  let compiled = 0;
  s.renderer.compileAsync = async () => { compiled++; };
  assert.equal((await encoder.encode(picture(64), { width: 64 })).passed, true);
  assert.equal(compiled, 3);
});

test('blocks follow the colour space and the settings of the texture that takes them', async t => {
  const s = stage(), encoder = new BlockEncoder(s, { budgetMs: 1000 });
  t.after(() => encoder.dispose());
  const linear = Object.assign(new Texture(picture(256)), { colorSpace: NoColorSpace, internalFormat: 'RGBA8' });
  await encoder.encode(linear.image, { width: 256, into: linear });
  assert.deepEqual([linear.isCompressedTexture, linear.internalFormat, linear.colorSpace], [true, null, NoColorSpace]);
  assert.ok(s.log.draws.filter(d => d.name === 'halve').every(d => d.srgb === false), 'no detour through linear light');
  // A shader that decodes for itself: the bytes are sRGB in every level, and the texture says nothing about it.
  const raw = Object.assign(new Texture(picture(256)), { colorSpace: NoColorSpace });
  s.log.draws.length = 0;
  await encoder.encode(raw.image, { width: 256, into: raw, srgb: true });
  assert.ok(s.log.draws.filter(d => d.name === 'halve').every(d => d.srgb === true));
  assert.equal(raw.colorSpace, NoColorSpace);
  const cube = Object.assign(new CubeTexture(Array.from({ length: 6 }, () => picture(256))), { colorSpace: SRGBColorSpace, wrapS: RepeatWrapping,
    anisotropy: 4, premultiplyAlpha: true, flipY: true });
  s.log.keys.length = 0;
  await encoder.encode(cube.image.map(image => () => image), { width: 256, into: cube });
  assert.equal(s.log.keys.length, 2);
  assert.equal(s.log.keys[0], s.log.keys[1], 'Three shares the six faces that went up one by one');
  assert.deepEqual([cube.wrapS, cube.anisotropy, cube.premultiplyAlpha], [RepeatWrapping, 4, true]);
});

test('one read per frame, and only the full size is measured', async t => {
  const s = stage(), encoder = new BlockEncoder(s, { budgetMs: 1 });
  t.after(() => encoder.dispose());
  const result = await encoder.encode(picture(1024), { width: 1024 }), names = s.log.draws.map(d => d.name);
  assert.equal(result.passed, true);
  assert.equal(names.filter(n => n === 'reduce').length, s.log.strips.length);
  assert.ok(names.filter(n => n === 'colour').length > s.log.strips.length + 8);
  assert.equal(s.log.reads, result.frames);
});

test('the squared error comes back from the depth without a change', async t => {
  const encoder = new BlockEncoder(stage());
  t.after(() => encoder.dispose());
  await encoder.encode(picture(64), { width: 64 });
  const f = Math.fround, shader = encoder.materials.reduce.fragmentShader, [, term] = /uint v = uint\((.+?)\)(?:, |;)/.exec(shader);
  // The shader works with 32 bit numbers. Adding a half rounds odd values above 2 ** 23 up.
  const read = new Function('texel', 'f', 'round', 'return ' + term.replace(/texelFetch\(.+?\)\.x/, 'texel').replace(/^(.+?) \+ (.+)$/, 'f(f($1) + $2)'));
  for (const v of [0, 1, 3121201, 8388609, 8388611, 16777215]) assert.equal(Math.trunc(read(f(v / 2 ** 24), f, Math.round)), v);
});

test('the encoder reads and writes only while nothing else is on its way to the card', async t => {
  const s = stage({ delay: 4 }), encoder = new BlockEncoder(s, { budgetMs: .5 });
  t.after(() => encoder.dispose());
  let n = 0;
  // A page that draws, and links a new program with every third frame.
  const page = setInterval(() => { s.draw(); if (++n % 3 === 0) s.link(); }, 40);
  t.after(() => clearInterval(page));
  const result = await encoder.encode(picture(1024), { width: 1024 });
  assert.equal(result.passed, true);
  assert.ok(n > 6 && s.log.reads > 6, n + ' frames and ' + s.log.reads + ' reads');
  assert.equal(s.log.stalls, 0, 'no call waited for the page');
});

test('each question about a program or a target has a frame of its own and is asked once', async t => {
  const s = stage(), encoder = new BlockEncoder(s);
  t.after(() => encoder.dispose());
  s.renderer.compileAsync = async ({ material }) => { s.renderer.properties.get(material).currentProgram = { program: {} }; };
  for (let i = 0; i < 2; i++) assert.equal((await encoder.encode(picture(64), { width: 64 })).passed, true);
  assert.deepEqual([s.log.asked.length, new Set(s.log.asked).size], [6, 6]);
});

test('on a card that never rests the work goes on once nothing was linked or uploaded for a while', async t => {
  const s = stage(), encoder = new BlockEncoder(s, { budgetMs: 1000, limitMs: 20 }), { render } = s.renderer.info;
  t.after(() => encoder.dispose());
  encoder.patience = 50;
  let { frame } = render;
  // The page has drawn again whenever the encoder looks.
  Object.defineProperty(render, 'frame', { get: () => ++frame, set: value => { frame = value; } });
  const page = setInterval(s.link, 100), run = encoder.encode(picture(256), { width: 256 });
  t.after(() => clearInterval(page));
  await rest(1400);
  assert.equal(s.log.strips.length, 0, 'not while programs arrive');
  clearInterval(page);
  assert.equal((await run).passed, true);
});

test('without an encoder, views with and without blocks share one picture', async t => {
  const old = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, blob: async () => new Blob(['image']) });
  t.after(() => { globalThis.fetch = old; });
  const bank = new ImageBank({ decodeImage: async (_, w, h) => picture(w, h) });
  t.after(() => bank.dispose());
  const maps = await Promise.all([bank.acquire('a', { width: 64 }), bank.acquire('a', { width: 64, blocks: false })].map(lease => lease.ready));
  assert.ok(maps[0] === maps[1]);
});

test('a picture that is turned away leaves no timer that takes the buffers from a later one', async t => {
  const s = stage(), encoder = new BlockEncoder(s, { budgetMs: .25, idleMs: 60 });
  t.after(() => encoder.dispose());
  await encoder.encode(picture(64), { width: 64 });
  await rest(5);
  assert.equal((await encoder.encode(picture(63), { width: 63 })).reason, 'unsupported');
  await rest(5);
  const { passed, reason, ms } = await encoder.encode(picture(2048), { width: 2048 });
  assert.deepEqual([passed, reason], [true, null]);
  assert.ok(ms > 60, 'the first timer would have come');
});

test('dispose() releases everything at once, also in the middle of a cube', async () => {
  const s = stage(), encoder = new BlockEncoder(s, { budgetMs: 1000 });
  const run = encoder.encode(Array.from({ length: 6 }, () => picture(256)), { width: 256 });
  await until(() => s.log.faces.length);
  // A Stage disposes the renderer in the same task. Three then forgets the handles of every texture that is left.
  encoder.dispose();
  assert.deepEqual([encoder.blocks, encoder.half, encoder.mesh, s.log.deleted === s.log.buffers], [null, null, null, true]);
  assert.equal(s.log.disposed, 2, 'the strip and the cube that has its first face');
  assert.equal((await run).reason, 'context lost');
  assert.equal(s.log.disposed, 2);
});

test('the programs and the answers about them survive a rest', async t => {
  const s = stage(), encoder = new BlockEncoder(s, { idleMs: 5 });
  t.after(() => encoder.dispose());
  let compiled = 0;
  s.renderer.compileAsync = async ({ material }) => { compiled++; s.renderer.properties.get(material).currentProgram = { program: {} }; };
  for (let i = 0; i < 2; i++) {
    assert.equal((await encoder.encode(picture(256), { width: 256 })).passed, true);
    await until(() => !encoder.blocks);
  }
  assert.deepEqual([compiled, s.log.asked.length], [3, 6]);
  s.lose(); s.back();
  assert.equal((await encoder.encode(picture(256), { width: 256 })).passed, true);
  assert.deepEqual([compiled, s.log.asked.length], [6, 12], 'the next context has neither');
});

test('own programs and textures do not count as work of the page', async t => {
  const s = stage(), encoder = new BlockEncoder(s, { budgetMs: 1000 }), { info, initTexture } = s.renderer;
  t.after(() => encoder.dispose());
  s.renderer.compileAsync = async () => { info.programs.push({ id: info.programs.length }); };
  s.renderer.initTexture = texture => { info.memory.textures++; initTexture(texture); };
  // The first draw sends the triangle of the encoder to the card.
  const { render } = s.renderer; let changed;
  s.renderer.render = mesh => { if (!changed) { changed = encoder.changed; info.memory.geometries++; } render(mesh); };
  await encoder.encode(picture(64), { width: 64 });
  await encoder.encode(Array.from({ length: 6 }, () => picture(256)), { width: 256 });
  await encoder.encode(picture(128), { width: 128, channels: 1 });
  assert.equal(encoder.changed, changed);
  s.link();
  await encoder.encode(picture(64), { width: 64 });
  assert.ok(encoder.changed > changed, 'the page does count');
});

test('a restored context starts without the record of the last card', t => {
  const s = stage(), encoder = new BlockEncoder(s);
  t.after(() => encoder.dispose());
  encoder.slow = 1; encoder.costs.gpu = 1;
  s.lose(); s.back();
  assert.deepEqual([encoder.slow, encoder.costs], [0, { cpu: 1e-4, gpu: 1e-4 }]);
});

test('an abort during a frame asks for nothing more', async t => {
  const s = stage(), encoder = new BlockEncoder(s, { budgetMs: .25 }), stop = new AbortController();
  t.after(() => encoder.dispose());
  let fences = 0;
  s.log.onStrip = () => { s.log.onStrip = null; setTimeout(() => { stop.abort(); ({ fences } = s.log); }, 1); };
  await assert.rejects(encoder.encode(picture(1024), { width: 1024, signal: stop.signal }), { name: 'AbortError' });
  assert.equal(s.log.fences, fences);
});

test('a fence that answers late does not stay behind', async t => {
  const s = stage(), encoder = new BlockEncoder(s, { budgetMs: .25 });
  t.after(() => encoder.dispose());
  s.gl.clientWaitSync = ({ number }) => number === s.log.fences ? 1 : 8;
  assert.equal((await encoder.encode(picture(512), { width: 512 })).passed, true);
  assert.equal(s.log.closed, s.log.fences);
});

test('a cube with oblong faces and an encoder without a question are refused at once', async t => {
  const encoder = new BlockEncoder(stage());
  t.after(() => encoder.dispose());
  await assert.rejects(encoder.encode(Array.from({ length: 6 }, () => picture(256, 128)), { width: 256, height: 128 }), RangeError);
  assert.throws(() => new ImageBank({ blocks: { encode() {} } }), TypeError);
});
