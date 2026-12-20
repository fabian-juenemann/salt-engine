import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import * as stellar from '../engine/stellar.js';

function countLocalUpdates(objects) {
  const calls = {};
  for (const [name, object] of Object.entries(objects)) {
    const update = object.updateMatrix;
    calls[name] = 0;
    object.updateMatrix = function () {
      calls[name]++;
      return update.call(this);
    };
  }
  return () => {
    const result = { ...calls };
    for (const name in calls) calls[name] = 0;
    return result;
  };
}

function checkEye(star, camera) {
  const expected = star.body.worldToLocal(camera.getWorldPosition(new Vector3()));
  assert.deepEqual(star.bodyMat.uniforms.uEye.value.toArray(), expected.toArray());
}

function checkBillboard(billboard, root, camera) {
  const expected = root.getWorldQuaternion(new Quaternion()).invert().multiply(camera.quaternion);
  assert.deepEqual(billboard.quaternion.toArray(), expected.toArray());
}

export function registerStellarPoseTests(label, api) {
  test(label + ' stellar orientation', async t => {
    const owned = [], prior = api.getGlobalStarFilter();
    const star = api.makeStarAsset({
      name: 'Pose', lean: true, track(value) { owned.push(value); return value; }
    });
    t.after(() => {
      for (const resource of owned.reverse()) resource.dispose();
      api.setGlobalStarFilter(prior);
    });
    const { root, body, glint } = star;
    const parent = new Group(), rig = new Group(), camera = new PerspectiveCamera();
    parent.add(root);
    rig.add(camera);
    camera.position.set(1, .2, 8);
    camera.rotation.set(.02, -.03, .04);
    rig.rotation.y = .17;
    root.position.set(.1, -.4, .25);
    root.rotation.set(.1, .03, -.09);
    body.rotation.y = -.2;
    const read = countLocalUpdates({ parent, root, body, rig, camera });

    await t.test('one local update per object under moving, scaled and mirrored parents', () => {
      for (const scale of [1, 1.4, -1.7]) {
        parent.scale.set(scale, .9, 1.15);
        parent.rotation.z += .14;
        rig.position.x += .15;
        body.rotation.y += .02;
        glint.visible = true;
        read();
        star.update(.1, camera, 720);
        assert.deepEqual(read(), { parent: 1, root: 1, body: 1, rig: 1, camera: 1 });
        checkBillboard(glint, root, camera);
        checkEye(star, camera);
      }
    });

    await t.test('tidal and hotspot directions each refresh the body and its ancestors once', () => {
      const direction = new Vector3(.3, .4, -.1);
      const intervals = [['setTidalWorldDir', 'uTidalDir'], ['setHotspotWorldDir', 'uHotspotDir']];
      for (const [apply, uniform] of intervals) {
        parent.rotation.x += .12;
        body.rotation.z -= .04;
        read();
        star[apply](.3, direction);
        assert.deepEqual(read(), { parent: 1, root: 1, body: 1, rig: 0, camera: 0 });
        const q = body.getWorldQuaternion(new Quaternion()).invert();
        assert.deepEqual(star.bodyMat.uniforms[uniform].value, direction.clone().applyQuaternion(q).normalize());
        read();
        star[apply](0, direction);
        assert.deepEqual(read(), { parent: 0, root: 0, body: 0, rig: 0, camera: 0 });
      }
    });

    await t.test('the coronagraph uses the current world origin, rotation and eye', () => {
      parent.scale.setScalar(1);
      parent.position.set(1, -.6, .2);
      api.setGlobalStarFilter('coronagraph');
      try {
        read();
        star.update(.2, camera, 1080);
        assert.deepEqual(read(), { parent: 1, root: 1, body: 1, rig: 1, camera: 1 });
        const occulter = root.getObjectByName('Pose Occulter');
        assert.equal(occulter.visible, true);
        checkBillboard(occulter, root, camera);
        checkEye(star, camera);
        const u = star.bodyMat.uniforms;
        const radius = Math.max(u.uOblateXZ.value, u.uOblateY.value);
        const shift = Math.min(radius + .06, u.uEye.value.length() * .35);
        const q = root.getWorldQuaternion(new Quaternion()).invert();
        const expected = camera.getWorldPosition(new Vector3()).sub(root.getWorldPosition(new Vector3()))
          .normalize().applyQuaternion(q).multiplyScalar(star.baseRadius * shift);
        assert.deepEqual(occulter.position.toArray(), expected.toArray());
      } finally { api.setGlobalStarFilter(prior); }
    });

    await t.test('manual matrices remain authoritative and an independently parented body still tracks its parent', () => {
      root.matrixAutoUpdate = root.matrixWorldAutoUpdate = false;
      root.matrixWorld.makeRotationZ(.9).setPosition(1, .5, .2);
      glint.visible = true;
      read();
      star.update(.3, camera);
      assert.deepEqual(read(), { parent: 1, root: 0, body: 1, rig: 1, camera: 1 });
      checkBillboard(glint, root, camera);
      checkEye(star, camera);
      const other = new Group();
      other.add(body);
      other.position.set(-2, .4, .5);
      glint.visible = true;
      star.update(.31, camera);
      checkBillboard(glint, root, camera);
      checkEye(star, camera);
      assert.equal(root.matrixAutoUpdate, false);
      assert.equal(root.matrixWorldAutoUpdate, false);
      root.matrixAutoUpdate = root.matrixWorldAutoUpdate = true;
      root.add(body);
    });

    await t.test('updates without a camera leave the world matrices alone', () => {
      read();
      star.update(.35, null);
      assert.deepEqual(read(), { parent: 0, root: 0, body: 0, rig: 0, camera: 0 });
    });

    await t.test('custom camera and orientation methods retain their original refresh order', () => {
      const update = camera.updateWorldMatrix;
      camera.updateWorldMatrix = function (...args) {
        parent.rotation.y += .5;
        return update.apply(this, args);
      };
      glint.visible = true;
      star.update(.4, camera);
      checkBillboard(glint, root, camera);
      delete camera.updateWorldMatrix;
      const custom = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), .3);
      root.getWorldQuaternion = out => out.copy(custom);
      glint.visible = true;
      star.update(.5, camera);
      checkBillboard(glint, root, camera);
      const old = body.matrixWorld.clone();
      body.position.x += .2;
      body.getWorldQuaternion = out => {
        assert.ok(!body.matrixWorld.equals(old));
        return out.copy(custom);
      };
      const direction = new Vector3(.3, .7, -.1);
      star.setTidalWorldDir(.1, direction);
      const expected = direction.clone().applyQuaternion(custom.clone().invert()).normalize();
      assert.deepEqual(star.bodyMat.uniforms.uTidalDir.value, expected);
    });
  });
}

registerStellarPoseTests('Salt', stellar);
