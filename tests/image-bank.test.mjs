import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {
  CubeTexture, CubeTextureLoader, Texture, NoColorSpace, SRGBColorSpace,
  RedFormat, RGFormat, RGBAFormat, UnsignedByteType
} from 'three';
import {ImageBank, mipBytes, uploadViaImageBitmap} from '../engine/image-bank.js';
import {UploadQueue, probeBitmapFlipY} from '../engine/upload-queue.js';
import {textureBytes} from '../engine/lifetime.js';
import {Panorama} from '../engine/travel-camera.js';
import {createCubemapSky} from '../engine/cubemap-sky.js';

// Use real Three textures, sources, materials and disposal events. The doubles
// cover browser decode and submission without starting a browser or using GL.
function mockGlobals(t, values) {
  for (const [name, value] of Object.entries(values)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : Reflect.deleteProperty(globalThis, name));
  }
}
class ImageElement {
  constructor(src) { this.src = src; this.naturalWidth = this.naturalHeight = 8; }
  async decode() {}
}
const fetchImage = async () => ({ok: true, blob: async () => new Blob(['image'])});
const bitmap = (width = 8, height = width) => ({width, height, closed: 0, close() { this.closed++; }});
const faces = () => Array.from({length: 6}, (_, i) => new ImageElement('face-' + i));
function stage(upload = () => {}) {
  const properties = new WeakMap();
  return {
    disposed: false, lost: false, canvas: new EventTarget(),
    renderer: {
      properties: {get(key) {
        if (!properties.has(key)) properties.set(key, {});
        return properties.get(key);
      }},
      initTexture(texture) {
        upload(texture);
        this.properties.get(texture).__version = texture.version;
      }
    }
  };
}
function pending() {
  let resolve;
  const ready = new Promise(done => { resolve = done; });
  return {resolve, ready};
}

test('linear masks reserve one byte per mip texel and keep distinct colour views', async t => {
  mockGlobals(t, {fetch: fetchImage});
  const view = {width: 5, height: 3};
  const mask = {...view, srgb: false, redOnly: true};
  const red = 5 * 3 + 2 + 1;
  const rgba = mipBytes(5, 3);
  const bytes = 2 * rgba + red;
  const bank = new ImageBank({bytes, decodeImage: async () => bitmap(5, 3)});
  t.after(() => bank.dispose());
  const a = bank.acquire('mask', mask);
  const b = bank.acquire('mask', mask);
  const colour = bank.acquire('mask', {...view, redOnly: true});
  const full = bank.acquire('mask', {...view, srgb: false});
  assert.equal(bank.report().reserved, bytes);
  assert.throws(() => bank.acquire('overflow', mask), RangeError);
  const [map, shared, rgb, linear] = await Promise.all([a.ready, b.ready, colour.ready, full.ready]);
  assert.equal(map, shared);
  assert.equal(map.format, RedFormat);
  assert.equal(map.type, UnsignedByteType);
  assert.equal(map.colorSpace, NoColorSpace);
  assert.equal(textureBytes(map), red);
  assert.equal(rgb.format, RGBAFormat);
  assert.equal(rgb.colorSpace, SRGBColorSpace);
  assert.equal(linear.format, RGBAFormat);
  assert.equal(linear.colorSpace, NoColorSpace);
  assert.equal(bank.report().used, bytes);
  a.release();
  assert.equal(map.image.closed, 0);
  b.release();
  assert.equal(map.image.closed, 1);
  assert.equal(linear.image.closed, 0);
  bank.dispose();
  assert.equal(bank.report().used, 0);
  assert.equal(rgb.image.closed, 1);
});

test('linear RG8 views retain both bytes and account for odd mip dimensions', async t => {
  let fetches = 0, decodes = 0;
  mockGlobals(t, {fetch: async () => { fetches++; return fetchImage(); }});
  const view = {width: 5, height: 3, srgb: false, rgOnly: true};
  const bytes = 2 * (5 * 3 + 2 + 1);
  const bank = new ImageBank({bytes, decodeImage: async () => { decodes++; return bitmap(5, 3); }});
  t.after(() => bank.dispose());
  const first = bank.acquire('mask', view);
  const second = bank.acquire('mask', view);
  assert.equal(bank.report().reserved, bytes);
  assert.throws(() => bank.acquire('another', view), RangeError);
  const map = await first.ready;
  assert.equal(map, await second.ready);
  assert.equal(map.format, RGFormat);
  assert.equal(map.type, UnsignedByteType);
  assert.equal(map.colorSpace, NoColorSpace);
  assert.equal(map.flipY, false);
  assert.equal(map.unpackAlignment, 1);
  assert.equal(textureBytes(map), bytes);
  assert.equal(bank.report().used, bytes);
  assert.equal(fetches, 1);
  assert.equal(decodes, 1);
  first.release();
  assert.equal(map.image.closed, 0);
  second.release();
  assert.equal(map.image.closed, 1);
  assert.equal(bank.report().used, 0);
});

test('RG8 cannot replace a full colour view or collide with a one-channel mask', async t => {
  mockGlobals(t, {fetch: fetchImage});
  const bank = new ImageBank({decodeImage: async () => bitmap()});
  t.after(() => bank.dispose());
  const get = options => bank.acquire('multi', {width: 8, ...options}).ready;
  const [red, rg, rgba, colour, ignored, overlap] = await Promise.all([
    get({srgb: false, redOnly: true}), get({srgb: false, rgOnly: true}),
    get({srgb: false}), get({}), get({rgOnly: true}),
    get({srgb: false, redOnly: true, rgOnly: true})
  ]);
  assert.deepEqual([red, rg, rgba, colour].map(map => map.format), [RedFormat, RGFormat, RGBAFormat, RGBAFormat]);
  assert.equal(ignored, colour);
  assert.equal(colour.colorSpace, SRGBColorSpace);
  assert.equal(overlap, red);
  assert.equal(bank.report().count, 4);
  assert.equal(bank.report().used, mipBytes(8, 8) * (1 + 2 + 4 + 4) / 4);
});

test('an aborted lease cannot cancel a shared fetch or close pixels in use', async t => {
  let count = 0;
  const decoded = pending();
  mockGlobals(t, {fetch: async () => { count++; return fetchImage(); }});
  const bank = new ImageBank({decodeImage: () => decoded.ready, parallel: () => 1});
  t.after(() => bank.dispose());
  const stop = new AbortController();
  const a = bank.acquire('shared', {width: 8, signal: stop.signal});
  const b = bank.acquire('shared', {width: 8});
  await nextTurn();
  stop.abort();
  await assert.rejects(a.ready, {name: 'AbortError'});
  const pixels = bitmap();
  decoded.resolve(pixels);
  assert.equal((await b.ready).image, pixels);
  assert.equal(count, 1);
  assert.equal(pixels.closed, 0);
  b.release();
  assert.equal(pixels.closed, 1);
});

