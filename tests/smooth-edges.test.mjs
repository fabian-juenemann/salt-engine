import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import {
  Color, FloatType, Fog, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, PerspectiveCamera, PlaneGeometry,
  Scene, ShaderMaterial, Sphere, UnsignedByteType, Vector3, Vector4
} from 'three';
import { beginCapture, endCapture } from '../engine/capture-scope.js';
import { SmoothEdges, sphereBounds } from '../engine/smooth-edges.js';

// A renderer that only writes down what it is asked to draw. `counts` are the samples that the device offers for a
// number format, null for a format that it cannot draw into.
function recorder(width = 800, height = 600, { extensions = ['EXT_color_buffer_float'], counts = {}, lost = {} } = {}) {
  const draws = [], asked = [], offer = { RGBA8: [8, 4, 2], RGBA16F: [8, 4, 2], ...counts };
  const gl = {
    RENDERBUFFER: 'RENDERBUFFER', SAMPLES: 'SAMPLES', RGBA8: 'RGBA8', RGBA16F: 'RGBA16F',
    isContextLost: () => lost.now === true,
    getInternalformatParameter(target, format, name) {
      asked.push([target, format, name].join(' '));
      return lost.now || !offer[format] ? null : Int32Array.from(offer[format]);
    }
  };
  let target = null, clear = new Color('#123456'), alpha = .5;
  return {
    draws, asked, offer, autoClear: false, autoClearColor: true, autoClearDepth: true, autoClearStencil: true, xr: { isPresenting: false },
    getContext: () => gl, extensions: { has: name => extensions.includes(name) },
    getCurrentViewport: v => v.set(0, 0, width, height),
    getRenderTarget: () => target, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    setRenderTarget(t) { target = t; },
    getClearColor: c => c.copy(clear), getClearAlpha: () => alpha,
    setClearColor(c, a) { clear = new Color(c); alpha = a; },
    state: () => ({ target, clear: clear.getHex(), alpha }),
    render(root, camera) {
      if (root.isScene) root.onBeforeRender(this, root, camera, target);
      const seen = [];
      root.traverseVisible(o => { if (o.isMesh) seen.push([o.name, o.material.name]); });
      draws.push({ root, camera, target, autoClear: this.autoClear, clears: [this.autoClearColor, this.autoClearDepth], seen });
      this.during?.(root);
      if (root.isScene) root.onAfterRender(this, root, camera);
    }
  };
}
function stand() {
  const scene = new Scene(), root = new Group(), material = new MeshBasicMaterial({ name: 'paint' }), mesh = new Mesh(new PlaneGeometry(1, 1), material);
  mesh.name = 'part'; root.add(mesh); root.position.set(.4, -.3, 0); scene.add(root);
  const camera = new PerspectiveCamera(40, 800 / 600, .1, 100);
  camera.position.z = 6; camera.updateMatrixWorld();
  const smooth = new SmoothEdges(root, { bounds: new Sphere(new Vector3(), .75), order: 3 });
  scene.add(smooth.picture); scene.updateMatrixWorld();
  return { scene, root, mesh, material, camera, smooth };
}

