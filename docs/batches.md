# Static instances

`staticBatch` writes transforms and linear instance colors into growing chunks, then builds one Three.js `InstancedMesh` per geometry, material and spatial group. Pass reusable geometries and materials by reference. Two separately created but equal materials produce separate groups. A geometry centered at the origin and scaled to one unit on each axis is convenient.

```js
import {BoxGeometry, MeshStandardMaterial} from 'three'
import {staticBatch} from 'saltkit-webgl/batches'

export function addPosts(stage) {
  const box = stage.own(new BoxGeometry())
  const paint = stage.own(new MeshStandardMaterial({roughness: 0.64}))
  const batch = staticBatch(stage.scene, {
    cell: (x, y, z) => Math.floor(x / 8),
    threshold: 8
  })
  for (let i = 0; i < 80; ++i) {
    batch.stamp(box, paint, i, 0.5, 0, 0.1, 1, 0.1, 0x475243)
  }
  batch.beam(box, paint, [0, 0.9, 0], [79, 0.9, 0], 0.08, 0x946843)
  const meshes = batch.finish()
  for (const mesh of meshes) stage.own(mesh)
  return meshes
}
```

The beam uses local Y for length. Stamp rotation is in radians with Euler order YXZ. Each matrix and color occupy 19 float32 values, or 76 payload bytes per instance before driver overhead. `finish` attaches the output, computes bounds and releases temporary records. Register instanced meshes for disposal independently of their shared geometry and material. `MeshStandardMaterial` needs lights. Salt surfaces also work with the shared instancing path.

When the total count for a geometry and material pair is at most `threshold`, the builder merges its cells. Otherwise a spatial group is culled as a unit. Small groups improve rejection when only a fraction of a long street is visible. Too many cells raise draw count. If a single beam spans the whole street its group can keep other geometry visible. Split long beams at natural joints when it helps measured cost. Use [streaming](./streaming.md) for variable residency and [mesh LOD](./mesh-lod.md) for changing detail. See [types](../engine/batches.d.ts) and [interior mapping](./interiors.md).
