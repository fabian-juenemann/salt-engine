// CPU checks only. Run node --test tests/resolved-galaxy.test.mjs from Salt.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, Vector3 } from 'three';
import { createResolvedGalaxy, buildGalaxyField, isGalaxyField } from '../engine/resolved-galaxy.js';

const eye = new Vector3(.38, .08, .014);
const examples = [
  {seed: 1, type: -5, thickness: .57}, {seed: 2, type: -1},
  {seed: 3, type: 4}, {seed: 9, type: 20}, {seed: 5, type: 11}
];
function fixture(t, options = {}) {
  const model = createResolvedGalaxy({count: 2900, ...options});
  t.after(() => model.dispose());
  return model;
}
const stars = m => m.stars.geometry.attributes;
const atlas = m => m.stars.material.uniforms.uDisc.value.image.data;

test('all five families regenerate exactly and share one prefix across quality settings', t => {
  const full = fixture(t), lean = fixture(t, {lean: true, count: 731});
  const address = [atlas(full), stars(full).position.array, stars(full).aStar.array];
  const families = new Set();
  for (const record of examples) {
    full.resolve(record);
    lean.resolve(record);
    families.add(full.family);
    assert.equal(lean.family, full.family);
    assert.deepEqual(atlas(lean), atlas(full));
    for (const name of ['position', 'aStar']) {
      const attr = stars(lean)[name];
      assert.deepEqual(attr.array, stars(full)[name].array.subarray(0, attr.array.length));
    }
    const before = stars(lean).position.array.slice();
    lean.resolve({...record, seed: record.seed + 27});
    assert.notDeepEqual(stars(lean).position.array, before);
    lean.resolve(record);
    assert.deepEqual(stars(lean).position.array, before);
    full.sample(eye, 780, 1, 420);
    assert.deepEqual(full.stars.geometry.drawRange, {start: 0, count: 420});
    full.sample(eye, 780);
    assert.equal(full.stars.geometry.drawRange.count, full.count);
    assert.equal(full.root.children.filter(c => c.visible).length, 2);
    assert.equal(atlas(full), address[0]);
    assert.equal(stars(full).position.array, address[1]);
    assert.equal(stars(full).aStar.array, address[2]);
    assert.equal(full.atlasBytes, address[0].byteLength);
    assert.equal(full.pointBytes, 8 * full.count);
  }
  assert.deepEqual(families, new Set(['elliptical', 'lenticular', 'spiral', 'barred', 'irregular']));
});

test('early, late and unclassified records accept nullable catalogue fields', t => {
  const model = fixture(t, {count: 0});
  const unresolved = {seed: 268435461, family: null, type: null, thickness: null, early: null};
  model.resolve(unresolved);
  const family = model.family;
  model.resolve({...unresolved, type: 98});
  assert.equal(model.family, family);
  model.resolve({...unresolved, early: true});
  assert.ok(['elliptical', 'lenticular'].includes(model.family));
  model.resolve({...unresolved, early: false});
  assert.ok(['spiral', 'barred', 'irregular'].includes(model.family));
  model.resolve({...unresolved, type: 0});
  assert.equal(model.family, 'lenticular');
  model.resolve({...unresolved, type: -4});
  assert.equal(model.family, 'lenticular');
  model.sample(eye, 600);
  assert.ok(!model.stars.visible && model.root.visible);
});

test('populations have real depth, an oblate envelope and distinct gas and dust', t => {
  const model = fixture(t, {count: 5600});
  for (const record of examples) {
    model.resolve(record);
    const {position, aStar} = stars(model);
    let above = 0, blue = 0, x2 = 0, z2 = 0;
    const point = new Vector3();
    for (let i = 0; i < model.count; i++) {
      point.fromBufferAttribute(position, i);
      assert.ok(model.stars.geometry.boundingSphere.containsPoint(point));
      x2 += point.x * point.x;
      z2 += point.z * point.z;
      if (point.z > 0) above++;
      if (aStar.getY(i) > .6) blue++;
    }
    assert.ok(above > .35 * model.count && above < .65 * model.count);
    assert.ok(z2 > .0001 * x2);
    const data = atlas(model);
    if (model.family === 'elliptical') {
      assert.ok(Math.abs(Math.sqrt(z2/x2) - record.thickness) < .045);
      assert.equal(blue, 0);
      assert.ok(data.every(value => !value));
    } else {
      assert.ok(data.some((v, i) => i % 4 === 2 && v > 4));
      if (model.family === 'lenticular') assert.ok(blue < .12 * model.count);
      else {
        assert.ok(blue > .15 * model.count);
        assert.ok(data.some((v, i) => i % 4 === 3 && v > 4));
      }
    }
  }
});

