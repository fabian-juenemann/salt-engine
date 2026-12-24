import test from 'node:test';
import assert from 'node:assert/strict';
import { AdditiveBlending, AmbientLight, BackSide, BufferGeometry, DepthTexture, DirectionalLight, DoubleSide, Float32BufferAttribute, FrontSide, Group, GLSL3, InstancedMesh, Mesh, MeshBasicMaterial, MultiplyBlending, Object3D, PerspectiveCamera, Points, Scene, ShaderLib, ShaderMaterial, UniformsUtils, WebGLRenderTarget, PlaneGeometry, Sphere, Vector3 } from 'three';
import { Recede, recedeFragment } from '../engine/recede.js';
import { hookMaterial, materialHooks } from '../engine/material-hooks.js';
import { drawForTarget, pixelFor } from '../engine/context.js';
import { attachPointTriangles } from '../engine/point-triangles.js';
import { SmoothEdges } from '../engine/smooth-edges.js';
import { evenPoints, steadyLine, steadyPoints } from '../engine/steady-marks.js';
import { shader as run } from './glsl.mjs';

const FRAGMENT = 'uniform vec3 uTint;\nvoid main() {\n  gl_FragColor = vec4(uTint, .5);\n}\n';
const shader = (options = {}) => new ShaderMaterial({ uniforms: { uTint: { value: 1 } }, fragmentShader: FRAGMENT, ...options });

// The part of WebGLRenderer that decides which program a material runs: one list of
// programs per material, found by the cache key, and the uniforms of the last new one.
// Each kind of object and each side has a program of its own.
function makeRenderer() {
  let states = new WeakMap();
  let linked = 0;
  const renderer = {
    slow: 0,
    // Shader texts that a driver refuses.
    refused: /^$/,
    // While the context is lost, the driver answers nothing.
    gone: false,
    getContext: () => ({ LINK_STATUS: 0x8B82, isContextLost: () => renderer.gone, getProgramParameter: (program, what) => renderer.gone ? null : what === 0x8B82 && !renderer.refused.test(program.text) }),
    get linked() { return linked; },
    properties: { get(material) { if (!states.has(material)) states.set(material, {}); return states.get(material); } },
    // What a draw does with the material of one object.
    use(object) {
      const material = object.material, state = this.properties.get(material);
      if (material.transparent && material.side === DoubleSide && !material.forceSinglePass) {
        for (const side of [BackSide, FrontSide]) { Object.assign(material, { side, needsUpdate: true }); this.use(object); }
        material.side = DoubleSide;
        return state.currentProgram;
      }
      const kind = [object.isInstancedMesh, object.receiveShadow, object.isPoints].join();
      if (state.version === material.version && state.kind === kind) return state.currentProgram;
      Object.assign(state, { version: material.version, kind });
      state.programs ??= new Map();
      const cacheKey = [material.fragmentShader, material.side, kind, material.customProgramCacheKey()].join();
      let program = state.programs.get(cacheKey);
      if (!program) {
        const parameters = { fragmentShader: material.fragmentShader ?? ShaderLib.basic.fragmentShader,
          vertexShader: '', uniforms: material.isShaderMaterial ? material.uniforms : UniformsUtils.clone({ diffuse: { value: 1 } }) };
        material.onBeforeCompile(parameters, renderer);
        let checks = renderer.slow;
        program = { cacheKey, text: parameters.fragmentShader, program: { text: parameters.fragmentShader }, asked: 0, isReady: () => checks-- <= 0, getUniforms() { this.asked++; return { map: /uniform \w+ float uSaltPresence/.test(this.text) ? { uSaltPresence: {} } : {} }; }, getAttributes() {} };
        state.programs.set(cacheKey, program);
        state.uniforms = parameters.uniforms;
        linked++;
      }
      return state.currentProgram = program;
    },
    light(object) { return this.properties.get(object.material).uniforms.uSaltPresence?.value ?? 1; },
    compileAsync() {},
    lose() { states = new WeakMap(); }
  };
  return renderer;
}
const compileFn = (renderer, object) => { object.traverse(o => renderer.use(o)); return Promise.resolve(); };
async function setup(materials, options) {
  const renderer = makeRenderer(), scene = new Group(), stage = { renderer, scene, camera: {}, pass: null };
  const objects = Object.fromEntries(Object.entries(materials).map(([name, material]) => [name, material.isObject3D ? material : new Mesh(undefined, material)]));
  scene.add(...Object.values(objects));
  const recede = new Recede(options), all = Object.values(objects);
  recede.assign(Object.entries(objects).map(([name, object]) => [object, name]));
  const draw = () => all.map(object => renderer.use(object));
  const prepare = more => recede.prepare(stage, { target: null, pauseMs: 0, compileFn, ...more });
  return { renderer, stage, scene, objects, recede, draw, prepare };
}

test('the shader keeps its text and its coverage and scales only the light', () => {
  const text = recedeFragment('#ifdef A\nvoid main( void ){discard;}\n#else\nvoid main() { if(x)return; }\n#endif');
  assert.equal(text.match(/void saltRecedeMain\(\)/g).length, 2);
  assert.equal(text.match(/void main\(/g).length, 1);
  assert.match(text, /saltRecedeMain\(\);gl_FragColor\.rgb\*=uSaltPresence;\}/);
  assert.equal(recedeFragment(text), text);
  assert.equal(recedeFragment('float f(){return 1.;}'), null);
  // A raw shader may give a precision to each variable and none to all.
  assert.match(recedeFragment('varying mediump vec2 vAt;void main(){gl_FragColor=vec4(vAt,0.,1.);}'), /uniform mediump float uSaltPresence;/);
});