test('The bounds of a sphere hold its whole outline and little more', () => {
  const p = new Vector3();
  const camera = new PerspectiveCamera(55, 1.6, .1, 100);
  camera.setViewOffset(1600, 1000, 90, -40, 1600, 1000);
  for (const [x, y, z, r] of [[0, 0, -5, 1], [2, -1, -4, .7], [-1.5, 1, -2, .9], [.2, .1, -1.2, .8]]) {
    const centre = new Vector3(x, y, z), out = sphereBounds(centre, r, camera.projectionMatrix.elements), reach = [9, 9, -9, -9];
    for (let i = 0; i < 20000; i++) { // A spiral over the sphere
      const h = 1 - 2 * (i + .5) / 20000, w = i * 2.399963, s = Math.sqrt(1 - h * h);
      p.set(s * Math.cos(w), h, s * Math.sin(w)).multiplyScalar(r).add(centre);
      if (p.z > -.1) continue;
      p.applyMatrix4(camera.projectionMatrix);
      reach[0] = Math.min(reach[0], p.x); reach[1] = Math.min(reach[1], p.y); reach[2] = Math.max(reach[2], p.x); reach[3] = Math.max(reach[3], p.y);
    }
    for (let k = 0; k < 4; k++) assert.ok(Math.abs(out[k] - Math.min(1, Math.max(-1, reach[k]))) < .02, `${[x, y, z, r]} side ${k}: ${out[k]} and ${reach[k]}`);
  }
  assert.equal(sphereBounds(new Vector3(0, 0, 3), 1, camera.projectionMatrix.elements, .1), null, 'behind');
  assert.equal(sphereBounds(new Vector3(40, 0, -5), 1, camera.projectionMatrix.elements, .1), null, 'beside');
  assert.deepEqual(sphereBounds(new Vector3(.1, 0, 0), 1, camera.projectionMatrix.elements, .1), [-1, -1, 1, 1], 'around the camera');
  const flat = new OrthographicCamera(-4, 4, 3, -3, .1, 10);
  const box = sphereBounds(new Vector3(1, 0, -5), 1, flat.projectionMatrix.elements, .1);
  [0, -1 / 3, .5, 1 / 3].forEach((x, i) => assert.ok(Math.abs(box[i] - x) < 1e-6));
  for (const eye of [camera, flat]) {
    const p = eye.projectionMatrix.elements;
    assert.equal(sphereBounds(new Vector3(0, 0, 3), 1, p, .1), null, 'behind');
    assert.ok(sphereBounds(new Vector3(0, 0, .5), 1, p, .1), 'reaches in from behind');
    for (const radius of [-1, 0, NaN]) assert.equal(sphereBounds(new Vector3(0, 0, -5), radius, p, .1), null, `radius ${radius}`);
  }
});

test('The objects are drawn into their own target, and the view gets their depth and the picture', () => {
  const { scene, root, mesh, material, camera, smooth } = stand(), renderer = recorder(), start = renderer.state();
  const end = smooth.attach(scene);
  renderer.render(scene, camera);
  const [own, view] = renderer.draws;
  assert.equal(renderer.draws.length, 2);
  assert.equal(own.root, root); assert.equal(own.target, smooth.target); assert.equal(own.autoClear, true);
  assert.deepEqual(own.seen, [['part', 'paint']]);
  assert.deepEqual(view.seen, [['part', 'Salt smooth edges depth'], ['Smooth edges', 'Salt smooth edges']]);
  assert.equal(smooth.target.samples, 4);
  assert.equal(mesh.material, material, 'the material is back after the draw');
  assert.deepEqual(renderer.state(), start); assert.equal(renderer.autoClear, false);

  // A place on the object falls on the same pixel in both.
  const { uRect, uCorner } = smooth.uniforms, part = smooth.target.viewport, whole = new Vector4(0, 0, 800, 600);
  const pixel = (cam, box, p) => { const q = p.clone().applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix); return [(q.x * .5 + .5) * box.z, (q.y * .5 + .5) * box.w, q.z]; };
  for (const p of [new Vector3(.4, -.3, 0), new Vector3(.9, .2, 0), new Vector3(-.1, -.8, .2)]) {
    const a = pixel(own.camera, part, p), b = pixel(camera, whole, p);
    assert.ok(Math.hypot(a[0] + uCorner.value.x - b[0], a[1] + uCorner.value.y - b[1]) < 1e-3, `${a} ${b}`);
    assert.ok(Math.abs(a[2] - b[2]) < 1e-9, 'depth');
    assert.ok(smooth.uniforms.uDepth.value < b[2], 'the picture lies in front of its objects');
  }
  assert.ok(Math.abs((uRect.value.z - uRect.value.x) / 2 * 800 - part.z) < 1e-3);
  assert.ok(part.z * part.w < .2 * 800 * 600, 'only the part that the objects cover');

  end();
  renderer.draws.length = 0; renderer.render(scene, camera);
  assert.deepEqual(renderer.draws.map(d => d.seen), [[['part', 'paint']]], 'without it everything is drawn as usual');
  smooth.dispose();
});

