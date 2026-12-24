// No renderer or GPU. The textures, the list of blocks and the shader text are what the graphics card would read.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { attachPointTriangles } from '../engine/point-triangles.js';
import { evenPoints, steadyPoints } from '../engine/steady-marks.js';
import { shader } from './glsl.mjs';

const VERTEX = `
  attribute float aTone;
  attribute vec4 aShape;
  uniform int uChosen;
  varying vec3 vLight;
  void main(){
    vec4 mv=modelViewMatrix*vec4(position*10.,1.);
    gl_Position=projectionMatrix*mv;
    if(mv.z>-.1){gl_PointSize=1.;gl_Position=vec4(2.,2.,2.,1.);return;}
    gl_PointSize=3.;
    vLight=vec3(aTone,aShape.xw)*(gl_VertexID==uChosen?2.:1.);
  }`, FRAGMENT = 'varying vec3 vLight;void main(){vec2 q=gl_PointCoord*2.-1.;gl_FragColor=vec4(vLight*exp2(-8.*dot(q,q)),1.);}';
const LATER = { aTone: { type: Uint8Array, itemSize: 1, normalized: true }, aShape: { type: Uint8Array, itemSize: 4 } };

function random(seed) { return () => (seed = seed * 16807 % 2147483647) / 2147483647; }
function cloud(count, seed = 7) {
  const next = random(seed), data = Int16Array.from({ length: 3 * count }, () => Math.round((next() * 2 - 1) * 32767));
  const geometry = new T.BufferGeometry(), material = new T.ShaderMaterial({ name: 'cloud', vertexShader: VERTEX, fragmentShader: FRAGMENT,
    uniforms: { uChosen: { value: -1 } }, blending: T.AdditiveBlending, depthWrite: false, transparent: true });
  geometry.setAttribute('position', new T.BufferAttribute(data, 3, true));
  material.defaultAttributeValues.aShape = [255, 7, 9, 127];
  const points = new T.Points(geometry, material);
  points.renderOrder = -3;
  return { points, geometry, material, data };
}
const options = { extent: 10, maxDiameterPx: 8, later: LATER };

/** The rows that one draw sends, in the way of the vertex shader. */
function draw(points, layer, camera, w = 800, h = 480) {
  camera.updateMatrixWorld(); points.updateWorldMatrix(true, true);
  const renderer = { getCurrentViewport: target => target.set(0, 0, w, h) }, { mesh, block } = layer, { uniforms } = points.material;
  mesh.onBeforeRender(renderer, null, camera, mesh.geometry, points.material, null);
  // Three.js r187 leaves out the call for a negative count and not for zero.
  const { count } = mesh.geometry.drawRange, sent = Math.max(0, count), rows = [];
  assert.notEqual(count, 0, 'an empty draw reaches the graphics card');
  assert.equal(sent % (3 * block), 0);
  for (let k = 0; k < sent / 3; k++) {
    const at = uniforms.uSaltBlocks.value[Math.floor(k / block)] * block + k % block, row = uniforms.uSaltRows.value.image.data[at] | 0;
    if (row >= uniforms.uSaltRange.value[0] && row < uniforms.uSaltRange.value[1]) rows.push({ row, at });
  }
  mesh.onAfterRender();
  return { rows, sent };
}
const words = (points, k) => points.material.uniforms['uSaltData' + k].value.image;
const tick = (ms = 0) => new Promise(done => setTimeout(done, ms));
/** A clock that runs so fast that every step of the work is a task of its own. */
function fastClock(t) {
  const { performance } = globalThis; let now = 0;
  Object.defineProperty(globalThis, 'performance', { configurable: true, value: { now: () => now += 1 } });
  t.after(() => Object.defineProperty(globalThis, 'performance', { configurable: true, writable: true, value: performance }));
}

