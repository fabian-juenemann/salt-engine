// Read-only checkout check. Resolve every public engine path, then evaluate
// only the barrel and the selected browser APIs. No archive or bundle is made.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const file = name => resolve(root, name);

// Required values and types survive even if both source and declarations
// accidentally drop the same name. The last column marks a root re-export.
const api = {
  'gpu-samples': ['createGpuSampleCursor', 'GpuSampleCursor', true],
  'filament-field': ['createFilamentField', 'FilamentFieldOptions', true],
  'galaxy-field': ['GALAXY_FIELD_SIZE galaxyParameters buildGalaxyField isGalaxyField createGalaxyFieldBuilder',
    'GalaxyFamily GalaxyDescription GalaxyField GalaxyParameters ResolvedGalaxyOptions', true],
  'point-triangles': ['attachPointTriangles', 'LaterAttribute PointTriangles PointTrianglesOptions'],
  'point-visibility': ['attachPointVisibility', 'PointVisibility PointVisibilityOptions', true],
  'relative-eye': ['setRelativeEye', 'RelativeEyeCamera'],
  'rest-frame': ['createRestFrame', 'RestFrame RestFrameOptions', true],
  'still-image': ['STILL_SAMPLES stillPattern', 'StillImage'],
  'scale-track': ['scaleFlightStep scaleFlightDistance curveJoin', 'ScaleFlight ScaleTrack ChapterClock'],
  'surface-approach': ['createSurfaceApproach fadeNearCamera', 'SurfaceApproach'],
  'sky-picker': ['createSkyPicker', 'SkyPicker SkyPickerOptions SkyPick SkyPickOptions SkyPickCamera', true],
  'resolved-galaxy': ['createResolvedGalaxy buildGalaxyField isGalaxyField', 'ResolvedGalaxy'],
  'galactic-structure': ['KPC_PER_UNIT ARM_FITS armRadiusKpc makeArmTable', 'ArmFit ArmSampler'],
  'galaxy-warped': ['GALAXY_RENDERER_REVISION DEFAULT_WARP_ONSET warpHeight buildGalaxy buildStellarDisc',
    'WarpedGalaxy WarpedGalaxyOptions WarpedGalaxyReport StellarDisc StellarDiscOptions'],
  'shader-patch': ['recordShaderPatchMiss getShaderPatchMisses clearShaderPatchMisses replaceOnce patchMaterial',
    'ShaderPatchMiss ReplaceOnceOptions PatchMaterialOptions']
};

export function localIO(ts) {
  const options = { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true, types: [], noLib: true, skipLibCheck: true };
  const cache = ts.createModuleResolutionCache(root, ts.sys.useCaseSensitiveFileNames
    ? s => s : s => s.toLowerCase(), options);

  return {
    exists: path => statSync(file(path), { throwIfNoEntry: false })?.isFile(),
    runtime: id => import.meta.resolve(id),
    load: id => import(id),
    types(id) {
      const match = ts.resolveModuleName(id, here, options, ts.sys, cache).resolvedModule;
      return match && resolve(match.resolvedFileName);
    },
    declarations(paths) {
      // Bind only the selected declaration graph. No JavaScript, library
      // diagnostics, generated files or full project compilation are needed.
      const program = ts.createProgram([...paths].map(file), options);
      const checker = program.getTypeChecker();
      return path => {
        const source = program.getSourceFile(file(path));
        assert(source && !program.getSyntacticDiagnostics(source).length, 'Invalid declaration ' + path);
        const symbol = checker.getSymbolAtLocation(source);
        assert(symbol, 'Missing module declaration ' + path);
        const values = new Set(), types = new Set(), functions = new Set();
        for (const entry of checker.getExportsOfModule(symbol)) {
          const s = entry.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(entry) : entry;
          if (!s.declarations?.length) continue;
          const typeOnly = entry.declarations?.some(d =>
            ts.isExportSpecifier(d) && (d.isTypeOnly || d.parent.parent.isTypeOnly));
          if (!typeOnly && s.flags & ts.SymbolFlags.Value) values.add(entry.name);
          if (!typeOnly && s.flags & ts.SymbolFlags.Function) functions.add(entry.name);
          if (s.flags & ts.SymbolFlags.Type) types.add(entry.name);
        }
        return { values, types, functions };
      };
    }
  };
}

