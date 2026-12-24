// Run with node --test tests/sky-lut.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { createSkyLUT } from '../engine/sky-lut.js';

const D = Math.PI / 180;
const to = (zenith, azimuth) => new Vector3(Math.sin(zenith * D) * Math.cos(azimuth * D), Math.cos(zenith * D), Math.sin(zenith * D) * Math.sin(azimuth * D));
// Sun elevation, zenith angle, azimuth from the sun, radiance rgb per unit sunlight: a Monte Carlo calculation of all
// orders of scattering in the same air, itself checked against test problem 2 of DISORT (docs/sky-lut.md).
const EXACT = [
  [60, 0, 0, [.007601, .01575, .03634]], [60, 75, 90, [.01762, .03667, .07651]], [30, 88, 90, [.04871, .07081, .08485]],
  [10, 45, 180, [.005117, .009599, .01985]], [3, 75, 0, [.02711, .02182, .02204]], [0, 45, 90, [.001789, .001696, .00281]]
];

test('the sky of the CPU model stays near the exact calculation from noon to sunset', () => {
  const sky = createSkyLUT(null, { sunIntensity: 1 });
  let sum = 0;
  for (const [sun, zenith, azimuth, exact] of EXACT) {
    sky.setSun([Math.cos(sun * D), Math.sin(sun * D), 0]).update();
    sky.sample(to(zenith, azimuth)).toArray().forEach((v, i) => {
      const off = Math.abs(v / exact[i] - 1);
      sum += off;
      assert.ok(off < .045, `sun ${sun}, zenith ${zenith}, channel ${i}: ${(off * 100).toFixed(1)} %`);
    });
  }
  assert.ok(sum / EXACT.length / 3 < .02, `mean ${sum / EXACT.length / 3}`);
  sky.dispose();
});

test('clear air over a black ground gives back no more light than it takes in', () => {
  const sky = createSkyLUT(null, { sunIntensity: 1, ozone: 0, mie: 0, groundAlbedo: 0, sunDirection: [Math.cos(.7), Math.sin(.7), 0] });
  let down = 0;
  for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) { const c = (i + .5) / 24; down += sky.sample(to(Math.acos(c) / D, 180 * (j + .5) / 24)).b * c * 2 * Math.PI / 576; }
  const direct = sky.sunColor.b * Math.sin(.7);
  assert.ok(down > .1 && down + direct < Math.sin(.7), `${down} ${direct}`);
  sky.dispose();
});

test('the light on the ground rises smoothly with its albedo, up to a white ground', () => {
  const light = [0, .3, .6, .85, 1].map(groundAlbedo => {
    const sky = createSkyLUT(null, { groundAlbedo }), out = [.9, .3, .1, 0].map(c => [...sky._model.onGround(c)]);
    sky.dispose(); return out;
  });
  // Air returns a part of the light. Its share stays below a third, so a white ground gets at most half as much again.
  for (let c = 0; c < 4; c++) for (let j = 0; j < 3; j++) {
    const v = light.map(l => l[c][j]);
    for (let i = 1; i < 5; i++) assert.ok(v[i] > v[i - 1] && v[i] < v[i - 1] * 1.07, `${c} ${j}: ${v}`);
  }
  // Solved with twelve passes instead of three, the default ground gets .8757, .8405, .8226 and .0764, .0567, .0562.
  [[0, [.8757, .8405, .8226]], [2, [.0764, .0567, .0562]]].forEach(([c, rgb]) => rgb.forEach((v, j) => assert.ok(Math.abs(light[1][c][j] / v - 1) < .025)));
});

// A stand-in that records what is drawn into which images.
const fake = (float = true) => {
  const draws = []; let target = null;
  return { draws, autoClear: true, extensions: { has: () => float }, getContext: () => ({}), getRenderTarget: () => target, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    setRenderTarget(t) { target = t; },
    render(mesh) { const u = mesh.material.uniforms; draws.push({ name: mesh.material.name, target, order: u.skyOrder.value, reads: ['skyMSLUT', 'skyUpLUT', 'skySideLUT', 'skyUpUpLUT'].map(k => u[k].value) }); } };
};
test('the passes of the scattered light never read the images they write', () => {
  const gl = fake(), sky = createSkyLUT(gl), light = gl.draws.filter(d => d.name === 'Salt sky multiple scattering');
  assert.deepEqual(light.map(d => d.order), [0, 1, 2, 3, 4]);
  for (const d of light) for (const t of d.target.textures) assert.ok(!d.reads.includes(t));
  const last = gl.draws.at(-1);
  assert.deepEqual(last.reads, light.at(-1).target.textures);
  assert.equal(sky.multiScatteringLUT, light.at(-1).target.textures[0]);
  // The row above the 32 heights holds the light on the ground.
  assert.deepEqual([sky._targets.multiScattering.width, sky._targets.multiScattering.height], [32, 33]);
  gl.draws.length = 0; sky.setSun([1, .2, 0]).update();
  assert.deepEqual(gl.draws.map(d => d.name), ['Salt sky view', 'Salt aerial perspective']);
  sky.dispose();
  assert.equal(sky.uniforms.skyUpLUT.value, null);
});
test('an 8-bit fallback keeps one image and one pass', () => {
  const gl = fake(false), sky = createSkyLUT(gl);
  assert.equal(gl.draws.filter(d => d.name === 'Salt sky multiple scattering').length, 1);
  assert.equal(sky._targets.multiScattering.textures.length, 1);
  sky.dispose();
});