test('materials run their own programs before the first focus and after the last fade', async () => {
  const custom = shader(), ownKey = () => 'own';
  custom.customProgramCacheKey = ownKey;
  const hooked = new MeshBasicMaterial();
  hookMaterial(hooked, 'tone', patch => patch.fragment('#include <dithering_fragment>', '/* tone */'));
  const { recede, draw, prepare, renderer, objects } = await setup({ a: shader(), b: new MeshBasicMaterial(), custom, hooked });
  const before = draw(), versions = Object.values(objects).map(o => o.material.version);
  assert.equal(recede.active, false);
  assert.equal(recede.update(.016, renderer), false);
  assert.deepEqual(Object.values(objects).map(o => o.material.version), versions, 'an idle frame touches nothing');
  assert.equal(await prepare(), true);
  assert.equal(renderer.linked, 8);
  // The next frame finds the programs of the first one.
  assert.deepEqual(draw(), before);
  assert.equal(renderer.linked, 8);
  assert.ok(!Object.hasOwn(objects.a.material, 'onBeforeCompile') && !Object.hasOwn(objects.b.material, 'customProgramCacheKey'));
  assert.equal(custom.customProgramCacheKey, ownKey);
  recede.setFocus('a');
  while (recede.update(.1, renderer));
  const receded = draw();
  assert.equal(receded[0], before[0], 'what keeps its light keeps its program');
  assert.ok(receded.slice(1).every((program, i) => program !== before[i + 1] && program.text.includes('uSaltPresence') && program.asked === 1));
  assert.ok(receded[3].text.includes('/* tone */'), 'another hook stays in the shader');
  assert.deepEqual(Object.values(objects).map(o => renderer.light(o) === 1), [true, false, false, false]);
  recede.setFocus(null);
  while (recede.update(.1, renderer));
  assert.equal(recede.active, false);
  assert.deepEqual(draw(), before);
  assert.equal(renderer.linked, 8, 'no focus links a program');
  assert.deepEqual(materialHooks(hooked).map(hook => hook.id ?? hook), ['tone']);
});

test('the light falls to the floor in even steps and turns around without a jump', async () => {
  const { recede, draw, prepare, renderer } = await setup({ a: shader(), b: shader({ blending: AdditiveBlending }), c: shader() }, { floor: .04, seconds: .5 });
  draw();
  await prepare();
  recede.setFocus('a');
  let last = 1, frames = 0;
  while (true) {
    const more = recede.update(.05, renderer), now = recede.presence('b');
    assert.ok(now < last && last - now < .3, `${last} to ${now}`);
    last = now;
    frames++;
    if (!more) break;
  }
  assert.equal(frames, 10);
  assert.ok(Math.abs(last - .04) < 1e-9);
  assert.equal(recede.presence('a'), 1);
  assert.equal(recede.update(.05, renderer), false, 'a held focus asks for no frame');
  recede.setFocus('b');
  recede.update(.1, renderer);
  const half = [recede.presence('a'), recede.presence('b')];
  recede.setFocus('a');
  recede.update(0, renderer);
  assert.deepEqual([recede.presence('a'), recede.presence('b')], half);
  assert.ok(Math.abs(recede.presence('c') - .04) < 1e-9);
  recede.seconds = 0;
  recede.setFocus(null);
  assert.equal(recede.update(.016, renderer), false);
  assert.equal(recede.active, false);
  assert.throws(() => new Recede({ floor: 2 }), RangeError);
  assert.throws(() => new Recede({ seconds: NaN }), RangeError);
});

test('a new floor is reached in one fade, and at once while everything has its light', async () => {
  const { recede, draw, prepare, renderer } = await setup({ a: shader(), b: shader(), c: shader() }, { floor: .1, seconds: .5 });
  const near = (group, light) => assert.ok(Math.abs(recede.presence(group) - light) < 1e-9, `${group}: ${recede.presence(group)} instead of ${light}`);
  draw();
  await prepare();
  recede.setFocus('a');
  while (recede.update(.05, renderer));
  near('c', .1);
  // From one question to the next. What stays back gets lighter without a jump.
  recede.floor = .3;
  recede.setFocus('b');
  let last = .1, frames = 0;
  while (true) {
    const more = recede.update(.05, renderer), now = recede.presence('c');
    assert.ok(now > last && now - last < .05, `${last} to ${now}`);
    last = now;
    frames++;
    if (!more) break;
  }
  assert.equal(frames, 10);
  near('a', .3);
  near('b', 1);
  near('c', .3);
  assert.equal(recede.update(.05, renderer), false, 'a held focus asks for no frame');
  // Back again, and turned around on the way.
  recede.floor = .1;
  assert.equal(recede.update(.25, renderer), true);
  const half = recede.presence('c');
  assert.ok(half > .1 && half < .3);
  recede.floor = .3;
  recede.update(0, renderer);
  near('c', half);
  while (recede.update(.05, renderer));
  near('c', .3);
  // Nobody asks: the next question starts from its own floor.
  recede.setFocus(null);
  while (recede.update(.05, renderer));
  recede.floor = .1;
  recede.setFocus('a');
  while (recede.update(.05, renderer)) assert.ok(recede.presence('b') >= .1);
  near('b', .1);
});

test('a shared material keeps the light of its brightest group, shared uniforms do not', async () => {
  const uniforms = { uTint: { value: 1 } }, shared = shader(), { recede, draw, prepare, renderer, objects } =
    await setup({ a: shared, b: shared, c: shader(), d: shader() }, { seconds: 0 });
  // A globe and its rings: two materials around one list of uniforms, each in its own group.
  objects.c.material.uniforms = objects.d.material.uniforms = uniforms;
  draw();
  await prepare();
  recede.setFocus('b');
  recede.update(.016, renderer);
  draw();
  assert.deepEqual(Object.values(objects).map(o => renderer.light(o) < 1), [false, false, true, true]);
  recede.setFocus('d');
  recede.update(.016, renderer);
  assert.deepEqual(Object.values(objects).map(o => renderer.light(o) < 1), [true, true, true, false]);
  // The list itself stays clean, and whatever changes in it reaches both.
  assert.deepEqual(Object.keys(uniforms), ['uTint']);
  const late = uniforms.uLate = { value: 2 };
  for (const { material } of [objects.c, objects.d]) assert.equal(renderer.properties.get(material).uniforms.uLate, late);
});

