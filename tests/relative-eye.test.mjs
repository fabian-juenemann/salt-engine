import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { setRelativeEye } from '../engine/relative-eye.js';

test('subpixel local positions at a large radius retain their bearing on the CPU and GPU', () => {
  const camera = new PerspectiveCamera(52, 16 / 9, 1e-10, 3000);
  const high = new Vector3(), low = new Vector3();
  const centre = new Vector3(16283, -20501, 1508).multiplyScalar(600 / 32767);
  const heading = new Vector3(.69, .64, .35).normalize();
  for (const distance of [2, .000008, .000000334, 1e-8]) {
    const eye = centre.clone().addScaledVector(heading, distance);
    setRelativeEye(camera, high, low, eye.x, eye.y, eye.z);
    assert.deepEqual(camera.position.toArray(), eye.toArray());
    assert.deepEqual(high.toArray(), eye.toArray().map(Math.fround));
    for (const axis of ['x', 'y', 'z']) {
      const expected = Math.fround(eye[axis] - high[axis]);
      assert.equal(low[axis], expected);
    }
    assert.ok(high.clone().add(low).distanceTo(eye) < 2e-12);
    camera.lookAt(centre);
    camera.updateMatrixWorld();
    const p = centre.clone().project(camera);
    assert.ok(Math.hypot(p.x, p.y) < .00004 && Math.abs(p.z) < 1);
    if (distance < 1e-6) assert.ok(high.distanceTo(centre) > distance);
  }
});

test('reject invalid coordinates or aliased outputs before any partial update', () => {
  const camera = new PerspectiveCamera(), high = new Vector3(2, 3, 5), low = new Vector3(7, 11, 13);
  camera.position.set(1, 2, 3);
  const snapshot = () => [camera.position.toArray(), high.toArray(), low.toArray()];
  const expected = snapshot();
  for (const [hi, lo] of [[camera.position, low], [high, camera.position], [low, low], [null, low]]) {
    assert.throws(() => setRelativeEye(camera, hi, lo, 0, 0, 0), TypeError);
  }
  for (const x of [NaN, Infinity, -Infinity, '2', Number.MAX_VALUE]) {
    assert.throws(() => setRelativeEye(camera, high, low, 1, x, 3), RangeError);
  }
  assert.deepEqual(snapshot(), expected);
});