test('Every row is drawn once and keeps its number, its place and its attributes', () => {
  const { points, geometry, data } = cloud(5000), layer = attachPointTriangles(points, options), camera = new T.PerspectiveCamera(60, 5 / 3, .1, 100);
  camera.position.z = 40;
  const tones = Uint8Array.from({ length: 5000 }, (_, i) => i * 31), shapes = Uint8Array.from({ length: 20000 }, (_, i) => i * 7);
  const { rows } = draw(points, layer, camera);
  assert.deepEqual(rows.map(r => r.row).sort((a, b) => a - b), Array.from({ length: 5000 }, (_, i) => i));
  // Both attributes are still on their way. One texel holds what the shader reads until then.
  assert.deepEqual([words(points, 1).width, [...words(points, 1).data], points.material.uniforms.uSaltOn1.value], [1, [0], 0]);
  assert.deepEqual([[...words(points, 2).data], points.material.uniforms.uSaltOn2.value], [[255, 7, 9, 127], 0]);
  geometry.setAttribute('aTone', new T.BufferAttribute(tones, 1, true));
  geometry.setAttribute('aShape', new T.BufferAttribute(shapes, 4));
  for (const { row, at } of draw(points, layer, camera).rows) {
    assert.deepEqual([...words(points, 0).data.subarray(4 * at, 4 * at + 3)], [...data.subarray(3 * row, 3 * row + 3)]);
    assert.equal(words(points, 1).data[at], tones[row]);
    assert.deepEqual([...words(points, 2).data.subarray(4 * at, 4 * at + 4)], [...shapes.subarray(4 * row, 4 * row + 4)]);
  }
  assert.deepEqual([points.material.uniforms.uSaltOn1.value, points.material.uniforms.uSaltOn2.value], [1, 1]);
  // Words that change in place arrive with the next frame, and an attribute that leaves gives way to the default.
  const held = points.material.uniforms.uSaltData1.value;
  draw(points, layer, camera);
  assert.equal(points.material.uniforms.uSaltData1.value, held);
  tones[17] = 200; geometry.attributes.aTone.needsUpdate = true;
  const seen = draw(points, layer, camera).rows.find(r => r.row === 17);
  assert.equal(words(points, 1).data[seen.at], 200);
  geometry.deleteAttribute('aShape');
  draw(points, layer, camera);
  assert.deepEqual([[...words(points, 2).data], points.material.uniforms.uSaltOn2.value], [[255, 7, 9, 127], 0]);
});

test('A view leaves out blocks and never a point whose footprint reaches into the picture', () => {
  const { points, data } = cloud(40000), layer = attachPointTriangles(points, options), frame = new T.Group(), camera = new T.PerspectiveCamera(50, 1, .1, 100), next = random(99);
  frame.add(points); frame.position.set(3, -2, 1); frame.rotation.set(.3, .8, -.2);
  let least = Infinity;
  for (let turn = 0; turn < 24; turn++) {
    const w = 300 + 700 * next(), h = 300 + 700 * next();
    camera.aspect = w / h; camera.fov = 20 + 60 * next(); camera.updateProjectionMatrix();
    camera.position.set(24 * next() - 12, 24 * next() - 12, 24 * next() - 12); camera.rotation.set(6 * next(), 6 * next(), 6 * next());
    const { rows, sent } = draw(points, layer, camera, w, h), shown = new Set(rows.map(r => r.row));
    assert.equal(shown.size, rows.length);
    least = Math.min(least, sent / 3);
    const clip = new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(points.matrixWorld), at = new T.Vector4();
    for (let i = 0; i < 40000; i++) {
      at.set(data[3 * i], data[3 * i + 1], data[3 * i + 2], 1).multiplyScalar(10 / 32767).setW(1).applyMatrix4(clip);
      if (at.w > 0 && Math.abs(at.x) <= at.w * (1 + 8 / w) && Math.abs(at.y) <= at.w * (1 + 8 / h)) assert.ok(shown.has(i), 'row ' + i + ' in view ' + turn);
    }
  }
  assert.ok(least < 10000, 'the narrowest view sends ' + least + ' of 40000 points');
});

test('The draw range of the Points still counts in rows', () => {
  const { points, geometry } = cloud(3000), layer = attachPointTriangles(points, options), camera = new T.PerspectiveCamera(60, 1, .1, 100);
  camera.position.z = 40;
  geometry.setDrawRange(871, Infinity);
  assert.deepEqual(draw(points, layer, camera).rows.map(r => r.row).sort((a, b) => a - b), Array.from({ length: 2129 }, (_, i) => i + 871));
  for (const row of [1234, 2999, 0]) {
    geometry.setDrawRange(row, 1);
    const { rows, sent } = draw(points, layer, camera);
    assert.deepEqual([rows.map(r => r.row), sent], [[row], 3 * layer.block]);
  }
  geometry.setDrawRange(0, 0);
  assert.equal(draw(points, layer, camera).sent, 0);
  // Between two frames the layer does not look empty.
  assert.ok(layer.mesh.geometry.drawRange.count > 0);
});

