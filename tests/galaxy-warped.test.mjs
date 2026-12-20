import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import test from 'node:test';
import { Group, Matrix4, OrthographicCamera, PerspectiveCamera, Vector3, Vector4 } from 'three';
import { ARM_FITS, armRadiusKpc, KPC_PER_UNIT, makeArmTable } from '../engine/galactic-structure.js';
import {
  buildGalaxy, buildStellarDisc, DEFAULT_WARP_ONSET, GALAXY_RENDERER_REVISION, warpHeight
} from '../engine/galaxy-warped.js';

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `Expected ${expected}, received ${actual}`);
}

function watchDisposal(...resources) {
  const counts = resources.map(() => 0);
  resources.forEach((value, i) => value.addEventListener('dispose', () => counts[i]++));
  return () => assert.deepEqual(counts, resources.map(() => 1));
}

test('the Sun stays on the flat inner plane and the warp changes sign across the disc', () => {
  assert.equal(GALAXY_RENDERER_REVISION, 1);
  assert.equal(DEFAULT_WARP_ONSET, 0.6);
  assert.equal(warpHeight(0.53, 0), 0);
  assert.equal(warpHeight(0, DEFAULT_WARP_ONSET), 0);
  assert.equal(warpHeight(0, 0.84, 0.9), 0);
  assert.ok(warpHeight(0, 0.84) > 0);
  assert.ok(warpHeight(0, -0.84) < 0);
});

test('arm fits meet at each kink and the table wraps without touching extra output channels', () => {
  assert.deepEqual(ARM_FITS.map(a => a.name), ['Norma', 'Scutum', 'Sagittarius', 'Local', 'Perseus', 'Outer']);
  assert.ok(Object.isFrozen(ARM_FITS));
  const sample = makeArmTable();
  for (const arm of ARM_FITS) {
    assert.ok(Object.isFrozen(arm));
    assert.equal(armRadiusKpc(arm, arm.kink), arm.radius);
    for (const [beta, pitch] of [[arm.lo, arm.before], [arm.hi, arm.after]]) {
      const slope = Math.log(armRadiusKpc(arm, beta) / arm.radius) / ((arm.kink - beta) * Math.PI / 180);
      close(slope, Math.tan(pitch * Math.PI / 180));
    }
    const theta = arm.kink * Math.PI / 180;
    const channels = new Float32Array([NaN, NaN, NaN, 13]);
    sample(theta, arm.radius / KPC_PER_UNIT, 0, 0, channels);
    assert.ok(channels.every(x => Number.isFinite(x) && x > 0));
    assert.equal(channels[3], 13);
    const previous = channels.slice();
    sample(theta + 2 * Math.PI, arm.radius / KPC_PER_UNIT, 0, 0, channels);
    assert.deepEqual(channels, previous);
    sample(theta, 3, 0, 0, channels);
    assert.deepEqual([...channels], [0, 0, 0, 13]);
  }
});

const atlas = { size: 4, pixels: new Uint8Array(4 * 4 * 4).fill(128) };

test('invalid seeds, warps, atlases and stellar profiles fail before generation', () => {
  for (const seed of [0.2, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => buildGalaxy({ seed }), RangeError);
    assert.throws(() => buildStellarDisc({ ...atlas, seed }), RangeError);
  }
  for (const warpOnset of [-0.01, 0.91, Infinity, '0.5']) {
    assert.throws(() => buildGalaxy({ warpOnset }), RangeError);
  }
  assert.throws(() => buildStellarDisc(), RangeError);
  for (const invalid of [
    { pixels: new Float32Array(64) }, { pixels: atlas.pixels.slice(1) }, { size: 3 },
    { count: -1 }, { count: 250001 }, { count: 2.5 }, { samples: 11 }, { samples: 43 },
    { height: NaN }, { height: 0.31 }, { bend: -0.26 }, { bulge: 4.1 },
    { tint: [1, 1] }, { tint: [1, -1, 1] }, { tint: [0, 0, NaN] }
  ]) assert.throws(() => buildStellarDisc({ ...atlas, ...invalid }), RangeError);
});

