// Optional Salt botanical flora, rock, grass & relightable-impostor forest module.
// Powered by threejs-tree-gen (ProcThreeTree v2.14.0, MIT License -- see NOTICE.txt).
// Zero bytes added to saltkit-webgl/create unless explicitly imported from 'saltkit-webgl/flora'.
// vendor/ is the unmodified upstream snapshot. These upstream files are kept for the
// snapshot and its notices but are not reached from any export: vendor/index.js,
// rig.js, skin-motion.js, webmcp.js, forest/buffers.js and studies/*.

export {
  createTree,
  createTreeByTag,
  createRock,
  ThreeJSTreeGen
} from './vendor/tree.js';
export {
  presets as floraPresets,
  rules as floraRules,
  options as floraOptions
} from './vendor/rules.js';
export {
  rockPresets,
  rockVariants,
  isRock
} from './vendor/rocks/catalog.js';
export {
  createGrassTile,
  grassGeometry,
  grassMaterial,
  groundMaterial
} from './vendor/grass.js';
export {
  grassPresets,
  groundSettings,
  generateGroundMaps
} from './vendor/ground.js';
export {
  bakeImpostor,
  bakeImpostorAsync,
  createImpostor,
  createTreeLOD,
  atlasInfo,
  loadAtlas,
  captureFrame,
  computeImpostorCutout,
  cutoutGeometry,
  dilateAtlasTileCPU,
  bindPhotorealImpostor,
  setImpostorFade,
  impostorZoom,
  polygonArea,
  validCutout,
  octEncodeCPU,
  octDecodeCPU
} from './vendor/impostor.js';
export {
  createMeshLOD,
  planTreeLODs,
  selectTreeLOD,
  createTreeLODChain
} from './vendor/lod.js';
export {
  createForest,
  assembleForest
} from './vendor/forest/render.js';
export { attachTreeWind, windUniforms, windShader, windShadows } from './vendor/wind.js';
export { createTreeColliders } from './vendor/colliders.js';
export {
  findSpecies,
  findRocks,
  findAssets,
  speciesCatalog,
  rockCatalog,
  sceneryCatalog,
  createSpeciesPicker
} from './vendor/catalog.js';

import { createTree, createTreeByTag, createRock } from './vendor/tree.js';
import { createTreeColliders } from './vendor/colliders.js';
import { createGrassTile } from './vendor/grass.js';
import { bakeImpostor, createImpostor, createTreeLOD } from './vendor/impostor.js';
import { createMeshLOD } from './vendor/lod.js';
import { Object3D } from 'three';

const LOD_FACTORS = {
  low: 0.015,
  mobile: 0.028,
  game: 0.06,
  balanced: 0.12,
  high: 0.35,
  full: 1.0
};

/**
 * Curated Salt shorthand for a single botanical tree/plant with GPU-friendly LOD defaults.
 * Defaults to `lod: 'mobile'` (~4k-12k tris instead of ~150k+) so scenes stay smooth on integrated GPUs;
 * pass `lod: 'game'` or `'balanced'` for close-up hero specimens.
 * Uses ProcThreeTree's built-in vertex wind shader (`tree.updateWind`) without cloning materials.
 */