test('nothing without a linked program steps back, and no frame links one', async () => {
  const { recede, draw, prepare, renderer, objects, scene } = await setup({ a: shader(), b: shader(), late: shader() });
  objects.late.visible = false;
  draw();
  assert.equal(recede.isReady(renderer), false);
  recede.setFocus('a');
  recede.update(1, renderer);
  draw();
  assert.equal(renderer.linked, 3);
  assert.equal(renderer.light(objects.b), 1);
  recede.release();
  assert.equal(await prepare({ shouldYield: () => true }), false);
  assert.equal(await prepare(), true);
  assert.equal(renderer.linked, 5, 'hidden objects wait');
  assert.equal(recede.isReady(renderer), true);
  objects.late.visible = true;
  assert.equal(recede.isReady(renderer), false);
  scene.visible = false;
  assert.equal(recede.isReady(renderer), true);
  await prepare({ hidden: true });
  assert.equal(renderer.linked, 6);
  scene.visible = true;
  // Back at a shader from before, the last list of uniforms comes from another program.
  const { material } = objects.b, text = material.fragmentShader;
  for (const next of [text + '// other', text]) { material.fragmentShader = next; material.needsUpdate = true; draw(); }
  const linked = renderer.linked;
  assert.equal(await prepare(), true);
  assert.equal(renderer.linked, linked, 'both programs of the old shader are still there');
  recede.setFocus('a');
  while (recede.update(.1, renderer));
  draw();
  assert.ok(renderer.light(objects.b) < 1);
  recede.release();
  draw();
  // A new shader needs a new program, and so does a restored context.
  objects.b.material.fragmentShader += '// changed';
  objects.b.material.needsUpdate = true;
  draw();
  assert.equal(recede.isReady(renderer), false);
  await prepare();
  assert.equal(recede.isReady(renderer), true);
  renderer.lose();
  draw();
  assert.equal(recede.isReady(renderer), false);
});

test('preparation waits for the driver, keeps the scene as it is and ends with the owner', async () => {
  const { recede, draw, prepare, renderer, objects, stage } = await setup({ a: shader(), b: [shader(), new MeshBasicMaterial()] });
  const parts = objects.b.material;
  objects.b.material = parts[0];
  draw();
  objects.b.material = parts;
  objects.a.add(new Object3D());
  renderer.slow = 2;
  const seen = [];
  assert.equal(await prepare({ compileFn(r, only, ...rest) {
    only.traverse(o => seen.push([o.material.isMaterial, o.children.length]));
    return compileFn(r, only, ...rest);
  } }), true);
  assert.deepEqual(seen, [[true, 1], [true, 0], [true, 0]]);
  assert.equal(objects.b.material, parts);
  objects.a.material = shader({ fragmentShader: FRAGMENT + '// late' });
  const run = prepare();
  recede.dispose();
  assert.equal(await run, false);
  stage.lost = true;
  assert.equal(await prepare(), false);
  assert.equal(recede.active, false);
});

test('each new program is drawn once before the first focus counts on it', async () => {
  const { recede, draw, prepare, renderer, objects } = await setup({ a: shader(), b: shader() });
  const before = draw(), drawn = [];
  const drawFn = (r, object) => drawn.push([object, r.use(object).text.includes('uSaltPresence'), recede.isReady(r)]);
  assert.equal(recede.isReady(renderer), false);
  assert.equal(await prepare({ drawFn }), true);
  assert.equal(recede.isReady(renderer), true);
  assert.deepEqual(drawn, [[objects.a, true, false], [objects.b, true, false]]);
  assert.deepEqual(draw(), before, 'the scene is back at its own programs');
  assert.equal(await prepare({ drawFn }), true);
  assert.equal(drawn.length, 2);
  assert.equal(renderer.linked, 4);
});

test('an object without a material, or with a gap in its list, stops nothing', async () => {
  const { recede, draw, prepare, renderer, objects } = await setup({ a: shader(), b: shader() });
  draw();
  const gap = new Mesh(undefined, [objects.b.material, null, undefined]);
  recede.assign([[objects.a, 'a'], [objects.b, 'b'], [new Group(), 'b'], [new Mesh(undefined, null), 'b'], [gap, 'b']]);
  assert.equal(await prepare(), true);
  assert.equal(recede.isReady(renderer), true);
  recede.setFocus('a');
  while (recede.update(.1, renderer));
  draw();
  assert.ok(renderer.light(objects.b) < 1);
});

test('what leaves the list or loses its object gets its light back at once', async () => {
  const { recede, draw, prepare, renderer, objects } = await setup({ a: shader(), b: shader(), c: shader() });
  const before = draw(), old = objects.c.material;
  await prepare();
  recede.setFocus('a');
  while (recede.update(.1, renderer));
  draw();
  assert.ok(renderer.light(objects.b) < 1 && renderer.light(objects.c) < 1);
  recede.assign([[objects.a, 'a'], [objects.c, 'c']]);
  recede.update(.1, renderer);
  assert.equal(draw()[1], before[1]);
  assert.ok(renderer.light(objects.c) < 1);
  objects.c.material = shader({ fragmentShader: FRAGMENT + '// next' });
  recede.update(.1, renderer);
  assert.ok(!Object.hasOwn(old, 'onBeforeCompile'), 'a material without an object keeps nothing');
});

test('a context lost during a focus brings all light back until prepare has run again', async () => {
  const { recede, draw, prepare, renderer, objects } = await setup({ a: shader(), b: shader() });
  draw();
  await prepare();
  recede.setFocus('a');
  while (recede.update(.1, renderer));
  draw();
  renderer.lose();
  assert.equal(recede.isReady(renderer, 'a'), false);
  recede.update(.1, renderer);
  assert.ok(draw().every(program => !program.text.includes('uSaltPresence')), 'the first frame draws the scene with its own programs');
  assert.equal(await prepare(), true);
  assert.equal(recede.isReady(renderer, 'a'), true);
  const ready = renderer.linked;
  recede.update(.1, renderer);
  draw();
  assert.ok(renderer.light(objects.b) < 1, 'and the focus goes on');
  // Also if prepare comes before the first frame.
  renderer.lose();
  assert.equal(await prepare(), true);
  recede.update(.1, renderer);
  draw();
  assert.ok(renderer.light(objects.b) < 1);
  recede.release();
  assert.ok(draw().every(program => !program.text.includes('uSaltPresence')));
  assert.ok(renderer.linked <= ready + 4);
});