test('An interleaved buffer keeps one texture, and four words in it stay together', () => {
  const data = Int16Array.from({ length: 4 * 700 }, (_, i) => i % 4 === 3 ? i : (i * 7919) % 60000 - 30000), buffer = new T.InterleavedBuffer(data, 4), geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.InterleavedBufferAttribute(buffer, 3, 0, true));
  geometry.setAttribute('aPacked', new T.InterleavedBufferAttribute(buffer, 1, 3, false));
  const material = new T.ShaderMaterial({ vertexShader: 'attribute float aPacked;varying float vKind;void main(){vKind=aPacked;gl_PointSize=2.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying float vKind;void main(){gl_FragColor=vec4(vKind);}' });
  const points = new T.Points(geometry, material), layer = attachPointTriangles(points, { maxDiameterPx: 2 }), camera = new T.PerspectiveCamera(60, 1, .1, 100);
  camera.position.z = 9;
  assert.equal(Object.keys(material.uniforms).filter(k => k.startsWith('uSaltData')).length, 1);
  assert.match(material.vertexShader, /saltPosition=max\(vec3\(saltWords0\.xyz\)\/32767\.,-1\.\);aPacked=float\(saltWords0\.w\);/);
  const { rows } = draw(points, layer, camera);
  assert.equal(rows.length, 700);
  for (const { row, at } of rows) assert.deepEqual([...words(points, 0).data.subarray(4 * at, 4 * at + 4)], [...data.subarray(4 * row, 4 * row + 4)]);
});

test('The triangle holds the disc, and the shader text leaves the names of points behind', () => {
  const { points, material } = cloud(100), layer = attachPointTriangles(points, options);
  for (const text of [material.vertexShader, material.fragmentShader]) {
    assert.doesNotMatch(text, /gl_PointSize|gl_PointCoord|\battribute\b|[^.\w]position\b/);
    assert.equal(text.match(/void main\(\)/g).length, 1);
    assert.equal(text.match(/void saltMain\(\)/g).length, 1);
  }
  assert.match(material.vertexShader, /saltRow==uChosen/);
  assert.match(material.vertexShader, /aTone=float\(saltWords1\.x\)\/255\.;aShape=vec4\(saltWords2\.xyzw\);/);
  const corners = [[0, 2], [-1.7320508, -1], [1.7320508, -1]];
  for (let k = 0; k < 3; k++) {
    const [ax, ay] = corners[k], [bx, by] = corners[(k + 1) % 3];
    assert.ok(Math.abs((ax * by - ay * bx) / Math.hypot(bx - ax, by - ay) - 1) < 1e-6, 'each side touches the circle');
  }
  assert.ok(layer.mesh.isMesh && layer.mesh.parent === points && layer.mesh.renderOrder === -3);
  assert.deepEqual([points.layers.mask, layer.mesh.layers.mask], [0, 1]);
  assert.deepEqual(Object.keys(layer.mesh.geometry.attributes), []);
});

test('Sorting in slices draws nothing until it is done, then asks for a frame', async () => {
  const { points } = cloud(60000), camera = new T.PerspectiveCamera(60, 1, .1, 100);
  camera.position.z = 40;
  let asked = 0;
  const layer = await new Promise(done => { const made = attachPointTriangles(points, { ...options, sliceMs: .5, ready() { asked++; done(made); } }); assert.equal(made.ready, false); assert.equal(draw(points, made, camera).sent, 0); });
  assert.equal(layer.ready, true);
  assert.equal(draw(points, layer, camera).rows.length, 60000);
  assert.equal(asked, 1);
  const stopped = attachPointTriangles(cloud(60000).points, { ...options, sliceMs: .5, ready() { asked++; } });
  stopped.dispose();
  await new Promise(done => setTimeout(done, 40));
  assert.deepEqual([asked, stopped.ready], [1, false]);
});

