// Run with node --test tests/lens-variants.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AdditiveBlending, Color, ConstantColorFactor, CustomBlending, PerspectiveCamera, Scene, ShaderMaterial, Vector2, WebGLRenderTarget } from 'three';
import { LensPass } from '../engine/lens.js';
import { LensGlare } from '../engine/glare.js';
import { SoftGlow } from '../engine/soft-glow.js';
import { ShadowToe } from '../engine/shadow-toe.js';
import { ALL_LENS_USES, LENS_USES, LensVariants, USES_GLSL, keepShown, usedLensFeatures } from '../engine/lens-variants.js';
import { VIEW_GLSL, viewSize } from '../engine/view-rect.js';

const U = LENS_USES;
const tick = () => new Promise(resolve => setImmediate(resolve));
// A final material as LensPass makes it, with another shader and other uniforms.
const camera = (from, more = {}) => new ShaderMaterial({ name: 'Camera', vertexShader: from.vertexShader, fragmentShader: from.fragmentShader,
  uniforms: from.uniforms, defines: { ...from.defines }, depthTest: false, depthWrite: false, ...more });

function fixture({ parallel = true, options = {} } = {}) {
  let target = null;
  const jobs = [], drawn = [];
  const renderer = {
    domElement: new EventTarget(), getDrawingBufferSize: size => size.set(256, 144),
    extensions: { has: name => name === 'EXT_color_buffer_float' || parallel && name === 'KHR_parallel_shader_compile' },
    xr: { enabled: false }, toneMapping: 4, outputColorSpace: 'srgb',
    autoClear: true, autoClearDepth: true, autoClearColor: true,
    getRenderTarget: () => target, setRenderTarget(value) { target = value; },
    getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    render(object) {
      const asked = target;
      // As three with another outputBufferType: a canvas pass goes to a target of the renderer.
      if (asked === null) target = this.redirect ?? null;
      object.onBeforeRender?.(this);
      target = asked;
      if (target === null && object.material) drawn.push(object.material);
    },
    compileAsync(mesh) {
      return new Promise((resolve, reject) => jobs.push({ material: mesh.material, resolve, reject }));
    }
  };
  const lens = new LensPass(renderer, { bloom: .2, sharpness: .2, ...options });
  const stage = { renderer, scene: new Scene(), camera: new PerspectiveCamera(65, 16 / 9, .1, 200), dimensions: new Vector2(256, 144), time: 0 };
  const draw = (n = 1) => {
    for (let i = 0; i < n; i++) { stage.time += .016; lens.render(stage); }
    return drawn.at(-1);
  };
  return { renderer, lens, stage, jobs, drawn, draw };
}

test('the bits are distinct and the prelude opens every feature by default', () => {
  const bits = Object.values(U);
  assert.equal(bits.reduce((a, b) => a | b, 0), ALL_LENS_USES);
  assert.equal(bits.reduce((a, b) => a + b, 0), ALL_LENS_USES);
  assert.match(USES_GLSL, new RegExp(`#define SALT_LENS_FEATURES ${ALL_LENS_USES}\\b`));
});

test('every uniform that opens a branch asks for its feature', () => {
  const { lens } = fixture();
  const p = lens.uniforms;
  p.optics.value.set(0, .7, .3, 0); p.glowGain.value = 0;
  assert.equal(usedLensFeatures(p), 0);
  const cases = [
    [() => { p.optics.value.x = -.1; }, U.distortion], [() => { p.optics.value.x = 0; p.enlarged.value = 1; }, U.upscale],
    [() => { p.enlarged.value = 0; p.optics.value.w = .1; }, U.sharpen], [() => { p.optics.value.w = 0; p.glass.value.x = 1; }, U.blur],
    [() => { p.glass.value.x = 0; p.lens.value.y = .1; }, U.blur], [() => { p.lens.value.y = 0; p.lensOcclusionMix.value.y = .4; }, U.occlusion],
    [() => { p.lensOcclusionMix.value.y = 0; p.lensFog.value.x = .01; }, U.fog], [() => { p.lensFog.value.x = 0; p.lensWorld.value = 1; }, U.world],
    [() => { p.lensWorld.value = 0; p.glowGain.value = .1; }, U.glow], [() => { p.glowGain.value = 0; p.lensFilm.value.z = .1; }, U.halation],
    [() => { p.lensFilm.value.z = 0; p.lensFilm.value.y = .1; }, U.grain], [() => { p.lensFilm.value.y = 0; p.lensCurtain.value.x = .1; }, U.curtain],
    [() => { p.lensCurtain.value.x = 0; p.lensCurtain.value.y = .1; }, U.curtain]
  ];
  for (const [change, uses] of cases) { change(); assert.equal(usedLensFeatures(p), uses); }
  lens.dispose();
});