test('Hidden objects, objects outside of the view and a switched off helper cost no draw', () => {
  const { scene, root, camera, smooth } = stand(), renderer = recorder();
  const calls = []; scene.onBeforeRender = () => calls.push('before'); scene.onAfterRender = () => calls.push('after');
  const end = smooth.attach(scene);
  root.visible = false; renderer.render(scene, camera);
  root.visible = true; smooth.enabled = false; renderer.render(scene, camera);
  smooth.enabled = true; camera.position.x = 50; camera.updateMatrixWorld(); renderer.render(scene, camera);
  assert.equal(renderer.draws.length, 3); assert.equal(smooth.target, null); assert.equal(smooth.picture.visible, false);
  assert.equal(calls.length, 6, 'callbacks that were there before still run');
  end(); renderer.render(scene, camera);
  assert.equal(calls.length, 8);
  assert.throws(() => new SmoothEdges(root), /bounds/);
  smooth.dispose(); assert.equal(smooth.picture.parent, null);
});

test('The target grows with the object and shrinks only after a rest', () => {
  const { scene, camera, smooth } = stand(), renderer = recorder();
  smooth.attach(scene); renderer.render(scene, camera);
  const small = [smooth.target.width, smooth.target.height];
  camera.position.z = 1.4; camera.updateMatrixWorld(); renderer.render(scene, camera);
  assert.ok(smooth.target.width > small[0] && smooth.target.width <= 800 && smooth.target.height <= 600);
  const large = smooth.target.width;
  camera.position.z = 6; camera.updateMatrixWorld();
  for (let i = 0; i < 80; i++) renderer.render(scene, camera);
  assert.equal(smooth.target.width, large);
  for (let i = 0; i < 20; i++) renderer.render(scene, camera);
  assert.deepEqual([smooth.target.width, smooth.target.height], small);
  smooth.dispose();
});

const plain = [['part', 'paint']];
const laid = [['part', 'Salt smooth edges depth'], ['Smooth edges', 'Salt smooth edges']];

test('An approach makes the target anew only a few times, and only its colour is merged', () => {
  const { scene, camera, smooth } = stand(), renderer = recorder(1920, 1080);
  camera.aspect = 1920 / 1080; camera.updateProjectionMatrix();
  smooth.attach(scene);
  let made = 0, most = 0;
  for (let part = 20; part < 1000; part *= 1.02) { // Height of the bounds in pixels
    camera.position.z = .75 * 1080 / (part * Math.tan(Math.PI / 9)); camera.updateMatrixWorld();
    renderer.render(scene, camera);
    if (!made) { made = 1; smooth.target.addEventListener('dispose', () => made++); }
    const { width, height, viewport } = smooth.target;
    assert.ok(width >= viewport.z && height >= viewport.w && width <= 1920 && height <= 1080, `${width} x ${height} for ${viewport.z} x ${viewport.w}`);
    if (viewport.w > 200) most = Math.max(most, width * height / (viewport.z * viewport.w));
  }
  assert.ok(made <= 6, `made ${made} times`);
  assert.ok(most < 3.2, `${most.toFixed(2)} times the pixels in use`);
  // Nothing reads the depth of the target. Merging its samples as well would cost time for every pixel.
  assert.equal(smooth.target.resolveDepthBuffer, false);
  smooth.dispose();
});

