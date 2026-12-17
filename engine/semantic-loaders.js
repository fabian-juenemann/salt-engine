// Salt 2.0 Zero-Hallucination Semantic Asset Loaders (Track B).
// Provides loadEnv, loadPBR, loadProp, loadSemanticActor, loadAnimal, and didYouMean.
// Every unknown asset id throws RangeError with top-3 didYouMean suggestions.

import { MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, NoColorSpace, TextureLoader, Vector2 } from 'three';
import { EnvLight } from './env-light.js';
import { loadActor } from './actor-rig.js';
import { attachActorClasses } from './actor-shading.js';
import { loadKtx2MaterialSet, loadModel } from './models.js';
import { SCENE_ASSETS } from './scene-assets.js';

// Verified U-30 catalog audit: 13 genuine dielectric fabric/facade sets with erroneous non-zero metal channel.
export const U30_DIELECTRIC_ZERO_METAL = Object.freeze(new Set([
  'acg_fabric004', 'crepe_satin', 'acg_facade001', 'floral_jacquard',
  'acg_facade023a', 'hessian_230', 'acg_facade021a', 'denim_fabric_03',
  'poly_wool_herringbone', 'ribbed_corduroy', 'quatrefoil_jacquard_fabric',
  'gingham_check', 'wool_boucle'
]));

const PARALLAX_ID_RE = /(?:cobble|brick|stone|rock|bark|gravel|paving|slate|shingle|roof_tile|plank|cliff)/i;

/** Return true when a PBR catalog id represents a relief material suited for ARH-POM (< 14 m). */
export function isParallaxCandidate(id) {
  return PARALLAX_ID_RE.test(String(id ?? ''));
}

export const PHOTOREAL_ENVIRONMENTS = Object.freeze({
  day: Object.freeze({
    scenario: 'day', id: 'photoreal-day', file: 'photoreal-day.hdr',
    name: 'Kloofendal 48d Partly Cloudy (Pure Sky)', license: 'CC0-1.0',
    credit: 'Kloofendal 48d Partly Cloudy (Pure Sky) by Greg Zaal, Jarod Guest (Poly Haven, CC0-1.0).'
  }),
  golden: Object.freeze({
    scenario: 'golden', id: 'photoreal-golden', file: 'photoreal-golden.hdr',
    name: 'Venice Sunset', license: 'CC0-1.0',
    credit: 'Venice Sunset by Greg Zaal (Poly Haven, CC0-1.0).'
  }),
  overcast: Object.freeze({
    scenario: 'overcast', id: 'photoreal-overcast', file: 'photoreal-overcast.hdr',
    name: 'Overcast Soil (Pure Sky)', license: 'CC0-1.0',
    credit: 'Overcast Soil (Pure Sky) by Jarod Guest, Sergej Majboroda (Poly Haven, CC0-1.0).'
  }),
  rain: Object.freeze({
    scenario: 'rain', id: 'photoreal-rain', file: 'photoreal-rain.hdr',
    name: 'Kloofendal Overcast (Pure Sky)', license: 'CC0-1.0',
    credit: 'Kloofendal Overcast (Pure Sky) by Greg Zaal (Poly Haven, CC0-1.0).'
  }),
  interior: Object.freeze({
    scenario: 'interior', id: 'photoreal-interior', file: 'photoreal-interior.hdr',
    name: 'Lebombo', license: 'CC0-1.0',
    credit: 'Lebombo by Greg Zaal (Poly Haven, CC0-1.0).'
  }),
  night: Object.freeze({
    scenario: 'night', id: 'photoreal-night', file: 'photoreal-night.hdr',
    name: 'Dikhololo Night', license: 'CC0-1.0',
    credit: 'Dikhololo Night by Greg Zaal (Poly Haven, CC0-1.0).'
  }),
  studio: Object.freeze({
    scenario: 'studio', id: 'photoreal-studio', file: 'photoreal-studio.hdr',
    name: 'Studio Small 09', license: 'CC0-1.0',
    credit: 'Studio Small 09 by Sergej Majboroda (Poly Haven, CC0-1.0).'
  })
});