test('an object whose second program fails keeps its own', async t => {
  const { recede, draw, prepare, renderer, objects } = await setup({ a: shader(), b: shader({ fragmentShader: FRAGMENT + '// refused' }), c: shader({ fragmentShader: FRAGMENT + '// slow' }) });
  const before = draw(), drawn = [], drawFn = (r, object) => drawn.push(object);
  renderer.refused = /refused[^]*uSaltPresence/;
  assert.equal(await prepare({ drawFn }), true);
  assert.ok(!drawn.includes(objects.b), 'nothing is drawn with it');
  assert.equal(recede.isReady(renderer), true, 'and nobody waits for it');
  recede.setFocus('a');
  while (recede.update(.1, renderer));
  const now = draw();
  assert.equal(now[1], before[1]);
  assert.notEqual(now[2], before[2]);
  recede.release();
  // A driver that does not answer in time is asked again later.
  objects.c.material.fragmentShader += ' and new';
  objects.c.material.needsUpdate = true;
  draw();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  renderer.slow = Infinity;
  let done = null;
  void prepare({ drawFn }).then(value => { done = value; });
  for (let i = 0; i < 1000 && done === null; i++) {
    t.mock.timers.tick(50);
    await new Promise(setImmediate);
  }
  assert.equal(done, false);
  assert.equal(recede.isReady(renderer), false);
});

test('a key that reads the callback of its material sees the callback of its creator', async () => {
  const patched = text => {
    const material = shader();
    material.onBeforeCompile = text;
    material.customProgramCacheKey = function () { return 'mine ' + this.onBeforeCompile.toString(); };
    return material;
  };
  const { recede, draw, prepare, renderer, objects } = await setup({ a: shader(),
    b: patched(s => { s.fragmentShader += '// one'; }), c: patched(s => { s.fragmentShader += '// other'; }) });
  const before = draw();
  assert.equal(await prepare(), true);
  assert.deepEqual(draw(), before);
  assert.equal(recede.isReady(renderer), true);
  recede.setFocus('a');
  while (recede.update(.1, renderer));
  const now = draw();
  assert.ok(renderer.light(objects.b) < 1);
  assert.match(now[1].text, /\/\/ one/);
  assert.match(now[2].text, /\/\/ other/);
});

test('the last link is not followed by a pause, and one pixel serves all of them', async () => {
  const { recede, draw, prepare, renderer } = await setup({ a: shader(), b: shader({ fragmentShader: FRAGMENT + '// b' }), c: shader({ fragmentShader: FRAGMENT + '// c' }) });
  draw();
  const target = new WebGLRenderTarget(640, 360, { samples: 4 }), pixels = [];
  target.depthTexture = new DepthTexture(640, 360);
  let gone = 0, moving = false;
  const drawFn = (r, object, camera, scene, pixel) => {
    pixels.push([pixel, pixel.width, pixel.height, pixel.samples]);
    if (pixels.length === 1) pixel.addEventListener('dispose', () => { gone++; });
    moving = pixels.length === 3;
  };
  assert.equal(await prepare({ target, drawFn, shouldYield: () => moving }), true, 'a hand that comes after the last link stops nothing');
  assert.equal(recede.isReady(renderer), true);
  assert.deepEqual(pixels, Array(3).fill([pixels[0][0], 1, 1, 4]));
  assert.notEqual(pixels[0][0], target);
  assert.equal(gone, 1);
});

test('a frame without a length changes nothing', async () => {
  const { recede, draw, prepare, renderer } = await setup({ a: shader(), b: shader() });
  draw();
  await prepare();
  recede.setFocus('a');
  for (const none of [NaN, undefined, 0, -1]) assert.equal(recede.update(none, renderer), true);
  assert.equal(recede.presence('b'), 1);
  while (recede.update(.1, renderer));
  assert.ok(Math.abs(recede.presence('b') - .1) < 1e-9);
});

test('a group alone needs no second program and no frame', async () => {
  const { recede, draw, renderer, objects } = await setup({ a: shader(), b: shader() }), before = draw();
  assert.equal(recede.isReady(renderer, 'a'), false);
  recede.setFocus('b');
  recede.update(1, renderer);
  recede.release();
  recede.assign([[objects.a, 'a']]);
  assert.equal(recede.isReady(renderer), false);
  assert.equal(recede.isReady(renderer, 'a'), true);
  recede.setFocus('a');
  assert.equal(recede.moving, false, 'a group that is gone does not fade');
  assert.equal(recede.update(.016, renderer), false);
  assert.deepEqual(draw(), before);
  assert.equal(renderer.linked, 2);
});

// The two programs of a pair are linked ahead of time, so a frame of a focus links nothing.
async function focus({ recede, draw, renderer }, group) {
  const linked = renderer.linked;
  recede.setFocus(group);
  while (recede.update(.1, renderer)) draw();
  const programs = draw();
  assert.equal(renderer.linked, linked, 'no frame links a program');
  return programs;
}
const steppedBack = program => program.text.includes('uSaltPresence');

test('objects that share a material each get the program they need', async () => {
  const shared = shader(), lit = new Mesh(undefined, shared), far = new Mesh(undefined, shared);
  lit.receiveShadow = true;
  const all = await setup({ a: shader({ fragmentShader: FRAGMENT + '// a' }), one: shared, many: new InstancedMesh(undefined, shared, 3), lit, far });
  const { recede, draw, prepare, renderer, objects, scene } = all, drawn = [], drawFn = (r, object) => { drawn.push(object); r.use(object); };
  draw();
  assert.equal(await prepare({ drawFn }), true);
  assert.deepEqual(drawn, [objects.a, objects.one, objects.many, objects.lit], 'each new program is drawn once');
  // The order in which a frame draws them makes no difference.
  for (const object of [...Object.values(objects), ...Object.values(objects).reverse()]) { renderer.use(object); assert.equal(recede.isReady(renderer), true); }
  assert.ok((await focus(all, 'a')).slice(1).every(steppedBack));
  recede.release();
  // One of another kind comes in, and one that was hidden while the others were prepared.
  draw();
  objects.far.receiveShadow = true;
  objects.many.visible = false;
  shared.fragmentShader += '// new';
  shared.needsUpdate = true;
  draw();
  assert.equal(recede.isReady(renderer), false);
  assert.equal(await prepare(), true);
  objects.many.visible = true;
  assert.equal(recede.isReady(renderer), true);
  await focus(all, 'a');
  scene.clear();
});