export async function checkPackage(pkg, io, contract = api) {
  const { name, exports: paths } = pkg;
  assert.equal(name, 'saltkit-webgl');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.sideEffects, false);
  assert(pkg.files.includes('engine'), 'Missing engine in files');
  assert.equal(pkg.main, './engine/index.js');
  assert.equal(pkg.module, pkg.main);
  assert.equal(pkg.types, './engine/index.d.ts');
  assert.equal(paths['.']?.import, pkg.main);
  assert.equal(paths['.']?.types, pkg.types);
  assert.deepEqual(paths['./index'], paths['.'], 'Index alias has drifted');
  const blocked = new Set(['./galaxy-volume', './engine/index.js']);
  let checked = 0;
  for (const [key, spec] of Object.entries(paths)) {
    if (spec === null) { blocked.add(key); continue; }
    if (typeof spec === 'string') {
      assert(!spec.startsWith('./engine/'), 'Untyped engine path ' + key);
      continue;
    }
    const id = name + key.slice(1);
    assert.match(spec.import, /^\.\/engine\/(?:[\w-]+\/)*[\w-]+\.m?js$/, id);
    assert.notEqual(spec.import, './engine/galaxy-volume.js', 'Exposed private helper as ' + id);
    assert.equal(Object.keys(spec)[0], 'types', 'Type condition must come first for ' + id);
    assert.equal(spec.default, spec.import, 'Wrong default target for ' + id);
    const suffix = spec.import.endsWith('.mjs') && key !== './tools' ? '.d.mts' : '.d.ts';
    assert.equal(spec.types, spec.import.replace(/\.m?js$/, suffix), 'Wrong type target for ' + id);
    assert(io.exists(spec.import) && io.exists(spec.types), 'Missing file for ' + id);
    assert.equal(io.runtime(id), pathToFileURL(file(spec.import)).href, 'Wrong self import for ' + id);
    assert.equal(io.types(id), file(spec.types), 'Wrong Bundler declaration for ' + id);
    checked++;
  }
  for (const key of blocked) {
    const id = name + key.slice(1);
    assert.throws(() => io.runtime(id), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' }, 'Exposed ' + id);
    assert.equal(io.types(id), undefined, 'Exposed types for ' + id);
  }

  const selected = new Set([pkg.types]);
  for (const key of Object.keys(contract)) {
    const entry = paths['./' + key];
    assert.equal(entry?.import, './engine/' + key + '.js', 'Missing public path ' + key);
    selected.add(entry.types);
  }
  const describe = io.declarations(selected);
  const barrel = await io.load(name);
  assert.strictEqual(await io.load(name + '/index'), barrel, 'Index loaded a second module');
  const rootTypes = describe(pkg.types);
  assert.deepEqual(new Set(Object.keys(barrel)), rootTypes.values, 'Runtime and declarations differ for ' + name);
  let values = 0, shared = 0;
  for (const [key, [names, types, fromRoot]] of Object.entries(contract)) {
    const id = name + '/' + key;
    const mod = await io.load(id);
    const declared = describe(paths['./' + key].types);
    assert.deepEqual(new Set(Object.keys(mod)), declared.values, 'Runtime and declarations differ for ' + id);
    for (const s of names.split(' ')) assert(declared.values.has(s), 'Missing ' + id + ' export ' + s);
    for (const s of types.split(' ')) {
      assert(declared.types.has(s), 'Missing ' + id + ' type ' + s);
      if (fromRoot) assert(rootTypes.types.has(s), 'Missing root type ' + s);
    }
    for (const s of declared.values) {
      assert.notEqual(mod[s], undefined, 'Undefined export ' + id + ' ' + s);
      if (declared.functions.has(s)) assert.equal(typeof mod[s], 'function', 'Wrong function ' + id + ' ' + s);
      if (fromRoot) {
        assert(rootTypes.values.has(s), 'Missing root declaration ' + s);
        assert.strictEqual(barrel[s], mod[s], 'Wrong root binding ' + s);
        shared++;
      }
      values++;
    }
  }
  return { paths: checked, blocked: blocked.size, imports: selected.size + 1, values, shared };
}

if (process.argv[1] && resolve(process.argv[1]) === here) {
  for (const arg of process.argv.slice(2))
    assert(['--check', '--draft', '--no-browser'].includes(arg), 'Unsupported option ' + arg);
  const pkg = JSON.parse(readFileSync(file('package.json'), 'utf8'));
  const ts = (await import('typescript')).default;
  const r = await checkPackage(pkg, localIO(ts));
  console.log(pkg.name + ' ' + pkg.version + ' passed. ' + r.paths +
    ' paths resolved with Node and TypeScript Bundler. ' + r.blocked +
    ' private paths rejected. ' + r.imports + ' self imports, ' +
    r.values + ' module exports and ' + r.shared + ' shared barrel bindings checked. No bundle emitted.');
}
