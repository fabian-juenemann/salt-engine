// Run node --test tests/ai-reference-inventory.test.mjs from the checkout.
// The warm guide checks use the shipped inventory. The parser fixture is tiny.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { updateReference } from '../tools/update-ai-reference.mjs';
import { loadKnowledge } from '../engine/ai-library.mjs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const inventory = 'dist/ai-reference.json';
const spec = name => ({ import: './engine/' + name + '.js', types: './engine/' + name + '.d.ts' });

test('An additional typed subpath needs no hard-coded inventory entry', () => {
  const pkg = {
    name: 'fixture', version: '1.0.0', sideEffects: false,
    exports: {
      '.': spec('index'), './index': spec('index'), './gpu-samples': spec('gpu-samples'),
      './blocked': null, './docs/*': './docs/*', './metadata.json': './metadata.json'
    }
  };
  const files = new Map([
    ['package.json', JSON.stringify(pkg)],
    [inventory, JSON.stringify({ modules: [{
      key: 'gpu-samples', summary: 'Curated fixture text.', tags: ['samples'],
      exports: ['removed'], types: ['Stale'], example: "import { removed } from 'fixture/gpu-samples'"
    }, { key: 'private' }] })],
    ['engine/index.js', "export { sample } from './gpu-samples.js';"],
    ['engine/index.d.ts', "export { sample, type Reading } from './gpu-samples.js';"],
    ['engine/gpu-samples.js', 'const hidden=0; const f=()=>hidden; export {f as sample}; export class Meter {}'],
    ['engine/gpu-samples.d.ts', 'export interface Reading { value: number } export function sample(): number; export class Meter {}'],
    ['engine/private.js', 'export const internalOnly = 1;']
  ]);
  const run = () => updateReference({ read(path) {
    if (!files.has(path)) throw Object.assign(new Error('Missing fixture file'), { code: 'ENOENT' });
    return files.get(path);
  } });
  const first = run();
  assert.ok(first.changed);
  const items = new Map(first.reference.modules.map(m => [m.key, m]));
  assert.deepEqual([...items.keys()].sort(), ['.', 'gpu-samples', 'index']);
  assert.deepEqual(items.get('.').exports, ['sample']);
  assert.deepEqual(items.get('.').types, ['Reading']);
  const m = items.get('gpu-samples');
  assert.deepEqual(m.exports, ['Meter', 'sample']);
  assert.deepEqual(m.classes, ['Meter']);
  assert.deepEqual(m.functions, ['sample']);
  assert.deepEqual(m.types, ['Reading']);
  assert.equal(m.summary, 'Curated fixture text.');
  assert.doesNotMatch(m.example, /removed/);
  files.set(inventory, first.content);
  assert.equal(run().changed, false);
  files.set('engine/gpu-samples.js', files.get('engine/gpu-samples.js') + ' export const time = 1;');
  assert.ok(run().changed);
  files.delete('engine/gpu-samples.d.ts');
  assert.throws(run, /Missing fixture/);
});

test('Imported aliases keep their kinds and ambient types respect explicit export lists', () => {
  const pkg = { name: 'fixture', version: '1', exports: {
    '.': spec('index'), './runtime': spec('runtime'), './points': spec('points')
  } };
  const barrel = "export * from './runtime.js'; export * from './points.js';";
  const files = new Map([
    ['package.json', JSON.stringify(pkg)], [inventory, '{"modules":[]}'],
    ['engine/index.js', barrel], ['engine/index.d.ts', barrel],
    ['engine/runtime.js', "import { Meter as M, limit } from './internal.js'; export { M as Budget, limit as LIMIT };"],
    ['engine/runtime.d.ts', "import { Meter as M, limit, Unit } from './internal.js'; type Hidden = string; export { M as Budget, limit as LIMIT, Unit as Scale };"],
    ['engine/internal.js', "import { Budget } from './runtime.js'; export class Meter {} export const limit = 1;"],
    ['engine/internal.d.ts', 'type Unit = number; export class Meter {} export const limit: number;'],
    ['engine/points.js', 'export class Plot {}'],
    ['engine/points.d.ts', 'type Point = [number, number]; export class Plot { point: Point }']
  ]);
  const { reference } = updateReference({ read: path => files.get(path) });
  const [root, points, runtime] = reference.modules;
  assert.deepEqual(runtime.classes, ['Budget']);
  assert.deepEqual(runtime.constants, ['LIMIT']);
  assert.deepEqual(runtime.types, ['Scale']);
  assert.deepEqual(points.types, ['Point']);
  assert.deepEqual(root.classes, ['Budget', 'Plot']);
  assert.deepEqual(root.constants, ['LIMIT']);
  assert.deepEqual(root.types, ['Point', 'Scale']);
  assert.deepEqual(root.exports, ['Budget', 'LIMIT', 'Plot']);
});

test('The guide lists every typed public path once and no private helper or asset', () => {
  const pkg = JSON.parse(read('package.json'));
  const reference = JSON.parse(read(inventory));
  assert.equal(reference.package, pkg.name);
  assert.equal(reference.packageVersion, pkg.version);
  const paths = Object.entries(pkg.exports).filter(([, entry]) => entry?.types && entry.import)
    .map(([key]) => pkg.name + key.slice(1)).sort();
  assert.deepEqual(reference.modules.map(m => m.path).sort(), paths);
  assert.equal(new Set(reference.modules.map(m => m.key)).size, paths.length);
  for (const m of reference.modules) {
    const key = m.key === '.' ? '.' : './' + m.key;
    const entry = pkg.exports[key];
    assert.equal(m.source, entry.import.slice(2));
    assert.equal(m.declaration, entry.types.slice(2));
    assert.ok(m.summary && m.docs.length && m.example);
    assert.ok(m.classes.concat(m.constants, m.functions).every(name => m.exports.includes(name)));
  }
});

test('A warm guide resolves module paths and owned symbols without a new scan', async () => {
  const guide = await loadKnowledge();
  const reference = JSON.parse(read(inventory));
  const stats = guide.overview();
  assert.equal(stats.modules, reference.modules.length);
  assert.equal(stats.version, reference.packageVersion);
  const cases = [
    ['createGalaxyFieldBuilder', 'galaxy-field'], ['createResolvedGalaxy', 'resolved-galaxy'],
    ['attachPointVisibility', 'point-visibility'], ['attachPointTriangles', 'point-triangles'], ['createRestFrame', 'rest-frame'],
    ['createSkyPicker', 'sky-picker'], ['StillImage', 'still-image']
  ];
  for (const [symbol, key] of cases) {
    const entry = guide.module(key);
    assert.equal(entry.path, reference.package + '/' + key);
    assert.equal(guide.module(entry.path), entry);
    assert.equal(guide.module(symbol).key, key);
    assert.ok(guide.inspect(key).exports.includes(symbol));
    assert.ok(guide.search(symbol, { kind: 'modules', all: true, limit: 50 }).hits.some(m => m.key === key));
  }
  for (const m of reference.modules) {
    if (m.key === 'gpu-samples') assert.deepEqual(guide.module(m.path).exports, m.exports);
  }
  assert.equal(guide.overview().modules, stats.modules);
});