test('a shared decoder result survives other views and a replacement stays caller-owned', async t => {
  mockGlobals(t, {fetch: fetchImage});
  const shared = bitmap(), external = bitmap();
  const bank = new ImageBank({decodeImage: async () => shared});
  t.after(() => bank.dispose());
  const a = bank.acquire('shared pixels', {width: 8, srgb: true});
  const b = bank.acquire('shared pixels', {width: 8, srgb: false});
  const [colour, linear] = await Promise.all([a.ready, b.ready]);
  assert.notEqual(colour, linear);
  assert.equal(colour.image, linear.image);
  a.release();
  assert.equal(shared.closed, 0);
  linear.image = external;
  b.release();
  assert.equal(shared.closed, 1);
  assert.equal(external.closed, 0);
});

test('only active preview owners pin encoded bytes across a resolution change', async t => {
  let fetched = 0;
  const decoded = [];
  mockGlobals(t, {fetch: async () => { fetched++; return fetchImage(); }});
  const bank = new ImageBank({idleBytes: 4096, decodeImage: async (bytes, width) => {
    decoded.push(bytes);
    return bitmap(width);
  }});
  t.after(() => bank.dispose());
  const small = {width: 4, retainSource: true};
  const a = bank.acquire('moon', small);
  const b = bank.acquire('moon', small);
  const preview = await a.ready;
  a.release();
  a.release();
  assert.equal(bank.retainedSourceBytes, 5);
  const detail = bank.acquire('moon', {width: 8});
  const full = await detail.ready;
  assert.equal(fetched, 1);
  assert.equal(decoded.length, 2);
  assert.equal(decoded[0], decoded[1]);
  assert.notEqual(full.image, preview.image);
  b.release();
  assert.equal(bank.retainedSourceBytes, 0);
  assert.equal(bank.report().idle, 1);
  assert.equal(full.image.closed, 0);
  const next = bank.acquire('moon', {width: 16});
  await next.ready;
  assert.equal(fetched, 2);
  bank.dispose();
  assert.equal(full.image.closed, 1);
  assert.equal(preview.image.closed, 1);
});

test('a pre-aborted preview wait never pins a stalled shared fetch', async t => {
  const response = pending();
  let signal;
  mockGlobals(t, {fetch: async (_, options) => { signal = options.signal; return response.ready; }});
  const bank = new ImageBank({decodeImage: assert.fail});
  t.after(() => bank.dispose());
  const owner = bank.acquire('shared', {width: 4, retainSource: true});
  await nextTurn();
  const reason = new DOMException('Left the view', 'AbortError');
  const stopped = AbortSignal.abort(reason);
  assert.throws(() => bank.acquire('shared', {width: 8, signal: stopped}), e => e === reason);
  const wait = bank.sources.load('shared', stopped).catch(e => e);
  const result = await Promise.race([wait, nextTurn()]);
  assert.equal(signal.aborted, false);
  owner.release();
  const cancelled = signal.aborted;
  response.resolve(await fetchImage());
  await assert.rejects(owner.ready, {name: 'AbortError'});
  assert.equal(result, reason);
  assert.equal(cancelled, true);
  assert.equal(bank.retainedSourceBytes, 0);
});

test('rapid upgrades share a pending response and one abort leaves the other owner alive', async t => {
  const response = pending();
  let fetched = 0, signal;
  mockGlobals(t, {fetch: async (_, options) => { fetched++; signal = options.signal; return response.ready; }});
  const bank = new ImageBank({decodeImage: async (_, width) => bitmap(width), parallel: () => 2});
  t.after(() => bank.dispose());
  const stop = new AbortController();
  const a = bank.acquire('fast', {width: 4, retainSource: true, signal: stop.signal});
  const b = bank.acquire('fast', {width: 8});
  await nextTurn();
  stop.abort();
  await assert.rejects(a.ready, {name: 'AbortError'});
  assert.equal(signal.aborted, false);
  await nextTurn();
  assert.equal(bank.decodeReport().active, 1);
  assert.equal(bank.report().reserved, mipBytes(8, 8));
  response.resolve(await fetchImage());
  assert.equal((await b.ready).image.width, 8);
  assert.equal(fetched, 1);
  assert.equal(bank.retainedSourceBytes, 0);
  await nextTurn();
  assert.equal(bank.report().reserved, 0);
  b.release();
});

test('two cancelled previews return each source lease once and a retry ignores the late response', async t => {
  const stale = pending();
  let signal, fetched = 0, reads = 0;
  mockGlobals(t, {fetch: async (_, options) => {
    if (++fetched > 1) return fetchImage();
    signal = options.signal;
    return stale.ready;
  }});
  const bank = new ImageBank({decodeImage: async (_, width) => bitmap(width), parallel: () => 2});
  t.after(() => bank.dispose());
  const a = new AbortController(), b = new AbortController();
  const first = bank.acquire('shared', {width: 4, retainSource: true, signal: a.signal});
  const second = bank.acquire('shared', {width: 8, retainSource: true, signal: b.signal});
  // The pool tolerates repeat calls, so also count releases at the source boundary.
  const pool = bank.sources.pool, acquire = pool.acquire, releases = [];
  t.mock.method(pool, 'acquire', function (...args) {
    const source = acquire.apply(this, args);
    releases.push(t.mock.method(source, 'release'));
    return source;
  });
  await nextTurn();
  assert.equal(fetched, 1);
  a.abort();
  await assert.rejects(first.ready, {name: 'AbortError'});
  await nextTurn();
  assert.equal(signal.aborted, false);
  assert.equal(bank.report().reserved, mipBytes(8, 8));
  b.abort();
  assert.equal(signal.aborted, true);
  await assert.rejects(second.ready, {name: 'AbortError'});
  await nextTurn();
  assert.deepEqual(releases.map(fn => fn.mock.callCount()), [1, 1]);
  assert.equal(bank.report().reserved, 0);
  const retry = bank.acquire('shared', {width: 4, retainSource: true});
  const map = await retry.ready;
  stale.resolve({ok: true, blob: async () => { reads++; return new Blob(['old']); }});
  await nextTurn();
  assert.equal(reads, 0);
  assert.equal(fetched, 2);
  assert.equal(bank.retainedSourceBytes, 5);
  retry.release();
  assert.equal(map.image.closed, 1);
  assert.equal(bank.retainedSourceBytes, 0);
});

test('a final preview can release its encoded source while keeping the sharper texture', async t => {
  mockGlobals(t, {fetch: fetchImage});
  const bank = new ImageBank({decodeImage: async () => bitmap()});
  t.after(() => bank.dispose());
  const stop = new AbortController();
  const view = {width: 8, retainSource: true};
  const a = bank.acquire('small budget', view);
  const b = bank.acquire('small budget', {...view, signal: stop.signal});
  const pixels = (await b.ready).image;
  assert.equal(bank.retainedSourceBytes, 5);
  a.releaseSource();
  a.release();
  assert.equal(bank.retainedSourceBytes, 5);
  b.releaseSource();
  b.releaseSource();
  assert.equal(bank.retainedSourceBytes, 0);
  stop.abort();
  assert.equal(pixels.closed, 0);
  assert.equal(bank.report().used, mipBytes(8, 8));
  b.release();
  assert.equal(pixels.closed, 1);
});