test('every feature is a branch of the shader, and no branch lacks a feature', () => {
  const { lens } = fixture();
  const source = lens.final.fragmentShader;
  for (const [name, bit] of Object.entries(U)) assert.ok(source.includes(`SALT_LENS_USES(${bit})`), name);
  for (const [, bit] of source.matchAll(/USES\((\d+)\)/g)) assert.ok(Object.values(U).includes(+bit), bit);
  lens.dispose();
});

test('trimming is off by default and the full program draws until the small one is ready', async () => {
  const { lens, jobs, draw } = fixture();
  assert.equal(lens.trimFinal, false);
  assert.equal(draw(30), lens.final);
  assert.equal(jobs.length, 0);
  lens.trimFinal = true;
  assert.equal(draw(11), lens.final);
  assert.equal(jobs.length, 0, 'a feature set has to last before it is compiled');
  assert.equal(draw(20), lens.final);
  assert.equal(jobs.length, 1);
  assert.equal(lens.trimmed, false);
  jobs[0].resolve(); await tick();
  const small = draw();
  assert.equal(small, jobs[0].material);
  assert.equal(lens.trimmed, true);
  assert.equal(small.uniforms, lens.final.uniforms);
  assert.equal(small.defines.SALT_LENS_FEATURES, U.sharpen | U.glow);
  assert.equal(lens.final.defines.SALT_LENS_FEATURES, undefined);
  lens.trimFinal = false;
  assert.equal(lens.trimmed, true, 'it tells about the frame on the screen');
  assert.equal(draw(), lens.final);
  assert.equal(lens.trimmed, false);
  assert.throws(() => { lens.trimFinal = 1; }, TypeError);
  lens.dispose();
});

test('a feature that is switched on draws in the same frame, one that goes off keeps the larger program', async () => {
  const { lens, jobs, draw } = fixture();
  lens.trimFinal = true;
  draw(12); jobs[0].resolve(); await tick();
  assert.equal(draw(), jobs[0].material);
  lens.aperture = 3;
  assert.equal(draw(), lens.final);
  draw(12); assert.equal(jobs.length, 2);
  jobs[1].resolve(); await tick();
  assert.equal(draw(), jobs[1].material);
  assert.equal(jobs[1].material.defines.SALT_LENS_FEATURES, U.sharpen | U.glow | U.blur);
  lens.aperture = 0;
  assert.equal(draw(), jobs[0].material, 'the smallest program that holds every needed feature');
  lens.bloom = 0;
  assert.equal(draw(), jobs[0].material);
  draw(12); assert.equal(jobs.length, 3);
  lens.dispose();
});

test('a value that keeps changing its feature set starts no compile', () => {
  const { lens, jobs, draw } = fixture();
  lens.trimFinal = true;
  for (let i = 0; i < 60; i++) { lens.aperture = i % 2; draw(3); }
  assert.equal(jobs.length, 0);
  lens.dispose();
});

test('photos, custom outputs, hooks and browsers without parallel compile keep the full program', async () => {
  const a = fixture({ parallel: false });
  a.lens.trimFinal = true;
  assert.equal(a.draw(40), a.lens.final);
  assert.equal(a.jobs.length, 0);
  a.lens.dispose();

  const b = fixture();
  b.lens.trimFinal = true;
  b.draw(12); b.jobs[0].resolve(); await tick();
  const photo = new WebGLRenderTarget(256, 144);
  b.renderer.setRenderTarget(photo);
  const seen = [];
  const render = b.renderer.render;
  b.renderer.render = function (object) { if (this.getRenderTarget() === photo) seen.push(object.material); return render.call(this, object); };
  b.draw();
  assert.deepEqual(seen, [b.lens.final]);
  b.renderer.setRenderTarget(null);
  assert.equal(b.draw(), b.jobs[0].material);
  b.lens.final.onBeforeCompile = () => {};
  assert.equal(b.draw(), b.lens.final);
  b.lens.dispose();
  photo.dispose();

  const c = fixture({ options: { output: { glsl: 'vec4 saltOutput(vec3 c){return vec4(c,1.);}' } } });
  c.lens.trimFinal = true;
  assert.equal(c.draw(40), c.lens.final);
  assert.equal(c.jobs.length, 0);
  c.lens.dispose();
});

