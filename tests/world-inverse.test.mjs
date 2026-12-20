import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group, Matrix4, PerspectiveCamera, Texture, Vector3 } from 'three';
import { WorldInverse } from '../engine/world-inverse.js';
import { buildStellarDisc } from '../engine/galaxy-volume.js';
import { Giant } from '../engine/giant.js';

function countInversions(cache) {
  let n = 0;
  const invert = cache.inverse.invert;
  cache.inverse.invert = function () { n++; return invert.call(this); };
  return () => n;
}

test('each world matrix element invalidates the inverse, including very small changes', () => {
  const cache = new WorldInverse(), calls = countInversions(cache);
  const world = new Matrix4(), point = new Vector3(.3, -.1, 4);
  assert.deepEqual(cache.apply(world, point.clone()), point);
  assert.equal(calls(), 0);
  for (let i = 0; i < 16; i++) {
    world.elements[i] += Number.EPSILON;
    const before = world.clone();
    const inverse = world.clone().invert();
    for (let j = 0; j < 3; j++) {
      const current = point.clone().addScalar(j);
      const expected = current.clone().applyMatrix4(inverse);
      assert.equal(cache.apply(world, current), current);
      assert.deepEqual(current, expected);
    }
    assert.ok(world.equals(before));
    assert.equal(calls(), i + 1);
  }
  world.makeScale(1, 0, 1);
  assert.deepEqual(cache.apply(world, point.clone()), point.clone().applyMatrix4(world.clone().invert()));
  assert.deepEqual(cache.apply(world.identity(), point.clone()), point);
  assert.equal(calls(), 18);
});

test('stationary parents reuse the inverse while moving eyes, manual matrices and custom conversions remain current', () => {
  const cache = new WorldInverse(), calls = countInversions(cache);
  const parent = new Group(), root = new Group();
  parent.add(root);
  root.rotation.set(.16, -.09, .2);
  root.scale.set(-1, .9, 2);
  const compare = x => {
    const eye = new Vector3(x, .2, 4);
    const local = cache.toLocal(root, eye.clone());
    assert.deepEqual(local, root.worldToLocal(eye));
  };
  compare(0);
  compare(.2);
  assert.equal(calls(), 1);
  parent.rotation.x = .27;
  compare(.2);
  assert.equal(calls(), 2);
  root.matrixAutoUpdate = root.matrixWorldAutoUpdate = false;
  root.matrixWorld.makeTranslation(-1, 0, 3);
  compare(.1);
  parent.position.set(1, 2, 3);
  compare(.25);
  assert.equal(calls(), 3);
  assert.equal(root.matrixAutoUpdate, false);
  assert.equal(root.matrixWorldAutoUpdate, false);
  root.worldToLocal = point => point.set(5, 6, 7);
  assert.deepEqual(cache.toLocal(root, new Vector3()).toArray(), [5, 6, 7]);
  assert.equal(calls(), 3);
});

test('independent stellar and planetary systems track moved parents without sharing local eye data', () => {
  const disc = buildStellarDisc({ size: 4, pixels: new Uint8Array(64).fill(210), count: 0 });
  const map = new Texture(), planet = new Giant({ lean: true, map });
  const parent = new Group(), rig = new Group(), camera = new PerspectiveCamera();
  const direction = new Vector3(.2, .4, -.1);
  parent.add(disc.root, planet.root);
  rig.add(camera);
  rig.rotation.set(.1, -.2, 0);
  disc.root.scale.setScalar(1.7);
  planet.root.position.set(.9, .8, .2);
  try {
    for (let i = 0; i < 4; i++) {
      rig.position.x += .05;
      if (i === 2) parent.rotation.set(-.04, .11, -.09);
      const eye = camera.getWorldPosition(new Vector3());
      disc.sample(eye, 500);
      planet.sample(i, camera, direction);
      assert.deepEqual(disc.volume.material.uniforms.uEye.value, disc.root.worldToLocal(eye.clone()));
      assert.deepEqual(planet.uniforms.eye.value, planet.root.worldToLocal(eye.clone()));
      assert.deepEqual(eye, camera.getWorldPosition(new Vector3()));
    }
  } finally { disc.dispose(); planet.dispose(); map.dispose(); }
});
