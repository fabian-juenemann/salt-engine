// Selective offline asset exporter for Salt runs.
// Copies only requested PBR materials, KTX2/Meshopt GLBs (plus basis/), and sounds into --out,
// writes minimal v1 catalog.json files, updates CREDITS.txt, and reports GPU/RAM budget estimates.
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { editDistance } from './knowledge.js';
import { SCENE_ASSETS, getSceneAsset } from './scene-assets.js';

const MiB = 1024 * 1024;
const MAP_ORDER = ['color', 'normal', 'arm'];

function splitList(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.flatMap(v => String(v).split(',')).map(s => s.trim()).filter(Boolean);
  return String(val).split(',').map(s => s.trim()).filter(Boolean);
}

function suggestKeys(raw, keys) {
  const q = raw.toLowerCase();
  const scored = [];
  for (const k of keys) {
    const low = k.toLowerCase();
    const tail = low.includes('/') ? low.slice(low.lastIndexOf('/') + 1) : low;
    const d = Math.min(editDistance(q, low), editDistance(q, tail));
    if (d <= 3 || low.includes(q)) scored.push({ k, d: low.includes(q) ? d * 0.5 : d });
  }
  scored.sort((a, b) => a.d - b.d || a.k.length - b.k.length);
  return scored.slice(0, 4).map(s => s.k);
}

function estimateMaterialBytes(entry, maxSize) {
  let bytes = 0;
  for (const k of MAP_ORDER) {
    const m = entry.maps?.[k];
    if (!m) continue;
    const scale = Math.min(1, maxSize / Math.max(m.width, m.height));
    let w = Math.max(1, Math.round(m.width * scale));
    let h = Math.max(1, Math.round(m.height * scale));
    for (;;) {
      bytes += w * h * 4;
      if (w === 1 && h === 1) break;
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
    }
  }
  return bytes;
}

function estimateSoundBytes(entry, hz = 48000) {
  if (!entry.rate || !entry.channels || !entry.duration) return 0;
  return Math.ceil(Math.round(entry.duration * entry.rate) * hz / entry.rate) * entry.channels * 4;
}

async function copyDir(src, dst) {
  await mkdir(dst, { recursive: true });
  for (const item of await readdir(src, { withFileTypes: true })) {
    const s = join(src, item.name);
    const d = join(dst, item.name);
    if (item.isDirectory()) await copyDir(s, d);
    else if (item.isFile()) await copyFile(s, d);
  }
}