test('Plain points come back after disposal, moved positions and an unexpected layout', () => {
  const camera = new T.PerspectiveCamera(60, 1, .1, 100), changes = {
    dispose: ({ layer }) => layer.dispose(), geometry: ({ geometry }) => geometry.dispose(),
    moved: ({ geometry }) => { geometry.attributes.position.needsUpdate = true; },
    layout: ({ geometry }) => geometry.setAttribute('aTone', new T.BufferAttribute(new Float32Array(900), 1))
  };
  camera.position.z = 40;
  for (const [name, change] of Object.entries(changes)) {
    const made = cloud(900), layer = attachPointTriangles(made.points, options);
    draw(made.points, layer, camera);
    const freed = []; for (const { value } of Object.values(made.material.uniforms)) value?.isTexture && value.addEventListener('dispose', () => freed.push(value));
    change({ ...made, layer });
    if (name === 'moved' || name === 'layout') layer.mesh.onBeforeRender({ getCurrentViewport: v => v.set(0, 0, 9, 9) }, null, camera);
    assert.deepEqual([made.points.children.length, made.points.layers.mask, layer.ready], [0, 1, false], name);
    assert.deepEqual([made.material.vertexShader, made.material.fragmentShader, Object.keys(made.material.uniforms)], [VERTEX, FRAGMENT, ['uChosen']], name);
    assert.ok(freed.length >= 2, name);
    layer.dispose();
  }
});

test('Wrong input is refused before anything changes', () => {
  const { points, material } = cloud(10);
  for (const wrong of [{}, { maxDiameterPx: 0 }, { maxDiameterPx: 8, extent: -1 }, { maxDiameterPx: 8, reach: 1.2 }, { maxDiameterPx: 8, sliceMs: NaN }]) assert.throws(() => attachPointTriangles(points, { later: LATER, ...wrong }), RangeError);
  assert.throws(() => attachPointTriangles(points, { maxDiameterPx: 8 }), /Unknown layout of the attribute aTone/);
  assert.throws(() => attachPointTriangles(new T.Points(points.geometry, new T.PointsMaterial()), options), TypeError);
  assert.deepEqual([material.vertexShader, points.children.length, points.layers.mask], [VERTEX, 0, 1]);
});

const eye = () => { const camera = new T.PerspectiveCamera(60, 5 / 3, .1, 100); camera.position.z = 40; return camera; };
const interleaved = (values, count) => {
  const buffer = new T.InterleavedBuffer(Float32Array.from({ length: 2 * count }, (_, i) => values[i % 2] + i), 2);
  return [0, 1].map(k => new T.InterleavedBufferAttribute(buffer, 1, k));
};
/** A cloud whose second texture holds two attributes from one buffer. */
function paired(count = 900) {
  const { points, geometry } = cloud(count), material = new T.ShaderMaterial({ vertexShader: 'attribute float aOne;attribute float aTwo;varying float vSum;void main(){vSum=aOne+aTwo;gl_PointSize=2.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position*10.,1.);}', fragmentShader: 'varying float vSum;void main(){gl_FragColor=vec4(vSum);}' });
  const [one, two] = interleaved([0, 0], count);
  geometry.setAttribute('aOne', one); geometry.setAttribute('aTwo', two); points.material = material;
  return { points, geometry, material };
}

test('Attributes from one buffer arrive together, and a new buffer is read once', () => {
  const { points, geometry } = paired(), layer = attachPointTriangles(points, options), camera = eye();
  draw(points, layer, camera);
  const [one, two] = interleaved([5000, 7000], 900);
  geometry.setAttribute('aOne', one); geometry.setAttribute('aTwo', two);
  for (const { row, at } of draw(points, layer, camera).rows) assert.deepEqual([...words(points, 1).data.subarray(2 * at, 2 * at + 2)], [5000 + 2 * row, 7001 + 2 * row]);
  const held = points.material.uniforms.uSaltData1.value;
  for (let i = 0; i < 3; i++) draw(points, layer, camera);
  assert.equal(points.material.uniforms.uSaltData1.value, held);
  for (const change of [g => g.deleteAttribute('aTwo'), g => g.deleteAttribute('aOne'), g => g.setAttribute('aTwo', new T.BufferAttribute(new Float32Array(900), 1)),
    g => g.setAttribute('aTwo', interleaved([1, 2], 900)[1]), g => g.setAttribute('aTwo', new T.InterleavedBufferAttribute(g.attributes.aOne.data, 1, 0))]) {
    const made = paired(), other = attachPointTriangles(made.points, options);
    draw(made.points, other, camera);
    change(made.geometry);
    other.mesh.onBeforeRender({ getCurrentViewport: v => v.set(0, 0, 9, 9) }, null, camera);
    assert.deepEqual([made.points.layers.mask, made.points.children.length], [1, 0], String(change));
  }
});

