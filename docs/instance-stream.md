# Instance stream

`InstanceStream` updates only changed matrix and vector ranges, while `LodQueue` prioritizes a small set of moving objects within a shared triangle budget.

## Ordered instances

Opt in when you already know the visible order. This example supplies a vec4 `label` attribute for a conveyor system.

```js
import {InstanceStream} from 'saltkit-webgl/instance-stream'
const belt = new InstanceStream(boxGeometry, labelShader, {capacity:80, columns:['label']})
scene.add(belt.mesh)
function draw(crates) {
  belt.begin()
  for (const c of crates) belt.place(c.matrix).write(1, c.red, c.green, c.blue, c.serial)
  return belt.commit()
}
```

Pass one exclusive indexed or non-indexed triangle geometry and a borrowed material. `name` and `order` set the name and render order of the [InstancedMesh](https://threejs.org/docs/pages/InstancedMesh.html). Geometry attributes, the four matrix locations and each custom vec4 column must fit 16 attribute locations. Choose capacity at construction. The backing store costs 64 bytes per instance plus 16 per custom column. `staticBytes`, `instanceBytes`, `triangles` and `capacity` expose payload and per-object cost. `dispose()` removes the mesh and disposes it and the geometry. Dispose shared materials separately.

Call `begin()`, then `place(matrix)` and `write(slot,x,y,z,w)` for each visible object. Slots start at 1 in declaration order. Write every active column for each row, since omitted values retain the row's previous contents. Matrices and columns are compared at float32 precision. The stream disables mesh-level frustum checks, so filter items upstream. The CPU visits all submitted values. Prefer stable ordering when practical. Reordering every object can mark all columns dirty.

`commit(stats?)` finishes the frame. An empty stream is hidden. Pass a mutable `{draws:0,triangles:0,uploadBytes:0}` to accumulate totals. Returned bytes cover the new dirty span per changed column. First allocation and actual driver transfers can differ. The stream uses `uploadInstances` from `crowd-stream` to unite pending [attribute ranges](https://threejs.org/docs/pages/BufferAttribute.html) up to the next render. Shrinking a list never discards unrendered writes. Leave upload callbacks and ranges under stream control.

## Budget three authored detail levels

```js
import {LodQueue} from 'saltkit-webgl/instance-stream'
const levels = new LodQueue([[1600,450,90]], {limit:16000, near:7, mid:21})
function choose(crates) {
  levels.begin()
  for (const c of crates) levels.add(c, 0, c.range, c.selected)
  return levels.resolve()
}
```

Create one descending triangle-count triple per model. Keep each item object stable across frames. Submit it once per frame, with a model index, a projected range where smaller means closer, and an optional priority flag. For perspective cameras, distance divided by vertical focal scale gives a useful range. Infinity keeps a secondary-only item in the lowest tier. `add` returns that minimum cost.

`resolve(extras=0,secondary=0)` reserves all base silhouettes, charges other passes in `extras` and upgrades priority items first. Results are borrowed entries with `item`, `lod` (0 near, 1 mid, 2 far), `range`, `rank` and `priority`. Submit each to the matching stream. `secondary` is the portion of the current total already spent on a less frequent second camera. On skipped frames, omit those objects and pass `null` to keep their prior share reserved. Use `resetSecondary()` after removing the view.

For separate body, shadow and light extents use `View` from `visibility`. Call `view.update(camera,1)` once, then test `view.coverage(x,y,z,-radius)>=-radius` in world space with the centre of each effect. For a perspective view, `view.factor` then equals vertical focal scale. Give a body outside the main view but visible in the secondary view an infinite range. Keep a visible cast shadow or light in `extras` even if the body is culled. Use a second `View` for a real mirror frame. Test just outside each screen edge and at rest with a moving camera.

The defaults are near 12, mid 35, limit 149000 triangles and cooldown 6 frames. Hysteresis and cooldown limit repeated swaps. A low-tier floor above the limit stays visible, so compare `triangles` against the desired cap. Insertion sorting is intended for small lists. For large static worlds, use spatial visibility instead. Run `node --test spec/instance-stream.test.mjs spec/quay-cars.test.mjs` to check idle bytes, pending uploads, priority and secondary-view stability.
