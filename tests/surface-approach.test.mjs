import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as T from 'three';
import { createSurfaceApproach, fadeNearCamera } from '../engine/surface-approach.js';

const near = (a, b, tolerance, note) => assert.ok(Math.abs(a - b) <= tolerance, `${note ?? ''} ${a} against ${b}`);

test('One zoom value leads from the framed view to the same closest point for every body', () => {
  for (const radius of [0.02, 0.44, 1.5, 700]) for (const span of [1.6, 5, 40]) {
    const way = createSurfaceApproach().set(radius, radius * span);
    assert.ok(way.open);
    near(way.distance(0.8) / radius, span, 1e-9);
    near(way.distance(way.closestZoom) / radius, 1.28, 1e-9);
    assert.equal(way.distance(0), way.distance(way.closestZoom), 'nothing leads lower');
    // The speed is the one of a distance in proportion to the zoom, so the start has no jolt.
    near((way.distance(0.8) - way.distance(0.8 - 1e-5)) / 1e-5 / (radius * span / 0.8), 1, 1e-3);
    // Every notch takes the same share of the height.
    const heights = [0.7, 0.35, 0.175].map(z => z > way.closestZoom && way.distance(z) - radius).filter(Boolean);
    if (heights.length === 3) near(heights[0] / heights[1], heights[1] / heights[2], 1e-9);
    for (const zoom of [0.75, 0.4, way.closestZoom]) if (zoom >= way.closestZoom)
      near(way.zoomAt(way.distance(zoom)), zoom, 1e-9, 'the way back');
  }
});

test('Pace, progress and fade are at rest in the framed view', () => {
  const way = createSurfaceApproach().set(1.5, 7.5), fade = { x: 9, y: 9 };
  assert.deepEqual([way.pace(1), way.progress(1)], [1, 0]);
  assert.deepEqual(way.fade(1, fade), { x: 0, y: 1 });
  near(way.pace(0), 0.28 * 1.5 / 6, 1e-9);
  near(way.progress(0), 1, 1e-9);
  way.fade(0, fade);
  const seen = depth => Math.min(1, Math.max(0, fade.x * depth + fade.y)), height = 0.28 * 1.5;
  assert.equal(seen(height), 1, 'the surface below the camera is never faded');
  near(seen(0.60 * height), 1, 1e-9);
  near(seen(0.35 * height), 0, 1e-9);
  // The near plane of the guide cuts nothing that can still be seen, once the camera is a little way down.
  for (const [radius, distance] of [[0.44, 5], [1.5, 7.5], [2.8, 12]]) {
    way.set(radius, distance);
    for (let zoom = way.closestZoom; zoom < way.from; zoom *= 1.03) {
      way.fade(zoom, fade);
      if (way.progress(zoom) > 0.06) assert.equal(seen(Math.min(0.08, 0.3 * (way.distance(zoom) - radius))), 0, `${radius}, zoom ${zoom}`);
    }
  }
  assert.throws(() => way.fade(0, fade, { begin: 0.3, end: 0.3 }), RangeError);
  way.set(1.5, 7.5);
  // Just below the start nothing is close enough to change.
  way.fade(0.799, fade);
  assert.ok(seen(0.1) > 0.99);
});

test('A covered body keeps its distance and a tight frame has no way down', () => {
  const way = createSurfaceApproach().set(1, 6, 3.4);
  near(way.distance(0), 3.4, 1e-9);
  assert.equal(createSurfaceApproach().set(1, 6, 1.1).distance(0), 1.28, 'the limit is never undercut');
  way.set(1, 1.2);
  assert.deepEqual([way.open, way.closestZoom, way.pace(0), way.progress(0)], [false, 0.8, 1, 0]);
  assert.throws(() => way.set(0, 3), RangeError);
  for (const wrong of [[Infinity, 10], [1, 6, NaN], [NaN, 6]]) assert.throws(() => way.set(...wrong), RangeError);
  assert.throws(() => createSurfaceApproach({ closest: 1 }), RangeError);
});