test('a patch, a define or another output transform drops the programs made before it', async () => {
  const { renderer, lens, jobs, draw } = fixture();
  lens.trimFinal = true;
  const ready = async () => { draw(12); jobs.at(-1).resolve(); await tick(); return draw(); };
  const first = await ready();
  assert.notEqual(first, lens.final);
  let gone = 0;
  first.addEventListener('dispose', () => gone++);
  const glare = new LensGlare({ maxLights: 1 }).attach(lens);
  assert.equal(draw(), lens.final);
  assert.equal(gone, 1);
  const second = await ready();
  assert.notEqual(second, lens.final, 'glare is an edit of the engine, so its frames are trimmed as well');
  assert.ok(second.fragmentShader.includes('saltGlareImage'));
  assert.equal(second.vertexShader, lens.final.vertexShader);
  assert.equal(second.uniforms, lens.final.uniforms);
  lens.setSubrect(true);
  assert.equal(draw(), lens.final);
  const third = await ready();
  assert.notEqual(third, lens.final);
  assert.equal(third.defines.SALT_VIEW, 1);
  renderer.toneMapping = 0;
  assert.equal(draw(), lens.final);
  glare.detach();
  assert.equal(draw(), lens.final);
  assert.notEqual(await ready(), lens.final, 'without glare the shader is the first one again');
  lens.dispose();
});

test('the shader edits of the engine are trimmed, an edit of anyone else is not', async () => {
  const glow = new SoftGlow(), { lens, jobs, draw } = fixture();
  lens.trimFinal = true;
  const ready = async () => { const n = jobs.length; draw(12); if (jobs.length === n) return null; jobs.at(-1).resolve(); await tick(); return draw(); };
  glow.attach(lens);
  const toe = new ShadowToe(lens);
  const both = await ready();
  assert.equal(both, jobs.at(-1).material);
  assert.equal(both.fragmentShader, lens.final.fragmentShader);
  const known = lens.final.fragmentShader;
  // The same uniform, used in another way: the conditions of usedLensFeatures() would be wrong.
  lens.final.fragmentShader = known.replaceAll('lensFilm.y', 'artistGrain').replace('void main(){', 'uniform float artistGrain;\nvoid main(){');
  assert.notEqual(lens.final.fragmentShader, known);
  assert.equal(await ready(), null);
  assert.equal(draw(), lens.final);
  // An edit of the engine on top of it does not make it known.
  toe.dispose();
  assert.equal(await ready(), null);
  assert.equal(draw(), lens.final);
  lens.dispose();
});

test('droplets and defines of others keep the full program', () => {
  const wet = fixture({ options: { droplets: { glsl: 'vec4 saltDroplets(vec2 uv){return vec4(0.,0.,1.,0.);}', uniforms: {} } } });
  wet.lens.trimFinal = true;
  assert.equal(wet.draw(40), wet.lens.final);
  assert.equal(wet.jobs.length, 0);
  wet.lens.dispose();
  const { lens, jobs, draw } = fixture();
  lens.trimFinal = true;
  lens.final = camera(lens.final, { defines: { ...lens.final.defines, glowGain: 'artistGlow' } });
  assert.equal(draw(40), lens.final);
  assert.equal(jobs.length, 0);
  lens.dispose();
  // Written into the shared defines in place, before or after trimming is switched on, or with another value.
  for (const [name, value, early] of [['glowGain', 'artistGlow', true], ['glowGain', 'artistGlow', false], ['HDR_ENCODE', '2.0', true]]) {
    const own = fixture();
    if (!early) own.lens.trimFinal = true;
    own.lens.final.defines[name] = value;
    own.lens.trimFinal = true;
    assert.equal(own.draw(40), own.lens.final, name);
    assert.equal(own.jobs.length, 0, name);
    own.lens.dispose();
  }
});

