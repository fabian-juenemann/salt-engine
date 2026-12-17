# Vegetation shadows

Keep animated foliage shadows inside the sunlight window with a compact batch that preserves the original plant order.

## Usage

Create one VegetationShadows per Vegetation field after initial planting. Pass the same SunCache and mutable centre used for the shadow pass. The helper hides the original caster, borrows its animated material and geometry, and leaves the visible LOD meshes intact. A field created with castShadow disabled costs no additional mesh.

Before SunCache.update, call update(sun) with the same normalized direction. It returns true on compaction. report() exposes kept, total and writes. The default slack of .027 allows small changes in the horizontal sun axis before rebuilding. Displacement reserves cover wind, brush contact and trail drag. A name option labels the temporary batch.

```js
import {Vector3} from 'three'
import {Lighting} from 'saltkit-webgl/lighting'
import {SunCache} from 'saltkit-webgl/sun'
import {Vegetation} from 'saltkit-webgl/vegetation'
import {VegetationShadows} from 'saltkit-webgl/vegetation-shadows'
const cache = new SunCache({size:512,span:7})
const lighting = new Lighting({shadow:cache})
const herbs = new Vegetation({lighting,kind:'rosette',capacity:200})
for (let i=0;i<200;i++) herbs.add(i*.17-17,0,1)
const centre = new Vector3()
const batch = new VegetationShadows(herbs,cache,centre)
batch.update(new Vector3(0,.6,.8))
console.log(batch.report())
batch.dispose()
herbs.dispose()
lighting.dispose()
cache.dispose()
```

## Costs and checks

Use a dedicated nonzero shadow layer. Keep the group translation-only for culling. Other transforms and near-vertical light conservatively retain every plant. Compaction scans all roots when necessary. It uses 64 CPU bytes per reserved matrix plus corresponding GPU storage and submits pending [instance matrix ranges](https://threejs.org/docs/pages/InstancedMesh.html). Counts can grow. Edits through Vegetation.set are recognized even before first draw.

The caller handles shadow cache timing and invalidation for scene changes. Dispose the batch first to restore the original caster. Verify that stable sunlight leaves writes unchanged and that edge shadows remain during a full solar arc.

Run `node --test spec/vegetation-shadows.test.mjs` for the CPU checks.