test('sampling through a transformed centre keeps a continuous local eye and light', t => {
  const model = fixture(t);
  const scene = new Group();
  scene.position.set(412, 77, -369);
  scene.rotation.set(.31, .22, -.45);
  scene.add(model.root);
  model.root.position.set(.672, -.925, .9);
  model.root.rotation.set(-.7, .39, .87);
  model.root.scale.setScalar(.006);
  const {uEye, uStars} = model.stars.material.uniforms;
  for (const record of [examples[0], examples[2], examples[4]]) {
    model.resolve(record);
    let last = 0;
    for (let i = -112; i <= 112; i++) {
      const expected = new Vector3(i / 100, .1 * Math.sin(i / 30), i / 2300);
      model.sample(model.root.localToWorld(expected.clone()), 680);
      assert.ok(model.root.visible && model.stars.visible);
      assert.ok(uEye.value.distanceTo(expected) < 1e-8);
      assert.ok(uStars.value.every(Number.isFinite));
      if (i > -112) assert.ok(Math.abs(last - uStars.value[2]) < .02);
      last = uStars.value[2];
    }
    model.sample(eye, 780, 0);
    assert.ok(!model.root.visible);
    model.clear();
    model.sample(eye, 780);
    assert.equal(model.family, null);
    assert.ok(!model.root.visible);
    assert.equal(model.stars.geometry.drawRange.count, 0);
  }
  model.dispose();
  assert.equal(scene.children.length, 0);
});

test('bad input does not replace the active body and disposal releases each resource once', t => {
  assert.throws(() => createResolvedGalaxy({count: -1}), RangeError);
  assert.throws(() => createResolvedGalaxy({count: 250001}), RangeError);
  const model = fixture(t);
  model.resolve(examples[1]);
  const before = stars(model).position.array.slice();
  for (const record of [{}, {seed: .5}, {seed: Infinity}, {seed: 2, thickness: 0},
    {seed: 2, thickness: NaN}, {seed: 2, type: 'E'}, {seed: 2, early: 1}, {seed: 2, family: 'gas'}]) {
    assert.throws(() => model.resolve(record), RangeError);
  }
  assert.equal(model.family, 'lenticular');
  assert.deepEqual(stars(model).position.array, before);
  assert.throws(() => model.sample(eye, 0), RangeError);
  assert.throws(() => model.sample(eye, 520, 1, NaN), RangeError);
  const objects = new Set([model.stars.material.uniforms.uDisc.value]);
  for (const child of model.root.children) {
    objects.add(child.geometry);
    objects.add(child.material);
  }
  const disposed = [];
  for (const item of objects) item.addEventListener('dispose', () => disposed.push(item));
  model.dispose();
  model.dispose();
  assert.equal(disposed.length, objects.size);
  assert.equal(new Set(disposed).size, objects.size);
  assert.throws(() => model.resolve(examples[2]), /disposed/);
});

test('prepared fields match synchronous output and bad provenance never reaches the active buffers', t => {
  const options = {lean: true, count: 857};
  const record = {seed: 9, type: 20, family: 'spiral', early: false, thickness: .16};
  const model = fixture(t, options);
  const field = buildGalaxyField(record, options);
  model.resolve(record);
  const position = stars(model).position.array.slice();
  assert.deepEqual(position, field.position);
  assert.deepEqual(stars(model).aStar.array, field.light);
  assert.deepEqual(atlas(model), field.pixels);
  model.resolve(examples[0]);
  const prior = stars(model).position.array.slice();
  const altered = [
    {version: 0}, {seed: 10}, {type: 8}, {family: 'spiral'}, {sourceFamily: null}, {early: true},
    {thickness: .2}, {count: 858}, {lean: false}, {size: 128}, {pixels: new Uint8Array(0)},
    {position: new Uint16Array(field.position.length)}, {light: new Uint8Array(field.light.length + 1).subarray(1)}
  ];
  for (const change of altered) {
    const bad = {...field, ...change};
    assert.equal(isGalaxyField(record, bad, options), false);
    assert.throws(() => model.resolve(record, bad), RangeError);
    assert.deepEqual(stars(model).position.array, prior);
    assert.equal(model.family, 'elliptical');
  }
  model.resolve(record, field);
  field.position.fill(0);
  assert.deepEqual(stars(model).position.array, position);
});

test('field validation returns false on matching but malformed worker metadata',()=>{
  const record={seed:42},params={count:0};
  const field=buildGalaxyField(record,params);
  for (const change of [{seed:1.5},{thickness:2},{type:4.7},{early:1}]) {
    const bad={...record,...change};
    assert.equal(isGalaxyField(bad,{...field,...change},params),false);
    assert.throws(()=>buildGalaxyField(bad,params),RangeError);
  }
  assert.equal(isGalaxyField({...record,family:'other'},{...field,sourceFamily:'other'},params),false);
  assert.equal(isGalaxyField(record,{...field,lean:0},{...params,lean:0}),false);
});
