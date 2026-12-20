// Run from the development checkout with TypeScript and the Three.js peers
// installed. --check is read only. --write updates just the guide inventory.
// The existing reference is the source of the curated prose and search tags.
// API names always come from the public ESM entries and their declarations.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import * as three from 'three';

const root = fileURLToPath(new URL('../', import.meta.url));
const target = 'dist/ai-reference.json';
const localRead = file => readFileSync(join(root, file), 'utf8');
const ordered = values => [...values].sort();
const isModule = path => path === '.' || /^\.\/[a-z][a-z0-9_-]*$/.test(path);

function publicEntries(pkg) {
  const entries = [];
  for (const [key, spec] of Object.entries(pkg.exports)) {
    // Metadata, examples, wildcard assets and the raw CLI file are not
    // importable library modules. Null explicitly blocks a subpath.
    if (spec === null || typeof spec === 'string') continue;
    if (!isModule(key) || !/^\.\/engine\/[\w./-]+\.m?js$/.test(spec.import) ||
        !/^\.\/engine\/[\w./-]+\.d\.m?ts$/.test(spec.types) ||
        spec.import.includes('..') || spec.types.includes('..')) {
      throw Error('Unsupported or incomplete Salt export ' + key);
    }
    const name = key === '.' ? '.' : key.slice(2);
    entries.push({
      key: name, path: pkg.name + key.slice(1),
      source: spec.import.slice(2), declaration: spec.types.slice(2)
    });
  }
  if (!entries.some(e => e.key === '.')) throw Error('No typed package entry');
  // The guide resolves ambiguous symbols in insertion order. Put the
  // duplicate index subpath after the modules that own the declarations.
  const rank = s => s === '.' ? 0 : s === 'index' ? 2 : 1;
  return entries.sort((a, b) => rank(a.key) - rank(b.key) ||
    (a.key === b.key ? 0 : a.key < b.key ? -1 : 1));
}

// The three wrapper re-exports a peer. The installed ESM namespace and the
// peer declarations differ. A type-only name must never become an import.
function threeSymbols() {
  const options = { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true, noLib: true, types: [], skipLibCheck: true };
  const file = ts.resolveModuleName('three', join(root, 'engine/three.d.ts'), options, ts.sys)
    .resolvedModule?.resolvedFileName;
  if (!file?.endsWith('.d.ts')) throw Error('Install the matching @types/three development peer');
  const program = ts.createProgram([file], options);
  const checker = program.getTypeChecker();
  const symbol = checker.getSymbolAtLocation(program.getSourceFile(file));
  if (!symbol) throw Error('Cannot read the Three.js declarations');
  const result = new Map(Object.keys(three).map(name =>
    [name, typeof three[name] === 'function' ? 'functions' : 'constants']));
  for (const item of checker.getExportsOfModule(symbol)) {
    const name = item.getName();
    const flags = (item.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(item) : item).flags;
    if (!result.has(name)) result.set(name, 'types');
    else if (flags & ts.SymbolFlags.Class) result.set(name, 'classes');
  }
  return result;
}