test('a uniform that is not uploaded any more keeps the full program', async () => {
  const { renderer, lens, jobs, draw } = fixture();
  lens.trimFinal = true;
  draw(12); jobs[0].resolve(); await tick();
  assert.equal(draw(), jobs[0].material);
  // The full program has not drawn since. It gets the value with every draw, and the uniform stays as it is.
  const { grade } = lens.uniforms, seen = [], { render } = renderer;
  renderer.render = function (object) { if (object.material === lens.final) seen.push(grade.needsUpdate); return render.apply(this, arguments); };
  grade.needsUpdate = false;
  assert.equal(draw(3), lens.final);
  assert.deepEqual(seen, [true, true, true]);
  assert.equal(grade.needsUpdate, false);
  delete lens.uniforms.grade.needsUpdate;
  assert.equal(draw(), jobs[0].material);
  lens.dispose();
});

test('a uniform frozen after a trimmed frame keeps the value that frame showed', async () => {
  const { renderer, lens, jobs, draw } = fixture();
  const { render } = renderer, { timeExposure, grade } = lens.uniforms, seen = [];
  renderer.render = function (object) {
    if (object.material === lens.final) seen.push([timeExposure.needsUpdate, timeExposure.value, grade.needsUpdate, grade.value.x]);
    return render.apply(this, arguments);
  };
  lens.trimFinal = true; lens.exposure = 1; lens.grade.x = 1.25;
  draw(12); jobs[0].resolve(); await tick();
  assert.equal(draw(2), jobs[0].material);
  // Both controls move on after the freeze, one of them inside its own vector.
  seen.length = 0;
  timeExposure.needsUpdate = grade.needsUpdate = false;
  lens.exposure = 4; lens.grade.x = 2;
  assert.equal(draw(2), lens.final);
  assert.deepEqual(seen, Array(2).fill([true, 1, true, 1.25]));
  assert.deepEqual([timeExposure.needsUpdate, grade.needsUpdate], [false, false]);
  assert.equal(grade.value, lens.grade);
  assert.equal(lens.grade.x, 2);
  assert.ok(timeExposure.value > 1);
  // Set free again, the picture follows the controls.
  delete timeExposure.needsUpdate; delete grade.needsUpdate;
  assert.equal(draw(), jobs[0].material);
  assert.ok(timeExposure.value > 1);
  lens.dispose();
});

test('another final material with the same uniforms starts with the frozen value of the last trimmed frame', async () => {
  const { renderer, lens, jobs, draw } = fixture();
  const { render } = renderer, { timeExposure } = lens.uniforms, seen = [];
  renderer.render = function (object) {
    if (object.material === lens.final) seen.push([timeExposure.needsUpdate, timeExposure.value]);
    return render.apply(this, arguments);
  };
  lens.trimFinal = true; lens.exposure = .5;
  draw(12); jobs[0].resolve(); await tick();
  lens.exposure = 2;
  assert.equal(draw(2), jobs[0].material);
  timeExposure.needsUpdate = false;
  lens.exposure = 3;
  lens.final = camera(lens.final, { uniforms: { ...lens.final.uniforms } });
  seen.length = 0;
  assert.equal(draw(2), lens.final);
  assert.deepEqual(seen.map(([sent]) => sent), [true, true]);
  assert.ok(seen.every(([, value]) => Math.abs(value - 2) < 1e-9));
  lens.dispose();
});

test('a final material set after a full frame starts with the frozen value of that frame', async () => {
  const { renderer, lens, jobs, draw } = fixture();
  const { render } = renderer, { timeExposure } = lens.uniforms, seen = [];
  renderer.render = function (object) {
    if (object.material === lens.final) seen.push([timeExposure.needsUpdate, timeExposure.value]);
    return render.apply(this, arguments);
  };
  lens.trimFinal = true; lens.exposure = .5;
  draw(12); jobs[0].resolve(); await tick();
  lens.exposure = 2;
  assert.equal(draw(2), jobs[0].material);
  // A new feature brings the full program back, with a new exposure.
  lens.aperture = 3; lens.exposure = 3;
  assert.equal(draw(1), lens.final);
  timeExposure.needsUpdate = false;
  lens.exposure = 5;
  assert.equal(draw(1), lens.final);
  lens.final = camera(lens.final, { uniforms: { ...lens.final.uniforms } });
  seen.length = 0;
  assert.equal(draw(1), lens.final);
  assert.equal(seen[0][0], true);
  assert.ok(Math.abs(seen[0][1] - 3) < 1e-9, String(seen[0][1]));
  lens.dispose();
});