export async function packAssets({
  catalogRoot,
  outDir,
  materials = [],
  models = [],
  sounds = [],
  scenes = [],
  maxSize = 1024
}) {
  if (!catalogRoot) throw Error('Missing catalog directory. Pass --catalog DIR.');
  if (!outDir) throw Error('Missing output directory. Pass --out DIR (for example --out public).');
  const maxEdge = Number(maxSize);
  if (!Number.isInteger(maxEdge) || maxEdge < 64 || maxEdge > 4096) {
    throw Error('Invalid --max-size (expected an integer between 64 and 4096, e.g. 512 or 1024).');
  }

  const matIds = splitList(materials).map(id => id.replace(/^material\//, ''));
  const modelKeys = splitList(models);
  const soundIds = splitList(sounds).map(id => id.replace(/^sound\//, ''));
  const sceneIds = splitList(scenes).map(id => id.replace(/^scene\//, ''));
  if (!matIds.length && !modelKeys.length && !soundIds.length && !sceneIds.length) {
    throw Error('Specify at least one of --materials, --models, --sounds or --scenes.');
  }

  const readCat = async dir => {
    const p = join(catalogRoot, dir, 'catalog.json');
    return JSON.parse(await readFile(p, 'utf8'));
  };

  const out = resolve(outDir);
  await mkdir(out, { recursive: true });

  const credits = [];
  const copied = { materials: [], models: [], sounds: [], soundFiles: [], scenes: [], sceneFiles: [], basis: false };
  let matGpuBytes = 0, modelGpuBytes = 0, soundPcmBytes = 0, diskBytes = 0;

  // Optional sharp loader for downscaling maps when --max-size < native dimensions.
  let sharp = null;
  async function loadSharp() {
    if (sharp !== null) return sharp;
    try { sharp = (await import('sharp')).default; } catch { sharp = false; }
    return sharp;
  }

  // 1. Pack PBR Materials
  if (matIds.length) {
    const cat = await readCat('materials');
    const byId = new Map(cat.entries.map(e => [e.id, e]));
    const selected = [];
    for (const id of new Set(matIds)) {
      const entry = byId.get(id);
      if (!entry) {
        const hints = suggestKeys(id, [...byId.keys()]);
        const err = Error('Unknown material "' + id + '"' + (hints.length ? '. Did you mean: ' + hints.join(', ') : ''));
        err.didYouMean = hints;
        throw err;
      }
      selected.push(entry);
    }
    const dstDir = join(out, 'materials');
    await mkdir(dstDir, { recursive: true });
    const outEntries = [];
    for (const entry of selected) {
      const cloned = structuredClone(entry);
      delete cloned.preview;
      for (const k of MAP_ORDER) {
        const m = cloned.maps[k];
        const srcFile = join(catalogRoot, 'materials', m.file);
        const dstFile = join(dstDir, m.file);
        const needResize = maxEdge < Math.max(m.width, m.height);
        const sh = needResize ? await loadSharp() : false;
        if (needResize && sh) {
          const scale = maxEdge / Math.max(m.width, m.height);
          const w = Math.max(1, Math.round(m.width * scale));
          const h = Math.max(1, Math.round(m.height * scale));
          await sh(srcFile).resize(w, h).jpeg({ quality: 90 }).toFile(dstFile);
          m.width = w;
          m.height = h;
          m.bytes = (await stat(dstFile)).size;
          delete m.sha256;
        } else {
          await copyFile(srcFile, dstFile);
          diskBytes += (await stat(dstFile)).size;
        }
        if (needResize && sh) diskBytes += m.bytes;
      }
      matGpuBytes += estimateMaterialBytes(cloned, maxEdge);
      outEntries.push(cloned);
      copied.materials.push(cloned.id);
      const author = Array.isArray(cloned.authors) ? cloned.authors.join(', ') : (cloned.author || cloned.provider || 'Unknown');
      credits.push(`[Material] ${cloned.id} - ${author} (${cloned.license || 'CC0-1.0'})${cloned.source ? ' - ' + cloned.source : ''}`);
    }
    const minCat = { version: 1, ...(cat.license ? { license: cat.license } : {}), entries: outEntries };
    await writeFile(join(dstDir, 'catalog.json'), JSON.stringify(minCat, null, 2) + '\n');
  }

  // 2. Pack GLB Models + basis/ transcoder
  if (modelKeys.length) {
    const cat = await readCat('assets');
    const byKey = new Map(cat.entries.map(e => [e.key, e]));
    const selected = [];
    for (const key of new Set(modelKeys)) {
      const entry = byKey.get(key);
      if (!entry) {
        const hints = suggestKeys(key, [...byKey.keys()]);
        const err = Error('Unknown model "' + key + '"' + (hints.length ? '. Did you mean: ' + hints.join(', ') : ''));
        err.didYouMean = hints;
        throw err;
      }
      selected.push(entry);
    }
    const dstDir = join(out, 'assets');
    await mkdir(dstDir, { recursive: true });
    let needsBasis = false;
    for (const entry of selected) {
      const srcFile = join(catalogRoot, 'assets', entry.file);
      const dstFile = join(dstDir, entry.file);
      await mkdir(dirname(dstFile), { recursive: true });
      await copyFile(srcFile, dstFile);
      diskBytes += (await stat(dstFile)).size;
      if (entry.ktx) needsBasis = true;
      modelGpuBytes += entry.memory || 0;
      copied.models.push(entry.key);
      credits.push(`[Model] ${entry.key} - ${entry.author || 'Unknown'} (${entry.license || 'CC0-1.0'})${entry.source ? ' - ' + entry.source : ''}`);
    }
    if (needsBasis) {
      const basisSrc = join(catalogRoot, 'assets', 'basis');
      const basisDst = join(dstDir, 'basis');
      await copyDir(basisSrc, basisDst);
      copied.basis = true;
    }
    const minCat = { version: 1, entries: selected };
    await writeFile(join(dstDir, 'catalog.json'), JSON.stringify(minCat, null, 2) + '\n');
  }

  // 3. Pack Sounds
  if (soundIds.length) {
    const cat = await readCat('sounds');
    const byId = new Map(cat.entries.map(e => [e.id, e]));
    const selected = [];
    for (const id of new Set(soundIds)) {
      const entry = byId.get(id);
      if (!entry) {
        const hints = suggestKeys(id, [...byId.keys()]);
        const err = Error('Unknown sound "' + id + '"' + (hints.length ? '. Did you mean: ' + hints.join(', ') : ''));
        err.didYouMean = hints;
        throw err;
      }
      selected.push(entry);
    }
    const dstDir = join(out, 'sounds');
    await mkdir(dstDir, { recursive: true });
    for (const entry of selected) {
      const srcFile = join(catalogRoot, 'sounds', entry.file);
      const dstFile = join(dstDir, entry.file);
      await copyFile(srcFile, dstFile);
      diskBytes += (await stat(dstFile)).size;
      soundPcmBytes += estimateSoundBytes(entry);
      copied.sounds.push(entry.id);
      copied.soundFiles.push({ id: entry.id, file: './sounds/' + entry.file });
      credits.push(`[Sound] ${entry.id} - ${entry.author || 'Unknown'} (${entry.license || 'CC0-1.0'})${entry.source ? ' - ' + entry.source : ''}`);
    }
    const minCat = { version: 1, entries: selected };
    await writeFile(join(dstDir, 'catalog.json'), JSON.stringify(minCat, null, 2) + '\n');
  }

  // 3b. Pack Scene Assets (from salt-media/scenes/ or optional salt-actors/ with per-asset attribution)
  if (sceneIds.length) {
    const allIds = SCENE_ASSETS.map(a => a.id);
    const dstRoot = join(out, 'scenes');
    await mkdir(dstRoot, { recursive: true });
    let sceneNeedsBasis = false;
    for (const id of new Set(sceneIds)) {
      const entry = getSceneAsset(id);
      if (!entry) {
        const hints = suggestKeys(id, allIds);
        const err = Error('Unknown scene asset "' + id + '"' + (hints.length ? '. Did you mean: ' + hints.join(', ') : ''));
        err.didYouMean = hints;
        throw err;
      }
      const srcFile = entry.source === 'salt-actors'
        ? join(dirname(catalogRoot), 'salt-actors', entry.path)
        : join(catalogRoot, 'scenes', entry.path);
      const dstFile = join(dstRoot, entry.source === 'salt-actors' ? join('actors', entry.path) : entry.path);
      await mkdir(dirname(dstFile), { recursive: true });
      await copyFile(srcFile, dstFile);
      diskBytes += (await stat(dstFile)).size;
      if (entry.ktx) sceneNeedsBasis = true;
      const relOut = entry.source === 'salt-actors' ? './scenes/actors/' + entry.path : './scenes/' + entry.path;
      copied.scenes.push(entry.id);
      copied.sceneFiles.push({ id: entry.id, file: relOut, format: entry.format, license: entry.license });
      credits.push(`[Scene] ${entry.id} (${entry.path}) - ${entry.license} - ${entry.credit}`);
    }
    if (sceneNeedsBasis && !copied.basis) {
      const basisSrc = join(catalogRoot, 'assets', 'basis');
      const basisDst = join(out, 'assets', 'basis');
      await copyDir(basisSrc, basisDst);
      copied.basis = true;
    }
  }

  // 4. Write or merge CREDITS.txt
  const creditsPath = join(out, 'CREDITS.txt');
  let existingLines = [];
  try {
    existingLines = (await readFile(creditsPath, 'utf8')).split(/\r?\n/).filter(Boolean);
  } catch { /* fresh file */ }
  const merged = [];
  const seen = new Set();
  for (const line of [...existingLines, ...credits]) {
    if (!seen.has(line)) { seen.add(line); merged.push(line); }
  }
  await writeFile(creditsPath, merged.join('\n') + '\n');

  // 5. Compute safe recommended budgets (with 25% headroom, rounded up to nearest 8 MiB)
  const roundMiB = b => b > 0 ? Math.max(16, Math.ceil((b * 1.25) / (8 * MiB)) * 8) : 0;
  const matRecMiB = roundMiB(matGpuBytes);
  const modelRecMiB = roundMiB(modelGpuBytes);
  const audioRecMiB = roundMiB(soundPcmBytes);

  const snippets = [];
  if (copied.materials.length) {
    snippets.push(`const materials = stage.own(await MaterialLibrary.open('./materials/catalog.json', { bytes: ${matRecMiB} * 1048576 }))`);
    snippets.push(`const mat = stage.own(await materials.createMaterial('${copied.materials[0]}', ${maxEdge}, { repeat: [12, 12] })) // auto-wires color, normal, ARM & RepeatWrapping`);
  }
  if (copied.models.length) {
    snippets.push(`const models = stage.own(await ModelCatalog.open('./assets/catalog.json', { renderer: stage.renderer, bytes: ${modelRecMiB} * 1048576 }))`);
    snippets.push(`const actor = stage.own((await models.acquire('${copied.models[0]}').ready).instantiate({ castShadow: true, receiveShadow: true })); stage.scene.add(actor.root)`);
  }
  if (copied.soundFiles.length) {
    for (const s of copied.soundFiles) {
      snippets.push(`await audio.load('${s.id}', '${s.file}')`);
    }
  }
  if (copied.sceneFiles.length) {
    for (const sc of copied.sceneFiles) {
      if (sc.format === 'glb') {
        snippets.push(`const actor = stage.own(await loadActor('${sc.file}', { renderer: stage.renderer, transcoderPath: './assets/basis/' })); stage.scene.add(actor.root)`);
      } else {
        snippets.push(`// Scene asset '${sc.id}' copied to '${sc.file}' (${sc.license})`);
      }
    }
  }

  return {
    ok: true,
    out: outDir,
    maxSize: maxEdge,
    packed: copied,
    diskBytes,
    creditsFile: 'CREDITS.txt',
    estimatedMemory: {
      materialsBytes: matGpuBytes,
      materialsMiB: +(matGpuBytes / MiB).toFixed(1),
      modelsBytes: modelGpuBytes,
      modelsMiB: +(modelGpuBytes / MiB).toFixed(1),
      soundsPcmBytes: soundPcmBytes,
      soundsPcmMiB: +(soundPcmBytes / MiB).toFixed(1)
    },
    recommendedBudgets: {
      ...(matRecMiB ? { materialLibraryMiB: matRecMiB, materialLibraryBytes: matRecMiB * MiB } : {}),
      ...(modelRecMiB ? { modelCatalogMiB: modelRecMiB, modelCatalogBytes: modelRecMiB * MiB } : {}),
      ...(audioRecMiB ? { mixerMiB: audioRecMiB, mixerBytes: audioRecMiB * MiB } : {})
    },
    usage: snippets
  };
}
