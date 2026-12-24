// Salt 2.3.0 Programmatic Code-Mode Adapter (Node-only - never import into browser bundles).
// Unified first-class Code-Mode API (`salt.*`) for the entire Salt engine:
// discovery, planning, offline assets, curated actors/animals shelf, thumbnail sheets,
// GLB inspection, parametric sculta CAD, packing, camera framing, lighting, motions,
// bundle sizing, scaffolding, build, persistent live browser (`exec.mjs`), and diagnostics.

import vm from 'node:vm';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { openLibrary } from './ai-library.mjs';
import { packAssets } from './ai-pack.mjs';
import { initStarter } from './ai-init.mjs';
import { listSceneAssets, getSceneAsset, SCENE_ASSETS } from './scene-assets.js';
import { createAuditMethods } from './tools-audit.mjs';
import { pathToFileURL } from 'node:url';

const execFileAsync = promisify(execFile);

export const SALT_SUBPATHS = Object.freeze([
  { import: 'saltkit-webgl/create', kind: 'core', license: 'Salt', summary: 'Tier-1 creative barrel (stage, modes, mood, clock, shadows, audio, spring, plate reverb, people, nature, surfaces)' },
  { import: 'saltkit-webgl/tools', kind: 'code-mode', license: 'Salt', summary: 'Node-only programmatic Code-Mode SDK (50 salt.* engine methods & 10 empirical workflows)' },
  { import: 'saltkit-webgl/flora', kind: 'optional-0kb', license: 'MIT', summary: 'ProcThreeTree: 1,362 species, 25 rocks, grass, wind, depth impostors' },
  { import: 'saltkit-webgl/cinema-score', kind: 'optional-0kb', license: 'MIT', summary: 'CinemaScore zero-sample adaptive film-score synth (CS-80 pads, piano, harp, bowl)' },
  { import: 'saltkit-webgl/csg', kind: 'optional-0kb', license: 'MIT', summary: 'three-bvh-csg boolean subtract/union/intersect (doors, arches, tunnels, caves)' },
  { import: 'saltkit-webgl/fracture', kind: 'optional-0kb', license: 'MIT', summary: '3D Voronoi mesh fracture & slicing (DestructibleMesh, fractureMesh)' },
  { import: 'saltkit-webgl/subdivide', kind: 'optional-0kb', license: 'MIT', summary: 'LoopSubdivision for smooth curved architecture & organic props' },
  { import: 'saltkit-webgl/springbone', kind: 'optional-0kb', license: 'MIT', summary: 'Secondary-motion spring chains for capes, hair, scarves, lanterns & cables' },
  { import: 'saltkit-webgl/nav', kind: 'optional-0kb', license: 'MIT', summary: 'Pure-JS 3D NavMesh + pathing (navBlocks, navThree, createNavMesh, findPath, mathcat) + steering/vision AI (YUKA)' },
  { import: 'saltkit-webgl/story', kind: 'optional-0kb', license: 'MIT', summary: 'Inkle inkjs branching dialogue, quests & 1-line JSON save state' },
  { import: 'saltkit-webgl/caves', kind: 'optional-0kb', license: 'MIT', summary: 'Pure-JS SDF primitives, smooth CSG, Marching Cubes, Surface Nets & Dual Contouring' },
  { import: 'saltkit-webgl/wfc', kind: 'optional-0kb', license: 'MIT', summary: '3D Wave Function Collapse, Poisson Disk scatter & droplet hydraulic erosion' },
  { import: 'saltkit-webgl/typography', kind: 'optional-0kb', license: 'MIT + OFL-1.1', summary: '4K SDF 3D typography (troika-three-text) + 3 bundled offline WOFF fonts (sans/serif/mono)' },
  { import: 'saltkit-webgl/meshwalk', kind: 'optional-0kb', license: 'MIT', summary: 'Stairs/ramps/ladders/moving-platform KCC (World, CharacterController) + dampened CameraControls (installCameraControls)' },
  { import: 'saltkit-webgl/physics', kind: 'peer', license: 'MIT', summary: 'cannon-es rigid-body physics' },
  { import: 'saltkit-webgl/acoustics', kind: 'peer', license: 'MIT', summary: 'three-mesh-bvh acoustic raytracing & room impulse' },
  { import: 'saltkit-webgl/cloth', kind: 'optional', license: 'Salt', summary: 'Verlet cloth simulation' },
  { import: 'saltkit-webgl/water', kind: 'optional', license: 'Salt', summary: 'Interactive shallow water & wakes' },
  { import: 'saltkit-webgl/birds', kind: 'optional', license: 'Salt', summary: 'Instanced flocking birds' },
  { import: 'saltkit-webgl/ragdoll', kind: 'optional', license: 'Salt', summary: 'Ragdoll physics bodies' },
  { import: 'saltkit-webgl/gait', kind: 'optional', license: 'Salt', summary: 'Procedural gait kinematics' }
]);