test('a failed upgrade can retry from the preview bytes, including after a previous abort', async t => {
  let fetched = 0, attempts = 0;
  mockGlobals(t, {fetch: async () => { fetched++; return fetchImage(); }});
  const bank = new ImageBank({decodeImage: async (_, width) => {
    if (width === 8 && attempts++ === 0) throw Error('decode failed');
    return bitmap(width);
  }});
  const a = bank.acquire('moon', {width: 4, retainSource: true});
  const preview = await a.ready;
  const cancelled = bank.acquire('moon', {width: 8});
  cancelled.release();
  await assert.rejects(cancelled.ready, {name: 'AbortError'});
  await assert.rejects(bank.acquire('moon', {width: 8}).ready, /decode failed/);
  assert.equal(preview.image.closed, 0);
  assert.equal(bank.retainedSourceBytes, 5);
  const full = await bank.acquire('moon', {width: 8}).ready;
  assert.equal(fetched, 1);
  assert.equal(full.image.closed, 0);
  bank.dispose();
  assert.equal(bank.retainedSourceBytes, 0);
  a.release();
  assert.equal(preview.image.closed, 1);
  assert.equal(full.image.closed, 1);
});

test('retention is opt-in, per bank and bounded independently of texture reservations', async t => {
  let fetched = 0;
  mockGlobals(t, {fetch: async () => { fetched++; return fetchImage(); }});
  assert.throws(() => new ImageBank({sourceBytes: -1}), RangeError);
  for (const [sourceBytes, retainSource] of [[5, true], [4, true], [0, true], [5, false]]) {
    const bank = new ImageBank({sourceBytes, decodeImage: async (_, width) => bitmap(width)});
    const start = fetched;
    for (const id of ['one', 'two']) await bank.acquire(id, {width: 4, retainSource}).ready;
    const retained = sourceBytes === 5 && retainSource;
    assert.equal(bank.retainedSourceBytes, retained ? 5 : 0);
    assert.equal(bank.report().used, mipBytes(4, 4) * 2);
    for (const id of ['one', 'two']) await bank.acquire(id, {width: 8}).ready;
    assert.equal(fetched - start, retained ? 3 : 4);
    bank.dispose();
    assert.equal(bank.retainedSourceBytes, 0);
  }
});

test('a late response after the last abort is never read into a blob', async t => {
  const response = pending();
  let signal, reads = 0;
  mockGlobals(t, {fetch: async (_, options) => { signal = options.signal; return response.ready; }});
  const bank = new ImageBank({decodeImage: assert.fail});
  const a = bank.acquire('in flight', {width: 8, retainSource: true});
  await nextTurn();
  a.release();
  assert.equal(signal.aborted, true);
  response.resolve({ok: true, blob: async () => { reads++; return new Blob(['image']); }});
  await assert.rejects(a.ready, {name: 'AbortError'});
  assert.equal(reads, 0);
  assert.equal(bank.retainedSourceBytes, 0);
  assert.equal(bank.report().reserved, 0);
  bank.dispose();
});

test('a silent download ends after stallMs, a slow one does not, and the next request asks again', async t => {
  for (const wrong of [-1, NaN, Infinity, 2 ** 31]) assert.throws(() => new ImageBank({stallMs: wrong}), /stallMs/);
  t.mock.timers.enable({apis: ['setTimeout']});
  const asked = [], sizes = [];
  mockGlobals(t, {fetch: (path, {signal}) => new Promise((resolve, reject) => {
    const request = {path, signal, fail: status => resolve(new Response(null, {status})), answer() {
      const body = new ReadableStream({start: control => { request.body = control; }});
      signal.addEventListener('abort', () => request.body.error(signal.reason));
      resolve(new Response(body, {headers: {'content-type': 'image/webp'}}));
    }};
    signal.addEventListener('abort', () => reject(signal.reason));
    asked.push(request);
  })});
  const settle = async () => { for (let k = 0; k < 6; k++) await nextTurn(); };
  for (const retainSource of [false, true]) {
    asked.length = sizes.length = 0;
    const bank = new ImageBank({stallMs: 1000, parallel: () => 1, decodeImage: async blob => { sizes.push([blob.size, blob.type]); return bitmap(); }});
    const view = {width: 8, retainSource}, slow = bank.acquire('slow', view), after = bank.acquire('after', view);
    await settle();
    asked[0].answer();
    // Three seconds in pieces of four bytes.
    for (let k = 0; k < 4; k++) { t.mock.timers.tick(800); asked[0].body.enqueue(new Uint8Array(4)); await settle(); }
    // The next one waits for its permit all the while. Its clock has not started.
    assert.equal(asked.length, 1);
    asked[0].body.close();
    await slow.ready;
    assert.deepEqual(sizes, [[16, 'image/webp']]);
    await settle();
    assert.equal(asked.length, 2);
    // No answer at all.
    t.mock.timers.tick(999);
    await settle();
    assert.equal(asked[1].signal.aborted, false);
    t.mock.timers.tick(1);
    await assert.rejects(after.ready, {name: 'TimeoutError', message: 'No data for 1 s from after'});
    await settle();
    assert.equal(bank.decodeReport().active, 0, 'the permit is free again');
    // An answer that dries up half way.
    const again = bank.acquire('after', view);
    await settle();
    assert.equal(asked.length, 3);
    asked[2].answer();
    asked[2].body.enqueue(new Uint8Array(4));
    await settle();
    t.mock.timers.tick(1000);
    await assert.rejects(again.ready, {name: 'TimeoutError'});
    // The visitor leaves first. The reason stays his own.
    const reason = new DOMException('Left the view', 'AbortError'), leaving = new AbortController(), left = bank.acquire('left', {...view, signal: leaving.signal});
    await settle();
    leaving.abort(reason);
    await assert.rejects(left.ready, error => error === reason);
    assert.equal(asked[3].signal.aborted, true);
    // An error of the server is no silence.
    const missing = assert.rejects(bank.acquire('missing', view).ready, /404/);
    await settle();
    asked[4].fail(404);
    await missing;
    bank.dispose();
  }
});

