// Run with node --test tests/shader-patch.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { MeshBasicMaterial, ShaderMaterial } from 'three';
import { hookMaterial, materialHooks, previewMaterial } from '../engine/material-hooks.js';
import { patchMaterial, clearShaderPatchMisses, getShaderPatchMisses } from '../engine/shader-patch.js';

const marker = '#include <color_fragment>';
const red = 'diffuseColor.r = 1.;';
const green = 'diffuseColor.g = 1.;';
const fragment = m => previewMaterial(m).fragmentShader;
const key = m => m.customProgramCacheKey();

test('distinct edits use distinct programs and equivalent materials can share one', () => {
  const a = new MeshBasicMaterial(), b = new MeshBasicMaterial(), c = new MeshBasicMaterial();
  for (const [m, colour, label] of [[a, red, 'first'], [b, green, 'second'], [c, red, 'third']]) {
    const version = m.version;
    assert.equal(patchMaterial(m, 'fragment', marker, colour, {label}), true);
    assert.equal(m.version, version + 1);
    assert.ok(fragment(m).includes(colour));
  }
  assert.notEqual(key(a), key(b));
  assert.equal(key(a), key(c));
  assert.equal(fragment(a), fragment(c));
  assert.equal(new Set([key(a), key(b), key(c)]).size, 2);
});

test('the stage, exact anchor, replacement and order participate in the key', () => {
  const make = (stage, from, to) => {
    const m = new MeshBasicMaterial();
    patchMaterial(m, stage, from, to);
    return key(m);
  };
  const names = [
    make('vertex', '#include <common>', '// same'),
    make('fragment', '#include <common>', '// same'),
    make('fragment', marker, '// same'),
    make('fragment', marker, '// |~'),
    make('fragment', marker, '// \\u007c\\u007e')
  ];
  assert.equal(new Set(names).size, names.length);
  const a = new MeshBasicMaterial(), b = new MeshBasicMaterial();
  for (const [m, order] of [[a, [red, green]], [b, [green, red]]]) {
    for (const text of order) patchMaterial(m, 'fragment', marker, marker + '\n' + text);
  }
  assert.notEqual(fragment(a), fragment(b));
  assert.notEqual(key(a), key(b));
  const old = key(a);
  patchMaterial(a, 'fragment', marker, marker + '\n' + green);
  assert.notEqual(old, key(a));
  assert.equal(fragment(a).split(green).length - 1, 2);
});

test('creator callbacks remain lazy and their dynamic key survives subsequent edits', () => {
  const m = new MeshBasicMaterial();
  let calls = 0;
  m.userData.pass = 'a';
  m.customProgramCacheKey = function () { return this.userData.pass + this.onBeforeCompile.toString(); };
  m.onBeforeCompile = function (shader, renderer) {
    calls++;
    assert.equal(this, m);
    assert.equal(renderer.name, 'test');
    shader.fragmentShader = shader.fragmentShader.replace(marker, '// creator');
  };
  patchMaterial(m, 'fragment', '// creator', red);
  const first = key(m);
  m.userData.pass = 'b';
  assert.notEqual(key(m), first);
  const before = key(m);
  patchMaterial(m, 'fragment', red, green);
  assert.notEqual(key(m), before);
  assert.equal(calls, 0);
  assert.ok(previewMaterial(m, {name:'test'}).fragmentShader.includes(green));
  assert.equal(calls, 1);
});

test('a Salt effect can be removed without losing a later literal edit', () => {
  const m = new MeshBasicMaterial();
  const extra = hookMaterial(m, 'review-light', patch => patch.fragment('opaque_fragment', '// other'));
  patchMaterial(m, 'fragment', marker, red);
  const shared = key(m);
  assert.ok(fragment(m).includes('// other'));
  assert.ok(extra.remove());
  assert.notEqual(key(m), shared);
  assert.ok(!fragment(m).includes('// other'));
  assert.ok(fragment(m).includes(red));
});

test('a debug copy can retain the original hooks and add a separate edit', () => {
  const m = new MeshBasicMaterial();
  patchMaterial(m, 'fragment', marker, red);
  const copy = m.clone();
  // Salt copies both callbacks explicitly for a built-in material.
  copy.onBeforeCompile = m.onBeforeCompile;
  copy.customProgramCacheKey = m.customProgramCacheKey;
  assert.equal(key(copy), key(m));
  assert.equal(fragment(copy), fragment(m));
  patchMaterial(copy, 'fragment', red, green);
  assert.notEqual(key(copy), key(m));
  assert.ok(fragment(copy).includes(green));
  assert.ok(fragment(m).includes(red));
});

test('audit misses remain deferred, with strict and optional patches separated', () => {
  clearShaderPatchMisses();
  try {
    const strict = new MeshBasicMaterial(), optional = new MeshBasicMaterial();
    for (const m of [strict, optional]) {
      patchMaterial(m, 'fragment', '// absent', red, {strict:m === strict});
      patchMaterial(m, 'fragment', marker, green);
    }
    assert.equal(getShaderPatchMisses().length, 0);
    assert.notEqual(key(strict), key(optional));
    assert.ok(fragment(optional).includes(green));
    assert.throws(() => fragment(strict), TypeError);
    assert.deepEqual(getShaderPatchMisses().map(m => m.count), [0, 0]);
  } finally {
    clearShaderPatchMisses();
  }
});

test('ShaderMaterial still receives a direct edit and keeps its callbacks', () => {
  const m = new ShaderMaterial({fragmentShader:marker});
  const compile = m.onBeforeCompile, prior = m.customProgramCacheKey;
  assert.equal(patchMaterial(m, 'fragment', marker, red), true);
  assert.equal(m.fragmentShader, red);
  assert.equal(m.onBeforeCompile, compile);
  assert.equal(m.customProgramCacheKey, prior);
  assert.equal(patchMaterial(m, 'fragment', red, red), false);
});

test('removing an earlier hook never replaces a surviving identical literal edit', () => {
  const mat = new MeshBasicMaterial();
  const prior = hookMaterial(mat, 'salt-patch:0:external', () => {});
  for (let i=0;i<2;i++) {
    patchMaterial(mat,'fragment',marker,marker+'\n'+red);
    if (!i) assert.ok(prior.remove());
  }
  assert.equal(materialHooks(mat).length,2);
  assert.equal(fragment(mat).split(red).length,3);
  mat.dispose();
});