export const SALT_WORKFLOWS = Object.freeze({
  'orient-and-plan': {
    purpose: 'Turn your concept into work/engine-choices.md + curated actors/animals/power-subpaths in 1 call.',
    code: `const plan = await salt.plan(['cinematic lighting', 'living water', 'character'], { out: 'work/engine-choices.md' });
const subpaths = salt.subpaths('optional-0kb').map(s => s.import);
const actors = salt.sceneAssets({ category: 'actor' }).map(a => a.id);
return { plan: plan.blocks.map(b => [b.block, b.best?.id]), subpaths, actors };`
  },
  'batch-api-lookup': {
    purpose: 'Fetch multi-module docs & filtered .d.ts signatures in 1 call (prevents dumping raw engine/*.js & context compaction).',
    code: `const syms = ['createStageRig', 'makePerson', 'makeCrowd', 'Mixer', 'Input', 'Walk'];
const mods = ['staging', 'people', 'audio', 'input', 'walk'];
const [got, tys] = await Promise.all([
  Promise.all(syms.map(s => salt.get(s).catch(e => ({ id: s, err: e.message })))),
  Promise.all(mods.map(m => salt.types(m, 'export ').catch(e => ({ id: m, err: e.message }))))
]);
return { symbols: got.map(g => ({ id: g.id ?? g.title, sig: (g.signature || g.summary || '').slice(0, 220) })), types: tys.map((t, i) => ({ mod: mods[i], text: String(t.text || '').slice(0, 1200) })) };`
  },
  'browse-filter-pack': {
    purpose: 'Search models/materials/actors, filter by triangle budget, render 1 thumbnail sheet & pack with CREDITS.txt + basis/.',
    code: `const res = await salt.assets({ query: 'stone lantern', kind: 'model', sort: 'triangles', limit: 12 });
const clean = (res.hits || []).filter(h => (h.triangles ?? 0) <= 15000).slice(0, 6);
const sheet = await salt.assetSheet(clean, 'work/candidates.jpg');
return { sheet, candidates: clean.map(h => ({ key: h.key, tris: h.triangles })) };`
  },
  'audio-batch-and-master': {
    purpose: 'Cast ElevenLabs voices, batch-generate missing clips with 429 retry + skipIfExists, normalize/trim/loop & check mix.',
    code: `const { voices } = await salt.eleven('/v2/voices');
const cast = voices.slice(0, 6).map(v => ({ id: v.voice_id, name: v.name }));
const out = await salt.eleven('/v1/sound-generation', { model_id: 'eleven_text_to_sound_v3', text: 'steady rain on stone, seamless', duration_seconds: 10, loop: true }, { out: 'public/audio/rain.mp3', skipIfExists: true, retries: 3 });
const prep = await salt.audioPrep('public/audio', { normalize: true, trimSilence: true, seamlessLoop: true, out: 'public/audio/levels.json' });
return { cast, out, prep };`
  },
  'prop-and-frame': {
    purpose: 'Compile parametric .sculta CAD to GLB (or inspect a GLB) and analytically solve a hero camera pose.',
    code: `const built = await salt.sculta({ file: 'work/prop.sculta', out: 'public/assets/prop.glb' });
const shot = await salt.camera('frame', { center: [0, 0.8, 0], size: [1.2, 1.6, 1.2], scale: 'ms', angle: 'hero', composition: 'right-third' });
return { built, eye: shot.pose?.eye, look: shot.pose?.look, fov: shot.pose?.fov };`
  },
  'fast-live-loop': {
    purpose: 'Rebuild, reuse warm Chromium browser, inspect live rig stats & capture 1 quick frame (<1s, zero cold Chrome boot).',
    code: `await salt.build();
await salt.browser('start', { dir: 'public' });
await salt.browser('reload');
const stats = await salt.browser('eval', 'return window.__saltRig?.inspect?.() ?? window.__saltStage?.report?.();');
const shot = await salt.browser('shot', 'work/quick.jpg');
return { stats: stats.value, shot: shot.shot, errors: shot.errors || [] };`
  },
  'multi-beat-scrub-sheet': {
    purpose: 'Sweep story/chapter beats in warm Chrome and stitch into 1 labeled contact sheet (1 image read instead of 5!).',
    code: `await salt.build();
await salt.browser('start', { dir: 'public' });
await salt.browser('reload');
const beats = [0.05, 0.25, 0.5, 0.75, 0.95], shots = [], metrics = [];
for (const p of beats) {
  const f = 'work/shots/beat-' + Math.round(p * 100) + '.jpg';
  const s = await salt.browser('scrub', { value: p, shot: f });
  const r = await salt.browser('eval', 'window.__saltStage?.report?.()');
  shots.push({ path: f, label: 't=' + p.toFixed(2) + ' | ' + Math.round(r.value?.fps || 0) + 'fps' });
  metrics.push({ p, fps: Math.round(r.value?.fps || 0), gpu: r.value?.gpu?.p50, errs: (s.errors || []).length });
}
const sheet = await salt.sheet(shots, 'work/shots/beats-sheet.jpg', { cols: 3 });
return { sheet, metrics };`
  },
  'gpu-ablation-profile': {
    purpose: 'Strictly sequential live subsystem GPU/CPU ms & draw-call ablation in warm Chrome (zero PowerShell needed!).',
    code: `await salt.browser('start', { dir: 'public' });
return await salt.browser('eval', \`
  const s = window.__saltStage, sc = window.__saltRig?.scene ?? s?.scene;
  const sample = async () => { s?.report?.({ reset: true }); await new Promise(r => setTimeout(r, 850)); const m = s?.report?.() ?? {}; return { fps: Math.round(m.fps || 0), gpu: m.gpu?.p50, cpu: m.cpu?.p50, draws: m.draws, tris: m.triangles }; };
  const rows = { base: await sample() };
  const tog = async (name, fn) => { const undo = fn(); rows[name] = await sample(); undo(); };
  await tog('noShadows', () => { const L = []; sc?.traverse(o => { if (o.isLight && o.castShadow) { o.castShadow = false; L.push(o); } }); return () => L.forEach(o => o.castShadow = true); });
  await tog('emptyFloor', () => { const H = []; sc?.children.forEach(o => { if (!o.isLight && o.visible) { o.visible = false; H.push(o); } }); return () => H.forEach(o => o.visible = true); });
  return rows;
\`);`
  },
  'controls-and-resilience-audit': {
    purpose: 'Verify boot, Start, Pause (clock+audio freeze), Resume, Mute, Restart clean state & 0 errors in warm Chrome.',
    code: `await salt.browser('start', { dir: 'public' });
await salt.browser('reload');
const check = await salt.browser('eval', \`
  document.querySelector('#start-btn, #go, #begin, [data-start]')?.click();
  await new Promise(r => setTimeout(r, 700));
  document.querySelector('#btn-pause')?.click() || document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  await new Promise(r => setTimeout(r, 250));
  const t0 = window.__saltRig?.clock?.time ?? window.__saltStage?.report?.()?.time ?? 0;
  await new Promise(r => setTimeout(r, 500));
  const t1 = window.__saltRig?.clock?.time ?? window.__saltStage?.report?.()?.time ?? 0;
  return { ready: !!window.__saltReady, dtWhilePaused: +(t1 - t0).toFixed(3) };
\`);
return { ok: (check.errors || []).length === 0 && check.value?.dtWhilePaused < 0.05, ...check };`
  },
  'pre-ship-qa': {
    purpose: 'Complete go/no-go ship gate: bundle size, audio loudness, capture + GPU profile + audio review & diagnostics.',
    code: `const size = await salt.size('public');
const cap = await salt.capture({ plan: 'work/playtest.json', out: 'work/shots', sheet: true, profile: true, audioReview: true });
const diag = await salt.diagnose('work/shots/report.json').catch(() => null);
return { ok: cap.ok && !(size.warnings?.length), totalMiB: size.totalMiB, warnings: size.warnings || [], diag };`
  }
});

export const SALT_TOOLS_SDK = `// Salt 2.0 Code-Mode SDK (pre-injected as \`salt\` in \`salt code\` & default MCP \`salt_code\`; Node: \`import { createSaltTools } from 'saltkit-webgl/tools'\`)
interface SaltTools {
  guide(q?: string | { query?: string; group?: string; within?: string; all?: boolean; limit?: number }): Promise<any>;
  get(idOrSymbol: string): Promise<any>;
  find(q: string | { query: string; scope?: string; limit?: number }): Promise<any>;
  examples(q?: string | { query?: string; key?: string; doc?: number }): Promise<any>;
  types(mod: string, find?: string): Promise<any>;
  docs(mod: string, find?: string): Promise<any>;
  plan(blocks: string[], opts?: { out?: string; all?: boolean }): Promise<any>;
  subpaths(kind?: string): Array<{ import: string; kind: string; license: string; summary: string }>;
  workflows(name?: string): Record<string, { purpose: string; code: string }> | { purpose: string; code: string } | null;
  run(workflow: string, opts?: Record<string, any>): Promise<{ ok: boolean; summary: string; metrics?: any; issues?: any[]; artifacts?: string[]; data?: any; nextAction?: string }>;
  sheet(items: Array<string | { path: string; label?: string }>, outPath: string, opts?: { cols?: number; width?: number; height?: number }): Promise<{ file: string; count: number }>;
  checkpoint(name: string, metrics: Record<string, any>): Promise<{ ok: boolean; name: string }>;
  diff(name: string, current: Record<string, any>): Promise<{ ok: boolean; changed: Record<string, any> }>;
  history(limit?: number): Promise<any[]>;
  budgetForecast(spec: { trees?: number; crowd?: number; actors?: number; mirrors?: number; audioSec?: number; renderMode?: string }): { gpuMsEst: number; vramMiBEst: number; diskMiBEst: number; advice: string[] };
  assets(q?: string | { query?: string; kind?: 'model'|'material'|'sound'|'scene'; category?: string; gender?: string; age?: string; profession?: string; sort?: string; limit?: number; categories?: boolean }): Promise<any>;
  sceneAssets(filter?: { category?: string; query?: string; gender?: string; age?: string; profession?: string; hasThumb?: boolean; cc0Only?: boolean }): any[];
  getSceneAsset(id: string): any;
  assetSheet(hitsOrQuery: string | any[], outPath: string, opts?: { kind?: 'model'|'material'|'scene'; limit?: number }): Promise<{ file: string; count: number } | null>;
  inspectGlb(modelKey: string): Promise<any>;
  pack(opts: { out?: string; materials?: string|string[]; models?: string|string[]; sounds?: string|string[]; scenes?: string|string[]; maxSize?: number }): Promise<any>;
  cook(opts: { input: string; output: string; arm?: string; kind?: 'color'|'data'; exactOnly?: boolean; compression?: 'gzip'|'raw' }): Promise<any>;
  sculta(opts: { action?: 'info'|'list'|'read'|'create'; id?: string; script?: string; file?: string; out?: string; dryRun?: boolean }): Promise<any>;
  camera(action?: 'guide'|'frame'|'pair'|'plan'|'audit', args?: Record<string, any>): Promise<any>;
  light(intentOrArgs: string | Record<string, any>): Promise<any>;
  motion(query: string, opts?: { rig?: string; limit?: number }): Promise<any>;
  diagnose(reportOrPath: string | Record<string, any>): Promise<any>;
  init(tpl?: 'blank'|'interactive'|'narrative'|'minimal', opts?: { mechanic?: string; look?: string; scale?: string; dir?: string; force?: boolean }): Promise<any>;
  build(opts?: { script?: string; cwd?: string }): Promise<{ ok: boolean; stdout: string; ms: number }>;
  size(dir?: string): Promise<any>;
  capture(opts?: Record<string, any>): Promise<any>;
  audioPrep(dir?: string, opts?: Record<string, any>): Promise<any>;
  eleven(endpoint: string, body?: Record<string, any>, opts?: { out?: string; skipIfExists?: boolean; retries?: number }): Promise<any>;
  bake(opts: { mode: 'probes'|'charts'; input: any; out?: string; options?: Record<string, any> }): Promise<any>;
  browser(action: 'start'|'eval'|'wait'|'shot'|'scrub'|'click'|'key'|'viewport'|'reload'|'status'|'stop'|'help', arg?: any): Promise<any>;
  verify(opts?: Record<string, any>): Promise<any>;
  ablate(opts?: Record<string, any>): Promise<any>;
  sweep(variants: Array<{ label?: string; patch?: Record<string, any>; code?: string }>, opts?: Record<string, any>): Promise<any>;
  playtestBot(steps: Array<Record<string, any>>, opts?: Record<string, any>): Promise<any>;
  audioAudit(opts?: Record<string, any>): Promise<any>;
  storySim(inkOrJson: string | Record<string, any>, opts?: Record<string, any>): Promise<any>;
  readabilityAudit(opts?: Record<string, any>): Promise<any>;
  arcStrip(opts?: Record<string, any>): Promise<any>;
  cinemaBoard(shots: Array<Record<string, any>>, opts?: Record<string, any>): Promise<any>;
  truthReport(opts?: Record<string, any>): Promise<any>;
  crossDeviceMatrix(opts?: Record<string, any>): Promise<any>;
  navCheck(opts: { spawn?: number[]; goals: any[]; obstacles?: any[]; radius?: number; step?: number; bounds?: number[] }): Promise<any>;
  call(toolName: string, args?: Record<string, any>): Promise<any>;
  toolNames(): Promise<string[]>;
  sdk(): string;
}
// 10 Workflows (salt.workflows() / salt.run(name)): orient-and-plan | batch-api-lookup | browse-filter-pack | audio-batch-and-master | prop-and-frame | fast-live-loop | multi-beat-scrub-sheet | gpu-ablation-profile | controls-and-resilience-audit | pre-ship-qa
// 0-KB Power-Subpaths (salt.subpaths()): flora | cinema-score | csg | fracture | subdivide | springbone | nav | story | caves | wfc | typography | meshwalk | physics | acoustics | tools
// Offline Cast (salt.sceneAssets({ category: 'actor' }) + salt.assetSheet(q, out, { kind: 'scene' })): 115 photorealistic MIT Rocketbox actors (w/ visual portraits & 25 mocap clips) + 3 CC0 Tevy humans + 9 CC0 animated animals
// Live Browser Rig (via salt.browser('eval')): rig.inspect() | rig.tune(patch) | rig.shaderHealth() | rig.lightMeter() | rig.sightlines() | rig.scaleAudit() | rig.memoryGuard() | rig.spatialMap() | rig.materialSwatch(mats) | rig.posePreview(obj) | rig.touchTargets({ min: 24 }) | rig.offscreenControls() | rig.audit() | rig.photo({ samples })
// Filter/loop/combine calls in JS and \`return\` only the compact summary!`;