test('Triangles have no back, whatever the material and the scale say', () => {
  for (const side of [T.FrontSide, T.BackSide]) {
    const { points, material } = cloud(40);
    material.side = side;
    const layer = attachPointTriangles(points, options);
    assert.equal(material.side, T.DoubleSide);
    layer.dispose();
    assert.equal(material.side, side);
  }
});

test('A block at the signed minimum stands where the shader draws it', () => {
  for (const [Kind, least] of [[Int8Array, -128], [Int16Array, -32768]]) {
    const next = random(3), most = -least - 1, geometry = new T.BufferGeometry(), { points } = cloud(9);
    geometry.setAttribute('position', new T.BufferAttribute(Kind.from({ length: 1536 }, (_, i) => i % 3 ? (next() * 2 - 1) * most : least), 3, true));
    points.geometry = geometry;
    const layer = attachPointTriangles(points, { ...options, maxDiameterPx: 1 }), camera = new T.OrthographicCamera(0, 5, 10, -10, .1, 100);
    // The shader reads the minimum as -1 and draws at -10. The left edge of the picture lies between there and the raw words.
    camera.left = -10 * (1 + .5 / most); camera.right = -10 * (1 - .5 / most); camera.position.z = 40; camera.updateProjectionMatrix();
    assert.equal(draw(points, layer, camera, 1e5, 1e5).rows.length, 512, Kind.name);
  }
});

test('Row numbers stay whole in a material of medium precision', () => {
  const { points, material } = cloud(100);
  attachPointTriangles(points, options);
  const own = material.vertexShader.replace(VERTEX.slice(VERTEX.indexOf('void main'), -1), '');
  for (const [text] of own.matchAll(/\b(?:uniform\s+)?(?:highp\s+)?(?:int|ivec[24]|[iu]?vec[234]|[iu]?sampler2D|float)\s+(?:uSalt|salt|point\b|at\b|cell\b)\w*/g)) {
    if (!/uChosen/.test(text)) assert.match(text, /highp/);
  }
  for (const name of ['uSaltBlocks', 'uSaltRange', 'uSaltView', 'uSaltOn0', 'saltRow', 'saltDiameter', 'saltPosition', 'point', 'cell', 'saltWords0']) assert.match(own, new RegExp('highp \\w+ ' + name + '\\b'));
});

test('A draw range past the last row draws nothing', () => {
  const { points, geometry } = cloud(700), layer = attachPointTriangles(points, options), camera = eye();
  for (const range of [[Infinity, 0], [2 ** 31, 0], [2 ** 32, Infinity], [701, 0], [0, -1]]) {
    geometry.setDrawRange(...range);
    assert.equal(draw(points, layer, camera).sent, 0, String(range));
  }
  geometry.setDrawRange(-3, 5);
  assert.deepEqual(draw(points, layer, camera).rows.map(r => r.row).sort(), [0, 1]);
});

test('The callbacks of the Points still run around the draw', () => {
  const { points, geometry, material } = cloud(700), calls = [], camera = eye(), scene = {}, group = {};
  points.onBeforeRender = function (...args) { calls.push(['before', this === points, args.slice(1)]); geometry.setDrawRange(5, 1); };
  points.onAfterRender = function (...args) { calls.push(['after', this === points, args.slice(1)]); geometry.setDrawRange(0, Infinity); };
  const layer = attachPointTriangles(points, options), renderer = { getCurrentViewport: v => v.set(0, 0, 800, 480) };
  camera.updateMatrixWorld(); points.updateMatrixWorld();
  layer.mesh.onBeforeRender(renderer, scene, camera, layer.mesh.geometry, material, group);
  assert.deepEqual([...material.uniforms.uSaltRange.value], [5, 6]);
  layer.mesh.onAfterRender(renderer, scene, camera, layer.mesh.geometry, material, group);
  assert.equal(geometry.drawRange.count, Infinity);
  assert.deepEqual(calls.map(([name, own]) => [name, own]), [['before', true], ['after', true]]);
  for (const [, , args] of calls) assert.ok([scene, camera, geometry, material, group].every((o, k) => args[k] === o));
  // A callback may also end the layer.
  points.onBeforeRender = () => layer.dispose();
  layer.mesh.onBeforeRender(renderer, scene, camera, layer.mesh.geometry, material, group);
  assert.ok(layer.mesh.geometry.drawRange.count < 0);
});