test('A device without a multisampled target of this format draws the objects the ordinary way', () => {
  const look = (options, device) => {
    const { scene, root, camera } = stand(), renderer = recorder(800, 600, device);
    const smooth = new SmoothEdges(root, { bounds: new Sphere(new Vector3(), .75), ...options });
    scene.clear(); scene.add(root, smooth.picture); smooth.attach(scene);
    renderer.render(scene, camera); renderer.render(scene, camera);
    const result = { seen: renderer.draws.at(-1).seen, draws: renderer.draws.length, samples: smooth.target?.samples, asked: renderer.asked };
    smooth.dispose();
    return result;
  };
  for (const device of [{ counts: { RGBA16F: null } }, { counts: { RGBA16F: [] } }, { counts: { RGBA16F: [1] } }, { extensions: [] }]) {
    const { seen, draws, samples } = look({}, device);
    assert.deepEqual([seen, draws, samples], [plain, 2, undefined], JSON.stringify(device));
  }
  // WebGL 2 accepts RGBA16F with either extension. Several samples for it are optional with both.
  const half = look({}, { extensions: ['EXT_color_buffer_half_float'] });
  assert.deepEqual([half.seen, half.samples], [laid, 4]);
  assert.deepEqual(half.asked, ['RENDERBUFFER RGBA16F SAMPLES'], 'the device is asked once');
  assert.equal(look({}, { counts: { RGBA16F: [2] } }).samples, 2, 'never more than the device allows');
  assert.equal(look({ samples: 16 }, {}).samples, 8);
  assert.equal(look({ type: UnsignedByteType }, { extensions: [], counts: { RGBA16F: null } }).samples, 4);
  assert.throws(() => look({ type: FloatType }), /HalfFloatType/);
  for (const samples of [NaN, -1, 2.5, '4', null]) assert.throws(() => look({ samples }), /whole number of samples/, String(samples));
  for (const samples of [0, 1]) assert.deepEqual(look({ samples }).seen, plain);
  // A lost context knows nothing. The question comes again.
  const { scene, camera, smooth } = stand(), lost = { now: true }, renderer = recorder(800, 600, { lost });
  smooth.attach(scene); renderer.render(scene, camera); assert.equal(smooth.target, null);
  lost.now = false; renderer.render(scene, camera); assert.equal(smooth.target.samples, 4);
  // After a loss the picture can come back on a device that offers less.
  for (const [counts, left] of [[[2], 2], [null, undefined], [[4, 2], 4]]) {
    renderer.offer.RGBA16F = counts; renderer.extensions = { ...renderer.extensions }; renderer.draws.length = 0;
    renderer.render(scene, camera);
    assert.deepEqual([smooth.target?.samples, renderer.draws.at(-1).seen], [left, left ? laid : plain]);
  }
  smooth.dispose();
});

test('The target is cleared whatever the renderer clears for the view', () => {
  const { scene, camera, smooth } = stand(), renderer = recorder();
  smooth.attach(scene);
  renderer.autoClearColor = renderer.autoClearDepth = false;
  renderer.render(scene, camera);
  assert.deepEqual(renderer.draws.map(d => d.clears), [[true, true], [false, false]]);
  assert.deepEqual([renderer.autoClear, renderer.autoClearColor, renderer.autoClearDepth], [false, false, false]);
  smooth.dispose();
});

test('A helper that ends first stays silent inside the callbacks of a later one', () => {
  const { scene, root, camera, smooth } = stand(), renderer = recorder(), other = new Group();
  const mesh = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ name: 'wood' }));
  mesh.name = 'other'; other.add(mesh); scene.add(other);
  const second = new SmoothEdges(other, { bounds: new Sphere(new Vector3(), .75) });
  scene.add(second.picture);
  smooth.attach(scene); second.attach(scene);
  renderer.render(scene, camera);
  assert.deepEqual(renderer.draws.map(d => d.root), [root, other, scene]);
  smooth.dispose(); renderer.draws.length = 0;
  renderer.render(scene, camera);
  assert.deepEqual(renderer.draws.map(d => d.root), [other, scene]);
  assert.equal(smooth.target, null, 'no target after the end');
  assert.equal(smooth.before(renderer, camera), false); assert.equal(smooth.target, null);
  second.dispose(); renderer.draws.length = 0; renderer.render(scene, camera);
  assert.deepEqual(renderer.draws.map(d => d.seen), [[['part', 'paint'], ['other', 'wood']]]);
});

test('The function that ends a helper works once and leaves a later scene alone', () => {
  const { scene, root, camera, smooth } = stand(), renderer = recorder(), other = new Scene();
  assert.equal(smooth.detach, null, 'before the first scene');
  const end = smooth.attach(scene);
  other.add(root, smooth.picture); smooth.attach(other); end();
  renderer.render(other, camera);
  assert.deepEqual(renderer.draws.map(d => d.seen), [plain, laid]);
  smooth.detach(); assert.equal(smooth.detach, null); renderer.draws.length = 0;
  renderer.render(other, camera);
  assert.deepEqual(renderer.draws.map(d => d.seen), [plain], 'the later scene can still be ended');
  smooth.dispose();
});

