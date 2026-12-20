import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { checkPackage } from '../tools/check-package.mjs';

function fixture() {
  const name = 'saltkit-webgl';
  const spec = key => ({ types: './engine/' + key + '.d.ts',
    import: './engine/' + key + '.js', default: './engine/' + key + '.js' });
  const root = spec('index'), sample = spec('gpu-samples');
  const pkg = { name, type: 'module', sideEffects: false, files: ['engine'],
    main: root.import, module: root.import, types: root.types,
    exports: { '.': root, './index': root, './gpu-samples': sample, './hidden': null } };
  const entry = id => pkg.exports['.' + id.slice(name.length)];
  const url = path => new URL('../' + path, import.meta.url);
  const api = { createGpuSampleCursor() {} };
  const declarations = { values: new Set(Object.keys(api)),
    functions: new Set(Object.keys(api)), types: new Set(['GpuSampleCursor']) };
  const io = {
    exists: () => true,
    runtime(id) {
      if (!entry(id)) throw Object.assign(Error(id), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
      return url(entry(id).import).href;
    },
    types: id => entry(id) ? fileURLToPath(url(entry(id).types)) : undefined,
    declarations: () => () => declarations,
    load: async () => api
  };
  return { io, pkg, sample, api, declarations, run: () => checkPackage(pkg, io,
    { 'gpu-samples': ['createGpuSampleCursor', 'GpuSampleCursor', true] }) };
}

test('the eleven modules made explicit in 2.2 retain their root bindings', async () => {
  const root = await import('saltkit-webgl');
  const keys = ['atmosphere', 'frame-audit', 'math', 'photo', 'rain', 'runtime',
    'skin', 'turbulence', 'weather', 'surface-detail', 'env-light'];
  const names = new Set();
  for (const key of keys) {
    const direct = await import('saltkit-webgl/' + key);
    for (const [name, value] of Object.entries(direct)) {
      assert.notEqual(value, undefined, key + '/' + name);
      assert.strictEqual(root[name], value, key + '/' + name);
      names.add(name);
    }
  }
  assert.equal(names.size, 65);
});

test('Package self imports share a barrel and a declaration', async () => {
  assert.deepEqual(await fixture().run(), { paths: 3, blocked: 3, imports: 3, values: 1, shared: 1 });
});

test('Reject stale installations, missing declarations and accidental public exports', async () => {
  for (const [breakIt, error] of [
    [f => { f.io.runtime = () => 'file:///node_modules/saltkit-webgl/engine/index.js'; }, /Wrong self import/],
    [f => { f.sample.types = f.pkg.types; }, /Wrong type target/],
    [f => { f.io.types = () => undefined; }, /Wrong Bundler declaration/],
    [f => { f.io.exists = p => !p.endsWith('.d.ts'); }, /Missing file/],
    [f => { f.pkg.exports['./galaxy-volume'] = f.sample; }, /Exposed/],
    [f => { delete f.pkg.exports['./gpu-samples']; }, /Missing public path/],
    [f => { f.api.createGpuSampleCursor = 42; }, /Wrong function/],
    [f => { f.declarations.types.clear(); }, /Missing .* type/],
    [f => { f.declarations.values.clear(); }, /Runtime and declarations differ/],
    [f => { f.io.declarations = () => path => path === f.pkg.types
      ? { ...f.declarations, values: new Set(['other']) } : f.declarations; }, /Runtime and declarations differ/],
    [f => { f.io.load = async () => ({ ...f.api }); }, /Index loaded a second module/],
    [f => { f.io.load = async id => id.endsWith('gpu-samples') ? { createGpuSampleCursor() {} } : f.api; },
      /Wrong root binding/]
  ]) {
    const f = fixture();
    breakIt(f);
    await assert.rejects(f.run, error);
  }
});
