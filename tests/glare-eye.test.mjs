// Run with node --test tests/glare-eye.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, ShaderMaterial, Vector2, Vector3 } from 'three';
import { LensGlare } from '../engine/glare.js';
import { discVeil, eyeSpread, veilReach } from '../engine/point-spread.js';

const D = Math.PI / 180;
test('the spread of the eye keeps all light', () => {
  let sum = 0, a = 0;
  for (let i = 1; i <= 20000; i++) {
    const b = 1e-5 * 9e6 ** (i / 20000), m = (a + b) / 2;
    sum += eyeSpread(m, true) * 2 * Math.PI * Math.sin(m * D) * (b - a) * D; a = b;
  }
  assert.ok(Math.abs(sum - 1) < .005, String(sum));
});

test('a disc is the sum of its points', () => {
  const direct = (x, r) => {
    let v = 0;
    for (let i = 0; i < 200; i++) for (let j = 0; j < 200; j++) {
      const q = r * Math.sqrt((i + .5) / 200), p = Math.PI * ((j + .5) / 200) ** 2;
      v += eyeSpread(Math.sqrt(x * x + q * q - 2 * x * q * Math.cos(p))) * 2 * (j + .5) / 200 / 200 / 200;
    }
    return v;
  };
  for (const [r, away, limit] of [[.005, .2, .05], [.267, .2, .07], [.267, 2, .03], [2, .2, .06], [8, 2, .03]])
    assert.ok(Math.abs(discVeil(r + away, r) / direct(r + away, r) - 1) < limit, `${r} ${away}`);
  assert.ok(discVeil(veilReach(3), 0) * 3 < .0011);
  // Next to the rim the approximation is highest. There the veil stays far below the disc itself, so no ring appears.
  for (const [r, limit] of [[.267, .22], [1, .09], [5, .04]]) {
    const own = (180 / Math.PI) ** 2 / (Math.PI * r * r), rim = discVeil(r * 1.001, r);
    assert.ok(rim < own * .27 && discVeil(r * .999, r) < own * .06);
    assert.ok(Math.abs(discVeil(r * 1.05, r) / direct(r * 1.05, r) - 1) < limit, String(r));
  }
});

const final = () => new ShaderMaterial({
  uniforms: { sceneZ: { value: null }, beauty: { value: null }, pixel: { value: new Vector2() } },
  vertexShader: 'void main(){gl_Position=vec4(0.);}',
  fragmentShader: 'float invZ(float raw){return raw;}\nvoid main(){vec3 c;c*=vec3(1.+grade.z*.12,1.,1.-grade.z*.12);}'
});

test('a light with a position and one with a direction give the same veil', () => {
  const glare = new LensGlare({ response: 'eye', maxLights: 1 }).attach({ final: final() }), camera = new PerspectiveCamera(40, 1.6, .1, 100);
  camera.updateMatrixWorld();
  const E = 3, radius = .5, seen = light => { glare.cut(); glare.update(camera, [light]); return [glare.uniforms.saltGlareLight.value[0].x, glare.uniforms.saltGlareAngle.value.x]; };
  const far = seen({ direction: [0, 0, -1], intensity: E, angularRadius: Math.atan(radius / 50) });
  for (const d of [20, 50]) assert.ok(Math.abs(seen({ position: [0, 0, -d], radius, intensity: E * (d * d + radius * radius) / 64 })[0] / far[0] - 1) < 1e-6);
  assert.ok(Math.abs(seen({ position: [0, 0, -50], radius, intensity: 1 })[1] / far[1] - 1) < 1e-6);
  glare.dispose();
});

test('the veil follows from the light, and the response changes on a running lens', () => {
  const lens = { final: final() }, other = final(), text = lens.final.fragmentShader;
  const glare = new LensGlare({ response: 'eye', maxLights: 1 }).attach(lens);
  assert.match(lens.final.fragmentShader, /saltDiscVeil/);
  // It ends where the exposed picture no longer shows it.
  assert.match(lens.final.fragmentShader, /float gain=timeExposure;[^]*reach=saltGlareEye\.w\*sqrt\(gain\*/);
  const camera = new PerspectiveCamera(40, 1.6, .1, 100), sun = { direction: new Vector3(0, 0, -1), color: [1, .5, .25], angularRadius: 1 * D };
  camera.updateMatrixWorld();
  const light = intensity => { sun.intensity = intensity; glare.cut(); glare.update(camera, [sun]); return glare.uniforms.saltGlareLight.value[0].toArray(); };
  const one = light(3), ten = light(30);
  assert.ok(Math.abs(one[0] - 3) < 1e-6 && Math.abs(one[2] - .75) < 1e-6 && Math.abs(ten[0] / one[0] - 10) < 1e-6);
  assert.ok(Math.abs(glare.uniforms.saltGlareAngle.value.x - 1) < 1e-6);
  assert.ok(Math.abs(glare.uniforms.saltGlareEye.value.x - 2 * Math.tan(20 * D)) < 1e-6);
  // The app draws frames without glare with another material. A change has to reach the one that carries it.
  const patched = lens.final; lens.final = other;
  glare.response = 'image';
  assert.ok(patched.fragmentShader.includes('saltGlareGhost') && !patched.fragmentShader.includes('saltDiscVeil') && !patched.uniforms.saltGlareEye);
  assert.ok(!other.fragmentShader.includes('saltGlare'));
  assert.ok(light(1e6)[0] < 2);
  glare.response = 'eye'; glare.scatter = .4; glare.rays = .7;
  assert.deepEqual(glare.uniforms.saltGlareEye.value.toArray().slice(1, 3), [.4, .7], 'a paused view needs no update()');
  glare.response = 'image'; glare.response = 'eye';
  assert.deepEqual(glare.uniforms.saltGlareEye.value.toArray().slice(1, 3), [.4, .7]);
  assert.throws(() => { glare.response = 'none'; }, RangeError);
  assert.throws(() => { glare.rays = 2; }, RangeError);
  glare.dispose();
  assert.equal(patched.fragmentShader, text);
});