test('A scene with callbacks of a later helper does not hold an ended one', async () => {
  setFlagsFromString('--expose-gc');
  const collect = runInNewContext('gc'), scene = new Scene(), camera = new PerspectiveCamera(), renderer = recorder();
  const begin = () => {
    const root = new Group().add(new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial()));
    const smooth = new SmoothEdges(root, { bounds: new Sphere(new Vector3(), 1) });
    scene.add(root, smooth.picture); smooth.attach(scene);
    return { smooth, root };
  };
  let first = begin(); const second = begin(), gone = [new WeakRef(first.smooth), new WeakRef(first.root)];
  renderer.render(scene, camera); renderer.draws.length = 0;
  first.smooth.dispose(); first.root.removeFromParent(); first = null;
  for (let i = 0; i < 5; i++) { await new Promise(setImmediate); collect(); }
  assert.deepEqual(gone.map(x => x.deref() === undefined), [true, true]);
  second.smooth.dispose();
});

test('A call without attach() uses the places of this frame', () => {
  const { scene, root, camera, smooth } = stand(), renderer = recorder(), parent = new Group(), rig = new Group(), at = new Vector3();
  scene.add(parent); parent.add(root); rig.add(camera); scene.updateMatrixWorld();
  parent.position.set(.7, .2, 0); rig.position.set(0, .4, 1);
  assert.equal(smooth.before(renderer, camera), true);
  const eye = renderer.draws[0].camera, { uRect } = smooth.uniforms;
  assert.deepEqual(at.setFromMatrixPosition(eye.matrixWorld).toArray(), [0, .4, 7]);
  assert.deepEqual(at.setFromMatrixPosition(eye.matrixWorldInverse).toArray().map(x => x + 0), [0, -.4, -7]);
  at.set(1.1, -.1, 0).project(camera);
  assert.ok(Math.abs((uRect.value.x + uRect.value.z) / 2 - at.x) < .02 && Math.abs((uRect.value.y + uRect.value.w) / 2 - at.y) < .02, 'the part lies around the object');
  smooth.after();
  // Objects that place themselves by hand follow a moved ancestor, and so does everything beside them.
  const mesh = root.children[0], beside = new Group();
  parent.add(beside);
  for (const o of [root, mesh, beside]) { o.updateMatrix(); o.matrixAutoUpdate = false; }
  scene.updateMatrixWorld(); parent.position.x = 1.7; beside.position.x = 2; beside.updateMatrix();
  smooth.before(renderer, camera); smooth.after();
  const now = [root, mesh, beside].map(o => at.setFromMatrixPosition(o.matrixWorld).x);
  scene.updateMatrixWorld(true);
  assert.deepEqual(now, [root, mesh, beside].map(o => at.setFromMatrixPosition(o.matrixWorld).x));
  smooth.dispose();
});

test('After a draw nothing of the picture stays in the scene', () => {
  const { scene, camera, smooth } = stand(), renderer = recorder(), side = new PerspectiveCamera(60, 1, .1, 100);
  side.position.z = 4; side.updateMatrixWorld();
  assert.equal(smooth.before(renderer, camera), true);
  renderer.render(scene, camera); smooth.after();
  assert.equal(smooth.picture.visible, false);
  renderer.draws.length = 0; renderer.render(scene, side);
  assert.deepEqual(renderer.draws.map(d => d.seen), [plain], 'a draw without before() shows the objects alone');
  smooth.attach(scene); renderer.render(scene, camera);
  assert.equal(smooth.picture.visible, false, 'nor with attach()');
  smooth.dispose();
});

test('Shaders find out that the camera is orthographic', () => {
  const { scene, camera, smooth } = stand(), renderer = recorder(), flat = new OrthographicCamera(-4, 4, 3, -3, .1, 10);
  flat.position.z = 6; flat.updateMatrixWorld();
  smooth.attach(scene);
  renderer.render(scene, flat); assert.equal(renderer.draws[0].camera.isOrthographicCamera, true);
  assert.deepEqual(renderer.draws[1].seen, laid);
  renderer.render(scene, camera); assert.equal(renderer.draws[2].camera.isOrthographicCamera, false);
  smooth.dispose();
});