function normalizeList(v) {
  if (!v) return undefined;
  return Array.isArray(v) ? v.join(',') : String(v);
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; }
}

/**
 * Fair FIFO file-based GPU lock with instant dead-PID pruning (ESRCH).
 * Prevents starvation and parallel WebGL context contention across worker processes.
 */
export async function withGpuLock(lockDir, fn, { timeoutMs = 30 * 60 * 1000, pollMs = 250, signal = null } = {}) {
  if (typeof fn !== 'function') throw TypeError('withGpuLock: expected an async callback');
  const queueDir = resolve(String(lockDir || '.gpu.queue'));
  await mkdir(queueDir, { recursive: true });
  const stamp = String(Date.now()).padStart(15, '0');
  const ticketName = `${stamp}-${process.pid}-${Math.random().toString(36).slice(2, 8)}.ticket`;
  const ticketPath = join(queueDir, ticketName);
  await writeFile(ticketPath, JSON.stringify({ pid: process.pid, created: Date.now() }), 'utf8');
  const deadline = Date.now() + timeoutMs;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const entries = (await readdir(queueDir)).filter(f => f.endsWith('.ticket')).sort();
      for (const name of entries) {
        if (name === ticketName) break;
        const m = name.match(/^\d+-(\d+)-/);
        const pid = m ? Number(m[1]) : 0;
        if (!isPidAlive(pid)) {
          await rm(join(queueDir, name), { force: true }).catch(() => {});
        }
      }
      const live = (await readdir(queueDir)).filter(f => f.endsWith('.ticket')).sort();
      if (live[0] === ticketName) break;
      if (Date.now() > deadline) throw Error(`withGpuLock: timed out after ${timeoutMs} ms waiting on ${queueDir}`);
      await new Promise(r => setTimeout(r, pollMs));
    }
    return await fn();
  } finally {
    await rm(ticketPath, { force: true }).catch(() => {});
  }
}

function escXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function computeDirSize(dirArg = 'public') {
  const dir = resolve(dirArg || 'public');
  const files = [];
  const MAX_ENTRIES = 5000;
  const MAX_DEPTH = 8;
  let capped = false;
  const walk = async (d, depth = 0) => {
    if (depth > MAX_DEPTH || files.length >= MAX_ENTRIES) { capped = true; return; }
    for (const ent of await readdir(d, { withFileTypes: true })) {
      if (files.length >= MAX_ENTRIES) { capped = true; return; }
      const full = join(d, ent.name);
      if (ent.isDirectory()) await walk(full, depth + 1);
      else if (ent.isFile()) {
        const st = await stat(full);
        files.push({ file: relative(dir, full).replaceAll('\\', '/'), bytes: st.size, ext: extname(ent.name).toLowerCase() });
      }
    }
  };
  await walk(dir, 0);
  const byKind = { js: 0, glb: 0, textures: 0, audio: 0, other: 0 };
  for (const f of files) {
    if (f.ext === '.js' || f.ext === '.mjs' || f.ext === '.wasm') byKind.js += f.bytes;
    else if (f.ext === '.glb' || f.ext === '.gltf' || f.ext === '.bin') byKind.glb += f.bytes;
    else if (['.webp', '.jpg', '.jpeg', '.png', '.ktx2', '.avif', '.hdr'].includes(f.ext)) byKind.textures += f.bytes;
    else if (['.mp3', '.ogg', '.wav', '.m4a', '.opus'].includes(f.ext)) byKind.audio += f.bytes;
    else byKind.other += f.bytes;
  }
  const totalBytes = files.reduce((s, f) => s + f.bytes, 0);
  files.sort((a, b) => b.bytes - a.bytes);
  const warnings = [];
  const appJs = files.find(f => f.file === 'app.js');
  if (appJs && appJs.bytes > 1.5 * 1048576) {
    warnings.push(`app.js is ${(appJs.bytes / 1048576).toFixed(2)} MiB (>1.5 MiB). Keep optional subpaths out unless used.`);
  }
  if (totalBytes > 45 * 1048576) {
    warnings.push(`Total ${dirArg} size is ${(totalBytes / 1048576).toFixed(1)} MiB (>45 MiB).`);
  }
  const mb = b => +(b / 1048576).toFixed(2);
  return {
    dir: dirArg || 'public',
    files: files.length,
    totalBytes,
    totalMiB: mb(totalBytes),
    byKindMiB: { js: mb(byKind.js), glb: mb(byKind.glb), textures: mb(byKind.textures), audio: mb(byKind.audio), other: mb(byKind.other) },
    largest: files.slice(0, 10).map(f => ({ file: f.file, miB: mb(f.bytes), bytes: f.bytes })),
    ...(warnings.length ? { warnings } : {})
  };
}

function findLocalScript(name, cwd = process.cwd()) {
  const candidates = [
    resolve(cwd, name),
    resolve(cwd, 'benchmark-tools', name),
    resolve(cwd, '..', '..', 'benchmark-tools', name)
  ];
  return candidates.find(p => existsSync(p)) ?? null;
}

function makePathResolver(cwd, allowExternal = true) {
  const root = resolve(cwd);
  return (p, label = 'path') => {
    const dest = resolve(root, String(p));
    if (!allowExternal) {
      const rel = relative(root, dest);
      if (rel.startsWith('..') || isAbsolute(rel)) {
        throw new Error(`Path traversal denied for ${label}: "${p}" resolves outside workspace "${root}"`);
      }
    }
    return dest;
  };
}

/**
 * Create a cached programmatic Salt Tools instance for Code Mode (Node-only).
 */