test('a photo off the screen starts with the frozen value of the last trimmed frame', async () => {
  const { renderer, lens, jobs, draw } = fixture();
  const { render } = renderer, { timeExposure } = lens.uniforms, seen = [], photo = new WebGLRenderTarget(256, 144);
  renderer.render = function (object) {
    if (object.material === lens.final) seen.push([timeExposure.needsUpdate, timeExposure.value]);
    return render.apply(this, arguments);
  };
  lens.trimFinal = true; lens.exposure = 1;
  draw(12); jobs[0].resolve(); await tick();
  lens.exposure = 2;
  assert.equal(draw(2), jobs[0].material);
  timeExposure.needsUpdate = false;
  lens.exposure = 4;
  // A material that no frame has drawn yet, as after a new droplet setting: its program knows no value.
  lens.final = camera(lens.final, { uniforms: { ...lens.final.uniforms } });
  seen.length = 0;
  renderer.setRenderTarget(photo); draw(2);
  renderer.setRenderTarget(null); draw(1);
  // One material has a program for the canvas and others for targets, so every full draw brings the value along.
  assert.deepEqual(seen.map(([sent]) => sent), [true, true, true]);
  assert.ok(seen.every(([, value]) => Math.abs(value - 2) < 1e-9), String(seen));
  assert.equal(timeExposure.needsUpdate, false);
  photo.dispose(); lens.dispose();
});

test('kept uniform values are copies that are used again', () => {
  const vector = new Vector2(1, 2), list = [new Vector2(3, 4), new Vector2(5, 6)], numbers = new Float32Array([7, 8]), texture = new WebGLRenderTarget(1, 1).texture;
  const uniforms = { vector: { value: vector }, list: { value: list }, numbers: { value: numbers }, texture: { value: texture }, number: { value: 9 }, none: { value: null } };
  const shown = new WeakMap(), read = () => Object.fromEntries(Object.entries(uniforms).map(([name, uniform]) => [name, shown.get(uniform)]));
  keepShown(shown, { ...uniforms, missing: undefined });
  let kept = read();
  const first = { ...kept }, second = kept.list[1];
  vector.x = list[1].x = numbers[0] = 0; uniforms.number.value = 1;
  assert.deepEqual([kept.vector.x, kept.list[1].x, kept.numbers[0], kept.number, kept.none], [1, 5, 7, 9, null]);
  assert.equal(kept.texture, texture);
  keepShown(shown, uniforms); kept = read();
  assert.deepEqual([kept.vector.x, kept.list[1].x, kept.numbers[0], kept.number], [0, 0, 0, 1]);
  assert.ok(kept.vector === first.vector && kept.list === first.list && kept.list[1] === second && kept.numbers === first.numbers);
});

test('a renderer that draws the canvas into a target of its own keeps the full program', async () => {
  const { renderer, lens, jobs, draw } = fixture();
  renderer.redirect = new WebGLRenderTarget(256, 144);
  lens.trimFinal = true;
  assert.equal(draw(40), lens.final);
  assert.equal(jobs.length, 0);
  renderer.redirect = null;
  draw(13); jobs[0].resolve(); await tick();
  assert.equal(draw(), jobs[0].material);
  lens.dispose();
});

test('a lost context ends a pending compile and starts none', async () => {
  const { renderer, lens, jobs, draw } = fixture();
  let lost = false, gone = 0;
  renderer.getContext = () => ({ isContextLost: () => lost });
  lens.trimFinal = true;
  draw(12);
  assert.equal(jobs.length, 1);
  jobs[0].material.addEventListener('dispose', () => gone++);
  lost = true;
  renderer.domElement.dispatchEvent(new Event('webglcontextlost'));
  assert.equal(gone, 1, 'three stops asking for the link of a disposed material');
  draw(40);
  assert.equal(jobs.length, 1);
  lost = false;
  renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
  draw(12);
  assert.equal(jobs.length, 2);
  lens.dispose();
});