test('a stalled download keeps its reason even if the browser or a custom fetch reports something else', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const settle = async () => { for (let k = 0; k < 6; k++) await nextTurn(); };
  const text = {'content-type': 'image/webp'};
  let answer;
  mockGlobals(t, {fetch: (path, {signal}) => answer(signal)});
  const load = async (reply, options) => {
    answer = reply;
    const bank = new ImageBank({stallMs: 1000, parallel: () => 1, decodeImage: async () => bitmap()});
    const lease = bank.acquire('map', {width: 8, ...options}), out = {bank, lease};
    lease.ready.then(() => { out.done = true; }, error => { out.error = error; });
    await settle();
    return out;
  };
  const stalled = async out => {
    t.mock.timers.tick(1000);
    await settle();
    assert.equal(out.error?.name, 'TimeoutError', String(out.error ?? 'still waiting'));
    assert.equal(out.bank.decodeReport().active, 0, 'the permit is free again');
    out.bank.dispose();
  };
  // The request or its body fails with an error of its own.
  await stalled(await load(signal => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new TypeError('Failed to fetch')));
  })));
  await stalled(await load(signal => new Response(new ReadableStream({start(control) {
    signal.addEventListener('abort', () => control.error(new TypeError('network error')));
  }}), {headers: text})));
  // Without an abort the error stays as it was.
  const broken = await load(async () => { throw new TypeError('Failed to fetch'); });
  assert.equal(broken.error?.name, 'TypeError');
  broken.bank.dispose();
  // A body that never listens is closed, by the clock and by a visitor who leaves.
  let closed = 0;
  const deaf = () => new Response(new ReadableStream({cancel() { closed++; }}), {headers: text});
  await stalled(await load(deaf));
  assert.equal(closed, 1);
  const leaving = new AbortController(), left = await load(deaf, {signal: leaving.signal});
  leaving.abort();
  await settle();
  assert.equal(closed, 2);
  assert.equal(left.bank.decodeReport().active, 0);
  left.bank.dispose();
  // A body of a custom fetch whose reader does not end with cancel() holds the lane no longer than any other.
  await stalled(await load(async () => ({ok: true, body: {getReader: () => ({read: () => new Promise(() => {}), cancel: async () => { closed++; }})}})));
  assert.equal(closed, 3);
  // Nor one whose parts cannot be cancelled at all, or that throw at the attempt.
  for (const cancel of [undefined, () => { throw Error('no'); }])
    await stalled(await load(async () => ({ok: true, body: {cancel, getReader: () => ({read: () => new Promise(() => {}), cancel})}})));
  // The visitor leaves in the moment of the answer, before anybody reads it.
  const between = new AbortController(), unread = await load(async () => { const reply = deaf(); Promise.resolve().then(() => between.abort()); return reply; }, {signal: between.signal});
  await settle();
  assert.equal(closed, 4);
  assert.equal(unread.bank.decodeReport().active, 0);
  unread.bank.dispose();
  // A response without a stream gets the full time for its body, and one that
  // answers too late does not count.
  let finish, wait;
  const whole = () => ({ok: true, body: null, blob: () => new Promise(resolve => { finish = () => resolve(new Blob(['image'])); })});
  const slow = await load(() => new Promise(resolve => { wait = () => resolve(whole()); }));
  t.mock.timers.tick(900);
  wait();
  await settle();
  t.mock.timers.tick(900);
  finish();
  await settle();
  assert.equal(slow.done, true, String(slow.error));
  slow.bank.dispose();
  const late = await load(async () => whole());
  t.mock.timers.tick(1000);
  finish();
  await stalled(late);
  // Neither a request nor a whole body that stays silent holds the lane.
  await stalled(await load(async () => ({ok: true, body: null, blob: () => new Promise(() => {})})));
  let arrive;
  await stalled(await load(() => new Promise(resolve => { arrive = resolve; })));
  arrive(deaf());
  await settle();
  assert.equal(closed, 5);
  const bare = await load(async () => ({ok: true, body: new Response('image').body}));
  await settle();
  assert.equal(bare.done, true, String(bare.error));
  bare.bank.dispose();
  // The body of an error page is closed without being read, and the error names the status.
  for (const body of [new ReadableStream({cancel() { closed++; }}), null]) {
    const missing = await load(async () => new Response(body, {status: 404}));
    assert.match(String(missing.error), /Image fetch 404 for map/);
    assert.equal(missing.bank.decodeReport().active, 0);
    missing.bank.dispose();
  }
  assert.equal(closed, 6);
});

test('a late decode after disposal frees the pixels and its reservation', async t => {
  mockGlobals(t, {fetch: fetchImage});
  const decoded = pending();
  const bank = new ImageBank({decodeImage: () => decoded.ready});
  const lease = bank.acquire('late', {width: 8});
  await nextTurn();
  bank.dispose();
  const pixels = bitmap();
  decoded.resolve(pixels);
  await assert.rejects(lease.ready, {name: 'AbortError'});
  assert.equal(bank.report().reserved, 0);
  assert.equal(pixels.closed, 1);
});

test('a cancelled native decode leaves its lane and closes a late image only once', async t => {
  const delayed = pending(), stale = bitmap(), active = bitmap();
  let starts = 0;
  mockGlobals(t, {
    fetch: fetchImage, Image: undefined, document: undefined,
    createImageBitmap: async () => ++starts === 1 ? delayed.ready : active
  });
  const bank = new ImageBank({parallel: () => 1});
  t.after(() => bank.dispose());
  const controller = new AbortController();
  const first = bank.acquire('same image', {width: 8, retainSource: true, signal: controller.signal});
  await nextTurn();
  controller.abort();
  const fresh = bank.acquire('same image', {width: 8});
  await assert.rejects(first.ready, {name: 'AbortError'});
  await nextTurn();
  assert.equal(starts, 2);
  assert.equal(fresh.loaded, true);
  assert.equal((await fresh.ready).image, active);
  assert.equal(bank.report().reserved, 0);
  assert.equal(bank.retainedSourceBytes, 0);
  delayed.resolve(stale);
  await nextTurn();
  assert.equal(stale.closed, 1);
  assert.equal(active.closed, 0);
  assert.equal(bank.report().count, 1);
  fresh.release();
  assert.equal(active.closed, 1);
});

test('native cancellations are bounded even during rapid changes of destination', async t => {
  const work = [pending(), pending(), pending()];
  let starts = 0;
  mockGlobals(t, {
    fetch: fetchImage, Image: undefined, document: undefined,
    createImageBitmap: () => work[starts++].ready
  });
  const bank = new ImageBank({parallel: () => 1});
  t.after(() => bank.dispose());
  const a = bank.acquire('first', {width: 8});
  const b = bank.acquire('second', {width: 8});
  const c = bank.acquire('third', {width: 8});
  await nextTurn();
  a.release();
  await nextTurn();
  assert.equal(starts, 2);
  b.release();
  await nextTurn();
  assert.equal(starts, 2);
  assert.equal(bank.decodeReport().waiting, 1);
  work[0].resolve(Promise.reject(Error('late browser failure')));
  await nextTurn();
  assert.equal(starts, 3);
  await assert.rejects(a.ready, {name: 'AbortError'});
  await assert.rejects(b.ready, {name: 'AbortError'});
  bank.dispose();
  await nextTurn();
  assert.equal(bank.report().reserved, 0);
  assert.equal(bank.decodeReport().active, 0);
  await assert.rejects(c.ready, {name: 'AbortError'});
  const late = [bitmap(), bitmap()];
  work[2].resolve(late[1]);
  work[1].resolve(late[0]);
  await nextTurn();
  assert.deepEqual(late.map(image => image.closed), [1, 1]);
  assert.equal(bank.report().count, 0);
});

test('without ImageBitmap, the canvas retains the flipped image until release', async t => {
  const operations = [];
  const context = {
    transform(...args) { operations.push(args); },
    drawImage(image, ...args) { assert.ok(image instanceof ImageElement); operations.push(args); }
  };
  const canvas = {tagName: 'CANVAS', getContext: () => context};
  mockGlobals(t, {
    fetch: fetchImage, Image: ImageElement, HTMLImageElement: ImageElement, createImageBitmap: undefined,
    document: {createElement: () => canvas}
  });
  const bank = new ImageBank();
  t.after(() => bank.dispose());
  const lease = bank.acquire('fallback', {width: 8, height: 4, srgb: false, redOnly: true});
  const map = await lease.ready;
  assert.equal(map.image, canvas);
  assert.equal(map.flipY, false);
  assert.equal(map.format, RedFormat);
  assert.deepEqual(operations, [[1, 0, 0, -1, 0, 4], [0, 0, 8, 4]]);
  const src = faces();
  const cube = new CubeTexture(src);
  assert.equal(await uploadViaImageBitmap(stage(assert.fail), cube), false);
  assert.equal(cube.image, src);
  lease.release();
  assert.deepEqual([canvas.width, canvas.height], [0, 0]);
});