test('The fade wraps custom and built-in materials once and shares one setting', () => {
  const setting = { value: new T.Vector2(0, 1) };
  const glow = new T.ShaderMaterial({ transparent: true, fragmentShader: 'void main() { if (false) return; gl_FragColor = vec4(1.0); }' });
  const solid = new T.ShaderMaterial({ fragmentShader: 'void main(){ gl_FragColor = vec4(1.0); }' });
  const pre = new T.ShaderMaterial({ transparent: true, premultipliedAlpha: true });
  for (const m of [glow, solid, pre]) {
    assert.equal(fadeNearCamera(m, setting), m);
    const once = m.fragmentShader;
    fadeNearCamera(m, setting);
    assert.equal(m.fragmentShader, once);
    assert.equal(m.uniforms.uNearFade, setting);
    assert.equal(once.match(/void main\(/g).length, 1);
  }
  assert.match(glow.fragmentShader, /gl_FragColor\.a \*=/);
  assert.match(pre.fragmentShader, /gl_FragColor \*=/);
  assert.match(solid.fragmentShader, /discard/);
  const line = new T.LineBasicMaterial({ transparent: true }), plainKey = line.customProgramCacheKey();
  fadeNearCamera(line, setting);
  assert.notEqual(line.customProgramCacheKey(), plainKey);
  const shader = { uniforms: {}, fragmentShader: 'void main() {}' };
  line.onBeforeCompile(shader);
  assert.equal(shader.uniforms.uNearFade.value, setting.value);
  assert.match(shader.fragmentShader, /mainBeforeFade/);
  assert.throws(() => fadeNearCamera(new T.ShaderMaterial(), {}), TypeError);
  assert.throws(() => fadeNearCamera(new T.RawShaderMaterial(), setting), TypeError);
  // What is gone is dropped before the shader runs.
  assert.match(glow.fragmentShader, /void main\(\) \{\s*if \([^;]* <= 0\.0\) discard;\s*mainBeforeFade\(\);/);

  // A later setting takes over, and a clone can have its own.
  const other = { value: new T.Vector2(0, 0.5) }, text = solid.fragmentShader;
  fadeNearCamera(solid, other);
  assert.equal(solid.uniforms.uNearFade, other);
  assert.equal(solid.fragmentShader, text);
  const version = line.version;
  fadeNearCamera(line, other);
  assert.ok(line.version > version);
  const again = { uniforms: {}, fragmentShader: 'void main() {}' };
  // A program that is linked already keeps its list of uniforms. It gets the new setting without a second compile.
  assert.equal(shader.uniforms.uNearFade.value, other.value);
  line.onBeforeCompile(again);
  assert.equal(again.uniforms.uNearFade.value, other.value);
  // Another wrapper asks for the key with a stand-in that hides its own callback, as Recede does.
  const bareKey = line.customProgramCacheKey(), mine = () => {}, original = line.onBeforeCompile;
  line.onBeforeCompile = mine;
  assert.equal(line.customProgramCacheKey.call(Object.create(line, { onBeforeCompile: { value: original } })), bareKey);
  line.onBeforeCompile = original;
  // Two materials of one kind with callbacks of their own must not share a program, a plain one neither.
  const own = [null, s => { s.vertexShader = 'a'; }, s => { s.vertexShader = 'b'; }].map(callback => {
    const m = new T.MeshBasicMaterial();
    if (callback) m.onBeforeCompile = callback;
    return fadeNearCamera(m, setting);
  });
  assert.equal(new Set(own.map(m => m.customProgramCacheKey())).size, 3);
  assert.equal(own[0].customProgramCacheKey(), fadeNearCamera(new T.MeshBasicMaterial(), setting).customProgramCacheKey());
  // The next program of a material that has become see-through fades instead of dissolving.
  const turned = own[0], fragment = () => { const s = { uniforms: {}, fragmentShader: 'void main() {}' }; turned.onBeforeCompile(s); return s.fragmentShader; };
  assert.match(fragment(), /fract/);
  turned.transparent = true;
  assert.match(fragment(), /gl_FragColor\.a \*=/);
  const copy = fadeNearCamera(solid.clone(), setting), thin = fadeNearCamera(line.clone(), setting);
  assert.equal(copy.uniforms.uNearFade, setting);
  assert.equal(copy.fragmentShader, text);
  assert.equal(solid.uniforms.uNearFade, other);
  const bare = { uniforms: {}, fragmentShader: 'void main() {}' };
  thin.onBeforeCompile(bare);
  assert.equal(bare.uniforms.uNearFade.value, setting.value);
});