export async function createSaltTools({ catalogRoot = null, library = null, cwd = process.cwd(), allowExternalPaths = true, signal = null } = {}) {
  const resolvePath = makePathResolver(cwd, allowExternalPaths);
  const getSignal = () => signal ?? new AbortController().signal;
  let _lib = library;
  const getLib = async () => {
    if (!_lib) {
      const settings = {};
      if (catalogRoot) settings.catalogRoot = resolve(catalogRoot);
      _lib = await openLibrary(settings);
    }
    return _lib;
  };

  async function call(toolName, args = {}) {
    const lib = await getLib();
    const resolvedName = toolName.startsWith('salt_') ? toolName : `salt_${toolName}`;
    const tool = lib.tools.find(t => t.name === toolName || t.name === resolvedName);
    if (!tool) {
      throw new Error(`Unknown Salt tool "${toolName}". Available: ${lib.tools.map(t => t.name).join(', ')}`);
    }
    const res = await tool.run(args ?? {}, { signal: getSignal() });
    const payload = res?.structuredContent ?? res;
    if (res?.isError) {
      const msg = payload?.error || `Salt tool "${tool.name}" failed`;
      const err = new Error(msg);
      err.detail = payload;
      throw err;
    }
    return payload;
  }

  const salt = {
    sdk: () => SALT_TOOLS_SDK,

    async toolNames() {
      const lib = await getLib();
      return lib.tools.map(t => t.name);
    },

    call,

    async guide(queryOrOpts = {}) {
      const args = typeof queryOrOpts === 'string' ? { query: queryOrOpts } : { ...queryOrOpts };
      return call('salt_guide', args);
    },

    async get(idOrSymbol) {
      return call('salt_guide', { id: String(idOrSymbol) });
    },

    async find(queryOrOpts) {
      const args = typeof queryOrOpts === 'string' ? { query: queryOrOpts } : { ...queryOrOpts };
      return call('salt_find', args);
    },

    async examples(queryOrOpts = {}) {
      const args = typeof queryOrOpts === 'string' ? { query: queryOrOpts } : { ...queryOrOpts };
      return call('salt_examples', args);
    },

    subpaths(kind = null) {
      if (!kind) return [...SALT_SUBPATHS];
      const k = String(kind).toLowerCase();
      return SALT_SUBPATHS.filter(s => s.kind.toLowerCase().includes(k) || s.import.toLowerCase().includes(k));
    },

    workflows(name = null) {
      if (!name) return { ...SALT_WORKFLOWS };
      return Object.hasOwn(SALT_WORKFLOWS, name) ? SALT_WORKFLOWS[name] : null;
    },

    async sheet(items, outPath, { cols = null, width = 640, height = 360 } = {}) {
      if (!Array.isArray(items) || !items.length) throw new TypeError('salt.sheet requires a non-empty array of image paths');
      const sharp = (await import('sharp')).default;
      const list = items.slice(0, 24).map(it => typeof it === 'string' ? { path: it, label: it.split(/[\\/]/).pop() } : it);
      const c = cols || (list.length <= 2 ? list.length : list.length <= 4 ? 2 : 3);
      const rows = Math.ceil(list.length / c);
      const lh = 30, pad = 8, cw = width + pad, ch = height + lh + pad;
      const composites = [];
      let placed = 0;
      for (const it of list) {
        const imgPath = resolvePath(it.path, 'sheet input');
        if (!existsSync(imgPath)) continue;
        const buf = await sharp(imgPath).resize(width, height, { fit: 'cover' }).jpeg({ quality: 88 }).toBuffer();
        const left = pad + (placed % c) * cw;
        const top = pad + Math.floor(placed / c) * ch;
        composites.push({ input: buf, left, top });
        const svg = Buffer.from(
          `<svg width="${width}" height="${lh}" xmlns="http://www.w3.org/2000/svg">` +
          `<rect width="${width}" height="${lh}" fill="#14171c"/>` +
          `<text x="10" y="20" fill="#f3f6fa" font-family="Segoe UI,Arial,sans-serif" font-size="14" font-weight="600">${escXml(String(it.label ?? '').slice(0, 72))}</text>` +
          `</svg>`
        );
        composites.push({ input: svg, left, top: top + height });
        placed++;
      }
      if (!placed) throw new Error('salt.sheet found 0 readable image files');
      const dest = resolvePath(outPath, 'sheet outPath');
      await mkdir(dirname(dest), { recursive: true });
      await sharp({ create: { width: c * cw + pad, height: rows * ch + pad, channels: 3, background: { r: 10, g: 12, b: 15 } } })
        .composite(composites).jpeg({ quality: 88 }).toFile(dest);
      return { file: outPath, count: placed };
    },

    async checkpoint(name, metrics = {}) {
      const cpFile = resolve(cwd, 'work/.salt-checkpoints.json');
      const histFile = resolve(cwd, 'work/.salt-history.jsonl');
      await mkdir(dirname(cpFile), { recursive: true });
      let map = {};
      try { map = JSON.parse(await readFile(cpFile, 'utf8')); } catch {}
      const entry = { ts: new Date().toISOString(), name: String(name), metrics };
      map[String(name)] = entry;
      await writeFile(cpFile, JSON.stringify(map, null, 2), 'utf8');
      await appendFile(histFile, JSON.stringify({ kind: 'checkpoint', ...entry }) + '\n', 'utf8');
      return { ok: true, name: String(name), file: 'work/.salt-checkpoints.json' };
    },

    async diff(name, current = {}) {
      const cpFile = resolve(cwd, 'work/.salt-checkpoints.json');
      if (!existsSync(cpFile)) throw new Error(`No checkpoints saved yet in work/.salt-checkpoints.json (requested "${name}")`);
      const map = JSON.parse(await readFile(cpFile, 'utf8'));
      const base = map[String(name)]?.metrics;
      if (!base) throw new Error(`Checkpoint "${name}" not found`);
      const changed = {};
      const keys = new Set([...Object.keys(base), ...Object.keys(current || {})]);
      for (const k of keys) {
        const a = base[k], b = current?.[k];
        if (JSON.stringify(a) !== JSON.stringify(b)) {
          changed[k] = typeof a === 'number' && typeof b === 'number'
            ? { before: a, after: b, delta: +(b - a).toFixed(3) }
            : { before: a, after: b };
        }
      }
      return { ok: true, name: String(name), changed };
    },

    async history(limit = 20) {
      const histFile = resolve(cwd, 'work/.salt-history.jsonl');
      if (!existsSync(histFile)) return [];
      const lines = (await readFile(histFile, 'utf8')).trim().split('\n').filter(Boolean);
      return lines.slice(-Math.max(1, Number(limit) || 20)).map(l => { try { return JSON.parse(l); } catch { return { raw: l }; } });
    },

    budgetForecast({ trees = 0, crowd = 0, actors = 0, mirrors = 0, audioSec = 0, renderMode = 'cinema' } = {}) {
      const baseMs = renderMode === 'eco' ? 1.8 : 4.8;
      const gpuMsEst = +(baseMs + trees * 0.008 + crowd * 0.015 + actors * 0.45 + mirrors * 2.4).toFixed(1);
      const vramMiBEst = Math.round(45 + trees * 0.04 + crowd * 0.08 + actors * 8 + mirrors * 14);
      const diskMiBEst = +(0.6 + actors * 1.3 + audioSec * 0.016).toFixed(1);
      const advice = [];
      const budget = renderMode === 'cinema30' ? 30 : 15;
      if (gpuMsEst > budget) advice.push(`Estimated ${gpuMsEst} ms exceeds ${renderMode} budget (${budget} ms): consider cinema30 mode, mirror only:[hero], or lower crowd/mirror count.`);
      if (mirrors > 1) advice.push('Multiple planar mirrors stack render passes; use refreshHz: 20..30 and only:[hero] where possible.');
      if (diskMiBEst > 35) advice.push(`Estimated disk footprint ${diskMiBEst} MiB is high; stream long music via mixer.stream() and downscale textures.`);
      return { gpuMsEst, vramMiBEst, diskMiBEst, advice };
    },

    async run(workflow, opts = {}) {
      const name = String(workflow);
      const wf = SALT_WORKFLOWS[name];
      if (!wf) throw new Error(`Unknown workflow "${name}". Available: ${Object.keys(SALT_WORKFLOWS).join(', ')}`);
      if (name === 'batch-api-lookup') {
        const syms = opts.symbols || ['createStageRig', 'makePerson', 'makeCrowd', 'Mixer', 'Input', 'Walk'];
        const mods = opts.modules || ['staging', 'people', 'audio', 'input', 'walk'];
        const [got, tys] = await Promise.all([
          Promise.all(syms.map(s => salt.get(s).catch(e => ({ id: s, err: e.message })))),
          Promise.all(mods.map(m => salt.types(m, opts.find || 'export ').catch(e => ({ id: m, err: e.message }))))
        ]);
        return { ok: true, summary: `Fetched ${syms.length} symbols and ${mods.length} module declarations.`, metrics: { symbols: syms.length, modules: mods.length }, issues: [], data: { symbols: got, types: tys }, nextAction: 'Write scene code using exact signatures above.' };
      }
      if (name === 'orient-and-plan') {
        const blocks = opts.blocks || ['cinematic lighting', 'living water', 'character'];
        const plan = await salt.plan(blocks, { out: opts.out || 'work/engine-choices.md' });
        return { ok: true, summary: `Planned ${blocks.length} building blocks.`, metrics: { blocks: blocks.length }, issues: [], artifacts: [opts.out || 'work/engine-choices.md'], data: { plan, subpaths: salt.subpaths('optional-0kb').map(s => s.import) }, nextAction: 'Scaffold with salt.init() or pack assets.' };
      }
      const res = await runSaltCode(wf.code, { salt, cwd, timeoutMs: opts.timeoutMs || 90000 });
      const innerOk = res.result?.ok !== false;
      const innerIssues = Array.isArray(res.result?.issues) ? res.result.issues : (Array.isArray(res.result?.warnings) ? res.result.warnings : []);
      return { ok: Boolean(res.ok && innerOk), summary: `Executed workflow "${name}" in ${res.ms} ms.`, metrics: { ms: res.ms }, issues: innerIssues, data: res.result, nextAction: innerOk ? 'Inspect returned metrics/artifacts.' : 'Resolve listed workflow issues and re-run.' };
    },

    async types(moduleName, find) {
      const args = { id: String(moduleName), read: 'types' };
      if (find) args.find = String(find);
      return call('salt_guide', args);
    },

    async docs(moduleName, find) {
      const args = { id: String(moduleName), read: 'docs' };
      if (find) args.find = String(find);
      return call('salt_guide', args);
    },

    async plan(blocks, { out = null, all = false } = {}) {
      const list = Array.isArray(blocks) ? blocks : [String(blocks)];
      const rows = [];
      for (const b of list) {
        const res = await call('salt_guide', { query: String(b), limit: 4, ...(all ? { all: true } : {}) });
        const top = (res.hits ?? [])[0];
        rows.push({
          block: String(b),
          best: top ? { id: top.id ?? top.key, title: top.title ?? top.summary ?? '', score: top.score } : null,
          alternatives: (res.hits ?? []).slice(1, 3).map(h => h.id ?? h.key)
        });
      }
      if (out) {
        const dest = resolvePath(out, 'plan out');
        await mkdir(dirname(dest), { recursive: true });
        const md = [
          '# Engine Choices Plan',
          '',
          '| Building Block | Top Salt Match | Alternatives | Used? | Why |',
          '| --- | --- | --- | --- | --- |',
          ...rows.map(r => `| ${r.block} | ${r.best ? `\`${r.best.id}\` (${r.best.title})` : 'custom build'} | ${r.alternatives.join(', ') || '-'} | | |`)
        ].join('\n') + '\n';
        await writeFile(dest, md, 'utf8');
      }
      return { blocks: rows, ...(out ? { wrote: out } : {}) };
    },

    sceneAssets(filter = {}) {
      return listSceneAssets(filter);
    },

    getSceneAsset(id) {
      return getSceneAsset(id);
    },

    async assets(queryOrOpts = {}) {
      const opts = typeof queryOrOpts === 'string' ? { query: queryOrOpts } : { ...queryOrOpts };
      if (opts.kind === 'scene' || opts.kind === 'scenes') {
        const hits = listSceneAssets({
          category: opts.category,
          query: opts.query,
          gender: opts.gender,
          age: opts.age,
          profession: opts.profession,
          hasThumb: opts.hasThumb,
          cc0Only: opts.cc0Only
        });
        const categories = {};
        for (const a of SCENE_ASSETS) categories[a.category] = (categories[a.category] || 0) + 1;
        return { total: hits.length, categories, hits: opts.limit ? hits.slice(0, opts.limit) : hits };
      }
      return call('salt_assets', opts);
    },

    async assetSheet(hitsOrQuery, outPath, { kind = 'model', limit = 16 } = {}) {
      const lib = await getLib();
      const resolveActorsRoot = () => {
        const candidates = [
          lib.catalogRoot ? join(dirname(lib.catalogRoot), 'salt-actors') : null,
          resolve(cwd, 'salt-actors'),
          resolve(cwd, '..', 'salt-actors'),
          resolve(cwd, '..', '..', 'salt-actors')
        ].filter(Boolean);
        return candidates.find(p => existsSync(p)) ?? null;
      };
      const isSceneMode = kind === 'scene' || kind === 'scenes' || (Array.isArray(hitsOrQuery) && hitsOrQuery.some(h => h && (h.thumb || h.source === 'salt-actors')));
      let hits;
      if (Array.isArray(hitsOrQuery)) {
        hits = hitsOrQuery;
      } else if (isSceneMode) {
        hits = listSceneAssets({ query: String(hitsOrQuery || ''), hasThumb: true }).slice(0, limit);
      } else {
        hits = ((await call('salt_assets', { query: String(hitsOrQuery), kind, limit })).hits ?? []);
      }
      if (!hits.length) return null;
      const sharp = (await import('sharp')).default;
      const tiles = [];
      const actorsRoot = isSceneMode ? resolveActorsRoot() : null;
      for (const hit of hits.slice(0, Math.max(1, Math.min(24, Number(limit) || 16)))) {
        const trustedScene = hit?.id ? getSceneAsset(hit.id) : null;
        if (trustedScene?.thumb && trustedScene.source === 'salt-actors' && actorsRoot) {
          const imgPath = join(actorsRoot, trustedScene.thumb);
          if (!existsSync(imgPath)) continue;
          const role = trustedScene.profession || (trustedScene.age === 'child' ? 'child' : 'adult');
          const meta = `${trustedScene.gender || trustedScene.category} | ${role}${trustedScene.triangles ? ` | ${trustedScene.triangles} tris` : ''}`;
          tiles.push({ key: trustedScene.id, meta, imgPath, fit: 'contain' });
          continue;
        }
        if (hit.kind === 'sound' || !lib.catalogRoot) continue;
        const row = lib.getAssets().get(hit.key);
        if (!row) continue;
        const rel = hit.kind === 'model' ? row.preview : (row.preview || row.maps?.color?.file);
        if (!rel) continue;
        const imgPath = join(lib.catalogRoot, hit.kind === 'model' ? 'assets' : 'materials', rel);
        const meta = hit.kind === 'model'
          ? `${hit.category || 'model'} | ${hit.triangles ?? '?'} tris`
          : `${hit.category || 'material'}`;
        tiles.push({ key: hit.key, meta, imgPath, fit: 'cover' });
      }
      if (!tiles.length) return null;
      const cols = tiles.length <= 2 ? tiles.length : tiles.length <= 4 ? 2 : tiles.length <= 9 ? 3 : 4;
      const rows = Math.ceil(tiles.length / cols);
      const portrait = tiles.every(t => t.fit === 'contain');
      const tw = portrait ? 240 : 320, th = portrait ? 280 : 220, lh = 42, pad = 10, cw = tw + pad, ch = th + lh + pad;
      const composites = [];
      let placed = 0;
      for (const t of tiles) {
        try {
          const baseImg = t.fit === 'contain'
            ? sharp(t.imgPath).trim({ threshold: 10 }).resize(tw - 16, th - 16, { fit: 'contain', background: { r: 16, g: 19, b: 25, alpha: 1 } }).extend({ top: 8, bottom: 8, left: 8, right: 8, background: { r: 16, g: 19, b: 25, alpha: 1 } })
            : sharp(t.imgPath).resize(tw, th, { fit: 'cover' });
          const buf = await baseImg.jpeg({ quality: 88 }).toBuffer();
          const left = pad + (placed % cols) * cw;
          const top = pad + Math.floor(placed / cols) * ch;
          composites.push({ input: buf, left, top });
          const svg = Buffer.from(
            `<svg width="${tw}" height="${lh}" xmlns="http://www.w3.org/2000/svg">` +
            `<rect width="${tw}" height="${lh}" fill="#14171c"/>` +
            `<text x="8" y="17" fill="#f3f6fa" font-family="Segoe UI,Arial,sans-serif" font-size="13" font-weight="700">${escXml(t.key.slice(0, 34))}</text>` +
            `<text x="8" y="34" fill="#9fb0c2" font-family="Segoe UI,Arial,sans-serif" font-size="11">${escXml(t.meta.slice(0, 42))}</text>` +
            `</svg>`
          );
          composites.push({ input: svg, left, top: top + th });
          placed++;
        } catch {}
      }
      if (!placed) return null;
      const dest = resolvePath(outPath, 'assetSheet outPath');
      await mkdir(dirname(dest), { recursive: true });
      await sharp({ create: { width: cols * cw + pad, height: rows * ch + pad, channels: 3, background: { r: 10, g: 12, b: 15 } } })
        .composite(composites).jpeg({ quality: 88 }).toFile(dest);
      return { file: outPath, count: placed };
    },

    async inspectGlb(modelKey) {
      return call('salt_assets', { key: String(modelKey), inspect: true });
    },

    async pack({ out = 'public', materials, models, sounds, scenes, maxSize = 1024 } = {}) {
      const lib = await getLib();
      return packAssets({
        catalogRoot: catalogRoot ? resolve(catalogRoot) : lib.catalogRoot ?? null,
        outDir: resolvePath(out, 'pack out'),
        materials: normalizeList(materials),
        models: normalizeList(models),
        sounds: normalizeList(sounds),
        scenes: normalizeList(scenes),
        maxSize
      });
    },

    async cook({ input, output, arm = null, kind, exactOnly, tables, fullTrials, compression, budgetBytes } = {}) {
      if (!input || !output) throw new TypeError('salt.cook requires `input` and `output`');
      const { cookImage, cookNormalArmImages } = await import('./cook.mjs');
      const settings = {};
      if (kind) settings.kind = kind;
      if (exactOnly !== undefined) settings.exactOnly = !!exactOnly;
      if (tables !== undefined) settings.tables = !!tables;
      if (fullTrials !== undefined) settings.fullTrials = !!fullTrials;
      if (compression) settings.compression = compression;
      if (budgetBytes !== undefined) settings.budgetBytes = budgetBytes;
      if (arm) return cookNormalArmImages(resolvePath(input, 'cook input'), resolvePath(arm, 'cook arm'), resolvePath(output, 'cook output'), settings);
      return cookImage(resolvePath(input, 'cook input'), resolvePath(output, 'cook output'), settings);
    },

    async sculta({ action = 'create', id = null, title = null, script = null, file = null, out = null, dryRun = false } = {}) {
      if (action === 'info' || action === 'list' || action === 'read') {
        const lib = await getLib();
        const scultaTool = lib.tools.find(t => t.name === 'salt_sculta');
        if (scultaTool) {
          const res = await scultaTool.run({ action, ...(id ? { id } : {}) }, { signal: getSignal() });
          return res?.structuredContent ?? res;
        }
        return { action, available: true, hint: 'Pass script or file with action:"create" to compile .sculta CAD directly to GLB.' };
      }
      const src = script ?? (file ? await readFile(resolvePath(file, 'sculta file'), 'utf8') : null);
      if (!src || !src.trim()) throw new TypeError('salt.sculta({ action: "create" }) requires `script` or `file`');
      const { runSculta } = await import('./sculta-cli.mjs');
      const glb = await runSculta(src, { scene: true, signal: getSignal() });
      if (out && !dryRun) {
        const dest = resolvePath(out, 'sculta out');
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, glb);
        return { ok: true, out, bytes: glb.byteLength, ...(id ? { id } : {}), ...(title ? { title } : {}) };
      }
      return { ok: true, dryRun: true, bytes: glb.byteLength };
    },

    async eleven(endpoint, body = undefined, { out = null, skipIfExists = false, retries = 2 } = {}) {
      const destOut = out ? resolvePath(out, 'eleven out') : null;
      if (destOut && skipIfExists && existsSync(destOut)) {
        const st = await stat(destOut);
        return { ok: true, out, bytes: st.size, skipped: true };
      }
      const elevenScript = findLocalScript('eleven.mjs', cwd);
      if (!elevenScript) throw new Error('eleven.mjs not found in workspace');
      const { eleven } = await import(pathToFileURL(elevenScript).href);
      let res, lastErr;
      const maxAttempts = Math.max(1, Math.min(5, (Number(retries) || 0) + 1));
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          res = await eleven(endpoint, body);
          break;
        } catch (err) {
          lastErr = err;
          // Retry only transient rate-limit / unavailable responses (never arbitrary 500s on paid POSTs)
          if (!/\b(429|503)\b/.test(String(err?.message)) || attempt === maxAttempts - 1) throw err;
          await new Promise(r => setTimeout(r, 1500 * Math.pow(2, attempt)));
        }
      }
      if (!res) throw lastErr;
      if (endpoint === '/v2/voices') return res.json();
      const buf = Buffer.from(await res.arrayBuffer());
      if (destOut) {
        await mkdir(dirname(destOut), { recursive: true });
        const tmpOut = `${destOut}.${process.pid}.${Date.now()}.tmp`;
        await writeFile(tmpOut, buf);
        await rename(tmpOut, destOut);
        return { ok: true, out, bytes: buf.byteLength, contentType: res.headers.get('content-type') || 'audio/mpeg' };
      }
      return { ok: true, bytes: buf.byteLength, contentType: res.headers.get('content-type') || 'audio/mpeg', hint: 'Pass { out: "public/audio/clip.mp3" } to save audio.' };
    },

    async init(template = 'blank', { mechanic, look, scale, dir = '.', force = false } = {}) {
      return initStarter({ template, mechanic, look, scale, dir: resolvePath(dir, 'init dir'), force });
    },

    async build({ script = null, cwd: buildCwd = cwd } = {}) {
      const safeBuildCwd = resolvePath(buildCwd, 'build cwd');
      const buildScript = script ? resolvePath(script, 'build script') : findLocalScript('build.mjs', safeBuildCwd);
      if (!buildScript) throw new Error('build.mjs not found in workspace');
      const t0 = performance.now();
      try {
        const { stdout, stderr } = await execFileAsync(process.execPath, [buildScript], { cwd: safeBuildCwd, timeout: 30000, signal: getSignal() });
        return { ok: true, stdout: (stdout || stderr || '').trim(), ms: +(performance.now() - t0).toFixed(1) };
      } catch (err) {
        return {
          ok: false,
          exitCode: typeof err.code === 'number' ? err.code : 1,
          stdout: String(err.stdout || '').trim(),
          stderrTail: String(err.stderr || err.message || '').slice(-800),
          ms: +(performance.now() - t0).toFixed(1)
        };
      }
    },

    async size(dir = 'public') {
      return computeDirSize(resolvePath(dir, 'size dir'));
    },

    async capture({
      plan, scrub, looks, out, dir, sheet = false, compact = true,
      profile = false, audioReview = false, lightStudy = false, falseColor = false,
      minFps, annotate = false, grid = false, noAutoStart = false, width, height
    } = {}) {
      const capScript = findLocalScript('capture.mjs', cwd);
      if (!capScript) throw new Error('capture.mjs not found in workspace');
      const cliArgs = [capScript];
      if (plan) cliArgs.push('--plan', resolvePath(plan, 'capture plan'));
      if (scrub) cliArgs.push('--scrub', Array.isArray(scrub) ? scrub.join(',') : String(scrub));
      if (looks) cliArgs.push('--looks', Array.isArray(looks) ? looks.join(',') : String(looks));
      if (out) cliArgs.push('--out', resolvePath(out, 'capture out'));
      if (dir) cliArgs.push('--dir', resolvePath(dir, 'capture dir'));
      if (sheet) cliArgs.push('--sheet');
      if (compact) cliArgs.push('--compact');
      if (profile) cliArgs.push('--profile');
      if (audioReview) cliArgs.push('--audio-review');
      if (lightStudy) cliArgs.push('--light-study');
      if (falseColor) cliArgs.push('--false-color');
      if (minFps !== undefined) cliArgs.push('--min-fps', String(minFps));
      if (annotate) cliArgs.push('--annotate');
      if (grid) cliArgs.push('--grid');
      if (noAutoStart) cliArgs.push('--no-auto-start');
      if (width) cliArgs.push('--width', String(width));
      if (height) cliArgs.push('--height', String(height));
      const t0 = performance.now();
      try {
        const { stdout, stderr } = await execFileAsync(process.execPath, cliArgs, { cwd, timeout: 150000, maxBuffer: 8 * 1024 * 1024, signal: getSignal() });
        const text = (stdout || '').trim();
        try { return { ok: true, ...JSON.parse(text), ms: +(performance.now() - t0).toFixed(1) }; }
        catch { return { ok: true, output: text, ...(stderr?.trim() ? { stderr: stderr.trim() } : {}), ms: +(performance.now() - t0).toFixed(1) }; }
      } catch (err) {
        const text = String(err.stdout || '').trim();
        let report = null;
        try { report = JSON.parse(text); } catch {}
        return {
          ok: false,
          exitCode: typeof err.code === 'number' ? err.code : 1,
          ...(report ? { report } : { output: text.slice(-800) }),
          stderrTail: String(err.stderr || err.message || '').slice(-800),
          ms: +(performance.now() - t0).toFixed(1)
        };
      }
    },

    async audioPrep(dir = 'public/audio', {
      normalize = false, trimSilence = false, seamlessLoop = false, inPlace = false,
      writeDir, duck, targetLufs, out, script, mix
    } = {}) {
      const prepScript = findLocalScript('audio-prep.mjs', cwd);
      if (!prepScript) throw new Error('audio-prep.mjs not found in workspace');
      const cliArgs = [prepScript, resolvePath(dir, 'audioPrep dir')];
      if (normalize) cliArgs.push('--normalize');
      if (trimSilence) cliArgs.push('--trim-silence');
      if (seamlessLoop) cliArgs.push('--seamless-loop');
      if (inPlace) cliArgs.push('--in-place');
      if (writeDir) cliArgs.push('--write-dir', resolvePath(writeDir, 'audioPrep writeDir'));
      if (duck !== undefined) cliArgs.push('--duck', String(duck));
      if (targetLufs !== undefined) cliArgs.push('--target-lufs', String(targetLufs));
      if (out) cliArgs.push('--out', resolvePath(out, 'audioPrep out'));
      if (script) cliArgs.push('--script', resolvePath(script, 'audioPrep script'));
      if (mix) cliArgs.push('--mix', resolvePath(mix, 'audioPrep mix'));
      const t0 = performance.now();
      try {
        const { stdout } = await execFileAsync(process.execPath, cliArgs, { cwd, timeout: 60000, maxBuffer: 4 * 1024 * 1024, signal: getSignal() });
        const text = stdout.trim();
        try { return { ok: true, ...JSON.parse(text), ms: +(performance.now() - t0).toFixed(1) }; }
        catch { return { ok: true, output: text, ms: +(performance.now() - t0).toFixed(1) }; }
      } catch (err) {
        const text = String(err.stdout || '').trim();
        let report = null;
        try { report = JSON.parse(text); } catch {}
        return { ok: false, exitCode: typeof err.code === 'number' ? err.code : 1, ...(report ? { report } : { output: text.slice(-800) }), stderrTail: String(err.stderr || err.message || '').slice(-800), ms: +(performance.now() - t0).toFixed(1) };
      }
    },

    async bake({ mode = 'probes', input = null, out = null, options = {} } = {}) {
      if (mode === 'charts') {
        const { planCharts } = await import('./chart-plan.js');
        if (!input) throw new TypeError('salt.bake({ mode: "charts" }) requires a Three.js Mesh or BufferGeometry `input`');
        const plan = planCharts(input, options);
        return { ok: true, mode: 'charts', width: plan.width, height: plan.height, density: plan.density, charts: plan.charts.length, utilization: plan.utilization };
      }
      const { bakeField } = await import('./field-bake.js');
      if (!input) throw new TypeError('salt.bake({ mode: "probes" }) requires a bakeSource text, file path, or Three.js Object3D `input`');
      const source = typeof input === 'string' && !input.includes('\n') && existsSync(resolvePath(input, 'bake input'))
        ? await readFile(resolvePath(input, 'bake input'), 'utf8')
        : input;
      const bytes = bakeField(source, options);
      if (out) {
        const dest = resolvePath(out, 'bake out');
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, bytes);
        return { ok: true, mode: 'probes', out, bytes: bytes.byteLength };
      }
      return { ok: true, mode: 'probes', bytes: bytes.byteLength };
    },

    async browser(action, argOrOpts = null) {
      const execScript = findLocalScript('exec.mjs', cwd);
      if (!execScript) throw new Error('exec.mjs not found in workspace');
      const cliArgs = [execScript, String(action)];
      if (typeof argOrOpts === 'string' || typeof argOrOpts === 'number') {
        cliArgs.push(action === 'shot' ? resolvePath(argOrOpts, 'browser shot') : String(argOrOpts));
      } else if (argOrOpts && typeof argOrOpts === 'object') {
        if (argOrOpts.code) cliArgs.push(String(argOrOpts.code));
        if (argOrOpts.selector) cliArgs.push(String(argOrOpts.selector));
        if (argOrOpts.key) { cliArgs.push(String(argOrOpts.key)); if (argOrOpts.holdMs) cliArgs.push(String(argOrOpts.holdMs)); }
        if (argOrOpts.out) cliArgs.push(resolvePath(argOrOpts.out, 'browser out'));
        if (argOrOpts.value !== undefined) cliArgs.push(String(argOrOpts.value));
        if (argOrOpts.dir) cliArgs.push('--dir', resolvePath(argOrOpts.dir, 'browser dir'));
        if (argOrOpts.shot) cliArgs.push('--shot', resolvePath(argOrOpts.shot, 'browser shot'));
        if (argOrOpts.width) cliArgs.push('--width', String(argOrOpts.width));
        if (argOrOpts.height) cliArgs.push('--height', String(argOrOpts.height));
        if (argOrOpts.idle) cliArgs.push('--idle', String(argOrOpts.idle));
        if (argOrOpts.ready) cliArgs.push('--ready');
        if (argOrOpts.frames !== undefined) cliArgs.push('--frames', String(argOrOpts.frames));
        if (argOrOpts.until) cliArgs.push('--until', String(argOrOpts.until));
        if (argOrOpts.settled) cliArgs.push('--settled');
        if (argOrOpts.timeout !== undefined) cliArgs.push('--timeout', String(argOrOpts.timeout));
        if (argOrOpts.camera) cliArgs.push('--camera', Array.isArray(argOrOpts.camera) ? argOrOpts.camera.join(',') : String(argOrOpts.camera));
        if (argOrOpts.look) cliArgs.push('--look', Array.isArray(argOrOpts.look) ? argOrOpts.look.join(',') : String(argOrOpts.look));
        if (argOrOpts.freeze) cliArgs.push('--freeze');
      }
      const { stdout } = await execFileAsync(process.execPath, cliArgs, { cwd, timeout: 45000, signal: getSignal() });
      const text = stdout.trim();
      try { return JSON.parse(text); } catch { return { ok: true, output: text }; }
    },

    async camera(action = 'guide', args = {}) {
      const a = { action, ...args };
      if (action === 'frame' && !a.subject && !a.model && (a.center || a.size || a.bounds)) {
        a.subject = {};
        if (a.center) { a.subject.center = a.center; delete a.center; }
        if (a.size) { a.subject.size = a.size; delete a.size; }
        if (a.bounds) { a.subject.bounds = a.bounds; delete a.bounds; }
      }
      return call('salt_camera', a);
    },

    async light(intentOrArgs) {
      const args = typeof intentOrArgs === 'string' ? { intent: intentOrArgs } : { ...intentOrArgs };
      return call('salt_light', args);
    },

    async motion(query, { rig, limit } = {}) {
      const args = { query: String(query) };
      if (rig) args.rig = rig;
      if (limit) args.limit = limit;
      return call('salt_motion', args);
    },

    async diagnose(reportOrPath) {
      const data = typeof reportOrPath === 'string'
        ? JSON.parse((await readFile(resolvePath(reportOrPath, 'diagnose report'), 'utf8')).replace(/^\uFEFF/, ''))
        : reportOrPath;
      return call('salt_diagnose', { report: data });
    }
  };

  Object.assign(salt, createAuditMethods(salt, { cwd, resolvePath }));
  return Object.freeze(salt);
}

function safeJsonValue(value, maxBytes = 65536) {
  const stack = [];
  const decycle = (v, depth = 0) => {
    if (v === null || v === undefined) return v;
    if (typeof v === 'bigint') return Number(v);
    if (typeof v === 'function') return '[Function]';
    if (typeof v !== 'object') return v;
    if (depth > 24) return '[MaxDepth]';
    if (stack.includes(v)) return '[Circular]';
    stack.push(v);
    try {
      if (Array.isArray(v)) return v.map(x => decycle(x, depth + 1));
      const out = {};
      for (const k of Object.keys(v)) out[k] = decycle(v[k], depth + 1);
      return out;
    } finally {
      stack.pop();
    }
  };
  const str = JSON.stringify(decycle(value));
  if (str === undefined) return { value: null, truncated: false, bytes: 4 };
  const bytes = Buffer.byteLength(str, 'utf8');
  if (bytes <= maxBytes) {
    return { value: JSON.parse(str), truncated: false, bytes };
  }
  return {
    value: {
      truncated: true,
      bytes,
      maxBytes,
      preview: str.slice(0, Math.min(2048, maxBytes)),
      hint: 'Filter or summarize inside your JS snippet before returning so output stays compact!'
    },
    truncated: true,
    bytes
  };
}

/**
 * Execute a bounded async JavaScript snippet with `salt` pre-injected (Code Mode).
 * Defense-in-depth VM isolation: zero host objects/functions/Promises/Errors cross into the VM
 * (all calls traverse a closed-over JSON primitive bridge), workspace path containment is enforced,
 * and timeout aborts in-flight child processes via AbortController.
 * Note: Node `vm` is local defense-in-depth for agent scripts, not a multi-tenant OS container.
 */
const SYNC_SALT_METHODS = new Set(['sdk', 'subpaths', 'workflows', 'budgetForecast', 'sceneAssets', 'getSceneAsset']);

export async function runSaltCode(code, {
  salt = null,
  catalogRoot = null,
  library = null,
  cwd = process.cwd(),
  timeoutMs = 15000,
  maxOutputBytes = 65536,
  allowExternalPaths = false
} = {}) {
  const src = String(code ?? '').trim();
  if (!src) throw new TypeError('runSaltCode requires non-empty JS code');
  const timeout = Math.max(250, Math.min(180000, Number(timeoutMs) || 30000));
  const maxBytes = Math.max(1024, Math.min(512 * 1024, Number(maxOutputBytes) || 65536));
  const ac = new AbortController();
  const api = salt ?? await createSaltTools({ catalogRoot, library, cwd, allowExternalPaths, signal: ac.signal });

  const logs = [];
  let logBytes = 0;
  const pushLogStr = line => {
    if (logBytes > 4096) return;
    const s = String(line ?? '').slice(0, 512);
    logBytes += s.length;
    logs.push(s);
  };

  const toWire = v => {
    const packed = safeJsonValue(v, Math.max(maxBytes * 2, 256 * 1024));
    return JSON.stringify(packed.value);
  };

  const hostCallSync = (method, argsJson) => {
    if (ac.signal.aborted) return JSON.stringify({ err: 'Salt code execution aborted (timeout)' });
    try {
      const fn = api[method];
      if (typeof fn !== 'function') return JSON.stringify({ err: `Unknown salt method "${method}"` });
      const args = JSON.parse(argsJson || '[]');
      const res = fn.apply(api, args);
      return JSON.stringify({ ok: true, val: safeJsonValue(res, Math.max(maxBytes * 2, 256 * 1024)).value });
    } catch (e) {
      return JSON.stringify({ err: String(e?.message || e) });
    }
  };

  const hostCallAsync = (method, argsJson, onDone) => {
    if (ac.signal.aborted) {
      try { onDone(JSON.stringify('Salt code execution aborted (timeout)'), ''); } catch {}
      return;
    }
    const fn = api[method];
    if (typeof fn !== 'function') {
      try { onDone(JSON.stringify(`Unknown salt method "${method}"`), ''); } catch {}
      return;
    }
    let args;
    try { args = JSON.parse(argsJson || '[]'); }
    catch (e) { try { onDone(JSON.stringify(String(e?.message || e)), ''); } catch {} return; }
    Promise.resolve()
      .then(() => fn.apply(api, args))
      .then(
        res => { if (!ac.signal.aborted) try { onDone('', toWire(res)); } catch {} },
        err => { if (!ac.signal.aborted) try { onDone(JSON.stringify(String(err?.message || err)), ''); } catch {} }
      );
  };

  // Fresh null-prototype context with zero host objects; codeGeneration.strings=false blocks VM Function/eval escapes.
  const ctx = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
  const methodList = Object.keys(api).filter(k => typeof api[k] === 'function');
  const syncList = methodList.filter(k => SYNC_SALT_METHODS.has(k));
  const asyncList = methodList.filter(k => !SYNC_SALT_METHODS.has(k));

  // Bootstrap VM-realm `salt` & `console` wrappers that keep host bridges privately closed over.
  const bootstrap = new vm.Script(`(function(syncBridge, asyncBridge, logBridge, syncNames, asyncNames) {
    'use strict';
    const _parse = JSON.parse;
    const _stringify = JSON.stringify;
    const _Promise = Promise;
    const _Error = Error;
    const _slice = Array.prototype.slice;
    const saltObj = Object.create(null);
    for (let i = 0; i < syncNames.length; i++) {
      const name = syncNames[i];
      saltObj[name] = function() {
        const raw = syncBridge(name, _stringify(_slice.call(arguments)));
        const parsed = _parse(raw);
        if (parsed && parsed.err) throw new _Error(parsed.err);
        return parsed ? parsed.val : undefined;
      };
    }
    for (let i = 0; i < asyncNames.length; i++) {
      const name = asyncNames[i];
      saltObj[name] = function() {
        const payload = _stringify(_slice.call(arguments));
        return new _Promise(function(resolve, reject) {
          asyncBridge(name, payload, function(errJson, valJson) {
            if (errJson) reject(new _Error(_parse(errJson)));
            else resolve(valJson ? _parse(valJson) : undefined);
          });
        });
      };
    }
    const logFn = function() {
      const parts = _slice.call(arguments);
      let out = '';
      for (let i = 0; i < parts.length; i++) {
        if (i) out += ' ';
        const p = parts[i];
        out += typeof p === 'string' ? p : (function(){ try { return _stringify(p); } catch { return String(p); } })();
      }
      logBridge(out);
    };
    const consoleObj = Object.freeze({ log: logFn, info: logFn, warn: logFn, error: logFn });
    Object.defineProperty(globalThis, 'salt', { value: Object.freeze(saltObj), enumerable: true, configurable: false, writable: false });
    Object.defineProperty(globalThis, 'console', { value: consoleObj, enumerable: true, configurable: false, writable: false });
  })`, { filename: 'salt-code-bootstrap.mjs' });
  const initFn = bootstrap.runInContext(ctx, { timeout: 1000 });
  initFn(hostCallSync, hostCallAsync, pushLogStr, syncList, asyncList);

  // Try expression form first (handles `salt.sdk();` cleanly); fall back to statement block on syntax error.
  const exprBody = src.replace(/;+\s*$/, '');
  let script;
  if (!/\breturn\b/.test(src)) {
    try {
      script = new vm.Script(`(async () => {\nreturn (\n${exprBody}\n);\n})()`, { filename: 'salt-code-mode.mjs' });
    } catch {}
  }
  if (!script) {
    script = new vm.Script(`(async () => {\n${src}\n})()`, { filename: 'salt-code-mode.mjs' });
  }
  const t0 = performance.now();

  let timer = null;
  try {
    const promise = script.runInContext(ctx, { timeout });
    const rawResult = await Promise.race([
      Promise.resolve(promise),
      new Promise((_, rej) => {
        timer = setTimeout(() => {
          ac.abort();
          rej(new Error(`Salt code execution timed out after ${timeout} ms`));
        }, timeout);
      })
    ]);
    const packed = safeJsonValue(rawResult, maxBytes);
    return {
      ok: true,
      result: packed.value,
      ...(packed.truncated ? { truncated: true } : {}),
      ...(logs.length ? { logs } : {}),
      ms: +(performance.now() - t0).toFixed(1)
    };
  } finally {
    if (timer) clearTimeout(timer);
    ac.abort();
  }
}

/**
 * Create the 2 ultra-compact MCP Code-Mode tool definitions (`salt_sdk` and `salt_code`).
 * Default MCP mode since Salt 1.5 (`salt mcp`), cutting permanent schema context by >90%!
 */
export function createCodeModeMcpTools({ library = null, catalogRoot = null, cwd = process.cwd() } = {}) {
  return [
    {
      name: 'salt_sdk',
      title: 'Salt 2.0 Code-Mode SDK Reference',
      description: 'Return the compact TypeScript signature of the pre-injected `salt` API (all 50 methods, 10 workflows, 15 power-subpaths, 115 Rocketbox actors & 12 live rig helpers) used inside `salt_code`. Call once before writing `salt_code` scripts.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async run() {
        return { structuredContent: { sdk: SALT_TOOLS_SDK } };
      }
    },
    {
      name: 'salt_code',
      title: 'Run Salt Code-Mode Snippet',
      description: 'Execute a bounded async JavaScript snippet with the complete 50-method `salt` engine API pre-injected (call `salt_sdk` first for full signatures, 10 workflows, 15 subpaths & live rig helpers). Workspace-path-contained; filter/combine in JS and `return` only a compact summary.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          code: { type: 'string', description: 'Async JavaScript body with `salt` pre-injected. Use `await salt.*(...)` and `return` the compact result.', minLength: 1, maxLength: 32768 },
          timeoutMs: { type: 'integer', description: 'Execution timeout in milliseconds (default 30000, max 90000).', minimum: 250, maximum: 90000 },
          maxOutputBytes: { type: 'integer', description: 'Max serialized JSON response bytes (default 65536).', minimum: 1024, maximum: 524288 }
        },
        required: ['code'],
        additionalProperties: false
      },
      async run(input, ctx) {
        try {
          const out = await runSaltCode(input.code, {
            library,
            catalogRoot,
            cwd,
            allowExternalPaths: false,
            timeoutMs: Math.min(90000, Number(input.timeoutMs) || 30000),
            maxOutputBytes: input.maxOutputBytes
          });
          if (ctx?.signal?.aborted) throw new Error('MCP request aborted');
          return { structuredContent: out };
        } catch (err) {
          return {
            isError: true,
            structuredContent: {
              ok: false,
              error: err?.message || String(err),
              ...(err?.detail ? { detail: err.detail } : {})
            }
          };
        }
      }
    }
  ];
}