test('Changes while the rows are sorted never leave old words behind', async t => {
  const camera = eye();
  // Moved positions: the layer gives up at once, returns to plain points and asks for a frame.
  const moved = cloud(200000);
  let asked = 0;
  const layer = attachPointTriangles(moved.points, { ...options, sliceMs: .1, ready() { asked++; } });
  await tick(); await tick();
  assert.deepEqual([asked, layer.ready], [0, false]);
  moved.data.fill(32767); moved.geometry.attributes.position.needsUpdate = true;
  for (let i = 0; i < 200 && !asked; i++) await tick(1);
  assert.deepEqual([asked, layer.ready, moved.points.layers.mask, moved.material.vertexShader], [1, false, 1, VERTEX]);
  // Words of another attribute that change during the copy are read again.
  const { points, geometry } = cloud(60000), tones = new Uint8Array(60000).fill(1);
  geometry.setAttribute('aTone', new T.BufferAttribute(tones, 1, true));
  fastClock(t);
  let done = false, round = 1;
  const other = attachPointTriangles(points, { ...options, sliceMs: .5, ready() { done = true; } });
  while (!done) { round = round % 250 + 1; tones.fill(round); geometry.attributes.aTone.needsUpdate = true; await tick(); }
  // The first frame finds that they are out of date, and the next copy brings the last state.
  assert.equal(draw(points, other, camera).rows.length, 60000);
  while (other.waiting) await tick();
  const { rows } = draw(points, other, camera);
  assert.equal(rows.length, 60000);
  for (const { at } of rows) if (words(points, 1).data[at] !== round) assert.fail('an old word at ' + at);
});

test('Words that arrive later are copied in slices, and the layer shows the old ones until then', async t => {
  fastClock(t);
  const { points, geometry } = cloud(60000), camera = new T.PerspectiveCamera(60, 5 / 3, .1, 100), done = [];
  camera.position.z = 40;
  const idle = () => new Promise(resolve => done.push(resolve));
  let asked = 0, next = idle();
  const layer = attachPointTriangles(points, { ...options, sliceMs: .5, ready() { asked++; done.pop()?.(); } });
  await next;
  assert.deepEqual([layer.ready, layer.waiting, draw(points, layer, camera).rows.length], [true, false, 60000]);
  const tones = new Uint8Array(60000).fill(9);
  geometry.setAttribute('aTone', new T.BufferAttribute(tones, 1, true));
  next = idle();
  // The frame that finds the attribute does not wait for the copy.
  assert.equal(draw(points, layer, camera).rows.length, 60000);
  assert.deepEqual([words(points, 1).width, layer.ready, layer.waiting, asked], [1, true, true, 1]);
  await next;
  assert.deepEqual([asked, layer.waiting], [2, false]);
  for (const { at } of draw(points, layer, camera).rows) if (words(points, 1).data[at] !== 9) assert.fail('row at ' + at);
  assert.equal(layer.waiting, false);
  // A change during the copy brings another one, and disposal ends them all.
  tones.fill(8); geometry.attributes.aTone.needsUpdate = true;
  next = idle(); draw(points, layer, camera); await tick(); await tick();
  assert.equal(layer.waiting, true);
  tones.fill(7); geometry.attributes.aTone.needsUpdate = true;
  await next;
  next = idle(); draw(points, layer, camera); assert.equal(layer.waiting, true); await next;
  for (const { at } of draw(points, layer, camera).rows) if (words(points, 1).data[at] !== 7) assert.fail('row at ' + at);
  geometry.attributes.aTone.needsUpdate = true;
  draw(points, layer, camera); layer.dispose();
  await tick(30);
  assert.deepEqual([asked, layer.waiting, layer.byteLength], [4, false, 0]);
});

test('Returning to plain points by itself asks for a frame and draws nothing in the old one', () => {
  const { points, geometry } = cloud(700);
  let asked = 0;
  const layer = attachPointTriangles(points, { ...options, ready() { asked++; } });
  assert.equal(asked, 0);
  geometry.attributes.position.needsUpdate = true;
  layer.mesh.onBeforeRender({ getCurrentViewport: v => v.set(0, 0, 9, 9) }, null, eye());
  assert.equal(asked, 1);
  assert.ok(layer.mesh.geometry.drawRange.count < 0);
  const swapped = cloud(700), plain = new T.ShaderMaterial(), second = attachPointTriangles(swapped.points, { ...options, ready() { asked++; } });
  swapped.points.material = plain;
  second.mesh.onBeforeRender({ getCurrentViewport: v => v.set(0, 0, 9, 9) }, null, eye());
  assert.deepEqual([asked, swapped.material.vertexShader, swapped.points.layers.mask], [2, VERTEX, 1]);
});