test('the back and the front of a transparent material are two programs', async () => {
  const glass = new MeshBasicMaterial({ transparent: true, side: DoubleSide }), all = await setup({ a: shader(), glass }), drawn = [];
  const { recede, draw, prepare, renderer } = all;
  draw();
  assert.equal(await prepare({ drawFn: (r, { material }) => { drawn.push(material.side); r.use({ material }); } }), true);
  assert.deepEqual(drawn, [FrontSide, BackSide, FrontSide]);
  assert.equal(glass.side, DoubleSide);
  assert.ok(steppedBack((await focus(all, 'a'))[1]));
  // Three raises the version of such a material twice in each frame. That is no change.
  for (let i = 0; i < 3; i++) { assert.equal(recede.update(.1, renderer), false); assert.ok(steppedBack(draw()[1])); }
});

test('a material that changes while it steps back stays back, unless the driver refuses it', async () => {
  const all = await setup({ a: shader({ fragmentShader: FRAGMENT + '// a' }), b: shader(), c: shader({ fragmentShader: FRAGMENT + '// c' }) }), { recede, draw, prepare, renderer, objects } = all;
  draw();
  await prepare();
  await focus(all, 'a');
  const change = text => { objects.b.material.fragmentShader += text; objects.b.material.needsUpdate = true; recede.update(.1, renderer); draw(); };
  change('// other');
  assert.equal(recede.isReady(renderer, 'a'), true, 'the frame has linked and drawn it');
  recede.update(.1, renderer);
  assert.ok(steppedBack(draw()[1]) && renderer.light(objects.b) < 1);
  renderer.refused = /refused[^]*uSaltPresence/;
  change('// refused');
  recede.update(.1, renderer);
  const now = draw();
  assert.ok(!steppedBack(now[1]), 'the next frame has its own program back');
  assert.ok(steppedBack(now[2]));
  await prepare();
  assert.equal(recede.isReady(renderer), true, 'and nobody waits for it');
  recede.update(.1, renderer);
  assert.ok(!steppedBack(draw()[1]));
});

test('a material that is prepared before its first draw steps back after it', async () => {
  const ways = {
    'hidden while it was prepared': async ({ prepare, draw, objects }) => {
      hide(objects.b, true);
      assert.equal(await prepare({ hidden: true }), true);
      hide(objects.b, false);
      draw();
    },
    'beside the picture while it was prepared': async ({ prepare, draw }) => { assert.equal(await prepare(), true); draw(); },
    'after a context that came back': async ({ prepare, draw, renderer }) => {
      draw();
      await prepare();
      draw();
      renderer.lose();
      assert.equal(await prepare(), true);
      draw();
    },
    // Its first shader has left a program that has no second one, and nobody needs one.
    'with a program of an earlier shader': async ({ prepare, draw, objects }) => {
      draw();
      objects.b.material.fragmentShader += '// new';
      objects.b.material.needsUpdate = true;
      assert.equal(await prepare(), true);
      draw();
    }
  };
  function hide(object, hidden) { object.visible = !hidden; }
  for (const [way, act] of Object.entries(ways)) for (const first of ['a', 'b']) {
    const all = await setup({ a: shader(), b: shader({ fragmentShader: FRAGMENT + '// b' }) }), { recede, renderer, objects } = all;
    await act(all);
    assert.equal(recede.isReady(renderer), true, way);
    // Also where it was the chosen group before.
    if (first === 'b') await focus(all, 'b');
    assert.deepEqual((await focus(all, 'a')).map(steppedBack), [false, true], way);
    assert.ok(renderer.light(objects.b) < 1, way);
  }
  // A kind of object that nobody has prepared is still news.
  const { recede, draw, prepare, renderer, objects } = await setup({ a: shader(), b: shader() });
  await prepare();
  objects.b.receiveShadow = true;
  draw();
  assert.equal(recede.isReady(renderer), false);
});

test('a context that comes back in a pause starts the preparation anew, with a new pixel', async () => {
  for (const [slow, when] of [[0, 1], [0, 2], [3, 2]]) {
    const all = await setup({ a: shader(), b: shader({ fragmentShader: FRAGMENT + '// b' }), c: shader({ fragmentShader: FRAGMENT + '// c' }) }), { recede, prepare, renderer } = all;
    const pixels = [], closed = new Set();
    let asked = 0, before = 0;
    renderer.slow = slow;
    // prepare asks this right after each pause.
    const shouldYield = () => { if (++asked === when + 1) { renderer.lose(); before = pixels.length; } return false; };
    const drawFn = (r, object, camera, scene, pixel) => { assert.ok(!closed.has(pixel)); if (!pixels.includes(pixel)) pixel.addEventListener('dispose', () => closed.add(pixel)); pixels.push(pixel); };
    assert.equal(await prepare({ target: new WebGLRenderTarget(64, 36), drawFn, shouldYield }), true);
    assert.ok(asked > when, 'the context was lost');
    assert.equal(recede.isReady(renderer), true, 'true means that nothing is left');
    const after = pixels.slice(before);
    assert.equal(after.length, 3, 'every program is drawn in the new context');
    assert.ok(after.every(pixel => !pixels.slice(0, before).includes(pixel)));
    assert.equal(closed.size, new Set(pixels).size);
    all.draw();
    assert.deepEqual((await focus(all, 'a')).map(steppedBack), [false, true, true]);
  }
});