test('Objects that reach the near plane stay behind their picture', () => {
  const { scene, camera, smooth } = stand(), renderer = recorder(), p = new Vector3();
  smooth.attach(scene);
  // From just before the sphere reaches the near plane to far inside of it
  for (const z of [.851, .8501, .85, .8499, .8, .3]) {
    camera.position.set(.4, -.3, z); camera.updateMatrixWorld(); renderer.render(scene, camera);
    const front = Math.min(-camera.near, .75 - z);
    for (const part of [1, 1.00001, 1.0005, 1.01]) {
      const depth = p.set(0, 0, front * part).applyMatrix4(camera.projectionMatrix).z;
      assert.ok(smooth.uniforms.uDepth.value <= depth + 1e-12 && smooth.uniforms.uDepth.value >= -1, `${z} ${part}: ${smooth.uniforms.uDepth.value} and ${depth}`);
    }
  }
  smooth.dispose();
});

test('Materials that need the scene are refused or drawn in it', () => {
  const bounds = new Sphere(new Vector3(), 1), box = material => new Group().add(new Mesh(new PlaneGeometry(1, 1), material));
  for (const material of [new MeshStandardMaterial(), new ShaderMaterial({ lights: true, uniforms: {} }), [new MeshBasicMaterial(), new MeshStandardMaterial()]]) {
    assert.throws(() => new SmoothEdges(box(material), { bounds }), /lights of the scene/);
  }
  new SmoothEdges(box(new ShaderMaterial()), { bounds }).dispose();
  const { scene, material, root, camera, smooth } = stand(), renderer = recorder();
  smooth.attach(scene); scene.fog = new Fog(0x223344, 1, 10);
  renderer.render(scene, camera);
  assert.deepEqual(renderer.draws.map(d => d.seen), [plain], 'fog reaches the object only in its scene');
  smooth.dispose(); material.fog = false; renderer.draws.length = 0;
  const clear = new SmoothEdges(root, { bounds: smooth.bounds });
  scene.add(clear.picture); clear.attach(scene); renderer.render(scene, camera);
  assert.deepEqual(renderer.draws.map(d => d.seen), [plain, laid], 'a material without fog does not need it');
  clear.dispose();
});

test('Other passes over the same scene see the objects and not the picture', () => {
  const { scene, mesh, material, camera, smooth } = stand(), renderer = recorder();
  smooth.attach(scene); renderer.render(scene, camera);
  const last = act => { renderer.draws.length = 0; act(); return renderer.draws.map(d => d.seen); };
  scene.overrideMaterial = new MeshBasicMaterial();
  assert.deepEqual(last(() => renderer.render(scene, camera)), [plain], 'an override');
  scene.overrideMaterial = null;
  assert.deepEqual(last(() => { beginCapture(); try { renderer.render(scene, camera); } finally { endCapture(); } }), [plain], 'a mirror before the view');
  // A pass that puts its own material on the object gets that one drawn, and takes it back itself.
  const normal = new MeshBasicMaterial({ name: 'normal' });
  mesh.material = normal;
  assert.deepEqual(last(() => renderer.render(scene, camera)), [[['part', 'normal']]], 'a prepass');
  assert.equal(mesh.material, normal); mesh.material = material;
  // A camera that does not look at the layer of the picture
  mesh.layers.enable(3); camera.layers.set(3);
  last(() => renderer.render(scene, camera));
  assert.equal(smooth.picture.visible, false, 'the picture stands only for a camera that sees it');
  camera.layers.set(0);
  assert.deepEqual(last(() => renderer.render(scene, camera)), [plain, laid], 'and the view itself is as before');

  // A mirror in the middle of the view does not touch the picture of the view.
  const place = smooth.uniforms.uRect.value.toArray(), side = new PerspectiveCamera(60, 1, .1, 100);
  side.position.set(1, 0, 4); side.updateMatrixWorld();
  renderer.during = root => {
    if (root !== scene) return;
    renderer.during = null; beginCapture();
    try { renderer.render(scene, side); } finally { endCapture(); }
  };
  assert.deepEqual(last(() => renderer.render(scene, camera)), [plain, laid, plain]);
  assert.deepEqual(smooth.uniforms.uRect.value.toArray(), place); assert.equal(mesh.material, material);
  // A mirror drawn after the picture and before the view gives the picture back to the view, also when it draws twice.
  const inner = scene.onBeforeRender; let busy = false, fail = false;
  scene.onBeforeRender = (...list) => {
    inner(...list);
    if (busy) { if (fail) throw Error('mirror'); return; }
    busy = true; beginCapture();
    try { renderer.render(scene, side); renderer.render(scene, side); } catch { /* the view goes on */ } finally { endCapture(); busy = false; }
  };
  assert.deepEqual(last(() => renderer.render(scene, camera)), [plain, plain, plain, laid]);
  assert.equal(mesh.material, material); assert.deepEqual(smooth.uniforms.uRect.value.toArray(), place);
  fail = true;
  assert.deepEqual(last(() => renderer.render(scene, camera)), [plain, plain], 'a mirror that fails costs the smooth edges and not the object');
  assert.equal(mesh.material, material);
  scene.onBeforeRender = inner;
  // Between two views nothing is in place, so a mirror leaves nothing behind either.
  last(() => { beginCapture(); try { renderer.render(scene, side); } finally { endCapture(); } });
  assert.equal(mesh.material, material);
  smooth.dispose();
});