test('The picture edge is checked by the layer, with room for the points', () => {
  const { points } = cloud(100);
  points.frustumCulled = true;
  assert.equal(attachPointTriangles(points, options).mesh.frustumCulled, false);
});

test('Textures leave the graphics card with their last use, and the handle keeps no words', () => {
  const { points, geometry, material } = cloud(700), layer = attachPointTriangles(points, options), camera = eye(), gone = [];
  const first = ['uSaltData1', 'uSaltData2'].map(k => material.uniforms[k].value);
  for (const map of first) map.addEventListener('dispose', () => gone.push(map));
  draw(points, layer, camera);
  geometry.setAttribute('aTone', new T.BufferAttribute(new Uint8Array(700), 1, true));
  draw(points, layer, camera);
  assert.deepEqual(gone, [first[0]]);
  assert.ok(layer.byteLength > 0);
  const { uSaltData1: held } = material.uniforms;
  layer.dispose();
  assert.deepEqual([layer.byteLength, held.value], [0, null]);
});

test('A cloud that the triangles cannot follow is refused with a reason', () => {
  const shaders = { vertexShader: VERTEX, fragmentShader: FRAGMENT }, make = (material, change = () => {}) => { const { points } = cloud(10); points.material = material; change(points.geometry); return points; };
  const refused = [
    [make(new T.RawShaderMaterial({ ...shaders, vertexShader: 'attribute vec3 position;' + VERTEX })), /ShaderMaterial/],
    [make(new T.ShaderMaterial(shaders), g => g.setIndex([1, 2, 3])), /index/],
    [make(new T.ShaderMaterial({ ...shaders, vertexShader: 'attribute int aKind;' + VERTEX })), /aKind/],
    [make(new T.ShaderMaterial({ ...shaders, vertexShader: 'in vec3 aOne, aTwo;' + VERTEX })), /aOne/],
    [make(new T.ShaderMaterial({ ...shaders, vertexShader: 'layout(location=3) in vec3 aOne;' + VERTEX })), /layout|aOne/],
    [make(new T.ShaderMaterial({ ...shaders, vertexColors: true }), g => g.setAttribute('color', new T.BufferAttribute(new Float32Array(30), 3))), /color/],
    [make(new T.ShaderMaterial({ ...shaders, vertexShader: VERTEX.replace('gl_PointSize=3.', 'gl_PointSize=uv.x') }), g => g.setAttribute('uv', new T.BufferAttribute(new Float32Array(20), 2))), /uv/],
    [make(new T.ShaderMaterial(shaders), g => g.setAttribute('aTone', new T.BufferAttribute(new Uint8Array(9), 1, true))), /aTone/]
  ];
  for (const [points, reason] of refused) {
    const { vertexShader } = points.material;
    assert.throws(() => attachPointTriangles(points, options), e => e instanceof TypeError && reason.test(e.message), String(reason));
    assert.deepEqual([points.material.vertexShader, points.layers.mask], [vertexShader, 1]);
  }
  // A material belongs to one cloud, since its uniforms hold the rows of that cloud.
  const { points, material } = cloud(10), layer = attachPointTriangles(points, options);
  assert.throws(() => attachPointTriangles(make(material), options), /material/);
  assert.throws(() => attachPointTriangles(points, options), /material/);
  layer.dispose();
  attachPointTriangles(points, options).dispose();
  // Words in comments and parameters declare nothing, and GLSL 3 names inputs with in.
  const modern = new T.ShaderMaterial({ glslVersion: T.GLSL3, vertexShader: '// a point in space; no attribute int here;\n/* in vec3 old; */ float half1(in float x){return x*.5;}\nin float aTone;out float vTone;void main(){vTone=half1(aTone);gl_PointSize=2.;gl_Position=vec4(position,1.);}', fragmentShader: 'in float vTone;out vec4 light;void main(){light=vec4(vTone);}' });
  attachPointTriangles(make(modern), options);
  assert.equal(Object.keys(modern.uniforms).filter(k => k.startsWith('uSaltData')).length, 2);
});