test('aborting a stalled DOM decode frees the sole permit, image URL and reservation', async t => {
  const pendingDecode = pending();
  const detached = [], revoked = [];
  let started = 0, draws = 0;
  class DelayedImage extends ImageElement {
    decode() { return ++started === 1 ? pendingDecode.ready : Promise.resolve(); }
    removeAttribute(key) { assert.equal(key, 'src'); detached.push(this.src); }
  }
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url));
  t.mock.method(URL, 'createObjectURL', () => 'blob:' + started);
  mockGlobals(t, {
    fetch: fetchImage, Image: DelayedImage, createImageBitmap: undefined,
    document: {createElement: () => ({tagName: 'CANVAS',
      getContext: () => ({transform() {}, drawImage() { draws++; }})})}
  });
  const bank = new ImageBank({parallel: () => 1});
  t.after(() => bank.dispose());
  const stop = new AbortController();
  const first = bank.acquire('leaving', {width: 8, retainSource: true, signal: stop.signal});
  const second = bank.acquire('arriving', {width: 8});
  await nextTurn();
  assert.equal(started, 1);
  stop.abort();
  await assert.rejects(first.ready, {name: 'AbortError'});
  await nextTurn();
  assert.equal(started, 2);
  assert.equal(draws, 1);
  assert.equal(bank.decodeReport().active, 0);
  assert.equal(bank.report().reserved, 0);
  assert.equal(bank.retainedSourceBytes, 0);
  assert.deepEqual(detached, ['blob:0', 'blob:1']);
  assert.deepEqual(revoked, detached);
  pendingDecode.resolve();
  await nextTurn();
  assert.equal(draws, 1);
  assert.equal((await second.ready).image.width, 8);
  second.release();
});

test('a failed DOM draw releases the canvas and any retained preview source', async t => {
  const target = {tagName: 'CANVAS', getContext: () => ({
    transform() {}, drawImage() { throw Error('canvas exhausted'); }
  })};
  mockGlobals(t, {
    fetch: fetchImage, Image: ImageElement, createImageBitmap: undefined,
    document: {createElement: () => target}
  });
  const bank = new ImageBank();
  t.after(() => bank.dispose());
  await assert.rejects(bank.acquire('image', {width: 8, retainSource: true}).ready, /canvas exhausted/);
  assert.deepEqual([target.width, target.height], [0, 0]);
  assert.equal(bank.retainedSourceBytes, 0);
  assert.equal(bank.report().reserved, 0);
});

test('one flip probe protects both queues when the browser silently ignores orientation', async t => {
  const probe = bitmap(1, 2), calls = [];
  let probes = 0, workers = 0;
  const context = {
    fillRect() {}, drawImage() {},
    getImageData() { return {data: [255, 0, 0, 255]}; },
    transform(...values) { calls.push(values); }
  };
  class Canvas { getContext() { return context; } }
  mockGlobals(t, {
    fetch: fetchImage, Image: ImageElement, HTMLImageElement: ImageElement,
    document: {createElement: () => new Canvas()}, OffscreenCanvas: Canvas,
    Worker: class { constructor() { workers++; throw Error('unexpected worker'); } },
    createImageBitmap: async (src, options) => {
      probes++;
      assert.equal(options.imageOrientation, 'flipY');
      assert.ok(src instanceof Canvas);
      return probe;
    }
  });
  const queue = new UploadQueue(stage(assert.fail)), bank = new ImageBank({workers: 1});
  t.after(() => { queue.dispose(); bank.dispose(); });
  const [map, uploaded] = await Promise.all([
    bank.acquire('webp', {width: 8, height: 4}).ready,
    queue.uploadDecoded(new Texture(new ImageElement('image')))
  ]);
  assert.equal(await probeBitmapFlipY(), false);
  assert.equal(uploaded, false);
  assert.equal(probes, 1);
  assert.equal(probe.closed, 1);
  assert.equal(workers, 0);
  assert.deepEqual(calls, [[1, 0, 0, -1, 0, 4]]);
  assert.equal(map.flipY, false);
  assert.ok(map.image instanceof Canvas);
});

test('a verified flip keeps native decoding, including fallback from a broken worker', async t => {
  const made = [];
  class Canvas {
    getContext() {
      return {fillRect() {}, drawImage() {}, getImageData: () => ({data: [0, 0, 255, 255]})};
    }
  }
  mockGlobals(t, {
    fetch: fetchImage, Image: ImageElement, OffscreenCanvas: Canvas,
    document: {createElement: assert.fail},
    Worker: class { postMessage() { throw Error('unavailable'); } terminate() {} },
    createImageBitmap: async (src, options) => {
      assert.equal(options.imageOrientation, 'flipY');
      const result = src instanceof Blob ? bitmap(options.resizeWidth, options.resizeHeight) : bitmap(1, 2);
      made.push(result);
      return result;
    }
  });
  const bank = new ImageBank({workers: 1});
  t.after(() => bank.dispose());
  const a = bank.acquire('one', {width: 8, height: 4});
  const b = bank.acquire('two', {width: 16, height: 8});
  assert.equal((await a.ready).image, made[1]);
  assert.equal((await b.ready).image, made[2]);
  assert.equal(await probeBitmapFlipY(), true);
  assert.equal(bank.decodeReport().failures, 1);
  assert.deepEqual(made.map(x => x.closed), [1, 0, 0]);
  bank.dispose();
  assert.deepEqual(made.map(x => x.closed), [1, 1, 1]);
});

test('a DOM-free worker can decode even without a main bitmap factory', async t => {
  const pixels = bitmap(8, 4);
  let terminated = 0;
  mockGlobals(t, {
    fetch: fetchImage, Image: undefined, document: undefined, createImageBitmap: undefined,
    Worker: class {
      postMessage({id, options}) {
        assert.equal(options.imageOrientation, 'flipY');
        this.onmessage({data: {id, bitmap: pixels}});
      }
      terminate() { terminated++; }
    }
  });
  const bank = new ImageBank({workers: 1});
  t.after(() => bank.dispose());
  assert.equal((await bank.acquire('worker', {width: 8, height: 4}).ready).image, pixels);
  assert.equal(bank.decodeReport().completed, 1);
  bank.dispose();
  assert.equal(terminated, 1);
  assert.equal(pixels.closed, 1);
  const bare = new ImageBank();
  await assert.rejects(bare.acquire('no decoder', {width: 8}).ready, /No compatible image decoder/);
  assert.equal(bare.report().reserved, 0);
  bare.dispose();
});