function analyse(read, pkg) {
  const cache = new Map(), active = new Set();
  let external;
  const peerNames = Object.keys(pkg.peerDependencies ?? {});
  const declarations = new Map(Object.values(pkg.exports).filter(x => x?.types)
    .map(x => [x.import.slice(2), x.types.slice(2)]));
  function inspect(file) {
    if (cache.has(file)) return cache.get(file);
    if (active.has(file)) throw Error('Circular public re-export in ' + file);
    active.add(file);
    const typed = /\.d\.m?ts$/.test(file);
    const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, false,
      typed ? ts.ScriptKind.TS : ts.ScriptKind.JS);
    if (source.parseDiagnostics.length) throw Error('Cannot parse ' + file);
    const names = new Map(), local = new Map(), peers = new Set(), forwards = new Set();
    // Ambient declarations are exported implicitly until an explicit
    // export list, export star or export assignment restricts the module.
    const implicit = typed && ts.isExternalModule(source) && !source.statements.some(node =>
      ts.isExportDeclaration(node) || ts.isExportAssignment(node));
    const clauses = [], imports = new Map();
    let nodeOnly = false;
    function peer(value) {
      if (value.startsWith('node:')) nodeOnly = true;
      for (const key of peerNames) if (value === key || value.startsWith(key + '/')) peers.add(key);
    }
    function declare(id, kind, visible) {
      if (!id) return;
      if (ts.isIdentifier(id)) {
        local.set(id.text, kind);
        if (visible) names.set(id.text, kind);
      } else {
        for (const part of id.elements ?? []) if (part.name) declare(part.name, kind, visible);
      }
    }
    for (const node of source.statements) {
      const flags = ts.getCombinedModifierFlags(node);
      const visible = implicit || !!(flags & ts.ModifierFlags.Export);
      if (node.moduleSpecifier?.text) peer(node.moduleSpecifier.text);
      if (ts.isImportDeclaration(node)) {
        const bindings = node.importClause?.namedBindings;
        if (bindings && ts.isNamedImports(bindings)) {
          for (const part of bindings.elements) {
            // Trace only imported bindings that are actually re-exported.
            // Walking ordinary dependencies would include private cycles.
            const name = (part.propertyName ?? part.name).text;
            imports.set(part.name.text, () => node.importClause.isTypeOnly || part.isTypeOnly
              ? 'types' : namesFrom(node.moduleSpecifier.text).get(name));
          }
        } else if (bindings && ts.isNamespaceImport(bindings)) {
          local.set(bindings.name.text, node.importClause.isTypeOnly ? 'types' : 'constants');
        }
      } else if (ts.isExportDeclaration(node)) {
        clauses.push(node);
      } else if (flags & ts.ModifierFlags.Default || ts.isExportAssignment(node)) {
        throw Error('Review the default export of ' + file);
      } else if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          const init = decl.initializer;
          const kind = init && (ts.isFunctionExpression(init) || ts.isArrowFunction(init))
            ? 'functions' : init && ts.isClassExpression(init) ? 'classes' : 'constants';
          declare(decl.name, kind, visible);
        }
      } else if (ts.isFunctionDeclaration(node)) declare(node.name, 'functions', visible);
      else if (ts.isClassDeclaration(node)) declare(node.name, 'classes', visible);
      else if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node))
        declare(node.name, 'types', visible);
      else if (ts.isEnumDeclaration(node)) declare(node.name, 'constants', visible);
    }
    function namesFrom(path) {
      let upstream = local;
      if (path === 'three') {
        upstream = external ??= threeSymbols();
      } else if (path) {
        if (!path.startsWith('.')) throw Error('Review external re-export ' + path + ' in ' + file);
        const relative = posix.join(posix.dirname(file), path);
        if (!relative.startsWith('engine/')) throw Error('Re-export outside the engine in ' + file);
        const next = typed ? declarations.get(relative) ??
          relative.replace(/\.mjs$/, '.d.mts').replace(/\.js$/, '.d.ts') : relative;
        const other = inspect(next);
        upstream = other.names;
        forwards.add(next);
        for (const name of other.peers) peers.add(name);
        nodeOnly ||= other.nodeOnly;
      }
      return upstream;
    }
    for (const item of clauses) {
      const upstream = namesFrom(item.moduleSpecifier?.text);
      const clause = item.exportClause;
      if (!clause) {
        for (const [name, kind] of upstream) {
          if (name !== 'default' && (typed || kind !== 'types')) names.set(name, item.isTypeOnly ? 'types' : kind);
        }
      } else if (ts.isNamespaceExport(clause)) {
        names.set(clause.name.text, item.isTypeOnly ? 'types' : 'constants');
      } else {
        for (const part of clause.elements) {
          const from = (part.propertyName ?? part.name).text;
          const kind = item.isTypeOnly || part.isTypeOnly ? 'types'
            : upstream.get(from) ?? (upstream === local ? imports.get(from)?.() : undefined);
          names.set(part.name.text, kind ?? 'values');
        }
      }
    }
    active.delete(file);
    const entry = { names, peers, forwards, nodeOnly };
    cache.set(file, entry);
    return entry;
  }
  return inspect;
}

