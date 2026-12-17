# Static mesh detail levels

`buildMeshLOD` uses the WebAssembly simplifier already shipped with Three r187.
Build once in a loading step, a worker or a Node asset pipeline. The first call
loads and initializes the optional addon. The actual work is synchronous.

```js
import { buildMeshLOD } from '../engine/mesh-lod.js'
import { InstanceField } from '../engine/visibility.js'

const chain = await buildMeshLOD(sourceGeometry, {
  ratios: [.5, .2, .08],
  maxError: .025,
  pixelError: 1
})
const definitions = chain.levels.map(({ geometry, minPixels }) => ({
  geometry, minPixels, material
}))
const field = new InstanceField(definitions, transforms.length)
transforms.forEach((matrix, i) => field.set(i, matrix, chain.bounds))
scene.add(field.group)
// Each frame, after camera motion
field.update(camera, drawingBufferHeight)

// At teardown, after the last dependent field
field.dispose()
chain.dispose()
```

Level zero borrows the source. The builder leaves its data and caches untouched.
The remaining geometries own independent vertex and index arrays. Dispose the
chain once all consumers finish. The caller retains the original mesh and
materials. A single level is valid when constraints prevent useful reductions.
A material array works for multiple groups. Keep its slot order unchanged.

## Input and constraints

- Supply a static Three triangle `BufferGeometry` with resident CPU attributes.
  Both indexed and non-indexed triangles work. Non-indexed tuples are welded
  only when **every** attribute matches. Split positions with differing UVs,
  hard normals or other values stay separate. Split vertices at an identical
  position are pinned by default. Set `lockSeams: false` to leave treatment to
  the simplifier's topology rules. It never uses permissive or sloppy mode.
- `lockBorder` defaults to true for terrain and open edges. Multiple material
  groups are simplified independently with locked borders. Groups must be in
  order, contiguous and cover the entire mesh. To preserve attachment points,
  pass a `Uint8Array` named `locks` with a 1 at each required vertex. An
  unused indexed vertex cannot be pinned. A group falls back to its input
  when a requested pin would disappear. A lone triangle supporting a pole
  vertex is protected, including for sphere UV fans.
- Each target is computed directly from the original indices. The default
  `normalWeight` of 1 and `uvWeight` of 2 add normal and primary UV variation
  to the error metric. Set a weight to zero to omit that channel from scoring.
  Other attributes are carried through as exact per-vertex values. Interleaved
  inputs are packed separately. Compaction uses 16-bit indices up to 65,535
  addressable vertices, then 32-bit indices. Index 65,535 is reserved for
  fixed primitive restart in a 16-bit draw.
- Rejects skinning, morphs, instancing, partial draw ranges, unsupported
  component types, non-finite vertex data and invalid indices. Use 1 to 4
  components per attribute, at most 16 attributes, 256 groups and 6 ratios.
  Inputs include Float32, Three Float16 and integer attributes up to 32 bits.
  Prefer float positions. Partition larger assets before processing.
- `maxBytes` defaults to 128 MiB and accepts up to 512 MiB. A conservative
  typed-array work estimate is checked before mesh-sized arrays are created.
  `budgetBytes` reports that estimate. JavaScript objects, source storage,
  WebAssembly heap growth and driver memory are separate. Avoid multiple
  simultaneous large builds. For offline use, export generated geometries
  and thresholds once. In workers, reconstruct geometry on that side and
  transfer the generated arrays back. Never transfer live source buffers
  while a renderer still uses them.

## Error and switching

`scale` is the longest side of the referenced vertex bounding box. The default
`maxError` is 0.025 times this scale. Each candidate reports the largest
weighted estimate among its material groups in local units (`absoluteError`)
and relative to scale (`error`). Actual ratios can stay above the requested
values. Tiers without payload and triangle savings are skipped.

The finer level's `minPixels` equals `pixelError * 2 * bounds.radius` divided
by the next coarser level's absolute error. A zero estimate uses the largest
safe integer threshold. The coarsest level starts at zero pixels. Use the
original sphere for all variants. Include margin for hysteresis and effects
such as displacement. The error metric includes appearance and estimates
geometric deviation. It gives no strict screen-space or Hausdorff guarantee.

## Local verification

`node --test spec/mesh-lod.test.mjs` exercises hard edges, groups, split UVs,
locked vertices, compact arrays and rejection paths. `node tools/mesh-lod.mjs`
refreshes [the CPU report](../checks/mesh-lod.json). This takes five builds
after WebAssembly initialization per fixture. A separate three-mesh-bvh check
measures closest triangles for 1,024 seeded, area-stratified points in each
direction. Timings exclude these measurements, file loading and rendering.

| Fixture | Source triangles | Coarsest triangles | Source bytes | Coarsest bytes | Peak sampled offset / scale | Median build |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Rounded case | 7,500 | 780 | 720,000 | 26,888 | 0.52% | 29.4 ms |
| Stone | 12,096 | 1,110 | 274,336 | 32,580 | 1.91% | 36.7 ms |
| Terrain tile | 12,800 | 1,024 | 286,752 | 27,680 | 0.78% | 29.0 ms |

The largest sampled offset at a nominal 1.5 px switch reached 2.01 px on
the stone. The example uses 1 px to leave margin. Payload counts include
vertex components and indices only. Keeping every level resident adds
`generatedBytes` to the source cost. Streaming selected levels can save memory.

## Source and redistribution

The existing [Three r187 addon](https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/jsm/libs/meshopt_simplifier.module.js)
embeds [meshoptimizer 1.1](https://github.com/zeux/meshoptimizer/tree/dc9d09ed83e1004aef47a1c3c597e0ec64848a37/js).
It provides `generatePositionRemap`, `simplifyWithAttributes` and
`compactMesh`. The installed addon matches upstream SHA-256
`614402ffac05c8a40711f0d9a5d9a904dadc3ee2e7ed56d4568751dbd7fc8c35`.
Copyright (c) 2016-2026 Arseny Kapoulkine. The complete
[MIT notice](https://raw.githubusercontent.com/zeux/meshoptimizer/dc9d09ed83e1004aef47a1c3c597e0ec64848a37/LICENSE.md)
is included in `engine/mesh-lod.js`. Preserve the notice when distributing
the library or a bundle that embeds it.
