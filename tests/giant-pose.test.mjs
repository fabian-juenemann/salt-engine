import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group, PerspectiveCamera, Texture, Vector3 } from 'three';
import { Giant } from '../engine/giant.js';

test('a shared world eye reproduces the camera path for independent planets without mutating its input', () => {
  const rig = new Group(), camera = new PerspectiveCamera();
  rig.add(camera);
  rig.position.set(-1, .2, .3);
  rig.rotation.set(.03, -.08, .11);
  const direction = new Vector3(.3, .7, -.1), shared = new Vector3(), map = new Texture();
  const planets = [new Giant({ lean: true, map }), new Giant({ lean: true, map })];
  const parent = new Group();
  for (const [i, planet] of planets.entries()) {
    parent.add(planet.root);
    planet.root.position.set(.9, .8, -.2 + i);
    planet.root.rotation.set(.2 + i, .4, -.1);
    planet.root.scale.setScalar(1.7 + i);
  }
  try {
    for (let frame = 0; frame < 3; frame++) {
      camera.position.x += .05;
      if (frame === 2) parent.rotation.set(-.04, .11, -.09);
      camera.getWorldPosition(shared);
      const input = shared.clone();
      for (const planet of planets) {
        const { eye, sun, drift } = planet.uniforms;
        planet.sample(frame, camera, direction);
        const expected = [eye.value.clone(), sun.value.clone(), drift.value];
        eye.value.setScalar(0);
        sun.value.setScalar(0);
        drift.value = -1;
        assert.equal(planet.sample(frame, shared, direction), planet);
        assert.deepEqual([eye.value, sun.value, drift.value], expected);
        assert.deepEqual(shared, input);
      }
    }
    const [planet] = planets;
    assert.throws(() => planet.sample(0, new Vector3(0, NaN, 0), direction), RangeError);
    assert.throws(() => planet.sample(0, new Vector3(Infinity, 0, 0), direction), RangeError);
    assert.throws(() => planet.sample(0, shared, new Vector3()), RangeError);
    assert.throws(() => planet.sample(NaN, shared, direction), RangeError);
  } finally { for (const planet of planets) planet.dispose(); map.dispose(); }
});