test('neighbouring discs keep deterministic packed positions, local eye coordinates and shared light', t => {
  const create = (seed, count = 64) => {
    const disc = buildStellarDisc({ ...atlas, seed, count, samples: 42 });
    t.after(() => disc.dispose());
    return disc;
  };
  const disc = create(123), repeat = create(123), other = create(124), empty = create(123, 0);
  const { root, volume, stars } = disc;
  const { position, aStar } = stars.geometry.attributes;
  assert.deepEqual(position.array, repeat.stars.geometry.attributes.position.array);
  assert.deepEqual(aStar.array, repeat.stars.geometry.attributes.aStar.array);
  assert.notDeepEqual(position.array, other.stars.geometry.attributes.position.array);
  assert.ok(position.normalized && position.array instanceof Int16Array);
  assert.ok(aStar.normalized && aStar.array instanceof Uint8Array);
  assert.equal(disc.pointBytes, position.array.byteLength + aStar.array.byteLength);
  assert.equal(disc.pointBytes, 64 * 8);
  assert.equal(disc.atlasBytes, atlas.pixels.byteLength);
  const { uDisc, uEye, uLight } = volume.material.uniforms;
  assert.equal(uDisc.value.image.data, atlas.pixels);
  assert.equal(stars.material.uniforms.uLight, uLight);
  const parent = new Group();
  parent.position.set(1, 2, 3);
  parent.add(root);
  root.scale.setScalar(2);
  root.rotation.y = Math.PI / 2;
  const eye = new Vector3(9, 2, 3);
  disc.sample(eye, 400, 1.25);
  close(uEye.value.distanceTo(new Vector3(0, 0, 4)), 0);
  assert.deepEqual(eye.toArray(), [9, 2, 3]);
  assert.deepEqual([...uLight.value], [1, 100, 4, 42]);
  assert.ok(root.visible && stars.visible);
  disc.sample(eye, 44);
  assert.ok(root.visible && !stars.visible);
  other.sample(new Vector3(0, 0, 4), 48);
  assert.equal(other.stars.visible, false);
  disc.sample(eye, 400, -1);
  assert.equal(root.visible, false);
  empty.sample(eye, 400);
  assert.equal(empty.stars.visible, false);
  assert.equal(empty.pointBytes, 0);
  for (const args of [[0], [Infinity], [12, NaN]]) {
    assert.throws(() => disc.sample(eye, ...args), RangeError);
  }
  const released = watchDisposal(uDisc.value, volume.geometry, volume.material, stars.geometry, stars.material);
  disc.dispose();
  disc.dispose();
  disc.sample(eye, 400);
  assert.equal(root.parent, null);
  assert.equal(root.children.length, 0);
  assert.equal(root.visible, false);
  released();
});

function view(x = 0, y = 0, z = 4, aspect = 16 / 9) {
  const camera = new PerspectiveCamera(55, aspect, 0.01, 100);
  camera.position.set(x, y, z);
  return camera;
}

// Model only the renderer state borrowed by the single offscreen pass.
function rendererDouble() {
  const previous = {};
  let target = previous, face = 3, mip = 2;
  return {
    domElement: new EventTarget(),
    capabilities: { maxTextureSize: 4096 },
    extensions: { has: name => name === 'EXT_color_buffer_half_float' },
    autoClear: true,
    xr: { enabled: true },
    shadowMap: { autoUpdate: true, needsUpdate: true },
    passes: [],
    getRenderTarget: () => target,
    getActiveCubeFace: () => face,
    getActiveMipmapLevel: () => mip,
    setRenderTarget(next, side = 0, level = 0) {
      target = next;
      face = side;
      mip = level;
    },
    render(proxy, camera) {
      assert.notEqual(target, previous);
      assert.equal(this.autoClear, false);
      assert.equal(this.xr.enabled, false);
      assert.deepEqual(this.shadowMap, { autoUpdate: false, needsUpdate: false });
      this.passes.push({ target, proxy, camera });
      if (this.fail) throw new Error('Simulated draw failure');
    },
    checkRestored() {
      assert.equal(target, previous);
      assert.equal(face, 3);
      assert.equal(mip, 2);
      assert.equal(this.autoClear, true);
      assert.equal(this.xr.enabled, true);
      assert.deepEqual(this.shadowMap, { autoUpdate: true, needsUpdate: true });
    }
  };
}

