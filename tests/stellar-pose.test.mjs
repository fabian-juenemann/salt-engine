import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group, Matrix4, OrthographicCamera, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import * as stellar from '../engine/stellar.js';
import { starOutline } from '../engine/stellar-pose.js';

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
  assert.ok(star.bodyMat.uniforms.uEye.value.distanceTo(expected) < 1e-12);
}

function checkBillboard(billboard, root, camera) {
  // Measured on the drawn quad: square to the line of sight and with the front to the eye, whatever its parents do.
  const back = new Vector3().setFromMatrixColumn(camera.matrixWorld, 2).normalize();
  const toEye = camera.isOrthographicCamera ? back.clone() :
    new Vector3().setFromMatrixPosition(camera.matrixWorld).sub(new Vector3().setFromMatrixPosition(root.matrixWorld)).normalize();
  const world = root.matrixWorld.clone().multiply(new Matrix4().makeRotationFromQuaternion(billboard.quaternion));
  const [x, y] = [0, 1].map(i => new Vector3().setFromMatrixColumn(world, i).normalize());
  assert.ok(Math.abs(x.dot(toEye)) < 1e-12 && Math.abs(y.dot(toEye)) < 1e-12);
  // Three swaps the front of a mirrored mesh.
  assert.ok(x.clone().cross(y).dot(toEye) * Math.sign(world.determinant()) > 0);
  // It keeps the roll of the camera: turned out of the picture plane by the shortest way.
  const up = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize()
    .applyQuaternion(new Quaternion().setFromUnitVectors(back, toEye));
  assert.ok(y.distanceTo(up) < 1e-12);
}