export const ANIMAL_ASSETS = Object.freeze({
  'bat': 'bat.glb',
  'barnowl': 'gobkit-barnowl.glb',
  'gobkit-barnowl': 'gobkit-barnowl.glb',
  'corgi': 'gobkit-corgi.glb',
  'gobkit-corgi': 'gobkit-corgi.glb',
  'eagle': 'gobkit-eagle.glb',
  'gobkit-eagle': 'gobkit-eagle.glb',
  'hooded-crow': 'hooded-crow.glb',
  'crow': 'hooded-crow.glb',
  'mountain-hare': 'mountain-hare.glb',
  'hare': 'mountain-hare.glb',
  'red-fox': 'red-fox.glb',
  'fox': 'red-fox.glb',
  'roe-deer': 'roe-deer.glb',
  'deer': 'roe-deer.glb',
  'sea-turtle': 'sea-turtle.glb',
  'turtle': 'sea-turtle.glb'
});

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      curr[j] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
    }
    const tmp = prev; prev = curr; curr = tmp;
  }
  return prev[n];
}

function normId(s) {
  return String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Suggest up to `limit` closest valid ids for a mistyped or hallucinated query. */
export function didYouMean(query, candidates, limit = 3) {
  const qRaw = String(query ?? '').trim().toLowerCase();
  const qNorm = normId(qRaw);
  const qTokens = new Set(qNorm.split(' ').filter(Boolean));
  const list = [...new Set(candidates)];
  if (!list.length) return [];
  const scored = list.map(cand => {
    const cRaw = String(cand).toLowerCase();
    const cNorm = normId(cRaw);
    const cTokens = cNorm.split(' ').filter(Boolean);
    let overlap = 0;
    for (const t of cTokens) if (qTokens.has(t)) overlap++;
    const prefix = cRaw.startsWith(qRaw) || qRaw.startsWith(cRaw) ? 1 : 0;
    const contains = qRaw.length >= 2 && (cRaw.includes(qRaw) || qRaw.includes(cRaw)) ? 1 : 0;
    const dist = levenshtein(qRaw, cRaw) / Math.max(1, Math.max(qRaw.length, cRaw.length));
    const tokScore = qTokens.size ? overlap / Math.max(qTokens.size, cTokens.length) : 0;
    const score = dist - tokScore * 0.45 - prefix * 0.35 - contains * 0.2;
    return { cand, score };
  });
  scored.sort((a, b) => a.score - b.score || a.cand.localeCompare(b.cand));
  return scored.slice(0, Math.max(1, limit)).map(s => s.cand);
}

function unknownIdError(kind, id, candidates) {
  const tips = didYouMean(id, candidates, 3);
  const hint = tips.length ? ` Did you mean: ${tips.join(', ')}?` : '';
  return new RangeError(`Unknown ${kind} "${id}".${hint}`);
}

const _jsonCache = new Map();
async function fetchJsonCached(url, signal) {
  if (_jsonCache.has(url)) return _jsonCache.get(url);
  const p = fetch(url, { signal }).then(async r => {
    if (!r.ok) throw new Error(`HTTP ${r.status} loading ${url}`);
    return r.json();
  }).catch(err => { _jsonCache.delete(url); throw err; });
  _jsonCache.set(url, p);
  return p;
}

export function clearLoaderManifestCache() {
  _jsonCache.clear();
}

/** Resolve one of the 7 offline CC0 HDRI environments by scenario or id. */
export function resolveEnvEntry(nameOrScenario) {
  const key = String(nameOrScenario ?? '').trim().toLowerCase()
    .replace(/^hdri-/, '')
    .replace(/^photoreal-/, '')
    .replace(/\.hdr$/, '');
  if (Object.hasOwn(PHOTOREAL_ENVIRONMENTS, key)) return PHOTOREAL_ENVIRONMENTS[key];
  throw unknownIdError('environment', nameOrScenario, Object.keys(PHOTOREAL_ENVIRONMENTS));
}

/**
 * Load an offline CC0 2K HDRI environment via EnvLight (Web Worker RGBE decode by default -> 0 ms main-thread decode).
 * Accepts scenario names ('day', 'golden', 'overcast', 'rain', 'interior', 'night', 'studio') or 'photoreal-*' ids.
 */
export async function loadEnv(nameOrScenario, {
  renderer,
  baseUrl = '/salt-media/hdri',
  worker = true,
  envLightClass = EnvLight,
  signal
} = {}) {
  signal?.throwIfAborted();
  const entry = resolveEnvEntry(nameOrScenario);
  if (!renderer) throw new TypeError('loadEnv requires a WebGLRenderer');
  const url = `${String(baseUrl).replace(/\/+$/, '')}/${entry.file}`;
  const envLight = new envLightClass({ renderer });
  try {
    await envLight.load(url, { worker });
    signal?.throwIfAborted();
  } catch (error) {
    // Failed or aborted: the light and its targets never reach the caller, so they go here.
    envLight.dispose?.();
    throw error;
  }
  return {
    scenario: entry.scenario,
    id: entry.id,
    file: entry.file,
    url,
    name: entry.name,
    license: entry.license,
    credit: entry.credit,
    envLight,
    get texture() { return envLight.texture; },
    get sh9() { return envLight.sh9; },
    get horizon() { return envLight.horizon; },
    get sunDirection() { return envLight.sunDirection; },
    get sunColor() { return envLight.sunColor; },
    get sunIntensity() { return envLight.sunIntensity; },
    get sunVisible() { return envLight.sunVisible; },
    dispose() { envLight.dispose(); }
  };
}

function loadTex2D(loader, url, srgb, anisotropy, signal) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal?.addEventListener('abort', onAbort, { once: true });
    loader.load(url, tex => {
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) { tex.dispose(); reject(signal.reason); return; }
      tex.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
      tex.wrapS = tex.wrapT = RepeatWrapping;
      tex.flipY = false;
      tex.anisotropy = anisotropy;
      resolve(tex);
    }, undefined, err => {
      signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
  });
}