test('a program that is dropped while it links goes at once, so that nothing waits for it', async () => {
  const { lens, jobs, draw } = fixture();
  lens.trimFinal = true;
  draw(12);
  let gone = 0;
  jobs[0].material.addEventListener('dispose', () => gone++);
  lens.trimFinal = false;
  assert.equal(gone, 1);
  jobs[0].resolve(); await tick();
  assert.equal(gone, 1);
  assert.equal(draw(), lens.final);
  // A late answer for a dropped program says nothing about the one compiled after it.
  lens.trimFinal = true;
  draw(12); assert.equal(jobs.length, 2);
  lens.final.needsUpdate = true;
  draw(12); assert.equal(jobs.length, 3);
  jobs[1].resolve(); await tick();
  assert.equal(draw(), lens.final);
  jobs[2].resolve(); await tick();
  assert.equal(draw(), jobs[2].material);
  lens.dispose();
});

test('a program that finished without linking never draws', async () => {
  for (const [status, uses] of [[false, false], [null, false], [true, true]]) {
    const { renderer, lens, jobs, draw } = fixture();
    const gl = { LINK_STATUS: 35714, getProgramParameter: (program, name) => name === 35714 && program === 'linked' ? status : undefined };
    renderer.getContext = () => gl;
    renderer.properties = { get: () => ({ currentProgram: { program: 'linked' } }) };
    lens.trimFinal = true;
    draw(12); jobs[0].resolve(); await tick();
    assert.equal(draw() === jobs[0].material, uses);
    assert.equal(lens.trimmed, uses);
    draw(40);
    assert.equal(jobs.length, 1, 'it is not tried again');
    lens.dispose();
  }
});

test('a material that takes the place of the final one is trimmed only if it equals one of LensPass', async () => {
  const { lens, jobs, draw } = fixture(), first = lens.final;
  lens.trimFinal = true;
  const stays = (material, what) => {
    lens.final = material;
    const before = jobs.length;
    assert.equal(draw(30), material, what);
    assert.equal(jobs.length, before, what);
    material.dispose();
  };
  stays(new ShaderMaterial({ fragmentShader: 'void main(){gl_FragColor=vec4(1.);}' }), 'another shader');
  stays(camera(first, { uniforms: {} }), 'no uniforms');
  stays(camera(first, { vertexShader: first.vertexShader.replace('}', ' }') }), 'another vertex shader can shift the taps');
  stays(camera(first, { blending: CustomBlending, blendSrc: ConstantColorFactor, blendColor: new Color(.2, .4, .6) }), 'blending');
  stays(camera(first, { stencilWrite: true, stencilRef: 3 }), 'stencil');
  stays(camera(first, { polygonOffset: true, polygonOffsetFactor: 2 }), 'polygon offset');
  stays(camera(first, { uniforms: { ...first.uniforms, lensFilm: { value: new Float32Array([0, 1, 0, 0]) } } }), 'a vector given as an array');
  class Grainy extends ShaderMaterial { onBeforeRender() { this.uniforms.lensFilm.value.y = 1; } }
  stays(new Grainy({ vertexShader: first.vertexShader, fragmentShader: first.fragmentShader, uniforms: first.uniforms, depthTest: false, depthWrite: false }), 'a class with calls of its own');
  const hooked = camera(first); hooked.onBeforeRender = () => {}; stays(hooked, 'a call of its own');
  const hidden = camera(first); Object.defineProperty(hidden, 'onBeforeRender', { value() {} }); stays(hidden, 'a call that is not enumerable');
  const wrapped = camera(first); wrapped.extensions.clipCullDistance = true; stays(wrapped, 'an extension');

  // An equal one is trimmed. A state that changes later brings the full program back in the same frame.
  lens.final = camera(first);
  draw(12); jobs[0].resolve(); await tick();
  const small = draw();
  assert.equal(small, jobs[0].material);
  assert.equal(small.uniforms, first.uniforms);
  for (const [name, value] of [['blendColor', new Color(1, 0, 0)], ['stencilRef', 1], ['polygonOffsetUnits', 4], ['colorWrite', false]]) {
    const old = lens.final[name];
    lens.final[name] = value;
    assert.equal(draw(), lens.final, name);
    assert.equal(lens.trimmed, false);
    lens.final[name] = old;
    assert.equal(draw(), small, name);
  }
  lens.dispose(); first.dispose();
});

test('a trimmed program keeps inherited defines and the compile mesh keeps no material', async () => {
  const { lens, jobs, draw } = fixture(), material = camera(lens.final);
  material.defines = Object.create({ SALT_VIEW: 1 });
  lens.trimFinal = true;
  lens.final = material;
  draw(12);
  assert.equal(jobs[0].material.defines.SALT_VIEW, 1);
  assert.ok(Object.hasOwn(jobs[0].material.defines, 'SALT_VIEW'));
  assert.equal(lens._variants._mesh.material, lens._variants.like, 'no program or picture of a dropped material is held');
  lens.dispose();
});