// The unit circle of the covering disc, seen from the camera, touches the outline of the star all around. In the space
// where the star is a unit sphere every line of sight through the circle passes the centre at distance 1.
function checkCover(disc, star, camera) {
  assert.equal(disc.visible, true);
  disc.updateWorldMatrix(true, false);
  const { uOblateXZ, uOblateY, uPulseAmp, uPulsePhase } = star.bodyMat.uniforms, swell = 1 + uPulseAmp.value * Math.sin(uPulsePhase.value);
  const toStar = star.body.matrixWorld.clone().scale(new Vector3(uOblateXZ.value, uOblateY.value, uOblateXZ.value).multiplyScalar(swell)).invert();
  const eye = new Vector3().setFromMatrixPosition(camera.matrixWorld).applyMatrix4(toStar);
  const along = new Vector3().setFromMatrixColumn(camera.matrixWorld, 2).transformDirection(toStar);
  for (let i = 0; i < 24; i++) {
    const a = i * Math.PI / 12, p = new Vector3(Math.cos(a), Math.sin(a), 0).divideScalar(1.14).applyMatrix4(disc.matrixWorld).applyMatrix4(toStar);
    const way = camera.isOrthographicCamera ? along : eye.clone().sub(p).normalize();
    assert.ok(Math.abs(p.clone().cross(way).length() - 1) < 1e-9);
    if (i === 6) {
      // The dashes keep the roll of the camera, as far as the star is not stretched.
      const [x, y] = [p, new Vector3().setFromMatrixPosition(disc.matrixWorld).applyMatrix4(toStar)].map(v => v.applyMatrix4(toStar.clone().invert()).project(camera));
      if (star.roll) assert.ok(Math.abs(x.x - y.x) < 1e-9 && x.y > y.y);
    }
  }
  // In front of the whole star, so that its surface hides nothing of the disc, and with its front to the eye.
  const middle = new Vector3().setFromMatrixPosition(disc.matrixWorld).applyMatrix4(toStar);
  assert.ok(middle.dot(camera.isOrthographicCamera ? along : eye.clone().normalize()) >= 1.001 - 1e-9);
  const [x, y] = [0, 1].map(i => new Vector3().setFromMatrixColumn(disc.matrixWorld, i)), front = x.cross(y).multiplyScalar(Math.sign(disc.matrixWorld.determinant()));
  const at = new Vector3().setFromMatrixPosition(disc.matrixWorld);
  assert.ok(front.dot(camera.isOrthographicCamera ? new Vector3().setFromMatrixColumn(camera.matrixWorld, 2) : new Vector3().setFromMatrixPosition(camera.matrixWorld).sub(at)) > 0);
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
        checkCover(occulter, star, camera);
        checkEye(star, camera);
      } finally { api.setGlobalStarFilter(prior); }
    });

    await t.test('a mirrored or stretched parent and parallel sight lines keep the glint square to the view and the disc on the edge', () => {
      const place = [parent, root, rig, camera].map(o => [o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]);
      const wide = new OrthographicCamera(-20, 20, 12, -12, .1, 100);
      try {
        for (const o of [parent, root, rig]) { o.position.set(0, 0, 0); o.quaternion.identity(); o.scale.setScalar(1); }
        rig.add(wide);
        for (const filter of ['true', 'coronagraph']) for (const scale of [[1, 1, 1], [-1, 1, 1], [1, -2, 1], [-1.5, -1, -.7], [.4, 2, 1]])
          for (const eye of [camera, wide]) {
            api.setGlobalStarFilter(filter);
            parent.scale.set(...scale);
            root.rotation.set(.3, -.5, .8);
            eye.position.set(6, -2, 5);
            eye.rotation.set(.1, .2, .6);
            star.update(.25, eye, 720);
            if (filter === 'true') checkBillboard(glint, root, eye);
            else checkCover(root.getObjectByName('Pose Occulter'), star, eye);
          }
        // The case with a corner: a star stretched to twice its width, seen at 45 degrees.
        parent.scale.set(2, 1, 1); root.rotation.set(0, 0, 0);
        camera.position.set(20, 0, 20); camera.lookAt(0, 0, 0);
        star.update(.25, camera, 1080);
        checkCover(root.getObjectByName('Pose Occulter'), star, camera);
        // A camera under a stretched parent: the depth of the picture no longer runs along the axis of the camera.
        parent.scale.set(1, 1, 1);
        for (const stretch of [[2, 1, .5], [1, 1, 3], [-1, .6, 2]]) for (const eye of [camera, wide]) {
          rig.scale.set(...stretch);
          eye.position.set(3, -1, 4); eye.rotation.set(.1, .5, .2);
          star.update(.25, eye, 720);
          checkCover(root.getObjectByName('Pose Occulter'), star, eye);
        }
      } finally {
        rig.remove(wide);
        for (const [o, position, quaternion, size] of place) { o.position.copy(position); o.quaternion.copy(quaternion); o.scale.copy(size); }
        api.setGlobalStarFilter(prior);
      }
    });

    await t.test('the covering disc keeps to the edge of a flattened star from every side', () => {
      const { uOblateXZ, uOblateY } = star.bodyMat.uniforms, shape = [uOblateXZ.value, uOblateY.value];
      const place = [parent, root, rig, camera].map(o => [o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]);
      try {
        api.setGlobalStarFilter('coronagraph');
        for (const o of [parent, root, rig]) { o.position.set(0, 0, 0); o.quaternion.identity(); o.scale.setScalar(1); }
        for (const [wide, tall] of [[1, 1], [1.2, .8], [1.14, .94]]) for (const at of [[0, 0, 6], [0, 6, .01], [4, 3, -2], [1.2, .9, 1.1]]) {
          uOblateXZ.value = wide; uOblateY.value = tall;
          root.rotation.set(.4, .2, -.7);
          camera.position.set(...at); camera.lookAt(0, 0, 0); camera.rotateX(.1);
          star.roll = wide === 1;
          star.update(.25, camera, 1080);
          checkCover(root.getObjectByName('Pose Occulter'), star, camera);
        }
      } finally {
        delete star.roll;
        [uOblateXZ.value, uOblateY.value] = shape;
        for (const [o, position, quaternion, size] of place) { o.position.copy(position); o.quaternion.copy(quaternion); o.scale.copy(size); }
        api.setGlobalStarFilter(prior);
      }
    });

    await t.test('the covering disc follows a pulsating star and stays between its surface and the near plane', () => {
      const { uPulseAmp, uPulsePhase } = star.bodyMat.uniforms, pulse = [uPulseAmp.value, uPulsePhase.value];
      const place = [parent, root, rig, camera].map(o => [o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]), near = camera.near;
      const disc = root.getObjectByName('Pose Occulter'), widths = [];
      try {
        api.setGlobalStarFilter('coronagraph');
        for (const o of [parent, root, rig]) { o.position.set(0, 0, 0); o.quaternion.identity(); o.scale.setScalar(1); }
        uPulseAmp.value = .15;
        for (uPulsePhase.value of [-Math.PI / 2, 0, Math.PI / 2]) {
          camera.position.set(0, 0, 40); camera.rotation.set(0, 0, 0);
          star.update(.25, camera, 1080);
          checkCover(disc, star, camera);
          widths.push(new Vector3().setFromMatrixColumn(disc.matrixWorld, 0).length());
        }
        assert.ok(Math.abs(widths[2] / widths[0] - 1.15 / .85) < .02);
        uPulseAmp.value = 0;
        for (const size of [1, 30]) for (const [away, plane] of [[1.4, .01], [1.5, .1], [1.5, .3], [2.5, 1]]) {
          root.scale.setScalar(size);
          camera.near = plane * size; camera.updateProjectionMatrix();
          camera.position.set(0, 0, away * size); camera.rotation.set(0, 0, 0);
          star.update(.25, camera, 1080);
          checkCover(disc, star, camera);
          assert.ok(new Vector3().setFromMatrixPosition(disc.matrixWorld).project(camera).z > -1);
        }
      } finally {
        [uPulseAmp.value, uPulsePhase.value] = pulse;
        camera.near = near; camera.updateProjectionMatrix();
        for (const [o, position, quaternion, size] of place) { o.position.copy(position); o.quaternion.copy(quaternion); o.scale.copy(size); }
        api.setGlobalStarFilter(prior);
      }
    });

    await t.test('the covering disc follows the outline of a teardrop and of a star with waves', () => {
      const place = [parent, root, rig, camera].map(o => [o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]);
      const disc = root.getObjectByName('Pose Occulter'), u = disc.material.uniforms, { uDepart, uReach } = u;
      const flat = new OrthographicCamera(-4, 4, 4, -4, .1, 1000);
      // The function of the shader itself, read as JavaScript.
      let source = disc.material.fragmentShader.match(/float outline\(vec2 way\) \{([\s\S]*?)\n\}/)[1];
      const swap = (from, to) => { assert.ok(source.includes(from), from); source = source.replaceAll(from, to); };
      swap('vec3 edge = uFrame * vec3(way, 0.0);', 'let edge = new Vector3(way.x, way.y, 0).applyMatrix3(uFrame), front = new Vector3(0, 0, 1).applyMatrix3(uFrame);');
      swap('vec3 n = edge * c + uFrame[2] * s;', 'let n = edge.clone().multiplyScalar(c).addScaledVector(front, s);');
      swap('dot(n, uToward)', 'n.dot(uToward)');
      source = source.replace(/\bfloat\(/g, 'Number(').replace(/\b(float|int) /g, 'let ').replace(/\b(cos|sin|pow|max|sqrt)\(/g, 'Math.$1(');
      const read = new Function('way', 'Vector3', 'uFrame', 'uToward', 'uDepart', 'uDistance', source);
      const outline = a => read({ x: Math.cos(a), y: Math.sin(a) }, Vector3, u.uFrame.value, u.uToward.value, uDepart.value, u.uDistance.value);
      try {
        api.setGlobalStarFilter('coronagraph');
        for (const o of [parent, root, rig]) { o.position.set(0, 0, 0); o.quaternion.identity(); o.scale.setScalar(1); }
        root.rotation.set(.3, -.4, .2);
        for (const [pull, pulse, wave] of [[.06, 0, 0], [.38, 0, 0], [0, .07, .035], [.2, .15, .02]]) for (const eye of [camera, flat])
          for (const at of [[0, 0, 9], [6, 2, 1], [-3, 1, 1], [0, 3, 0.01]]) {
            eye.position.set(...at); eye.lookAt(0, 0, 0);
            star.setTidalWorldDir(pull, new Vector3(1, .1, .2).normalize());
            star.setPulsation(pulse, 1.1, { nonRadial: wave });
            star.update(.25, eye, 1080);
            assert.equal(disc.visible, true);
            disc.updateWorldMatrix(true, false);
            const toDisc = disc.matrixWorld.clone().invert(), away = eye.isOrthographicCamera
              ? new Vector3().setFromMatrixColumn(eye.matrixWorld, 2) : null;
            const { uTidalDir, uOblateXZ, uOblateY } = star.bodyMat.uniforms, bins = new Float64Array(72);
            for (let i = 0; i < 60000; i++) {
              const y = 1 - 2 * (i + .5) / 60000, a = i * 2.399963229728653, w = Math.sqrt(1 - y * y);
              const n = new Vector3(w * Math.cos(a), y, w * Math.sin(a)), cd = n.dot(uTidalDir.value), t = Math.max(cd, 0), b = Math.max(-cd, 0);
              // The same steps as in deformStar().
              const waves = pulse ? (.5 * (3 * n.y * n.y - 1) * Math.sin(1.1 * 1.5) + (n.x * n.x - n.z * n.z) * Math.cos(2.2)) * wave : 0;
              const r = 1 + pulse * Math.sin(1.1) + waves + pull * (t ** 3.6 * .82 + t ** 1.8 * .18 + b ** 2.2 * .28 - (1 - cd * cd) * .14);
              const p = n.multiplyScalar(r).multiply(new Vector3(uOblateXZ.value, uOblateY.value, uOblateXZ.value)).applyMatrix4(star.body.matrixWorld);
              const q = p.clone().applyMatrix4(toDisc);
              // Nothing of the star stands in front of the disc.
              assert.ok(q.z < 0);
              const e = (away ? p.clone().add(away) : new Vector3().setFromMatrixPosition(eye.matrixWorld)).applyMatrix4(toDisc);
              const k = q.z / (q.z - e.z), x = q.x + (e.x - q.x) * k, z = q.y + (e.y - q.y) * k, bin = Math.floor((Math.atan2(z, x) / (2 * Math.PI) + 1) * 72) % 72;
              bins[bin] = Math.max(bins[bin], Math.hypot(x, z) * uReach.value);
            }
            for (let i = 0; i < 72; i++) {
              const edge = Math.max(...[0, .5, 1].map(j => outline((i + j) * Math.PI / 36)));
              const label = `${[pull, pulse, wave]} from ${at}, bin ${i}: ${bins[i]} against ${edge}`;
              assert.ok(Math.abs(bins[i] / edge - 1) < .015, label);
              // The quad holds the disc and its soft edge.
              assert.ok(edge * 1.06 < uReach.value, label);
            }
          }
        star.setTidalWorldDir(0, null);
        star.setPulsation(0, 0);
        camera.position.set(0, 0, 6); camera.lookAt(0, 0, 0);
        star.update(.25, camera, 1080);
        assert.deepEqual(uDepart.value.toArray(), [0, 0, 0]);
        checkCover(disc, star, camera);
      } finally {
        star.setTidalWorldDir(0, null);
        star.setPulsation(0, 0);
        for (const [o, position, quaternion, size] of place) { o.position.copy(position); o.quaternion.copy(quaternion); o.scale.copy(size); }
        api.setGlobalStarFilter(prior);
      }
    });

    await t.test('from near by the disc keeps to the edge of a swollen star or gives the view free', () => {
      const place = [parent, root, rig, camera].map(o => [o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]);
      const disc = root.getObjectByName('Pose Occulter'), flat = new OrthographicCamera(-4, 4, 4, -4, .1, 1000);
      try {
        api.setGlobalStarFilter('coronagraph');
        for (const o of [parent, root, rig]) { o.position.set(0, 0, 0); o.quaternion.identity(); o.scale.setScalar(1); }
        star.setPulsation(.25, Math.PI / 2);
        for (const [away, covered] of [[1.38, false], [1.6, false], [1.7, true], [2, true]]) {
          camera.position.set(0, 0, away * star.baseRadius); camera.rotation.set(0, .5, 0);
          star.update(.25, camera, 1080);
          assert.equal(disc.visible, covered, String(away));
          if (covered) checkCover(disc, star, camera);
        }
        // Parallel sight lines, with the near plane just in front of the star.
        star.setPulsation(0, 0);
        flat.position.set(0, 0, 1.14 * star.baseRadius);
        star.update(.25, flat, 1080);
        checkCover(disc, star, flat);
        const depth = new Vector3().setFromMatrixPosition(disc.matrixWorld).project(flat).z;
        assert.ok(depth > -1, String(depth));
      } finally {
        star.setPulsation(0, 0);
        for (const [o, position, quaternion, size] of place) { o.position.copy(position); o.quaternion.copy(quaternion); o.scale.copy(size); }
        api.setGlobalStarFilter(prior);
      }
    });

    await t.test('without its covering disc the coronagraph shows no corona', () => {
      const place = camera.position.clone(), turn = camera.quaternion.clone(), corona = root.getObjectByName('Pose Corona') || star.corona;
      try {
        api.setGlobalStarFilter('coronagraph');
        for (const [away, covered] of [[6, true], [1.2, false], [6, true], [400, false]]) {
          camera.position.copy(root.getWorldPosition(new Vector3())).add(new Vector3(0, 0, away * star.body.getWorldScale(new Vector3()).x));
          camera.quaternion.identity();
          star.update(.25, camera, 1080);
          assert.deepEqual([root.getObjectByName('Pose Occulter').visible, corona.visible], [covered, covered], String(away));
          // Without the disc the picture is the plain one, in which nobody sees a prominence.
          assert.equal(star.loops.visible, covered, String(away));
        }
        // A near plane that cuts into the star leaves no room for the disc.
        for (const [near, covered] of [[.6, true], [1.05, false]]) {
          const size = star.body.getWorldScale(new Vector3()).x;
          camera.near = near * size; camera.updateProjectionMatrix();
          camera.position.copy(root.getWorldPosition(new Vector3())).add(new Vector3(0, 0, 2 * size));
          star.update(.25, camera, 1080);
          assert.deepEqual([root.getObjectByName('Pose Occulter').visible, corona.visible], [covered, covered], String(near));
        }
      } finally { camera.near = .1; camera.updateProjectionMatrix(); camera.position.copy(place); camera.quaternion.copy(turn); api.setGlobalStarFilter(prior); }
    });

    await t.test('the whole rim of the covering disc stays behind the near plane, or the coronagraph is off', () => {
      const place = [parent, root, rig, camera].map(o => [o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]), near = camera.near;
      const disc = root.getObjectByName('Pose Occulter'), flat = new OrthographicCamera(-4, 4, 4, -4, .1, 1000), size = star.baseRadius, seen = [0, 0];
      try {
        for (const [o] of place) { o.position.set(0, 0, 0); o.quaternion.identity(); o.scale.setScalar(1); }
        api.setGlobalStarFilter('coronagraph');
        for (const eye of [camera, flat]) for (const stretch of [1, 2]) for (const turned of [0, .7]) for (const away of [1.5, 2, 3, 6]) for (const aside of [0, .3, .5236, .9]) for (const plane of [.05, .3, .65, .9]) {
          parent.scale.set(stretch, 1, 1); parent.rotation.set(0, turned, 0);
          eye.position.set(0, 0, away * size * stretch); eye.rotation.set(0, aside, 0);
          eye.near = plane * size; eye.updateProjectionMatrix();
          star.update(.25, eye, 1080);
          assert.equal(disc.visible, star.corona.visible);
          seen[+disc.visible]++;
          if (!disc.visible) continue;
          checkCover(disc, star, eye);
          const toEye = eye.matrixWorld.clone().invert().multiply(disc.matrixWorld);
          for (let a = 0; a < 48; a++) {
            const depth = -new Vector3(Math.cos(a * Math.PI / 24), Math.sin(a * Math.PI / 24), 0).applyMatrix4(toEye).z;
            assert.ok(depth > eye.near, `${[eye.type, stretch, turned, away, aside, plane]}: ${depth / size}`);
          }
        }
        assert.ok(seen[0] > 20 && seen[1] > 100, String(seen));
        // Two radii away and 30 degrees aside the rim would reach a near plane at .65 radii.
        parent.scale.setScalar(1); parent.rotation.set(0, 0, 0);
        for (const [aside, covered] of [[0, true], [Math.PI / 6, false]]) {
          camera.position.set(0, 0, 2 * size); camera.rotation.set(0, aside, 0); camera.near = .65 * size; camera.updateProjectionMatrix();
          star.update(.25, camera, 1080);
          assert.equal(disc.visible, covered);
        }
      } finally {
        camera.near = near; camera.updateProjectionMatrix();
        for (const [o, position, quaternion, size] of place) { o.position.copy(position); o.quaternion.copy(quaternion); o.scale.copy(size); }
        api.setGlobalStarFilter(prior);
      }
    });

    await t.test('the limit of 16 pixels follows the longest diameter in the picture', () => {
      const place = [parent, root, rig, camera].map(o => [o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]);
      const flat = new OrthographicCamera(-9, 9, 9, -9, .1, 1000), body = star.body, size = star.baseRadius;
      try {
        for (const [o] of place) { o.position.set(0, 0, 0); o.quaternion.identity(); o.scale.setScalar(1); }
        const stand = new Group().add(flat);
        for (const eye of [camera, flat]) for (const mount of [[1, 1, 1], [2, 2, 1], [1, 1, 2]]) for (const scale of [[1, 1, 1], [3, 1, 1], [1, .4, 2]]) for (const [wide, tall] of [[1, 1], [1.2, .8]]) for (const [aside, away] of [[0, 9], [.35, 9], [.5, 30], [-.2, 4]]) {
          parent.scale.set(...scale); parent.rotation.set(.3, .5, 0);
          // A camera takes the scale of what it stands on.
          rig.scale.set(...mount); stand.scale.set(...mount); stand.updateMatrixWorld(true);
          eye.position.set(0, 0, away * size / mount[2]); eye.rotation.set(0, aside, .2);
          parent.updateMatrixWorld(true); rig.updateMatrixWorld(true); eye.updateMatrixWorld(true);
          const points = [];
          for (let i = 0; i < 4000; i++) {
            const y = 1 - 2 * (i + .5) / 4000, a = i * 2.399963229728653, w = Math.sqrt(1 - y * y);
            const p = new Vector3(w * Math.cos(a) * wide, y * tall, w * Math.sin(a) * wide).applyMatrix4(body.matrixWorld).project(eye);
            points.push([p.x * 360 * eye.projectionMatrix.elements[5] / eye.projectionMatrix.elements[0], p.y * 360]);
          }
          let longest = 0;
          for (let a = 0; a < 90; a++) {
            const c = Math.cos(a * Math.PI / 90), s = Math.sin(a * Math.PI / 90), along = points.map(([x, y]) => x * c + y * s);
            longest = Math.max(longest, Math.max(...along) - Math.min(...along));
          }
          const outline = starOutline(body, eye, wide, tall, 720);
          assert.ok(Math.abs(longest / outline - 1) < .01, `${[eye.type, scale, wide, aside, away]}: ${longest} against ${outline}`);
        }
        rig.scale.setScalar(1); rig.updateMatrixWorld(true);
        // Inside the star, or next to the plane of the eye, the outline has no end.
        camera.position.set(0, 0, .5 * size); camera.rotation.set(0, 0, 0); camera.updateMatrixWorld(true);
        parent.scale.setScalar(1); parent.updateMatrixWorld(true);
        assert.equal(starOutline(body, camera, 1, 1, 720), Infinity);
        // 15.6 pixels wide in the middle of the picture and more than 18 at 30 degrees from it.
        api.setGlobalStarFilter('coronagraph');
        const away = Math.hypot(1, 720 * camera.projectionMatrix.elements[5] / 15.6) * size;
        for (const [aside, covered] of [[0, false], [Math.PI / 6, true]]) {
          camera.position.set(0, 0, away); camera.rotation.set(0, aside, 0);
          star.update(.25, camera, 720);
          assert.deepEqual([root.getObjectByName('Pose Occulter').visible, star.corona.visible], [covered, covered]);
        }
      } finally {
        for (const [o, position, quaternion, size] of place) { o.position.copy(position); o.quaternion.copy(quaternion); o.scale.copy(size); }
        api.setGlobalStarFilter(prior);
      }
    });

    await t.test('an orthographic camera covers the star at any distance by its size in the picture', () => {
      const place = [parent, root, rig].map(o => [o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]);
      const flat = new OrthographicCamera(-4, 4, 4, -4, .1, 1000), occulter = root.getObjectByName('Pose Occulter'), sizes = [];
      try {
        for (const [o] of place) { o.position.set(0, 0, 0); o.quaternion.identity(); o.scale.setScalar(1); }
        api.setGlobalStarFilter('coronagraph');
        for (const away of [3, 8, 12, 400]) {
          flat.position.set(0, 0, away);
          star.update(.25, flat, 576);
          checkCover(occulter, star, flat);
          sizes.push(new Vector3().setFromMatrixColumn(occulter.matrixWorld, 0).length());
        }
        assert.ok(sizes.every(size => Math.abs(size - sizes[0]) < 1e-12));
        // Parallel sight lines: the shader gets the same eye far away, wherever the camera stands.
        const { uEye } = star.bodyMat.uniforms, eye = uEye.value.clone();
        flat.position.z = 8; star.update(.25, flat, 576);
        assert.ok(eye.distanceTo(uEye.value) < 1e-9 && Math.abs(eye.length() - 1000) < 1e-9);
        // Too small in the picture for a disc, however near the camera stands.
        flat.top = 200; flat.bottom = -200; flat.updateProjectionMatrix(); flat.position.z = 8;
        star.update(.25, flat, 576);
        assert.equal(occulter.visible, false);
        // 11.5 pixels wide. A stretch along the line of sight does not make it larger, one across it does.
        flat.top = 100; flat.bottom = -100; flat.updateProjectionMatrix();
        for (const [scale, turned, visible] of [[[1, 1, 3], 0, false], [[3, 1, 1], 0, true], [[1, 1, 3], Math.PI / 2, true], [[3, 1, 1], Math.PI / 2, false]]) {
          parent.scale.set(...scale); parent.rotation.set(0, turned, 0);
          star.update(.25, flat, 576);
          assert.equal(occulter.visible, visible);
        }
        // 15 pixels wide at rest and up to 18.75 while it pulsates: the disc stays through the whole cycle.
        parent.scale.setScalar(1); parent.rotation.set(0, 0, 0);
        const size = star.baseRadius;
        flat.top = 576 * size / 15; flat.bottom = -flat.top; flat.updateProjectionMatrix();
        star.update(.25, flat, 576);
        assert.equal(occulter.visible, false);
        for (const phase of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
          star.setPulsation(.25, phase);
          star.update(.25, flat, 576);
          assert.deepEqual([occulter.visible, star.corona.visible], [true, true], String(phase));
        }
        star.setPulsation(0, 0);
        // The near plane may lie at the camera or behind it.
        flat.top = 4; flat.bottom = -4;
        for (const [away, near] of [[1.04, 0], [-.96, -2], [6, 0], [6, -1]]) {
          flat.position.z = away * size; flat.near = near * size; flat.updateProjectionMatrix();
          star.update(.25, flat, 576);
          assert.equal(occulter.visible, true, away + ' ' + near);
          checkCover(occulter, star, flat);
          assert.ok(new Vector3().setFromMatrixPosition(occulter.matrixWorld).project(flat).z > -1, away + ' ' + near);
        }
        // Between the star and the near plane the disc takes the room there is. Without room there is no corona either.
        flat.top = 4; flat.bottom = -4;
        for (const [away, near, covered] of [[1.12, .1, true], [1.2, .15, true], [1.09, .1, false], [1.3, .4, false]]) {
          flat.position.z = away * size; flat.near = near * size; flat.updateProjectionMatrix();
          star.update(.25, flat, 576);
          assert.deepEqual([occulter.visible, star.corona.visible], [covered, covered], away + ' ' + near);
          if (!covered) continue;
          checkCover(occulter, star, flat);
          assert.ok(new Vector3().setFromMatrixPosition(occulter.matrixWorld).project(flat).z > -1);
        }
      } finally {
        for (const [o, position, quaternion, size] of place) { o.position.copy(position); o.quaternion.copy(quaternion); o.scale.copy(size); }
        api.setGlobalStarFilter(prior);
      }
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