test('a late reply from a retired worker cannot complete a new request for the same view', async t => {
  const jobs = [];
  let terminated = 0;
  mockGlobals(t, {
    fetch: fetchImage, Image: undefined, document: undefined, createImageBitmap: undefined,
    Worker: class {
      postMessage({id}) { jobs.push(pixels => this.onmessage({data: {id, bitmap: pixels}})); }
      terminate() { terminated++; }
    }
  });
  const bank = new ImageBank({workers: 1});
  t.after(() => bank.dispose());
  const view = {width: 8, retainSource: true};
  const first = bank.acquire('returning', view);
  await nextTurn();
  first.release();
  const second = bank.acquire('returning', view);
  await assert.rejects(first.ready, {name: 'AbortError'});
  await nextTurn();
  assert.equal(terminated, 1);
  assert.equal(jobs.length, 2);
  const old = bitmap(), current = bitmap();
  jobs[0](old);
  assert.equal(old.closed, 1);
  assert.equal(second.loaded, false);
  jobs[1](current);
  assert.equal((await second.ready).image, current);
  assert.equal(bank.decodeReport().completed, 1);
  second.release();
  assert.equal(bank.retainedSourceBytes, 0);
  assert.equal(current.closed, 1);
  bank.dispose();
  assert.equal(terminated, 2);
});

test('a large texture decodes from its bytes on request and falls back to its elements', async t => {
  let answer;
  const asked = [], used = [], options = new Set();
  mockGlobals(t, {
    HTMLImageElement: ImageElement,
    fetch: async (url, init) => { asked.push([url, init.cache]); return answer(); },
    createImageBitmap: async (from, how) => {
      const kind = from instanceof Blob ? 'bytes' : 'element';
      const result = Object.assign(bitmap(), kind === 'bytes' ? size : {});
      used.push([kind, result]);
      options.add(JSON.stringify(how));
      return result;
    }
  });
  const first = faces()[0], same = {width: first.naturalWidth, height: first.naturalHeight};
  let size = same;
  const run = async refetch => {
    asked.length = used.length = 0;
    const src = faces().map((face, i) => Object.assign(face, {src: 'https://example.org/face-' + i, currentSrc: ''}));
    const cube = new CubeTexture(src);
    assert.equal(await uploadViaImageBitmap(stage(texture => assert.ok(texture.image.every(face => face.closed === 0))), cube, {refetch}), true);
    assert.equal(cube.image, src);
    assert.ok(used.every(([, face]) => face.closed === 1));
    return used.filter(([kind]) => kind === 'element').length;
  };
  const good = () => new Response(new Blob(['x'], {type: 'image/webp'}));
  answer = good;
  assert.equal(await run(true), 0);
  assert.deepEqual(asked.map(([, cache]) => cache), Array(6).fill('force-cache'));
  assert.equal(await run(false), 6);
  assert.equal(asked.length, 0);
  // A broken line, an error page and a file that has changed since.
  answer = () => { throw Error('offline'); };
  assert.equal(await run(true), 6);
  answer = () => new Response('', {status: 404});
  assert.equal(await run(true), 6);
  answer = good;
  size = {width: same.width / 2, height: same.height};
  assert.equal(await run(true), 6);
  assert.equal(options.size, 1);
});

test('a cancelled upload ends its requests and decodes nothing more', async t => {
  const asked = [], decoded = [];
  mockGlobals(t, {
    HTMLImageElement: ImageElement,
    // The line stays open until its signal ends it.
    fetch: (url, init) => new Promise((_, fail) => {
      asked.push(init);
      init.signal.addEventListener('abort', () => fail(init.signal.reason), {once: true});
    }),
    createImageBitmap: async from => { decoded.push(from); return bitmap(); }
  });
  const source = (extra = {}) => faces().map((face, i) => Object.assign(face, {src: 'https://example.org/face-' + i, currentSrc: ''}, extra));
  const ends = {
    signal: ({stop}) => stop.abort(),
    texture: ({cube}) => cube.dispose(),
    context: ({live}) => live.canvas.dispatchEvent(new Event('webglcontextlost')),
  };
  for (const [name, end] of Object.entries(ends)) {
    asked.length = 0;
    const cube = new CubeTexture(source()), stop = new AbortController(), live = Object.assign(stage(assert.fail), {canvas: new EventTarget()});
    const work = uploadViaImageBitmap(live, cube, {refetch: true, signal: stop.signal});
    assert.equal(asked.length, 6, name);
    end({cube, stop, live});
    assert.equal(await work, false, name);
    await new Promise(setImmediate);
    assert.ok(asked.every(init => init.signal.aborted), name);
    assert.equal(decoded.length, 0, name);
  }
  // A second caller keeps the shared requests alive until it leaves as well.
  asked.length = 0;
  const shared = source({crossOrigin: 'use-credentials', referrerPolicy: 'no-referrer'}), first = new AbortController(), second = new AbortController();
  const [a, b] = [first, second].map(({signal}) => uploadViaImageBitmap(stage(assert.fail), new CubeTexture(shared), {refetch: true, signal}));
  assert.equal(asked.length, 6);
  assert.ok(asked.every(init => init.credentials === 'include' && init.referrerPolicy === 'no-referrer'));
  first.abort();
  assert.equal(await a, false);
  assert.ok(asked.every(init => !init.signal.aborted));
  second.abort();
  assert.equal(await b, false);
  assert.ok(asked.every(init => init.signal.aborted));
  await new Promise(setImmediate);
  assert.equal(decoded.length, 0);
});

