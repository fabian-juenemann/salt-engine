# Sparse poses and mesh shaping

Use [SparseMorphs](../engine/morph.d.ts) when a detailed head has many local expression targets and only a few contribute to each pose. It stores a table of quantized nonzero deltas on the CPU. Each changed pose submits the resulting float positions and, if present, normals. An unchanged pose causes no attribute upload. The memory balance differs from a GPU morph atlas. Measure CPU time during crowds and avoid updating distant expressions every frame.

```js
import {encodeMorphs, SparseMorphs} from 'saltkit-webgl/morph'

export function makeExpressions(geometry, blinkDelta, smileDelta) {
  const packed = encodeMorphs([blinkDelta, smileDelta])
  const poses = new SparseMorphs(geometry, packed)
  return function setExpression(blink, smile) {
    poses.weights[0] = blink
    poses.weights[1] = smile
    return poses.apply()
  }
}
```

Each delta is a tightly packed `Float32Array` in XYZ order, relative to the same rest mesh. To change normals, pass a corresponding array of normal deltas as the second argument. Exceeding either omission threshold keeps the paired position and normal deltas at that vertex. Without normal deltas, any original geometry normals remain unchanged. `encodeMorphs` accepts at most 65,536 vertices per mesh. Larger meshes should be partitioned or use the standard Three.js morph path. A table depends on vertex order. Do not mix it with a differently decimated mesh. `new SparseMorphs` installs dynamic attributes on the supplied geometry. A separate pose needs a separate mutable geometry. Normalize the resulting normals during shading. Expand culling bounds for the full travel of every allowed expression.

Use `poses.apply(values)` with a separate array to evaluate a whole pose without changing the user-controlled `weights` array. It validates the entire input before updating attributes. The return value reports whether any weight changed at float32 precision. It can guard dependent brow guides and shadow invalidation.

## Smaller updates for a moving region

Opt into `new SparseMorphs(geometry, buffer, {partial: true})` for geometry owned by one animation system on a **single renderer**. Leave the default full updates when multiple WebGL contexts draw that geometry, another writer edits those attributes, or you manage their upload ranges yourself. The constructor installs its own upload callback for the dynamic attributes. Choose the policy once on construction.

For each changed channel the decoder reads the first and last affected indices, using the sorted table. It restores the combined span from the rest mesh and reapplies contributions in channel order, including unchanged overlapping shapes. A span covering at least three quarters of the mesh takes the full path. If multiple poses are evaluated before drawing, the pending upload covers all of them. A weight change on an empty target still returns `true`, but queues no vertex traffic.

Dispersed vertex indices can make a small expression span the whole mesh. At build time, `clusterMorphs(buffer, channels, index, attributes)` takes an indexed mesh and the channel numbers changed most often. It returns new arrays in a stable partition with the frequent vertices first, plus their `count` and the old-to-new `remap`. Example for an indexed mesh with positions, normals and UVs as its only streams follows.

```js
import {clusterMorphs} from 'saltkit-webgl/morph'

export function packFace(table, index, xyz, normals, uv, smileId, blinkId) {
  const part = clusterMorphs(table, [smileId, blinkId], index, [xyz, normals, uv])
  const [positions, directions, texcoords] = part.attributes
  return {table: part.buffer, index: part.index, positions, directions, texcoords}
}
```

Pass every vertex stream, including joint weights, tangents and colors when present, as a dense typed array. Remap any external vertex references with `newId = part.remap[oldId]`. The index order of triangles is preserved. Reserve build memory for the inputs and their replacement copies. A schema change or another level of detail needs its own remap.

In the portrait mouth mesh, grouping 558 of 10,313 vertices reduced the measured position and normal uploads from 247,512 to 13,392 bytes per frame in a resting expression with small lip movement. The buffer allocations themselves remain the same size. A full jaw movement can still touch most of the mesh. The source fixture `node tools/check-morph-stream.mjs` intercepts WebGL buffer writes for these two attributes, checks ten rendered poses by pixel hash and compares 180 moving frames. See the [packing comparison](../checks/morph-stream-order.json) and the [current transfer report](../checks/morph-stream.json).

## Rest shape

[deformSurface](../engine/sculpt.d.ts) is a load-time mesh editor. The function samples a differentiable map around the rest position to transport the normal and tangent frame. It preserves split edges and UV seams. Use a cloned geometry if the original is shared. Call this operation before constructing dependent skin detail or baking relative poses.

```js
import {deformSurface} from 'saltkit-webgl/sculpt'

export function widen(geometry) {
  return deformSurface(geometry, (p, out) => {
    const k = 1 + 0.06 * Math.exp(-4 * p.y * p.y)
    out.set(k * p.x, p.y, p.z)
  }, {step: 0.0001})
}
```

Write to the supplied output vector each time. Do not keep references to either scratch vector. Choose the numerical step in the mesh's local units. With normals or tangents, a singular or mirrored local Jacobian raises a `RangeError`. Discontinuous mappings can distort shading. Apply compatible changes to separate eyeballs, brows, clothes and hair attachment points. The portrait uses a local mask for the distant influence of eyebrow targets on the scalp. Its anatomical thresholds are specific to that head.

Related material includes [skin](./skin.md), [bound fibres](./bound-fibres.md), [animation LOD](./animation-lod.md) and [skin and pose examples](../examples/portrait.js).