test('two final materials that take turns keep their programs', async () => {
  const { lens, jobs, draw } = fixture(), plain = camera(lens.final), first = lens.final;
  new LensGlare({ maxLights: 1 }).attach(lens);
  lens.trimFinal = true;
  const small = [];
  for (const material of [first, plain]) {
    lens.final = material; draw(12); jobs.at(-1).resolve(); await tick(); small.push(draw());
  }
  assert.equal(new Set([...small, first, plain]).size, 4);
  lens.final = first; assert.equal(draw(), small[0]);
  lens.final = plain; assert.equal(draw(), small[1]);
  assert.equal(jobs.length, 2);
  lens.final = first;
  lens.dispose(); plain.dispose();
});

test('final materials that share their defines both follow a change made through one of them', async () => {
  const { lens, jobs, draw } = fixture(), first = lens.final, other = camera(first);
  other.defines = first.defines;
  lens.trimFinal = true;
  const small = [];
  for (const material of [first, other]) {
    lens.final = material; draw(12); jobs.at(-1).resolve(); await tick(); small.push(draw());
  }
  assert.ok(small[0] !== first && small[1] !== other);
  // The change raises the version of the attached material alone.
  const { version } = first;
  lens.setSubrect(true);
  assert.equal(first.version, version);
  assert.equal('SALT_VIEW' in first.defines, true);
  lens.final = first;
  assert.equal(draw(), first, 'the program without the change is gone');
  draw(12); jobs.at(-1).resolve(); await tick();
  assert.equal(draw().defines.SALT_VIEW, first.defines.SALT_VIEW);
  lens.dispose(); other.dispose();
});

test('defines that are taken away or have no value end the programs made before', async () => {
  for (const none of [null, undefined]) {
    const { lens, jobs, draw } = fixture();
    lens.trimFinal = true;
    draw(30);
    jobs[0].resolve(); await tick();
    const small = draw();
    assert.notEqual(small, lens.final);
    lens.final.defines = none;
    assert.equal(draw(), lens.final, String(none));
    draw(30);
    jobs[1].resolve(); await tick();
    assert.deepEqual(draw().defines, { SALT_LENS_FEATURES: small.defines.SALT_LENS_FEATURES });
    lens.dispose();
  }
  // three writes a define without a value into the program as well, so it counts like any other.
  const { lens, jobs, draw } = fixture(), first = lens.final, other = camera(first);
  other.defines = first.defines;
  lens.trimFinal = true;
  draw(30);
  jobs[0].resolve(); await tick();
  assert.notEqual(draw(), first);
  other.defines.ARTIST_LOOK = undefined;
  assert.equal(draw(40), first);
  assert.equal(jobs.length, 1);
  lens.dispose();
});

test('replacing the final material again and again keeps only the programs of the last two', async () => {
  const { lens, jobs, draw } = fixture();
  lens.trimFinal = true;
  let made = 0, gone = 0;
  for (let i = 0; i < 5; i++) {
    lens.final = camera(lens.final);
    draw(12); jobs.at(-1).resolve(); await tick();
    assert.equal(draw(), jobs.at(-1).material);
    made++; jobs.at(-1).material.addEventListener('dispose', () => gone++);
  }
  assert.equal(gone, made - 2);
  lens.dispose();
  assert.equal(gone, made);
});

test('an output that is set later ends trimming', async () => {
  const { lens, jobs, draw } = fixture();
  lens.trimFinal = true;
  draw(12); jobs[0].resolve(); await tick(); draw();
  assert.equal(lens.trimmed, true);
  let gone = 0;
  jobs[0].material.addEventListener('dispose', () => gone++);
  lens.setOutput({ glsl: 'vec4 saltOutput(vec3 c){return vec4(c,1.);}' });
  assert.equal(gone, 1);
  assert.equal(draw(), lens.final);
  assert.equal(lens.trimmed, false);
  // Set later or given to the constructor, the output ends up in the same shader.
  const built = fixture({ options: { output: { glsl: 'vec4 saltOutput(vec3 c){return vec4(c,1.);}' } } });
  assert.equal(lens.final.fragmentShader, built.lens.final.fragmentShader);
  built.lens.dispose(); lens.dispose();
});

