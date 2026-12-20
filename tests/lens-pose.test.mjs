import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group, Matrix4, OrthographicCamera, PerspectiveCamera, Quaternion, Scene, Vector2, Vector3 } from 'three';
import { LensPass } from '../engine/lens.js';
import { LensGlare } from '../engine/glare.js';

function fixture(camera = new PerspectiveCamera(65, 16 / 9, .1, 200)) {
  let target = null;
  const renderer = {
    domElement: new EventTarget(), getDrawingBufferSize: size => size.set(256, 144),
    extensions: { has: () => false }, xr: { enabled: false },
    autoClear: true, autoClearDepth: true, autoClearColor: true,
    getRenderTarget: () => target, setRenderTarget(value) { target = value; },
    getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0, render() {}
  };
  const lens = new LensPass(renderer, { bloom: 0, shutter: 1 });
  const scene = new Scene(), dimensions = new Vector2(256, 144);
  return { lens, stage: { renderer, scene, camera, dimensions, time: 0 } };
}

function observe(camera) {
  const calls = { updates: 0, inversions: 0 };
  const update = camera.updateWorldMatrix, invert = camera.matrixWorldInverse.invert;
  camera.updateWorldMatrix = function (...args) {
    calls.updates++;
    return update.apply(this, args);
  };
  camera.matrixWorldInverse.invert = function () {
    calls.inversions++;
    return invert.call(this);
  };
  return calls;
}

function reference(camera) {
  camera.updateWorldMatrix(true, false);
  const eye = new Vector3().setFromMatrixPosition(camera.matrixWorld);
  const rotation = camera.getWorldQuaternion(new Quaternion());
  const vp = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  return { eye, rotation, vp, inverse: vp.clone().invert() };
}

test('the lens reads a single current pose including rotated and scaled parents', () => {
  const { lens, stage } = fixture(), camera = stage.camera;
  const rig = new Group();
  rig.add(camera);
  rig.rotation.set(.19, -.28, .01);
  camera.rotation.set(-.04, .1, 0);
  camera.position.set(1, 2, 3);
  const expectedRig = rig.clone(), expected = expectedRig.children[0];
  const calls = observe(camera);
  try {
    let previous;
    for (const [i, scale] of [1, 1, 2, -2].entries()) {
      for (const parent of [rig, expectedRig]) {
        parent.position.x += .03;
        parent.scale.set(scale, 1, 1);
        parent.children[0].position.z += .01;
      }
      const pose = reference(expected);
      stage.time += .02;
      lens.render(stage);
      assert.deepEqual(calls, { updates: i + 1, inversions: i + 1 });
      assert.deepEqual(lens.eye.toArray(), pose.eye.toArray());
      assert.deepEqual(lens.rotation.toArray(), pose.rotation.toArray());
      assert.ok(lens.viewProj.equals(pose.vp));
      assert.ok(lens.uniforms.invViewProj.value.equals(pose.inverse));
      if (i === 1) {
        assert.ok(lens.uniforms.previousClip.value.equals(previous.clone().multiply(pose.inverse)));
        assert.equal(lens.uniforms.lens.value.y, 1);
      }
      previous = pose.vp;
    }
  } finally { lens.dispose(); }
});

test('manual transforms stay manual and externally supplied world matrices stay authoritative', () => {
  const { lens, stage } = fixture(), camera = stage.camera;
  const rig = new Group();
  rig.add(camera);
  rig.matrixAutoUpdate = camera.matrixAutoUpdate = false;
  rig.matrix.makeTranslation(4, 5, 6);
  camera.matrix.makeTranslation(-1, 1, -3);
  rig.matrixWorldNeedsUpdate = camera.matrixWorldNeedsUpdate = true;
  const calls = observe(camera);
  try {
    lens.render(stage);
    assert.deepEqual(lens.eye.toArray(), [3, 6, 3]);
    camera.matrixWorldAutoUpdate = false;
    camera.matrixWorld.makeTranslation(7, 8, 9);
    lens.render(stage);
    assert.deepEqual(lens.eye.toArray(), [7, 8, 9]);
    assert.deepEqual(calls, { updates: 2, inversions: 2 });
    assert.equal(rig.matrixAutoUpdate, false);
    assert.equal(camera.matrixAutoUpdate, false);
    assert.equal(camera.matrixWorldAutoUpdate, false);
  } finally { lens.dispose(); }
});

test('custom orientation getters receive a fresh world matrix and camera switches cut history', () => {
  const { lens, stage } = fixture();
  const custom = new PerspectiveCamera();
  const calls = observe(custom);
  const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), .1);
  custom.getWorldQuaternion = function (out) {
    assert.equal(this.matrixWorld.elements[12], .25);
    return out.copy(rotation);
  };
  try {
    lens.render(stage);
    stage.camera = custom;
    stage.time = .02;
    custom.position.x = .25;
    lens.render(stage);
    assert.deepEqual(calls, { updates: 1, inversions: 1 });
    assert.deepEqual(lens.eye.toArray(), [.25, 0, 0]);
    assert.ok(lens.rotation.equals(rotation));
    assert.ok(lens.uniforms.previousClip.value.equals(new Matrix4()));
    assert.equal(lens.uniforms.lens.value.y, 0);
    stage.camera = new OrthographicCamera();
    assert.throws(() => lens.render(stage), TypeError);
  } finally { lens.dispose(); }
});

test('empty glare lists clear history without updating the camera and the next source uses its new pose', () => {
  const camera = new PerspectiveCamera(65, 16 / 9, .1, 200);
  const calls = observe(camera), glare = new LensGlare(), fresh = new LensGlare();
  const light = { position: [1, 0, -5], intensity: 30 };
  try {
    assert.equal(glare.update(camera, [light], .016).count, 1);
    camera.position.x = 1;
    for (const dt of [0, .016]) assert.equal(glare.update(camera, [], dt).count, 0);
    assert.deepEqual(calls, { updates: 1, inversions: 1 });
    light.intensity = .1;
    assert.equal(glare.update(camera, [light], .016).count, 1);
    assert.deepEqual(calls, { updates: 2, inversions: 2 });
    assert.equal(glare.uniforms.saltGlareSource.value[0].x, .5);
    fresh.update(camera.clone(), [light], .016);
    for (const key of ['saltGlareSource', 'saltGlareLight']) {
      assert.deepEqual(glare.uniforms[key].value[0], fresh.uniforms[key].value[0]);
    }
    assert.equal(glare.update(camera, [], .25).count, 0);
    assert.deepEqual(calls, { updates: 2, inversions: 2 });
  } finally { glare.dispose(); fresh.dispose(); }
});

test('glare still validates empty frames and malformed sources', () => {
  const camera = new PerspectiveCamera(), glare = new LensGlare({ strength: 0 });
  try {
    assert.throws(() => glare.update(camera, [], NaN), RangeError);
    assert.throws(() => glare.update(camera, [], -1), RangeError);
    assert.throws(() => glare.update(camera, null), TypeError);
    assert.throws(() => glare.update(new OrthographicCamera(), []), TypeError);
    assert.throws(() => glare.update(camera, [{ direction: [0, 0, 0] }]), RangeError);
  } finally { glare.dispose(); }
});