/**
 * Load a catalog PBR material by exact id (with didYouMean suggestions on unknown ids).
 * Prefers cooked KTX2 BC7 + native BC5_UNORM (or UASTC twin) when available, applies U-30
 * dielectric metal=0 correction automatically, and tags parallax/decal metadata for M3 hooks.
 */
export async function loadPBR(id, {
  baseUrl = '/salt-media/materials',
  ktx2BaseUrl = '/salt-media/ktx2',
  preferKtx2 = true,
  renderer = null,
  ktx2 = null,
  decoderURL = '/three/examples/jsm/libs/basis/',
  uploadQueue = null,
  repeat = null,
  tiles = null,
  normalScale = 1.0,
  parallax = false,
  parallaxScale = 0.04,
  parallaxMaxDistance = 14,
  decal = false,
  decals = undefined,
  surfaceDetail = true,
  lodBias = 'auto',
  zeroMetal = 'auto',
  anisotropy = 8,
  catalog = null,
  ktx2Manifest = null,
  signal
} = {}) {
  signal?.throwIfAborted();
  const matRoot = String(baseUrl).replace(/\/+$/, '');
  const ktxRoot = String(ktx2BaseUrl).replace(/\/+$/, '');
  const cat = catalog || await fetchJsonCached(`${matRoot}/catalog.json`, signal);
  const entries = Array.isArray(cat?.entries) ? cat.entries : [];
  const entry = entries.find(e => e.id === id);
  if (!entry) throw unknownIdError('PBR material', id, entries.map(e => e.id));

  const isZeroMetal = zeroMetal === 'auto' ? U30_DIELECTRIC_ZERO_METAL.has(id) : !!zeroMetal;
  const parallaxOn = parallax === 'auto' ? isParallaxCandidate(id) : !!parallax;
  let useKtx2 = false;
  let useArh = false;
  if (preferKtx2 && (renderer || ktx2)) {
    try {
      const km = ktx2Manifest || await fetchJsonCached(`${ktxRoot}/cook-manifest.json`, signal);
      const kmEntry = km?.entries?.[id];
      useKtx2 = !!kmEntry;
      useArh = !!(useKtx2 && parallaxOn && kmEntry?.files?.arh?.outFile);
    } catch {
      useKtx2 = false;
      useArh = false;
    }
  }

  let maps, normalEncoding = 'rgb', compressed = false, disposeMaps;
  if (useKtx2) {
    const loaded = await loadKtx2MaterialSet(ktxRoot, id, {
      renderer, ktx2, decoderURL, anisotropy, uploadQueue, useArh, signal
    });
    maps = loaded.maps;
    normalEncoding = loaded.normalEncoding;
    compressed = true;
    disposeMaps = () => loaded.dispose();
  } else {
    const tl = new TextureLoader();
    const maxA = renderer?.capabilities?.getMaxAnisotropy?.() ?? 16;
    const aniso = Math.max(1, Math.min(maxA, Math.round(anisotropy)));
    // allSettled: when one map fails or the load is aborted, the maps that did arrive are disposed.
    const settled = await Promise.allSettled([
      loadTex2D(tl, `${matRoot}/${entry.maps.color.file}`, true, aniso, signal),
      loadTex2D(tl, `${matRoot}/${entry.maps.arm.file}`, false, aniso, signal),
      loadTex2D(tl, `${matRoot}/${entry.maps.normal.file}`, false, aniso, signal)
    ]);
    const loadedMaps = settled.filter(s => s.status === 'fulfilled').map(s => s.value);
    const failed = settled.find(s => s.status === 'rejected');
    if (failed) { for (const t of loadedMaps) t.dispose(); throw failed.reason; }
    const [color, arm, normal] = loadedMaps;
    try {
      signal?.throwIfAborted();
      if (uploadQueue && typeof uploadQueue.upload === 'function') {
        await uploadQueue.upload([color, arm, normal], { signal });
        signal?.throwIfAborted();
      }
    } catch (error) {
      color.dispose(); arm.dispose(); normal.dispose();
      throw error;
    }
    maps = { color, arm, normal };
    disposeMaps = () => { color.dispose(); arm.dispose(); normal.dispose(); };
  }

  const effectiveRepeat = tiles ?? repeat;
  if (Array.isArray(effectiveRepeat) && effectiveRepeat.length >= 2) {
    for (const m of [maps.color, maps.arm, maps.normal]) m.repeat.set(effectiveRepeat[0], effectiveRepeat[1]);
  } else if (typeof effectiveRepeat === 'number' && Number.isFinite(effectiveRepeat)) {
    for (const m of [maps.color, maps.arm, maps.normal]) m.repeat.set(effectiveRepeat, effectiveRepeat);
  }

  const pScale = Number.isFinite(parallaxScale) ? Math.max(0, Math.min(0.12, parallaxScale)) : 0.04;
  const pMaxDist = Number.isFinite(parallaxMaxDistance) ? Math.max(1, Math.min(14, parallaxMaxDistance)) : 14;
  const decalOn = decals !== undefined ? !!decals : !!decal;
  const warnings = [];
  if (preferKtx2 && !compressed) {
    warnings.push(`PBR "${id}" fell back to uncompressed WebP/JPG maps (no cooked KTX2 or renderer/ktx2 loader unavailable)`);
  }

  const dielectricMat = isZeroMetal || useArh;
  const ns = Array.isArray(normalScale) ? new Vector2(normalScale[0], normalScale[1]) : new Vector2(normalScale, normalScale);
  const material = new MeshStandardMaterial({
    name: `pbr:${id}`,
    map: maps.color,
    normalMap: maps.normal,
    normalScale: ns,
    aoMap: maps.arm,
    roughnessMap: maps.arm,
    metalnessMap: dielectricMat ? null : maps.arm,
    roughness: 1.0,
    metalness: dielectricMat ? 0.0 : 1.0
  });
  material.userData = {
    ...(material.userData || {}),
    saltPbrId: id,
    saltArmMap: maps.arm,
    saltKtx2: compressed,
    saltNormalEncoding: normalEncoding,
    saltZeroMetal: isZeroMetal,
    saltHeightInB: useArh,
    // Parallax only on an ARH set: without it .b is metalness, never height.
    saltParallax: Boolean(useArh),
    saltParallaxScale: pScale,
    saltParallaxMaxDistance: pMaxDist,
    saltDecal: decalOn,
    saltDecalReceiver: decalOn,
    saltSurfaceDetail: !!surfaceDetail,
    saltLodBias: lodBias,
    saltMeters: entry.meters || [1, 1]
  };

  let disposed = false;
  return {
    id,
    material,
    maps,
    meters: entry.meters || [1, 1],
    compressed,
    normalEncoding,
    zeroMetal: isZeroMetal,
    parallax: Boolean(useArh),
    decals: decalOn,
    warnings,
    credit: `${entry.title || id} (${entry.provider || 'catalog'}, ${entry.license || 'CC0-1.0'})`,
    dispose() {
      if (disposed) return;
      disposed = true;
      material.dispose();
      disposeMaps();
    }
  };
}

