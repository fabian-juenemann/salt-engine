# Geometry batches

Merge unlike rigid parts under one material while retaining full-precision normals, linear colour and optional UVs.

## Build a handrail

Enable this at construction for static objects that move together. A single [indexed geometry](https://threejs.org/docs/pages/BufferGeometry.html) can replace many submissions when surface settings match. For many identical objects, also consider `staticBatch` from `saltkit-webgl/batches`.

```js
import {BoxGeometry, Mesh, MeshStandardMaterial} from 'three'
import {GeometryBatch} from 'saltkit-webgl/geometry-batch'

const unit = new BoxGeometry()
const rail = new GeometryBatch({uv: 'xz'})
rail.add(unit, 0x729ba2, -1, 0.5, 0, 0.1, 1, 0.1)
rail.add(unit, 0x729ba2, 1, 0.5, 0, 0.1, 1, 0.1)
rail.link(unit, 0xbc894d, [-1, 1, 0], [1, 1, 0], 0.08)
const mesh = new Mesh(rail.geometry(), new MeshStandardMaterial({vertexColors: true}))
scene.add(mesh)
unit.dispose()
```

`add(source,color,x,y,z,width,height,depth,rx,ry,rz)` scales a template, transforms normals by the inverse transpose and appends indices. Numeric rotations use YXZ radians. A quaternion, Euler or angle tuple can replace `rx`. A tuple defaults to XYZ. `link` uses a centred, Y-aligned unit template. `triangle` and `quad` take a colour followed by Vector3 or XYZ corners. Keep quads planar. For independent face normals on a folded surface emit two triangles.

Omit `uv` to save two floats per vertex. `'xz'` writes X and negative Z in batch space. `'source'` copies available source UVs. A callback `(out,p,n,source,i,w,h,d) => out.set(p.x,p.y)` can project another chart. The vectors are borrowed. Procedural faces have no source. Set `recomputeNormals: true` for indexed meshes whose final vertex normals must be derived after assembly.

## Templates and packed outputs

`indexTemplate(g)` returns an existing indexed template as is. For triangle soup it allocates an indexed position and normal pair, merging exact matches. Use it before projecting new UVs. It discards other attributes on nonindexed inputs. Keep the original when UV seams, skinning, groups or other channels matter. Dispose both geometries when distinct.

For packed attributes, reuse a `GeometryTransfer`. Its `write(g,positions,indices,first,offset,x,y,z,w,h,d,rotation,emit)` writes to preallocated Float32 positions and Uint16 or Uint32 indices. `first` counts vertices and `offset` counts index elements. In `emit(index,normal,sourceIndex,point)` fill your own channels. Both transformed vectors are temporary. Missing normals become zero. Supply valid triangles and positive scales. The full index buffer is consumed, independent of groups and draw range.

## Cost and checks

The builder grows typed buffers during construction. `count` counts staged vertices. `geometry()` requires at least one, transfers compact storage and resets the builder. The returned mesh data costs 36 bytes per vertex, plus 8 for UVs and 2 or 4 per index. Dispose generated geometry and materials when their shared owner is done. Keep spatially distant parts separate so invisible pieces can still be culled. Check seam normals, UVs and resulting render calls. Run `node --test spec/geometry-batch.test.mjs`.