test('a refused shader is no verdict on the one before it', async () => {
  const all = await setup({ a: shader({ fragmentShader: FRAGMENT + '// a' }), b: shader() }), { recede, draw, prepare, renderer, objects } = all, { material } = objects.b;
  draw();
  await prepare();
  await focus(all, 'a');
  renderer.refused = /refused[^]*uSaltPresence/;
  const change = text => { material.fragmentShader = text; material.needsUpdate = true; };
  change(FRAGMENT + '// refused');
  draw();
  recede.update(.1, renderer);
  assert.equal(recede.isReady(renderer), true);
  // Back at the first one before the refused shader was drawn without its second program.
  change(FRAGMENT);
  draw();
  assert.equal(await prepare(), true);
  recede.update(.1, renderer);
  assert.ok(steppedBack(draw()[1]));
});

test('a shader without a main function that can be found keeps its light and says so', async () => {
  const hidden = FRAGMENT.replace('void main', 'void /* here */ main'), all = await setup({ a: shader(), b: shader({ fragmentShader: hidden }), c: shader({ fragmentShader: FRAGMENT + '// c' }),
    raw: shader({ glslVersion: GLSL3 }), list: new Mesh(undefined, [shader({ fragmentShader: FRAGMENT + '// d' }), undefined]) });
  const { recede, prepare, renderer, objects } = all, drawn = [];
  for (const name of ['a', 'b', 'c', 'raw']) renderer.use(objects[name]);
  assert.equal(recedeFragment(hidden), null);
  objects.list.visible = false;
  assert.equal(await prepare({ drawFn: (r, object) => drawn.push(object) }), true);
  assert.deepEqual(drawn, [objects.a, objects.c], 'a program that dims nothing is not drawn');
  assert.equal(recede.isReady(renderer), true, 'and nobody waits for it');
  assert.deepEqual(Object.values(objects).map(object => recede.keepsLight(object, renderer)), [false, true, false, true, false]);
  assert.equal(recede.keepsLight(new Group(), renderer), false);
  recede.setFocus('a');
  while (recede.update(.1, renderer));
  assert.deepEqual(['a', 'b', 'c', 'raw'].map(name => steppedBack(renderer.use(objects[name]))), [false, false, true, false]);
});

test('no answer from the driver is no program', async () => {
  const { recede, draw, prepare, renderer, objects } = await setup({ a: shader(), b: shader({ fragmentShader: FRAGMENT + '// b' }) }), drawn = [];
  draw();
  // The event of a lost context comes later than the loss.
  assert.equal(await prepare({ compileFn(...all) { renderer.gone = true; return compileFn(...all); }, drawFn: () => drawn.push(1) }), false);
  assert.equal(drawn.length, 0);
  assert.equal(recede.isReady(renderer), false);
  renderer.gone = false;
  renderer.lose();
  draw();
  assert.equal(await prepare(), true);
  // A material that is disposed while its program links takes the program along.
  objects.b.material = shader({ fragmentShader: FRAGMENT + '// gone' });
  renderer.slow = 1;
  assert.equal(await prepare({ compileFn(r, only) { only.traverse(o => { r.use(o).program = undefined; }); } }), false);
  assert.ok(!Object.hasOwn(objects.b.material, 'onBeforeCompile'));
});

test('a material whose callbacks are locked stays as it is', async () => {
  const locked = shader({ fragmentShader: FRAGMENT + '// locked' });
  Object.defineProperty(locked, 'customProgramCacheKey', { value: () => 'locked' });
  const closed = Object.preventExtensions(shader({ fragmentShader: FRAGMENT + '// closed' }));
  const all = await setup({ a: shader(), locked, closed, d: shader() }), { draw, prepare } = all;
  draw();
  assert.equal(await prepare(), true);
  assert.deepEqual((await focus(all, 'a')).map(steppedBack), [false, false, false, true]);
  for (const material of [locked, closed]) assert.ok(!Object.hasOwn(material, 'onBeforeCompile'));
});

test('a group that is chosen next gets its own programs back', async () => {
  const all = await setup({ a: shader(), b: shader({ fragmentShader: FRAGMENT + '// b' }) }), { draw, prepare } = all, before = draw();
  await prepare();
  await focus(all, 'a');
  const [a, b] = await focus(all, 'b');
  assert.equal(b, before[1]);
  assert.ok(steppedBack(a));
});

test('a floor or a length that makes no sense is refused at any time', () => {
  const recede = new Recede();
  for (const floor of [-.1, 1.1, NaN, undefined]) assert.throws(() => { recede.floor = floor; }, RangeError);
  for (const seconds of [-1, NaN, undefined, Infinity]) assert.throws(() => { recede.seconds = seconds; }, RangeError);
  assert.deepEqual([recede.floor, recede.seconds], [.1, .45]);
});

test('the end of a preparation waits for no timer', async t => {
  const { recede, draw, prepare, renderer } = await setup({ a: shader(), b: shader({ fragmentShader: FRAGMENT + '// b' }), c: shader({ fragmentShader: FRAGMENT + '// c' }) });
  draw();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const answers = [];
  const begin = async () => { void prepare({ pauseMs: 1000 }).then(done => { answers.push(done); }); await new Promise(setImmediate); };
  await begin();
  await begin();
  assert.deepEqual(answers, [false], 'a later call');
  recede.release();
  await new Promise(setImmediate);
  assert.deepEqual(answers, [false, false], 'release');
  renderer.slow = 9;
  await begin();
  recede.dispose();
  await new Promise(setImmediate);
  assert.deepEqual(answers, [false, false, false], 'dispose');
  // The end of a fade is no end of a preparation.
  recede.assign([]);
});

test('a fade that ends lets a preparation go on', async () => {
  const { recede, draw, prepare, renderer, objects } = await setup({ a: shader(), b: shader({ fragmentShader: FRAGMENT + '// b' }) });
  draw();
  await prepare();
  recede.setFocus('a');
  while (recede.update(.1, renderer));
  objects.a.material = shader({ fragmentShader: FRAGMENT + '// next' });
  draw();
  recede.setFocus(null);
  const run = prepare({ pauseMs: 5 });
  while (recede.update(.1, renderer));
  assert.equal(await run, true);
});