/** Resolve a GLB prop asset from SCENE_ASSETS by id (non-actor, non-hdri). */
export function resolvePropEntry(id) {
  const props = SCENE_ASSETS.filter(a => a.format === 'glb' && a.category !== 'actor');
  const hit = props.find(a => a.id === id);
  if (hit) return hit;
  throw unknownIdError('prop', id, props.map(a => a.id));
}

export async function loadProp(id, {
  baseUrl = '/salt-media/scenes',
  renderer = null,
  ktx2 = 'auto',
  decoderURL = '/three/examples/jsm/libs/basis/',
  uploadQueue = null,
  anisotropy = 8,
  castShadow = true,
  receiveShadow = true,
  scale = 1,
  signal
} = {}) {
  signal?.throwIfAborted();
  const entry = resolvePropEntry(id);
  const url = `${String(baseUrl).replace(/\/+$/, '')}/${entry.path}`;
  const asset = await loadModel(url, {
    renderer, ktx2: renderer ? ktx2 : undefined, decoderURL, uploadQueue, anisotropy, signal
  });
  const actor = asset.instantiate({ castShadow, receiveShadow });
  if (scale !== 1) actor.root.scale.setScalar(scale);
  return {
    id: entry.id,
    root: actor.root,
    actor,
    asset,
    credit: entry.credit,
    license: entry.license,
    dispose() { actor.dispose(); asset.dispose(); }
  };
}