export function makeFloraTree(speciesOrOptions = 'English Oak', opts = {}) {
  const raw = typeof speciesOrOptions === 'string'
    ? { species: speciesOrOptions, ...opts }
    : { ...speciesOrOptions, ...opts };

  const {
    lod,
    detail,
    tag,
    wind = true,
    windStrength = 0.45,
    windOptions,
    colliders: wantColliders = false,
    colliderMode = 'trunk',
    castShadow = true,
    receiveShadow = true,
    ...recipe
  } = raw;

  // Forward valid ProcThreeTree `detail` values ('balanced' | 'closeup'); map tier names to LOD factor.
  let factor = LOD_FACTORS.mobile;
  if (detail === 'balanced' || detail === 'closeup') {
    recipe.detail = detail;
  } else if (typeof detail === 'number') {
    factor = detail;
  } else if (typeof detail === 'string' && Object.hasOwn(LOD_FACTORS, detail)) {
    factor = LOD_FACTORS[detail];
  }
  if (typeof lod === 'number') {
    factor = lod;
  } else if (typeof lod === 'string' && Object.hasOwn(LOD_FACTORS, lod)) {
    factor = LOD_FACTORS[lod];
  }
  factor = Math.max(0.01, Math.min(1.0, factor));

  const built = tag && !recipe.species
    ? createTreeByTag(tag, recipe)
    : createTree(recipe);

  // Colliders must be computed from the original tree before LOD reduction.
  const colliders = wantColliders ? createTreeColliders(built, colliderMode) : null;

  const isReduced = factor < 0.99 && built?.children?.length >= 2 && built.children[0]?.geometry?.lodGrids;
  const group = isReduced ? createMeshLOD(built, factor) : built;

  if (group?.traverse) {
    group.traverse(o => {
      if (o.isMesh) {
        o.castShadow = castShadow;
        o.receiveShadow = receiveShadow;
      }
    });
  }

  let clock = 0;
  return {
    group,
    tree: built,
    colliders,
    stats: group.stats ?? built.stats,
    update(dtOrSeconds, strength = windStrength, options = windOptions) {
      if (!wind || !built?.updateWind) return;
      // Support both `update(dt, t)` and `update(t)` conventions cleanly:
      // if called as `update(dt, t)` where 2nd arg is a large clock or options object is omitted,
      // treat explicit `setWindTime(t)` or accumulate dt cleanly.
      const dt = Number.isFinite(dtOrSeconds) ? dtOrSeconds : 0;
      clock += Math.max(0, Math.min(0.25, dt));
      const str = typeof strength === 'number' && strength <= 2 ? strength : windStrength;
      built.updateWind(clock, str, options);
    },
    updateWind(seconds, strength = windStrength, options = windOptions) {
      if (!wind || !built?.updateWind) return;
      clock = seconds;
      built.updateWind(seconds, strength, options);
    },
    dispose() {
      if (isReduced) {
        group.dispose?.();
      }
      built.dispose?.();
    }
  };
}

/**
 * Create a geological rock formation ('Granite Boulder', 'Columnar Basalt', 'Red Sandstone', etc.).
 */
export function makeFloraRock(presetOrOptions = 'Granite Boulder', opts = {}) {
  const raw = typeof presetOrOptions === 'string'
    ? { species: presetOrOptions, ...opts }
    : { ...presetOrOptions, ...opts };
  const { castShadow = true, receiveShadow = true, ...recipe } = raw;
  const built = createRock(recipe);
  if (built?.traverse) {
    built.traverse(o => {
      if (o.isMesh) {
        o.castShadow = castShadow;
        o.receiveShadow = receiveShadow;
      }
    });
  }
  return {
    group: built,
    rock: built,
    stats: built.stats,
    dispose() {
      built.dispose?.();
    }
  };
}

/**
 * Create a budgeted procedural grass tile ('mobile' | 'balanced' | 'high').
 */
export function makeFloraGrass(options = {}) {
  const { resolution = 256, ...rest } = options;
  return createGrassTile(rest, resolution);
}

/**
 * Bake a relightable octahedral depth impostor for a tree and scatter instanced copies
 * across an array of `{ position, yaw, scale }` placements (1 draw call for hundreds/thousands of trees).
 */
export function makeFloraImpostorGrove(renderer, treeHandle, placements = [], options = {}) {
  const tree = treeHandle?.tree ?? treeHandle;
  const grid = options.grid ?? 8;
  const atlasSize = options.atlasSize ?? 1024;
  const atlas = bakeImpostor(renderer, tree, {
    grid,
    tile: Math.max(16, Math.floor(atlasSize / grid)),
    ...options.atlasOptions
  });
  const dummy = new Object3D();
  const matrices = placements.map(p => {
    const pos = p.position || p;
    dummy.position.set(pos.x ?? pos[0] ?? 0, pos.y ?? pos[1] ?? 0, pos.z ?? pos[2] ?? 0);
    dummy.rotation.set(0, p.yaw ?? p.rotY ?? 0, 0);
    const sc = p.scale ?? 1;
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    return dummy.matrix.clone();
  });
  const mesh = createImpostor(atlas, {
    matrices,
    fast: options.fast ?? false,
    castShadow: options.castShadow ?? false,
    adaptive: options.adaptive ?? true
  });
  return { mesh, atlas, count: matrices.length, createTreeLOD };
}
