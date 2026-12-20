// node --test tests/package-generator.test.mjs
// All candidate changes are held in memory. This test never invokes a writer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { generateIndexes, planPackage } from '../tools/package.mjs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const sha = data => createHash('sha256').update(data).digest('hex');
const now = () => new Date('2026-12-19T15:40:00.000Z');
const gpu = { types: './engine/gpu-samples.d.ts', import: './engine/gpu-samples.js', default: './engine/gpu-samples.js' };
const withGpu = { ...pkg, exports: { ...pkg.exports, './gpu-samples': gpu } };

test('the entry points before the GPU cursor preserve the named export groups', () => {
  const prior = { ...pkg, exports: Object.fromEntries(Object.entries(pkg.exports).filter(([k]) => k !== './gpu-samples')) };
  const old = generateIndexes(prior);
  assert.equal(sha(old['engine/index.js']), '7edee3e4caca28d34dbdb12c9755d1f35c8a88b9876bfee8ad86cb6044974a7a');
  assert.equal(sha(old['engine/index.d.ts']), '9d1955562cf26cd36372fe2f1fa7a457d63e4514bc624dbde35a0a6475a992ae');
  const current = generateIndexes(withGpu);
  assert.equal(current['engine/index.js'], old['engine/index.js'] +
    "export { createGpuSampleCursor } from './gpu-samples.js';\n");
  assert.equal(current['engine/index.d.ts'], old['engine/index.d.ts'] +
    "export * from './gpu-samples.js';\n");
  for (const text of Object.values(current)) {
    assert.doesNotMatch(text, /resolved-galaxy|galaxy-volume|galactic-structure|shader-patch/);
  }
  assert.equal(old['engine/index.js'].match(/^export \{/gm).length, 11);
  assert.match(current['engine/index.d.ts'], /type ActorCrowdOptions/);
});

test('blocked or redirected root bindings stop generation', () => {
  for (const entry of [null, { ...gpu, types: './engine/runtime.d.ts' }, { ...gpu, default: './engine/runtime.js' }]) {
    const bad = { ...withGpu, exports: { ...withGpu.exports, './gpu-samples': entry } };
    assert.throws(() => generateIndexes(bad), /gpu-samples/);
  }
});

// Keep the real exports map, including aliases, exclusions and wildcard
// targets. Tiny stand-ins for the published bytes avoid a checkout scan.
function fixture() {
  const m = new Map();
  for (const entry of Object.values(withGpu.exports)) {
    if (!entry) continue;
    const paths = typeof entry === 'string' ? [entry] : [entry.types, entry.import];
    for (const path of paths) m.set(path.slice(2).replace('*', 'sample.bin'), Buffer.from([255, 0, 90]));
  }
  m.set('docs/tips-recipes.json', '[{},{}]');
  m.set('dist/ai-reference.json', '{"modules":[]}');
  m.set('manifest.json', '{}');
  m.set('package.json', JSON.stringify({ ...withGpu, files: [...m.keys()].filter(k => k !== 'package.json') }));
  return m;
}

test('the default returns a dry plan and combined output is stable and self consistent', () => {
  const overrides = fixture();
  const original = new Map(overrides);
  const check = planPackage([], { overrides, now });
  assert.equal(check.check, true);
  assert.deepEqual(check, planPackage(['--check'], { overrides, now }));
  assert.deepEqual(check.changed, ['engine/index.js', 'engine/index.d.ts', 'manifest.json']);
  const plan = planPackage(['--index', '--manifest'], { overrides, now });
  assert.equal(plan.check, false);
  assert.deepEqual(overrides, original);
  const manifest = JSON.parse(plan.outputs['manifest.json']);
  assert.equal(manifest.name, withGpu.name);
  assert.equal(manifest.version, withGpu.version);
  assert.equal(manifest.tips, 2);
  assert.equal(manifest.generated, now().toISOString());
  const paths = Object.keys(withGpu.exports).filter(k => withGpu.exports[k]).map(k => withGpu.name + k.slice(1)).sort();
  assert.deepEqual(manifest.subpaths, paths);
  assert.equal(manifest.modules, new Set(Object.values(withGpu.exports).map(e => e?.import).filter(Boolean)).size);
  assert(!manifest.files.some(f => f.path === 'manifest.json'));
  assert.deepEqual(manifest.files.map(f => f.path), [...overrides.keys()].filter(k => k !== 'manifest.json').sort());
  const staged = new Map([...overrides, ...Object.entries(plan.outputs)]);
  for (const { path, bytes, sha256 } of manifest.files) {
    const data = staged.get(path);
    assert.equal(Buffer.byteLength(data), bytes);
    assert.equal(sha(data), sha256);
  }
  const rerun = planPackage(['--check'], { overrides: staged, now: () => assert.fail('unexpected timestamp change') });
  assert.deepEqual(rerun.changed, []);
  assert.deepEqual(rerun.outputs, plan.outputs);
  assert.deepEqual(rerun.drift, { added: [], changed: [], removed: [] });
});

test('the manifest detects a same-length edit to the separately generated reference', () => {
  const overrides = fixture();
  const first = planPackage(['--index', '--manifest'], { overrides, now });
  for (const [file, text] of Object.entries(first.outputs)) overrides.set(file, text);
  overrides.set('dist/ai-reference.json', '{"modules":{}}');
  const next = planPackage(['--manifest'], { overrides, now });
  assert.deepEqual(next.changed, ['manifest.json']);
  assert.deepEqual(Object.keys(next.outputs), ['manifest.json']);
  assert.deepEqual(next.drift.changed, ['dist/ai-reference.json']);
  const only = planPackage(['--index'], { overrides, now });
  assert.deepEqual(only.changed, []);
  assert.deepEqual(Object.keys(only.outputs), ['engine/index.js', 'engine/index.d.ts']);
});

test('a damaged manifest is rebuilt in memory without touching unrelated paths', () => {
  const overrides = fixture();
  overrides.set('manifest.json', '{');
  const plan = planPackage(['--manifest'], { overrides, now });
  assert.equal(overrides.get('manifest.json'), '{');
  assert.deepEqual(plan.changed, ['manifest.json']);
  assert.equal(JSON.parse(plan.outputs['manifest.json']).generated, now().toISOString());
});

test('unknown or conflicting switches and paths outside the package fail closed', () => {
  for (const args of [['--publish'], ['--check', '--index'], ['--manifest', '--manifest']]) {
    assert.throws(() => planPackage(args), /Use --check/);
  }
  for (const path of ['../other', '/tmp', 'C:/other', 'docs/../../other', 'docs\\outside', '.git/config']) {
    const overrides = fixture();
    const meta = JSON.parse(overrides.get('package.json'));
    meta.files.push(path);
    overrides.set('package.json', JSON.stringify(meta));
    assert.throws(() => planPackage(['--manifest'], { overrides, now }), /Invalid package path/);
  }
});