/** Resolve a human actor from SCENE_ASSETS by id (with didYouMean suggestions). */
export function resolveActorEntry(id) {
  const actors = SCENE_ASSETS.filter(a => a.category === 'actor' && a.format === 'glb');
  const hit = actors.find(a => a.id === id);
  if (hit) return hit;
  throw unknownIdError('actor', id, actors.map(a => a.id));
}

/**
 * Semantic Rocketbox/human actor loader: resolves by exact id (didYouMean on typo),
 * prefers cooked KTX2 GLBs (4x less VRAM) when present in salt-actors/ktx2/cook-manifest.json,
 * auto-pairs gender locomotion clips, and defaults alphaHash: true for photoreal hair and skin: false (the
 * photoreal actor shading gives the skin its shadow-aware scattering; pass skin: true for the skin.js light).
 */
export async function loadSemanticActor(id, {
  baseUrl = '/salt-actors',
  scenesBaseUrl = '/salt-media/scenes',
  ktx2BaseUrl = '/salt-actors/ktx2',
  preferKtx2 = true,
  autoClips = true,
  clipsUrl = undefined,
  alphaHash = true,
  footPlant = true,
  skin = false,
  skinClasses = true,
  skinClassesManifest = null,
  renderer = null,
  transcoderPath = '/three/examples/jsm/libs/basis/',
  uploadQueue = null,
  anisotropy = 8,
  ktx2Manifest = null,
  signal,
  ...rest
} = {}) {
  signal?.throwIfAborted();
  const entry = resolveActorEntry(id);
  const actorsRoot = String(baseUrl).replace(/\/+$/, '');
  const ktxRoot = String(ktx2BaseUrl).replace(/\/+$/, '');
  let url = entry.source === 'salt-actors'
    ? `${actorsRoot}/${entry.path}`
    : `${String(scenesBaseUrl).replace(/\/+$/, '')}/${entry.path}`;

  // Prefer cooked KTX2 Rocketbox GLB if available in cook-manifest.json
  let compressed = false;
  if (preferKtx2 && renderer && entry.source === 'salt-actors' && entry.path.startsWith('rocketbox/') && entry.path.endsWith('.mid.glb')) {
    const key = entry.path.slice('rocketbox/'.length, -'.glb'.length);
    try {
      const km = ktx2Manifest || await fetchJsonCached(`${ktxRoot}/cook-manifest.json`, signal);
      if (km?.entries?.[key]) {
        url = `${ktxRoot}/rocketbox/${key}.ktx2.glb`;
        compressed = true;
      }
    } catch {
      // Fall back to standard WebP Rocketbox GLB cleanly
    }
  }

  let resolvedClips = clipsUrl;
  if (resolvedClips === undefined && autoClips && entry.source === 'salt-actors') {
    const isFemale = entry.gender === 'female' || entry.tags?.includes('female') || entry.id.includes('woman') || entry.id.includes('girl');
    resolvedClips = `${actorsRoot}/${isFemale ? 'anims-female.glb' : 'anims-male.glb'}`;
  }

  const rig = await loadActor(url, {
    ...rest,
    clipsUrl: resolvedClips,
    alphaHash,
    footPlant,
    skin,
    renderer,
    transcoderPath,
    uploadQueue,
    anisotropy,
    signal
  });
  rig.root.userData.saltActorId = entry.id;
  rig.root.userData.saltActorKtx2 = compressed;
  let attachedClasses = 0;
  if (skinClasses && entry.source === 'salt-actors' && entry.path.startsWith('rocketbox/')) {
    const actorKey = entry.path.slice('rocketbox/'.length).replace(/\.(?:mid|ktx2)\.glb$/i, '').replace(/\.glb$/i, '');
    try {
      const sm = skinClassesManifest || await fetchJsonCached(`${actorsRoot}/skin-classes.json`, signal);
      const actorEntry = sm?.actors?.[actorKey];
      if (actorEntry) {
        attachedClasses = attachActorClasses(rig.root, actorEntry);
        // R-M1: Restore transparent BLEND visors (e.g. helmet *_opacity with 0 hair vertices in skin-classes.json)
        if (alphaHash && attachedClasses > 0) {
          rig.root.traverse(o => {
            if (!o.isMesh || !o.geometry?.userData?.saltActorClasses || o.geometry.userData.saltActorClasses.hair > 0) return;
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of mats) {
              if (m?.isMeshStandardMaterial && m.alphaHash && /opacity/i.test(m.name || '')) {
                m.alphaHash = false;
                m.transparent = true;
                m.depthWrite = false;
                m.needsUpdate = true;
              }
            }
          });
        }
      }
    } catch {
      // Optional manifest: fall back cleanly to runtime bakeActorClassAttribute
    }
  }
  rig.root.userData.saltSkinClassesAttached = attachedClasses > 0;
  return rig;
}

/** Resolve one of the 9 offline animal GLBs by short name or filename. */
export function resolveAnimalFile(id) {
  const key = String(id ?? '').trim().toLowerCase().replace(/\.glb$/, '');
  if (Object.hasOwn(ANIMAL_ASSETS, key)) return ANIMAL_ASSETS[key];
  throw unknownIdError('animal', id, Object.keys(ANIMAL_ASSETS));
}

export async function loadAnimal(id, {
  baseUrl = '/salt-actors/animals',
  renderer = null,
  uploadQueue = null,
  anisotropy = 8,
  castShadow = true,
  receiveShadow = true,
  scale = 1,
  signal
} = {}) {
  signal?.throwIfAborted();
  const file = resolveAnimalFile(id);
  const url = `${String(baseUrl).replace(/\/+$/, '')}/${file}`;
  const asset = await loadModel(url, { renderer, uploadQueue, anisotropy, signal });
  const actor = asset.instantiate({ castShadow, receiveShadow });
  if (scale !== 1) actor.root.scale.setScalar(scale);
  return {
    id: String(id),
    file,
    root: actor.root,
    actor,
    asset,
    dispose() { actor.dispose(); asset.dispose(); }
  };
}