test('one object is drawn into one pixel, and the renderer is left as it was', () => {
  const scene = new Scene(), body = new Mesh(undefined, new MeshBasicMaterial()), other = new Mesh(), sun = new DirectionalLight(), dark = new AmbientLight();
  body.add(new Mesh());
  body.visible = dark.visible = false;
  scene.add(body, other, sun, dark);
  scene.background = 'sky';
  scene.overrideMaterial = new MeshBasicMaterial();
  // An object on a layer that only a later pass shows, and a target that borrows the depth of another one.
  body.layers.set(30);
  const lender = new WebGLRenderTarget(640, 360), main = new WebGLRenderTarget(640, 360, { samples: 4 }), depth = new DepthTexture(640, 360);
  // The first target that takes it owns it.
  lender.depthTexture = depth;
  main.depthTexture = depth;
  const screen = new WebGLRenderTarget(8, 8), seen = [];
  let target = screen;
  const renderer = {
    isWebGLRenderer: true, autoClear: false, xr: { enabled: true }, info: { render: { frame: 3, calls: 7, triangles: 9 } }, shadowMap: { autoUpdate: true, needsUpdate: true },
    getRenderTarget: () => target, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0, setRenderTarget(next) { target = next; },
    getViewport: v => v.set(0, 0, 8, 8), getScissor: v => v.set(0, 0, 8, 8), getCurrentViewport: v => v.set(0, 0, 8, 8),
    getScissorTest: () => false, getPixelRatio: () => 1, getContext: () => ({}),
    render(root, camera) {
      // As three does it for the depth texture of a target of another size.
      if (target.depthTexture) Object.assign(target.depthTexture.image, { width: target.width, height: target.height });
      this.info.render.frame++;
      this.info.render.calls++;
      seen.push({ clear: this.autoClear, override: root.overrideMaterial, layers: root.children.every(o => o.layers.test(camera.layers)), xr: this.xr.enabled, kinds: root.children.map(o => o.isLight ? 'light' : o.id), shown: root.children.every(o => o.visible && !o.children.length), background: root.background,
        size: [target.width, target.height, target.samples], shadows: this.shadowMap.autoUpdate || this.shadowMap.needsUpdate });
    }
  };
  drawForTarget(renderer, body, new PerspectiveCamera(), scene, pixelFor(main));
  assert.deepEqual([depth.image.width, depth.image.height, depth.renderTarget === lender], [640, 360, true], 'the live depth texture');
  assert.deepEqual([renderer.info.render, renderer.xr], [{ frame: 4, calls: 7, triangles: 9 }, { enabled: true }], 'the counts of the picture, and a frame number of its own');
  assert.equal(body.layers.mask, 1 << 30);
  assert.deepEqual(seen, [{ clear: true, override: null, layers: true, xr: false, kinds: [body.id, 'light'], shown: true, background: null, size: [1, 1, 4], shadows: false }]);
  assert.equal(target, screen);
  const settings = () => [renderer.shadowMap, renderer.xr.enabled, renderer.autoClear, renderer.info.render.calls];
  assert.deepEqual(settings(), [{ autoUpdate: true, needsUpdate: true }, true, false, 7]);
  // Also if the way back fails.
  const { setRenderTarget } = renderer;
  renderer.setRenderTarget = next => { if (next === screen) throw Error('lost'); target = next; };
  assert.throws(() => drawForTarget(renderer, body, new PerspectiveCamera(), scene, pixelFor(main)), /lost/);
  assert.deepEqual(settings(), [{ autoUpdate: true, needsUpdate: true }, true, false, 7]);
  Object.assign(renderer, { setRenderTarget });
  seen.length = 1;
  assert.deepEqual([main.width, body.visible, body.children.length, scene.children.length, scene.background], [640, false, 1, 4, 'sky']);
  // Without a target of its own, or without WebGL, there is nothing to match.
  drawForTarget(renderer, body, new PerspectiveCamera(), scene, pixelFor(null));
  drawForTarget({}, body, new PerspectiveCamera(), scene, pixelFor(main));
  assert.equal(seen.length, 1);
});

test('materials that this cannot dim are left alone', async () => {
  const { recede, draw, prepare, renderer } = await setup({ a: shader(), veil: shader({ blending: MultiplyBlending }), raw: shader({ glslVersion: GLSL3 }) });
  draw();
  assert.equal(await prepare(), true);
  assert.equal(renderer.linked, 4);
  assert.equal(recede.isReady(renderer), true);
  recede.setFocus('a');
  while (recede.update(.1, renderer));
  draw();
  assert.equal(renderer.linked, 4);
});

const POINT = 'varying float vTone;void main(){vTone=.75;gl_Position=vec4(position,1.);gl_PointSize=1.4;}';
const DISC = 'varying float vTone;void main(){vec2 q=gl_PointCoord*2.-1.;if(dot(q,q)>1.)discard;gl_FragColor=vec4(vTone*exp2(-6.*dot(q,q)),.2,.1,.8);}';
function pointCloud(smooth) {
  const geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute([0, 0, 0, .1, 0, 0, 0, .1, 0], 3));
  const material = new ShaderMaterial({ vertexShader: POINT, fragmentShader: DISC, transparent: true, blending: AdditiveBlending, depthWrite: false });
  smooth(material);
  return new Points(geometry, material);
}

test('points of every kind keep their shape and dim to the same light, also as triangles', async () => {
  for (const [name, smooth] of Object.entries({ plain() {}, steady: m => steadyPoints(m), even: m => evenPoints(m, { light: 'vTone' }) })) for (const triangles of [false, true]) {
    const cloud = pointCloud(smooth), what = `${name}${triangles ? ' as triangles' : ''}`;
    if (triangles) attachPointTriangles(cloud, { maxDiameterPx: 8 });
    const body = triangles ? cloud.children[0] : cloud, { renderer, recede, prepare } = await setup({ cloud, other: shader() });
    const own = renderer.use(body);
    assert.equal(await prepare(), true, what);
    recede.setFocus('other');
    while (recede.update(.1, renderer));
    const receded = renderer.use(body);
    assert.notEqual(receded, own, what);
    assert.ok(Math.abs(renderer.light(body) - .1) < 1e-12, what);
    // The finished text of both programs, run for places over the disc and beyond its edge.
    const [full, dim] = [own, receded].map(program => run(program.text)), light = renderer.light(body);
    let lit = 0, gone = 0;
    for (let x = -1.5; x <= 1.5; x += .25) for (const y of [-.9, -.2, 0, .45]) {
      const at = { vTone: .75, vSaltAt: [x, y], gl_PointCoord: [x * .5 + .5, y * .5 + .5], vSaltPoint: [2.2, .4, .2], uSaltPresence: light }, a = full(at), b = dim(at);
      assert.equal(!a, !b, `${what}: the same pixels at ${x}, ${y}`);
      if (!a) { gone++; continue; }
      lit++;
      a.gl_FragColor.forEach((value, i) => assert.ok(Math.abs(b.gl_FragColor[i] - value * (i < 3 ? light : 1)) < 1e-12, `${what}: channel ${i} at ${x}, ${y}`));
    }
    assert.ok(lit > 10 && gone > 5, `${what}: ${lit} lit, ${gone} gone`);
    recede.setFocus(null);
    while (recede.update(.1, renderer));
    assert.equal(renderer.use(body), own, what);
  }
});