test('a failed compile leaves the full program and is not repeated', async () => {
  const { lens, jobs, draw } = fixture();
  lens.trimFinal = true;
  draw(12); jobs[0].reject(Error('lost')); await tick();
  assert.equal(draw(60), lens.final);
  assert.equal(jobs.length, 1);
  lens.dispose();
});

test('the number of kept programs is limited and the oldest goes first', async () => {
  const { lens, renderer } = fixture();
  const made = [];
  renderer.compileAsync = mesh => { made.push(mesh.material); return Promise.resolve(); };
  const variants = new LensVariants(camera(lens.final), { settle: 1, limit: 2 }), p = lens.uniforms, released = [];
  p.optics.value.w = 0; p.glowGain.value = 0;
  for (const set of [() => { p.optics.value.w = .1; }, () => { p.optics.value.w = 0; p.glowGain.value = 1; }, () => { p.glowGain.value = 0; p.lensWorld.value = 1; }]) {
    set(); variants.pick(renderer, lens.final); await tick();
    made.at(-1).addEventListener('dispose', event => released.push(event.target));
    assert.equal(variants.pick(renderer, lens.final), made.at(-1));
  }
  assert.deepEqual(released, [made[0]]);

  // The program that draws the frame is never the one that makes room.
  const one = new LensVariants(camera(lens.final), { settle: 1, limit: 1 }), pick = () => one.pick(renderer, lens.final);
  p.lensWorld.value = 0; p.optics.value.w = .1; p.glowGain.value = 1;
  pick(); await tick();
  const both = made.at(-1), count = made.length;
  assert.equal(pick(), both);
  p.glowGain.value = 0;
  for (let i = 0; i < 5; i++) assert.equal(pick(), both);
  assert.equal(made.length, count);
  p.lensWorld.value = 1;
  assert.equal(pick(), lens.final); await tick();
  assert.equal(pick(), made.at(-1));
  assert.equal(made.length, count + 1);
  one.dispose(); variants.dispose(); lens.dispose();
});

test('every macro of the prelude carries the prefix of the engine, so shaders of others may use short names', () => {
  const names = [...USES_GLSL.matchAll(/#define (\w+)/g)].map(match => match[1]);
  assert.equal(names.length, 2);
  for (const name of names) assert.match(name, /^SALT_LENS_/);
});

test('a texture can have another size than the main target, so every read asks for it', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const file of ['atmosphere', 'cloud-layer', 'mist', 'lens', 'glare']) {
    const source = await readFile(new URL(`../engine/${file}.js`, import.meta.url), 'utf8');
    assert.match(source, /sceneZ,SV_CLAMP\(sceneZ,/, file);
    for (const [, sampler, asked] of source.matchAll(/(\w+),SV_CLAMP\((\w+),/g)) assert.equal(sampler, asked, file);
  }
});

test('the size of a corner without integer division equals the size on the CPU', () => {
  assert.doesNotMatch(VIEW_GLSL, /\)\/\(2\*/);
  const f = Math.fround;
  // The shader function of view-rect.js in 32-bit floats and integers.
  const shader = (T, A, F) => {
    const x = f(A / F), z = f(A), full = Math.trunc(f(f(z / x) + .5));
    const n = Math.trunc(f(f(f(T) * x) + .5));
    const rest = 2 * T * Math.trunc(f(z + .5)) + full - 2 * full * n;
    assert.ok(Math.abs(rest) < 2 ** 31);
    return Math.max(1, n + (rest >= 2 * full) - (rest < 0));
  };
  let seed = 7;
  const random = n => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0) % n;
  let checked = 0;
  for (let i = 0; i < 60000; i++) {
    const F = 1 + random(i % 2 ? 4096 : 16384), A = 1 + random(F);
    for (const T of new Set([F, Math.ceil(F / 2), Math.max(1, Math.round(F / 3)), Math.max(1, Math.round(F / 5))])) {
      const exact = Math.max(1, Math.floor((2 * T * A + F) / (2 * F)));
      assert.equal(shader(T, A, F), exact, `${T} ${A} ${F}`);
      assert.equal(viewSize(T, A / F), Math.min(T, exact));
      checked++;
    }
  }
  assert.ok(checked > 200000);
});