function describe(entry, previous, inspect, rootApi, read) {
  const api = inspect(entry.source), declared = inspect(entry.declaration);
  const names = ordered(api.names.keys());
  const types = ordered([...declared.names].filter(([, kind]) => kind === 'types').map(([name]) => name));
  const groups = { classes: [], functions: [], constants: [] };
  for (const name of names) {
    // Declarations also retain class and function names in minified helpers.
    const kind = declared.names.get(name);
    const group = kind === 'classes' || kind === 'functions' ? kind : api.names.get(name);
    if (groups[group]) groups[group].push(name);
  }
  const old = previous.get(entry.key);
  const curated = old?.summary && old.summarySource !== 'exports' &&
    !/^Salt [\d.]+ module \(/.test(old.summary);
  const focus = names.find(n => /^create[A-Z]/.test(n)) ?? groups.classes[0] ?? groups.functions[0] ?? names[0];
  const generated = focus ? 'Public exports from ' + entry.path + ' include ' + focus + '.'
    : 'Type declarations for ' + entry.path + '.';
  const example = old?.example?.match(/^import\s*\{\s*([^}]+)\s*\}\s*from\s*['"]([^'"]+)['"]\s*;?$/);
  const keep = example && example[2] === entry.path &&
    example[1].split(',').every(n => api.names.has(n.trim()));
  const docs = (old?.docs ?? []).filter(file => {
    if (!/^(?:docs\/|engine\/|README\.md$|API\.md$)/.test(file) || file.includes('..')) return false;
    try { return typeof read(file) === 'string'; } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return false;
    }
  });
  const result = {
    ...entry,
    summary: curated ? old.summary : generated,
    tags: old?.tags ?? entry.key.split(/[-_]/).filter(k => k !== '.'),
    exports: names, types, ...groups, docs: docs.length ? docs : [entry.declaration],
    example: keep ? old.example : focus ? "import { " + focus + " } from '" + entry.path + "'"
      : "import type * as API from '" + entry.path + "'",
    runtime: api.nodeOnly || entry.source.endsWith('.mjs') ? 'node' : 'browser',
    peers: ordered(api.peers), typePeers: ordered(declared.peers),
    fromRoot: entry.key === '.' || (rootApi.forwards.has(entry.source) &&
      names.every(name => rootApi.names.has(name)))
  };
  if (!curated) result.summarySource = 'exports';
  else if (old.summarySource) result.summarySource = old.summarySource;
  for (const field of ['tier', 'pillar', 'domain']) if (old?.[field] != null) result[field] = old[field];
  return result;
}

export function updateReference({ read = localRead } = {}) {
  const pkg = JSON.parse(read('package.json'));
  let current = '';
  try { current = read(target); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const seed = current ? JSON.parse(current) : { modules: [] };
  if (seed.package && seed.package !== pkg.name) throw Error('Wrong guide package');
  const previous = new Map(seed.modules.map(m => [m.key, m]));
  const entries = publicEntries(pkg);
  const inspect = analyse(read, pkg);
  const rootApi = inspect(entries[0].source);
  const modules = entries.map(e => describe(e, previous, inspect, rootApi, read));
  const aliases = entries.slice(1).filter(e => e.source === entries[0].source).map(e => e.path);
  if (aliases.length) modules[0].aliases = aliases;
  const peers = ordered(Object.keys(pkg.peerDependencies ?? {}));
  const reference = {
    version: 1, package: pkg.name, packageVersion: pkg.version, format: 'esm',
    sideEffects: pkg.sideEffects,
    peerDependencies: Object.fromEntries(peers.map(name => [name, pkg.peerDependencies[name]])),
    optionalPeers: peers.filter(name => pkg.peerDependenciesMeta?.[name]?.optional),
    modules
  };
  const content = JSON.stringify(reference) + '\n';
  return { reference, content, changed: current.replaceAll('\r\n', '\n') !== content };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode = '--check', ...extra] = process.argv.slice(2);
  if (extra.length || !['--check', '--write'].includes(mode))
    throw Error('Expected --check or --write');
  const { reference, content, changed } = updateReference();
  if (changed && mode === '--check') {
    console.error('The AI reference is stale. Run node tools/update-ai-reference.mjs --write');
    process.exitCode = 1;
  } else {
    if (changed) writeFileSync(join(root, target), content, 'utf8');
    console.log(reference.modules.length + ' public module paths for ' + reference.package + ' ' + reference.packageVersion);
  }
}