test('the child that draws the triangles is prepared, not the points on no layer', async () => {
  const cloud = pointCloud(() => {}), layer = attachPointTriangles(cloud, { maxDiameterPx: 8 }), asked = [], pictured = [];
  const { renderer, stage, recede, prepare } = await setup({ cloud, other: shader() });
  const spy = (renderer, object) => { object.traverse(o => { asked.push(o); renderer.use(o); }); return Promise.resolve(); };
  // A scene that lists both, as a walk through all objects does, needs no more programs.
  recede.assign([[cloud, 'cloud'], [layer.mesh, 'cloud'], [stage.scene.children[1], 'other']]);
  renderer.use(layer.mesh);
  assert.equal(await prepare({ compileFn: spy, drawFn: (_, object) => pictured.push(object) }), true);
  assert.deepEqual([asked.includes(cloud), pictured.includes(cloud)], [false, false]);
  assert.deepEqual([asked, pictured].map(list => list.filter(object => object === layer.mesh).length), [1, 1]);
  recede.setFocus('other');
  while (recede.update(.1, renderer));
  assert.match(renderer.use(layer.mesh).text, /uSaltPresence/);
  // Plain points come back in the middle of a focus: what draws now is the cloud itself, and it stays dimmed.
  layer.dispose();
  recede.assign([[cloud, 'cloud'], [stage.scene.children[1], 'other']]);
  recede.update(.1, renderer);
  const { text } = renderer.use(cloud);
  assert.ok(text.includes('uSaltPresence') && !text.includes('vSaltAt'));
  assert.ok(Math.abs(renderer.light(cloud) - .1) < 1e-12);
});

test('a smooth line dims with its cover, and not twice', async () => {
  const geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0], 3));
  const { Line } = await import('three');
  const band = steadyLine(new Line(geometry, new ShaderMaterial({ transparent: true, vertexShader: 'void main(){gl_Position=vec4(position,1.);}', fragmentShader: 'void main(){gl_FragColor=vec4(.6,.4,.2,.5);}' })));
  const { renderer, recede, prepare } = await setup({ band, other: shader() }), own = renderer.use(band);
  await prepare();
  recede.setFocus('other');
  while (recede.update(.1, renderer));
  const light = renderer.light(band), [full, dim] = [own, renderer.use(band)].map(program => run(program.text));
  for (const away of [0, .3, .8, 3]) {
    const at = { vSaltLine: [away, 1], saltLineWidth: 1, saltSettling: 0, uSaltPresence: light }, a = full(at), b = dim(at);
    assert.equal(!a, !b);
    if (a) a.gl_FragColor.forEach((value, i) => assert.ok(Math.abs(b.gl_FragColor[i] - value * (i < 3 ? light : 1)) < 1e-12));
  }
});

test('an object with smooth edges dims once, in its own picture and also without one', async () => {
  const body = new Mesh(new PlaneGeometry(1, 1), shader()), camera = new PerspectiveCamera(40, 4 / 3, .1, 100);
  camera.position.z = 6;
  camera.updateMatrixWorld();
  const { renderer, scene, objects, recede, prepare } = await setup({ body, other: shader() }), context = renderer.getContext(), draws = [];
  const smooth = new SmoothEdges(body, { bounds: new Sphere(new Vector3(), .75) });
  scene.add(smooth.picture);
  smooth.attach(scene);
  let target = null;
  Object.assign(renderer, {
    getContext: () => ({ ...context, getInternalformatParameter: () => [4] }), extensions: { has: () => true }, xr: { isPresenting: false },
    getCurrentViewport: view => view.set(0, 0, 800, 600), getRenderTarget: () => target, setRenderTarget(next) { target = next; },
    getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0, getClearColor: colour => colour, getClearAlpha: () => 1, setClearColor() {},
    render(top, eye) {
      if (top === scene) top.onBeforeRender(renderer, top, eye);
      top.traverseVisible(object => {
        if (object.isMesh) draws.push([object, target, object.material, /uSaltPresence/.test(renderer.use(object).text) ? renderer.light(object) : 1]);
      });
      if (top === scene) top.onAfterRender(renderer, top, eye);
    }
  });
  const paint = body.material, frame = () => { draws.length = 0; renderer.render(scene, camera); return draws.map(([object, to, material, light]) => [object, !!to, material, Math.round(light * 1e6) / 1e6]); };
  const whole = light => [[body, true, paint, light], [body, false, smooth.depth, 1], [objects.other, false, objects.other.material, 1], [smooth.picture, false, smooth.material, 1]];
  assert.deepEqual(frame(), whole(1));
  assert.equal(await prepare(), true);
  recede.setFocus('other');
  while (recede.update(.1, renderer)) frame();
  assert.deepEqual(frame(), whole(.1), 'the picture is laid into the view as it is');
  smooth.enabled = false;
  assert.deepEqual(frame(), [[body, false, paint, .1], [objects.other, false, objects.other.material, 1]], 'without the picture the object dims in the view');
  smooth.enabled = true;
  recede.setFocus(null);
  while (recede.update(.1, renderer)) frame();
  assert.deepEqual(frame(), whole(1));
});