/** The size of a point as its shader leaves it, and the size of its triangle. The words of the row come from outside. */
function sizes(change) {
  const { points } = cloud(10), material = points.material = new T.ShaderMaterial({ blending: T.AdditiveBlending, transparent: true,
    vertexShader: 'uniform float uWide;varying float vTone;void main(){vTone=1.;gl_Position=vec4(position,1.)*2.;gl_PointSize=uWide;}',
    fragmentShader: 'varying float vTone;void main(){vec2 q=gl_PointCoord*2.-1.;gl_FragColor=vec4(vec3(vTone*exp2(-11.*dot(q,q))),1.);}' });
  change(material);
  const values = { position: [.1, .2, 0], saltPosition: [.1, .2, 0], saltSettling: 0, saltPointView: [800, 480], uSaltView: [800, 480], corner: 0 };
  const plain = shader(material.vertexShader);
  attachPointTriangles(points, options);
  const { vertexShader } = material;
  const drawn = shader(vertexShader.replace(/uniform highp [iu]?sampler2D \w+;|uniform highp ivec4 uSaltBlocks\[\d+\];/g, '')
    .replace(/void main\(\)\{\s*highp int point=[^]*?saltMain\(\);/, 'uniform int corner;void main(){saltMain();'));
  return { vertexShader, at: uWide => {
    const point = plain({ ...values, uWide }), triangle = drawn({ ...values, uWide }), [, y, , w] = triangle.gl_Position;
    return { point, triangle, size: (y - point.gl_Position[1]) / w * 480 / 2 };
  } };
}

test('Smoothed points keep their wider size as triangles, and only in this order', () => {
  for (const smooth of [m => steadyPoints(m, { core: .3 }), m => evenPoints(m, { light: 'vTone', core: .3 })]) {
    const { vertexShader, at } = sizes(smooth);
    // A local variable with the name of a global one would read itself: highp float x=x.
    for (const [, name] of vertexShader.matchAll(/(\w+)\s*=\s*\1\s*[;,]/g)) assert.fail(name + ' reads itself');
    for (const wide of [1.2, 2, 3, 14]) {
      const { point, triangle, size } = at(wide);
      assert.ok(Math.abs(size - point.gl_PointSize) < 1e-6, `${wide}: ${size} and not ${point.gl_PointSize}`);
      assert.deepEqual([triangle.vSaltPoint, triangle.vTone], [point.vSaltPoint, point.vTone]);
    }
    assert.ok(at(2).size > 2.2, 'a small point is wider');
    // The other way round there is no size of a point left, and the refusal changes nothing.
    const other = cloud(10), layer = attachPointTriangles(other.points, options), { vertexShader: text, uniforms } = other.material;
    assert.throws(() => smooth(other.material), TypeError);
    assert.deepEqual([other.material.vertexShader, other.material.uniforms], [text, uniforms]);
    layer.dispose();
  }
});

test('A point without a size draws nothing', () => {
  for (const smooth of [() => {}, m => steadyPoints(m), m => evenPoints(m, { light: 'vTone' })]) {
    const { at } = sizes(smooth);
    for (const wide of [0, -1]) assert.deepEqual(at(wide).triangle.gl_Position, [2, 2, 2, 1]);
    assert.ok(at(.4).size > .99, 'a small size still covers a pixel');
  }
});

test('Clouds may share a map of uniforms, and each keeps its own rows', () => {
  const one = cloud(50), two = cloud(80, 9), shared = two.material.uniforms = one.material.uniforms;
  const first = attachPointTriangles(one.points, options), second = attachPointTriangles(two.points, options), held = one.material.uniforms;
  assert.deepEqual(Object.keys(shared), ['uChosen']);
  assert.ok(held.uChosen === shared.uChosen && two.material.uniforms.uChosen === shared.uChosen, 'the values stay shared');
  assert.deepEqual([draw(one.points, first, eye()).rows.length, draw(two.points, second, eye()).rows.length], [50, 80]);
  first.dispose();
  assert.deepEqual([Object.keys(one.material.uniforms), Object.keys(shared), draw(two.points, second, eye()).rows.length], [['uChosen'], ['uChosen'], 80]);
  // Three.js keeps the map with a program that it knows. The next triangles of this material must write into the same one.
  const again = attachPointTriangles(one.points, options);
  assert.equal(one.material.uniforms, held);
  assert.equal(draw(one.points, again, eye()).rows.length, 50);
});