function checkRectangle(galaxy, pass) {
  const { camera, target } = pass;
  const { width, height, areaFraction, targetBytes } = galaxy.report();
  assert.equal(width, target.width);
  assert.equal(height, target.height);
  assert.equal(targetBytes, width * height * 8);
  const a = galaxy.volume.material.uniforms.uArea.value;
  close(areaFraction, a.z * a.w);
  const left = Math.round(a.x * width), right = Math.round((a.x + a.z) * width);
  const bottom = Math.round(a.y * height), top = Math.round((a.y + a.w) * height);
  assert.ok(left >= 0 && right <= width && right > left);
  assert.ok(bottom >= 0 && top <= height && top > bottom);
  const x = Math.max(0, left - 1), y = Math.max(0, bottom - 1);
  const w = Math.min(width, right + 1) - x, h = Math.min(height, top + 1) - y;
  assert.deepEqual(target.scissor.toArray(), [x, y, w, h]);
  assert.equal(target.scissorTest, w < width || h < height);
  const matrix = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    .multiply(galaxy.volume.matrixWorld);
  const p = new Vector4();
  let visible = 0;
  for (const altitude of [-0.41, -0.21, 0, 0.21, 0.41]) {
    for (let i = 0; i < 128; i++) {
      const angle = i * Math.PI / 64;
      p.set(Math.cos(angle), altitude, Math.sin(angle), 1).applyMatrix4(matrix);
      if (p.w <= 0 || Math.max(Math.abs(p.x), Math.abs(p.y)) > p.w) continue;
      const u = (p.x / p.w + 1) * width / 2, v = (p.y / p.w + 1) * height / 2;
      assert.ok(u >= left && u <= right && v >= bottom && v <= top);
      visible++;
    }
  }
  assert.ok(visible > 0);
}