test('a cube and its clone borrow one bitmap per unique image then restore the same source array', async t => {
  const src = faces();
  src[3] = src[1];
  const cube = new CubeTexture(src);
  const clone = cube.clone();
  const made = [];
  mockGlobals(t, {HTMLImageElement: ImageElement, createImageBitmap: async (image, options) => {
    assert.deepEqual(options, {imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
    const result = bitmap();
    made.push(result);
    return result;
  }});
  let count = 0;
  const live = stage(texture => {
    count++;
    assert.equal(texture.image.length, 6);
    assert.equal(texture.image[1], texture.image[3]);
    assert.ok(texture.image.every(face => face.closed === 0));
  });
  const result = await Promise.all([uploadViaImageBitmap(live, cube), uploadViaImageBitmap(live, clone)]);
  assert.deepEqual(result, [true, true]);
  assert.equal(count, 2);
  assert.equal(made.length, 5);
  assert.ok(made.every(face => face.closed === 1));
  assert.equal(cube.source, clone.source);
  assert.equal(cube.image, src);
  assert.equal(clone.image, src);
  assert.equal(await uploadViaImageBitmap(live, cube), false);
  assert.equal(made.length, 5);
});

test('losing one stage during shared decoding leaves another stage free to upload the same faces', async t => {
  const src = faces(), made = src.map(() => bitmap()), slow = pending();
  const cube = new CubeTexture(src);
  let decodes = 0, submissions = 0;
  mockGlobals(t, {HTMLImageElement: ImageElement, createImageBitmap: async image => {
    decodes++;
    return image === src[5] ? slow.ready : made[src.indexOf(image)];
  }});
  const first = stage(assert.fail);
  const second = stage(texture => {
    submissions++;
    assert.ok(texture.image.every((x, i) => x === made[i] && !x.closed));
  });
  const a = uploadViaImageBitmap(first, cube);
  const b = uploadViaImageBitmap(second, cube);
  first.canvas.dispatchEvent(new Event('webglcontextlost'));
  assert.equal(await a, false);
  assert.equal(decodes, 6);
  assert.ok(made.every(x => !x.closed));
  slow.resolve(made[5]);
  assert.equal(await b, true);
  assert.equal(submissions, 1);
  assert.ok(made.every(x => x.closed === 1));
  assert.equal(cube.image, src);
});

test('an upload waits for its quiet moment after decoding and gives up when that fails or the context is lost', async t => {
  const order = [], made = [];
  mockGlobals(t, {HTMLImageElement: ImageElement, createImageBitmap: async () => {
    order.push('decoded'); made.push(bitmap()); return made.at(-1);
  }});
  const quiet = pending(), cube = new CubeTexture(faces());
  const live = stage(() => { order.push('upload'); });
  const work = uploadViaImageBitmap(live, cube, {before() { order.push('wait'); return quiet.ready; }});
  await nextTurn();
  assert.deepEqual(order, [...Array(6).fill('decoded'), 'wait']);
  quiet.resolve();
  assert.equal(await work, true);
  assert.equal(order.at(-1), 'upload');
  assert.equal(await uploadViaImageBitmap(stage(assert.fail), new CubeTexture(faces()), {before: async () => { throw Error('closed'); }}), false);
  const gone = stage(assert.fail), lost = uploadViaImageBitmap(gone, new CubeTexture(faces()), {before: () => new Promise(() => {})});
  await nextTurn();
  gone.canvas.dispatchEvent(new Event('webglcontextlost'));
  assert.equal(await lost, false);
  // So does the end of the stage, which releases everything it owns.
  const closing = stage(assert.fail), handles = closing.handles = new Set();
  closing.own = item => { handles.add(item); return item; };
  const left = uploadViaImageBitmap(closing, new CubeTexture(faces()), {before: () => new Promise(() => {})});
  await nextTurn();
  closing.disposed = true;
  for (const item of handles) item.dispose();
  assert.equal(await left, false);
  assert.ok(handles.size === 0 && made.length === 24 && made.every(face => face.closed === 1));
});

test('incomplete cubes and unverified vertical flips keep the direct image path', async t => {
  let decodes = 0;
  mockGlobals(t, {HTMLImageElement: ImageElement, createImageBitmap: async () => { decodes++; return bitmap(); }});
  const sparse = faces().slice(0, 3);
  sparse.length = 6;
  const live = stage(assert.fail);
  for (const texture of [new CubeTexture(sparse), new CubeTexture(faces().slice(1)), new Texture(new ImageElement('cmb'))]) {
    assert.equal(await uploadViaImageBitmap(live, texture), false);
  }
  assert.equal(decodes, 0);
});

test('shared images keep distinct alpha settings and replacements made within an upload', async t => {
  const image = new ImageElement('shared');
  const a = new Texture(image), b = new Texture(image);
  const next = new Texture(new ImageElement('replacement'));
  a.flipY = b.flipY = false;
  b.premultiplyAlpha = true;
  const original = a.source;
  const made = [];
  mockGlobals(t, {HTMLImageElement: ImageElement, createImageBitmap: async (_image, options) => {
    const result = {...bitmap(), alpha: options.premultiplyAlpha};
    made.push(result);
    return result;
  }});
  const live = stage(texture => {
    assert.equal(texture.image.alpha, texture === a ? 'none' : 'premultiply');
    if (texture === a) texture.source = next.source;
  });
  assert.deepEqual(await Promise.all([a, b].map(texture => uploadViaImageBitmap(live, texture))), [true, true]);
  assert.equal(made.length, 2);
  assert.ok(made.every(face => face.closed === 1));
  assert.equal(a.image, next.image);
  assert.equal(original.data, image);
  assert.equal(b.image, image);
});

test('failed cube faces close earlier and later successes, including synchronous decode errors', async t => {
  const src = faces();
  const cube = new CubeTexture(src);
  const late = pending();
  const made = src.map(() => bitmap());
  mockGlobals(t, {HTMLImageElement: ImageElement, createImageBitmap(image) {
    const i = src.indexOf(image);
    if (i === 1) throw Error('unsupported image');
    if (i === 2) return Promise.reject(Error('decode failed'));
    if (i === 4) return late.ready;
    return Promise.resolve(made[i]);
  }});
  const queue = new UploadQueue(stage(assert.fail));
  t.after(() => queue.dispose());
  assert.equal(await queue.uploadDecoded(cube), false);
  assert.equal(cube.image, src);
  assert.deepEqual(made.map(i => i.closed), [1, 0, 0, 1, 0, 1]);
  late.resolve(made[4]);
  await nextTurn();
  assert.deepEqual(made.map(i => i.closed), [1, 0, 0, 1, 1, 1]);
});

test('a failed GPU submission restores the source and still closes each bitmap', async t => {
  const src = faces();
  const cube = new CubeTexture(src);
  const made = src.map(() => bitmap());
  mockGlobals(t, {HTMLImageElement: ImageElement, createImageBitmap: async image => made[src.indexOf(image)]});
  const live = stage(() => { throw Error('submission failed'); });
  await assert.rejects(uploadViaImageBitmap(live, cube), /submission failed/);
  assert.equal(cube.image, src);
  assert.ok(made.every(face => face.closed === 1));
});

function holdFlipProbe(t) {
  const wait = pending(), probe = bitmap(1, 2), decoded = [];
  let probes = 0;
  class Canvas {
    getContext() {
      return {
        fillRect() {}, drawImage() {},
        getImageData() { return {data: [0, 0, 255, 255]}; }
      };
    }
  }
  mockGlobals(t, {
    OffscreenCanvas: Canvas, HTMLImageElement: ImageElement,
    createImageBitmap(image, {imageOrientation}) {
      assert.equal(imageOrientation, 'flipY');
      if (image instanceof Canvas) {
        probes++;
        return wait.ready;
      }
      const result = bitmap();
      decoded.push(result);
      return Promise.resolve(result);
    }
  });
  return {probe, decoded, finish: () => wait.resolve(probe), count: () => probes};
}

test('retiring a flipped upload during the shared probe leaves other queues usable', async t => {
  const {getEventListeners} = await import('node:events');
  const {probe, decoded, finish, count} = holdFlipProbe(t);
  const successful = [], pendingResults = [], stale = stage(assert.fail);
  const queue = new UploadQueue(stale), retired = new UploadQueue(stage(assert.fail));
  const other = new UploadQueue(stage(texture => successful.push(texture)));
  t.after(() => { queue.dispose(); retired.dispose(); other.dispose(); });
  const start = (owner, signal) => {
    const map = new Texture(new ImageElement('texture'));
    pendingResults.push(owner.uploadDecoded(map, {signal}).catch(error => error));
    return map;
  };
  const stop = new AbortController(), reason = Error('cancel during probe');
  const early = new AbortController();
  early.abort(reason);
  await assert.rejects(queue.uploadDecoded(new Texture(new ImageElement('early')), {signal: early.signal}), e => e === reason);
  assert.equal(count(), 0);
  const removed = start(queue);
  removed.dispose();
  const lost = start(queue);
  stale.canvas.dispatchEvent(new Event('webglcontextlost'));
  stale.canvas.dispatchEvent(new Event('webglcontextrestored'));
  const gone = start(retired);
  retired.dispose();
  const aborted = start(queue, stop.signal);
  stop.abort(reason);
  const live = new Texture(new ImageElement('current'));
  const upload = other.uploadDecoded(live);
  const result = await Promise.race([Promise.all(pendingResults), nextTurn().then(() => 'blocked')]);
  assert.deepEqual(result, [false, false, false, reason]);
  assert.equal(result[3], reason);
  assert.equal(getEventListeners(stale.canvas, 'webglcontextlost').length, 1);
  assert.equal(getEventListeners(retired.stage.canvas, 'webglcontextlost').length, 0);
  assert.equal(getEventListeners(stop.signal, 'abort').length, 0);
  assert.equal(count(), 1);
  assert.equal(decoded.length, 0);
  assert.equal(queue._decodes.size, 0);
  for (const map of [removed, lost, gone, aborted]) assert.equal(map._listeners?.dispose?.length ?? 0, 0);
  finish();
  assert.equal(await upload, true);
  assert.equal(successful.length, 1);
  assert.equal(successful[0], live);
  assert.equal(getEventListeners(other.stage.canvas, 'webglcontextlost').length, 1);
  assert.equal(probe.closed, 1);
  assert.equal(decoded.length, 1);
  assert.equal(decoded[0].closed, 1);
  assert.equal(live._listeners?.dispose?.length ?? 0, 0);
  assert.equal(other._decodes.size, 0);
});

test('a replaced texture or renderer cannot submit a stale flipped upload after a probe', async t => {
  const {probe, decoded, finish, count} = holdFlipProbe(t);
  const results = [];
  for (const change of [
    ({map}) => map.dispose(),
    ({live}) => {
      live.canvas.dispatchEvent(new Event('webglcontextlost'));
      live.canvas.dispatchEvent(new Event('webglcontextrestored'));
    },
    ({live}) => { live.renderer = stage(assert.fail).renderer; },
    ({live}) => { live.renderer.properties = stage().renderer.properties; },
    ({map}) => { map.needsUpdate = true; },
    ({map}) => { map.source.needsUpdate = true; },
    ({map}) => { map.flipY = false; },
    ({map}) => { map.premultiplyAlpha = true; },
    ({map}) => { map.image = faces(); },
    ({map}) => { map.image.pop(); },
    ({map}) => { map.image[1] = new ImageElement('face-1'); },
    ({map}) => { map.image[0].src = 'changed'; }
  ]) {
    const map = new CubeTexture(faces()), live = stage(assert.fail), queue = new UploadQueue(live);
    map.flipY = true;
    t.after(() => queue.dispose());
    results.push(queue.uploadDecoded(map));
    change({map, live});
  }
  finish();
  assert.deepEqual(await Promise.all(results), results.map(() => false));
  assert.equal(count(), 1);
  assert.equal(probe.closed, 1);
  assert.equal(decoded.length, 0);
});

test('a stale cube releases five finished faces even if the last decode is stalled', async t => {
  mockGlobals(t, {HTMLImageElement: ImageElement});
  for (const reason of ['lost', 'dispose', 'abort', 'queue']) {
    const src = faces(), made = src.map(() => bitmap()), slow = pending();
    const cube = new CubeTexture(src);
    mockGlobals(t, {createImageBitmap: image => image === src[5] ? slow.ready : Promise.resolve(made[src.indexOf(image)])});
    const live = stage(assert.fail);
    const stop = new AbortController();
    const queue = new UploadQueue(live);
    let result;
    const attempt = queue.uploadDecoded(cube, {signal: stop.signal}).then(ok => { result = ok; });
    await nextTurn();
    if (reason === 'lost') {
      live.canvas.dispatchEvent(new Event('webglcontextlost'));
      live.canvas.dispatchEvent(new Event('webglcontextrestored'));
    } else if (reason === 'dispose') cube.dispose();
    else if (reason === 'abort') stop.abort();
    else queue.dispose();
    await nextTurn();
    assert.equal(result, false, reason);
    assert.deepEqual(made.map(x => x.closed), [1, 1, 1, 1, 1, 0], reason);
    assert.equal(cube.image, src);
    slow.resolve(made[5]);
    await attempt;
    await nextTurn();
    assert.equal(made[5].closed, 1);
    queue.dispose();
  }
});

test('stale requests leave updated sources, the context and existing uploads alone', async t => {
  mockGlobals(t, {HTMLImageElement: ImageElement});
  for (const change of [
    ({live}) => { live.lost = true; },
    ({live}) => { live.disposed = true; },
    ({live}) => { live.renderer.properties = stage().renderer.properties; },
    ({queue}) => queue.dispose(),
    ({stop}) => stop.abort(),
    ({cube}) => cube.dispose(),
    ({cube}) => { cube.needsUpdate = true; },
    ({cube}) => { cube.source.needsUpdate = true; },
    ({cube}) => { cube.image = faces(); },
    ({cube}) => { cube.image[3] = new ImageElement('changed'); },
    ({cube}) => { cube.image[3].src = 'changed'; },
    ({cube, live}) => { live.renderer.properties.get(cube).__version = cube.version; }
  ]) {
    const cube = new CubeTexture(faces());
    const live = stage(assert.fail);
    const stop = new AbortController();
    const queue = new UploadQueue(live);
    const made = [];
    mockGlobals(t, {createImageBitmap: async () => { const result = bitmap(); made.push(result); return result; }});
    const attempt = queue.uploadDecoded(cube, {signal: stop.signal});
    change({cube, live, queue, stop});
    const current = cube.image;
    assert.equal(await attempt, false);
    assert.equal(cube.image, current);
    assert.equal(made.length, 6);
    assert.ok(made.every(face => face.closed === 1));
    queue.dispose();
  }
});

test('a panorama lease survives a failed or disabled cube and can retire on a successful upgrade', async t => {
  mockGlobals(t, {fetch: fetchImage});
  let accept, fail;
  t.mock.method(CubeTextureLoader.prototype, 'load', (_files, loaded, _progress, error) => {
    accept = loaded;
    fail = error;
  });
  for (const outcome of ['disabled', 'failed', 'upgraded']) {
    const pixels = bitmap();
    const bank = new ImageBank({decodeImage: async () => pixels});
    const lease = bank.acquire('panorama', {width: 8});
    const fallback = new Panorama(await lease.ready);
    const sky = createCubemapSky({path: 'sky/', enabled: outcome !== 'disabled', fallback,
      onUpgrade() { fallback.dispose(); lease.release(); }
    });
    const src = faces();
    const cube = new CubeTexture(src);
    if (outcome === 'upgraded') accept(cube);
    if (outcome === 'failed') fail();
    sky.set(1);
    const upgraded = outcome === 'upgraded';
    assert.equal(sky.isHiRes, upgraded);
    assert.equal(fallback.root.visible, !upgraded);
    assert.equal(fallback.root.parent, upgraded ? null : sky.root);
    assert.equal(pixels.closed, Number(upgraded));
    assert.equal(bank.report().used, upgraded ? 0 : mipBytes(8, 8));
    assert.equal(cube.image, src);
    sky.dispose();
    bank.dispose();
    assert.equal(pixels.closed, 1);
  }
});