test('Objects whose picture is not in a scene that shows it are drawn the ordinary way', () => {
  const { scene, camera, smooth } = stand(), renderer = recorder(), holder = new Group();
  const last = () => { renderer.draws.length = 0; renderer.render(scene, camera); return renderer.draws.map(d => d.seen); };
  smooth.attach(scene); smooth.picture.removeFromParent();
  assert.deepEqual(last(), [plain], 'not added');
  scene.add(holder); holder.add(smooth.picture); holder.visible = false;
  assert.deepEqual(last(), [plain], 'in a hidden group');
  holder.visible = true;
  assert.deepEqual(last(), [plain, laid]);
  smooth.dispose();
});

test('A target that is not needed for a while is given back', () => {
  for (const hide of [s => { s.root.visible = false; }, s => { s.smooth.enabled = false; }, s => { s.camera.position.x = 50; s.camera.updateMatrixWorld(); }, s => { s.scene.fog = new Fog(0x223344, 1, 10); }]) {
    const s = stand(), renderer = recorder();
    s.smooth.attach(s.scene); renderer.render(s.scene, s.camera);
    let gone = 0; s.smooth.target.addEventListener('dispose', () => gone++);
    hide(s);
    for (let i = 0; i < 80; i++) renderer.render(s.scene, s.camera);
    assert.ok(s.smooth.target && !gone, 'a short look away keeps it');
    for (let i = 0; i < 20; i++) renderer.render(s.scene, s.camera);
    assert.deepEqual([s.smooth.target, s.smooth.uniforms.uPicture.value, gone], [null, null, 1]);
    s.root.visible = s.smooth.enabled = true; s.scene.fog = null; s.camera.position.x = 0; s.camera.updateMatrixWorld(); renderer.draws.length = 0;
    renderer.render(s.scene, s.camera);
    assert.deepEqual(renderer.draws.map(d => d.seen), [plain, laid], 'and made again');
    assert.equal(s.smooth.uniforms.uPicture.value, s.smooth.target.texture);
    s.smooth.dispose();
  }
  // When another scene takes over the view, nothing counts any more, and the application gives it back by hand.
  const s = stand(), renderer = recorder();
  s.smooth.attach(s.scene); s.smooth.release(); renderer.render(s.scene, s.camera);
  let gone = 0; s.smooth.target.addEventListener('dispose', () => gone++);
  s.smooth.release(); s.smooth.release();
  assert.deepEqual([s.smooth.target, s.smooth.uniforms.uPicture.value, gone], [null, null, 1]);
  renderer.render(s.scene, s.camera);
  assert.ok(s.smooth.target, 'the next draw makes a new one');
  s.smooth.dispose();
});
