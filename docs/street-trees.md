# Street trees

Grow seeded broadleaf trees in spatial batches with compact foliage, shared wind and matching cut-out shadows.

## A park on a raised terrace

```js
import {plantTrees} from 'saltkit-webgl/street-trees'

const park = stage.own(plantTrees({
  root: stage.scene, lighting, elevation: 4, cellSize: 24,
  trees: [[0, 0, 8, 0, 2.8], [5, 2, 9, 1, 1.7], [8, 7, 7, 2, 3]]
}))
stage.use(() => park.update(stage.time))
```

Each tuple is `[x,z,totalHeight,species,crownRadius]` in metres. Species 0 is linden, 1 is a narrow oak and 2 is plane. Total height must exceed the 2.54 m crown clearance. Use an upright, unscaled parent. The optional `grates` adds iron grilles with grass tufts into the timber batch. Set `dusk` to a number or a shared scalar uniform. The optional `shade` is trusted GLSL appended to both Lighting surfaces. It can read `avenueDusk`.

## Cost and lifetime

Only calling `plantTrees` creates geometry or textures. The empty list allocates neither. The default 40 m XZ grid splits at 64 trees per batch. A custom `cell(x,z)` can return a string or finite number in place of that grid. Each occupied batch uses two visible meshes. Three culls them independently per camera. No distance switch changes a crown.

The two generated mipmapped RGBA8 textures have 768 × 512 and 256 × 256 base levels. Set `lean:true` to halve both dimensions and reduce branch and leaf counts. Plant during loading. This is detailed foreground vegetation. Very large forests benefit from simpler distant meshes.

`update(seconds, {flow, rain})` changes the shared wind uniform. With no override it reads the Lighting state. A SunCache adds one depth proxy per batch sharing the leaf geometry, opacity mask and wind deformation. After registering a parent with `SunCache.cast`, call `update` before drawing the shadow pass. Refresh the shadow at your chosen cadence.

`dispose()` detaches and releases the generated meshes, materials and maps. If a parent manages disposal for its whole subtree, set `externalMeshes:true`. The handle then releases only the two maps. Keep the handle alive while drawing.

## Checks

Run `node --test spec/street-trees.test.mjs spec/quay-canopy.test.mjs` for ownership, projected bounds, deterministic growth, wind, shadows and buffer limits. The integer streams use [normalized Three attributes](https://threejs.org/docs/pages/BufferAttribute.html) and the mask pass uses [material override control](https://threejs.org/docs/pages/Material.html).