// Bake one small field for all the renderer checks. Every case gets a new canvas.
test('warped Milky Way', async t => {
  const scene = new Group();
  const galaxy = buildGalaxy({ scene, seed: -42, lean: true, warpOnset: 0.73 });
  t.after(() => galaxy.dispose());
  const { root, volume, stars, sun, sample, prepare, report } = galaxy;
  const surface = volume.material;
  const { uLanes, uCloud, uWarpOnset, uEye, uNear, uInside } = surface.uniforms;

  await t.test('both layers use the same local coordinates, warp and textures', () => {
    assert.equal(root.parent, scene);
    assert.equal(root, galaxy.group);
    assert.deepEqual(sun.toArray(), [0.53, 0.0013, 0]);
    assert.equal(uWarpOnset.value, 0.73);
    for (const key of ['uEye', 'uLanes', 'uCloud', 'uWarpOnset']) {
      assert.equal(stars.material.uniforms[key], surface.uniforms[key]);
    }
    const r = report();
    assert.equal(r.seed, -42);
    assert.equal(r.lean, true);
    assert.equal(r.stars, stars.geometry.attributes.position.count);
    assert.equal(r.pointBytes, r.stars * 16);
    assert.equal(r.atlasBytes, uLanes.value.image.data.byteLength);
    assert.equal(r.cloudBytes, uCloud.value.image.data.byteLength);
    assert.deepEqual([r.width, r.height, r.targetBytes], [0, 0, 0]);
  });

  await t.test('invalid cameras, gains, quality and dimensions never start a pass', () => {
    const renderer = rendererDouble(), camera = view(), flat = new OrthographicCamera();
    assert.throws(() => sample(NaN, camera), TypeError);
    assert.throws(() => sample(0, flat), TypeError);
    assert.throws(() => prepare(renderer, flat, 320, 180), TypeError);
    for (const options of [{ quality: 0.2 }, { quality: 1.6 }, { volume: -1 }, { stars: 2 }, { opacity: NaN }]) {
      assert.throws(() => sample(0, camera, options), RangeError);
    }
    for (const args of [[0, 1], [1, 0], [1.5, 1], [1, 1, NaN], [1, 1, 0.24], [1, 1, 1.01]]) {
      assert.throws(() => prepare(renderer, camera, ...args), RangeError);
    }
    assert.equal(renderer.passes.length, 0);
    assert.equal(report().targetBytes, 0);
  });

  await t.test('only an active integration requires a perspective camera', () => {
    const renderer = rendererDouble(), camera = view(), flat = new OrthographicCamera();
    const draw = (eye, scale) => prepare(renderer, eye, 320, 180, scale);
    sample(0, camera);
    assert.equal(draw(flat, 1), false);
    assert.equal(draw(null, 1), false);
    assert.throws(() => draw(flat), TypeError);
    assert.throws(() => draw(null), TypeError);
    for (const layer of [root, volume]) {
      layer.visible = false;
      try {
        assert.equal(draw(flat), false);
        assert.equal(draw(null), false);
        assert.throws(() => draw(flat, 0), RangeError);
        assert.throws(() => prepare(renderer, flat, 0, 180, 1), RangeError);
      } finally {
        layer.visible = true;
      }
    }
    sample(0, camera, { volume: 0 });
    assert.equal(draw(flat), false);
    assert.ok(stars.visible && !volume.visible);
    sample(0, camera);
    assert.throws(() => draw(flat), TypeError);
    assert.equal(volume.material, surface);
    assert.equal(report().targetBytes, 0);
    assert.equal(renderer.passes.length, 0);
    renderer.checkRestored();
  });

  await t.test('full resolution refreshes culling after a camera turn without a new sample', () => {
    const renderer = rendererDouble(), camera = view();
    sample(0, camera);
    camera.lookAt(0, 0, 6);
    assert.equal(prepare(renderer, camera, 320, 180, 1), false);
    assert.ok(report().culled && !volume.visible && !stars.visible);
    assert.equal(prepare(renderer, new OrthographicCamera(), 320, 180), false);
    camera.lookAt(0, 0, 0);
    assert.equal(prepare(renderer, camera, 320, 180, 1), false);
    assert.ok(!report().culled && volume.visible && stars.visible && galaxy.marched);
    assert.equal(renderer.passes.length, 0);
    assert.equal(report().targetBytes, 0);
  });

  await t.test('reported integration budgets respect the shader bounds at both quality limits', () => {
    for (const quality of [0.25, 1.5]) {
      sample(0, view(), { quality });
      const { minSamples, maxSamples } = report();
      assert.ok(minSamples >= 10 && minSamples <= maxSamples && maxSamples <= 52);
    }
  });

  await t.test('full resolution and unsupported targets use the main pass without allocating a target', () => {
    const renderer = rendererDouble(), camera = view();
    sample(1, camera);
    assert.equal(prepare(renderer, camera, 320, 180, 1), false);
    assert.equal(galaxy.marched, true);
    renderer.capabilities.maxTextureSize = 128;
    assert.equal(prepare(renderer, camera, 320, 180), false);
    renderer.capabilities.maxTextureSize = 4096;
    renderer.extensions.has = () => false;
    assert.equal(prepare(renderer, camera, 320, 180), false);
    assert.equal(volume.material, surface);
    assert.equal(report().marched, true);
    assert.equal(report().prepared, false);
    assert.equal(report().targetBytes, 0);
    assert.equal(renderer.passes.length, 0);
    renderer.checkRestored();
  });

  await t.test('reuse tracks volume inputs and ignores time and independent point brightness', () => {
    const renderer = rendererDouble(), camera = view();
    const draw = (reuse = true) => prepare(renderer, camera, 901, 501, 0.625, reuse);
    sample(2, camera);
    assert.equal(draw(), true);
    assert.equal(galaxy.marched, true);
    assert.equal(report().draws, 3);
    assert.deepEqual([report().width, report().height], [564, 314]);
    const present = volume.material;
    sample(3, camera, { stars: 0 });
    assert.equal(draw(), true);
    assert.ok(galaxy.reused && galaxy.resting && !galaxy.marched);
    assert.equal(volume.material, present);
    assert.equal(report().draws, 1);
    assert.equal(report().time, 3);
    assert.equal(renderer.passes.length, 1);
    assert.equal(draw(false), true);
    assert.ok(!galaxy.reused && galaxy.marched);
    assert.equal(renderer.passes.length, 2);
    for (const mutate of [
      () => sample(4, camera, { quality: 0.75 }),
      () => sample(5, camera, { quality: 0.75, volume: 0.5 }),
      () => { camera.fov += 1; camera.updateProjectionMatrix(); },
      () => { camera.position.x += 1e-8; },
      () => { surface.needsUpdate = true; },
      () => { uLanes.value.needsUpdate = true; },
      () => { uCloud.value.needsUpdate = true; },
      () => { renderer.passes[0].proxy.material.needsUpdate = true; }
    ]) {
      mutate();
      const before = renderer.passes.length;
      assert.equal(draw(), true);
      assert.ok(galaxy.marched && !galaxy.reused);
      assert.equal(draw(), true);
      assert.ok(!galaxy.marched && galaxy.reused);
      assert.equal(renderer.passes.length, before + 1);
    }
    renderer.checkRestored();
  });

  await t.test('the rectangle retains the warped rim, one guard texel and an uncropped reference', () => {
    const renderer = rendererDouble(), camera = view();
    const draw = (crop = true) => prepare(renderer, camera, 901, 501, 0.5, true, crop);
    sample(6, camera);
    assert.equal(draw(), true);
    assert.ok(report().areaFraction > 0 && report().areaFraction < 1);
    checkRectangle(galaxy, renderer.passes.at(-1));
    assert.equal(draw(false), true);
    assert.ok(galaxy.marched && !galaxy.reused);
    assert.equal(report().areaFraction, 1);
    checkRectangle(galaxy, renderer.passes.at(-1));
    assert.equal(draw(), true);
    assert.ok(galaxy.marched && !galaxy.reused);
    assert.equal(renderer.passes.length, 3);
    const portrait = view(1.45, 0.3, 4, 501 / 901);
    root.rotation.set(0.23, -0.57, 0.41);
    try {
      sample(7, portrait);
      assert.equal(prepare(renderer, portrait, 501, 901, 0.5), true);
      assert.deepEqual([report().width, report().height], [251, 451]);
      assert.equal(volume.material.uniforms.uArea.value.x, 0);
      checkRectangle(galaxy, renderer.passes.at(-1));
    } finally {
      root.rotation.set(0, 0, 0);
    }
    camera.position.copy(sun);
    sample(8, camera);
    assert.equal(draw(), true);
    assert.equal(report().areaFraction, 1);
    assert.equal(renderer.passes.at(-1).target.scissorTest, false);
    close(report().distanceToSun, 0);
  });

  await t.test('an offset projection respects the pinned depth and an empty volume preserves the point layer', () => {
    const renderer = rendererDouble(), camera = view(0, 0, 6);
    for (const [near, far] of [[8, 10], [0.01, 1]]) {
      camera.near = near;
      camera.far = far;
      camera.setViewOffset(1440, 900, 380, 40, 820, 720);
      sample(8, camera);
      assert.equal(prepare(renderer, camera, 820, 720), true);
      assert.ok(!report().culled && galaxy.marched);
      checkRectangle(galaxy, renderer.passes.at(-1));
    }
    // The projected cylinder has just left the frame. The wider stellar bound still overlaps.
    const edge = view(3.35, 0, 4, 1);
    sample(8, edge);
    assert.equal(prepare(renderer, edge, 640, 640), false);
    assert.ok(!volume.visible && stars.visible && !galaxy.marched);
    assert.equal(report().draws, 1);
    assert.equal(renderer.passes.length, 2);
    sample(8, edge, { stars: 0 });
    assert.equal(prepare(renderer, edge, 640, 640), false);
    assert.ok(report().culled);
    assert.equal(report().draws, 0);
    assert.equal(renderer.passes.length, 2);
  });

  await t.test('visibility follows camera and parent changes between sampling and preparation', () => {
    const renderer = rendererDouble(), camera = view();
    const rig = new Group();
    rig.add(camera);
    const draw = () => prepare(renderer, camera, 640, 360);
    camera.lookAt(0, 0, 6);
    sample(9, camera);
    assert.ok(report().culled && !volume.visible && !stars.visible);
    assert.equal(draw(), false);
    assert.equal(report().draws, 0);
    assert.equal(report().areaFraction, 0);
    assert.ok(!galaxy.marched && !galaxy.reused);
    assert.equal(renderer.passes.length, 0);
    camera.lookAt(0, 0, 0);
    assert.equal(draw(), true);
    assert.ok(!report().culled && volume.visible && stars.visible);
    rig.position.z = 30;
    assert.equal(draw(), true);
    assert.ok(volume.visible && !stars.visible);
    close(uEye.value.z, 34);
    close(report().distanceToSun, new Vector3(0, 0, 34).distanceTo(sun));
    rig.position.z = 0;
    scene.position.set(-sun.x, -sun.y, 4);
    try {
      assert.equal(draw(), true);
      close(uEye.value.distanceTo(sun), 0);
      assert.equal(uNear.value, 1);
      assert.equal(uInside.value, 1);
      assert.ok(stars.visible);
    } finally {
      scene.position.set(0, 0, 0);
    }
    camera.position.x = 50;
    assert.equal(draw(), false);
    assert.ok(report().culled && !volume.visible && !stars.visible);
    assert.equal(prepare(renderer, camera, 640, 360, 0.5, true, false), true);
    assert.equal(report().areaFraction, 1);
    assert.equal(report().culled, false);
    camera.position.x = 0;
    sample(10, camera, { volume: 0 });
    assert.equal(draw(), false);
    assert.ok(!volume.visible && stars.visible);
    assert.equal(report().draws, 1);
    root.visible = false;
    try {
      sample(11, camera);
      assert.equal(draw(), false);
      assert.equal(report().draws, 0);
      assert.equal(report().areaFraction, 0);
    } finally {
      root.visible = true;
    }
  });

  await t.test('a hidden volume stays off until the client restores it or samples again', () => {
    const renderer = rendererDouble(), camera = view();
    const draw = () => prepare(renderer, camera, 320, 180);
    sample(0, camera);
    volume.visible = false;
    assert.equal(draw(), false);
    assert.ok(!volume.visible && stars.visible && !galaxy.marched);
    camera.lookAt(0, 0, 6);
    assert.equal(draw(), false);
    assert.ok(report().culled && !stars.visible);
    camera.lookAt(0, 0, 0);
    assert.equal(draw(), false);
    assert.ok(!volume.visible && stars.visible && !galaxy.reused);
    assert.equal(renderer.passes.length, 0);
    volume.visible = true;
    assert.equal(draw(), true);
    volume.visible = false;
    sample(1, camera);
    assert.equal(draw(), true);

    stars.visible = false;
    assert.equal(draw(), true);
    assert.ok(volume.visible && !stars.visible);
    camera.lookAt(0, 0, 6);
    assert.equal(draw(), false);
    camera.lookAt(0, 0, 0);
    assert.equal(draw(), true);
    assert.ok(volume.visible && !stars.visible);
    sample(1, camera);
    assert.equal(draw(), true);
    assert.ok(stars.visible);

    // Empty scissor, but the wider stellar bound still touches the view.
    const edge = view(3.35, 0, 4, 1);
    sample(2, edge);
    assert.equal(prepare(renderer, edge, 640, 640), false);
    assert.ok(!volume.visible && stars.visible && !report().culled);
    edge.position.x = 0;
    assert.equal(prepare(renderer, edge, 640, 640), true);
    assert.ok(volume.visible && stars.visible);
    renderer.checkRestored();
  });

  await t.test('a failed pass restores the renderer and cannot be reused after recovery', () => {
    const renderer = rendererDouble(), camera = view();
    const draw = (reuse = true) => prepare(renderer, camera, 640, 360, 0.5, reuse);
    sample(12, camera);
    assert.ok(draw());
    renderer.fail = true;
    assert.throws(() => draw(false), /Simulated draw failure/);
    renderer.checkRestored();
    assert.equal(volume.material, surface);
    assert.ok(!galaxy.marched && !galaxy.reused);
    renderer.fail = false;
    assert.ok(draw() && galaxy.marched);
    assert.ok(draw() && galaxy.reused);
    const previous = renderer.domElement;
    previous.dispatchEvent(new Event('webglcontextrestored'));
    assert.ok(draw() && galaxy.marched);
    renderer.domElement = new EventTarget();
    assert.ok(draw() && galaxy.marched);
    assert.equal(getEventListeners(previous, 'webglcontextrestored').length, 0);
    assert.equal(getEventListeners(renderer.domElement, 'webglcontextrestored').length, 1);
    assert.ok(draw() && galaxy.reused);
    renderer.checkRestored();
  });

  await t.test('disposal releases each object once and detaches the context listener', () => {
    const renderer = rendererDouble(), camera = view();
    sample(13, camera);
    assert.ok(prepare(renderer, camera, 640, 360));
    const { target, proxy } = renderer.passes[0];
    const released = watchDisposal(target, proxy.material, volume.material, surface,
      volume.geometry, stars.geometry, stars.material, uCloud.value, uLanes.value);
    galaxy.dispose();
    galaxy.dispose();
    sample(14, camera);
    assert.equal(prepare(renderer, camera, 640, 360), false);
    assert.equal(getEventListeners(renderer.domElement, 'webglcontextrestored').length, 0);
    assert.equal(root.parent, null);
    assert.equal(root.children.length, 0);
    const r = report();
    assert.ok(r.closed && !r.prepared && !r.marched && !r.reused);
    assert.deepEqual([r.draws, r.width, r.height, r.targetBytes], [0, 0, 0, 0]);
    released();
  });
});
