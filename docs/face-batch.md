# Packed faces and baked directional shading

PackedFaces and PrelitBatch assemble many independent triangles and quads into one indexed mesh with a shared material.

## A striped exhibition plinth

```js
import { MeshBasicMaterial } from 'three'
import { PrelitBatch, faceFrame } from 'saltkit-webgl/face-batch'

const writer = new PrelitBatch({ x: .6, y: .8, z: 0 })
const frame = faceFrame(0, 0, 0, .35)
writer.box(frame, 0, .4, 0, 2, .8, 1, 0x56493d)
writer.box(frame, 0, .82, 0, 2.03, .04, 1.03, 0xfebf61, 1.5)
export const plinth = writer.build(new MeshBasicMaterial({ vertexColors: true }))
```

`faceFrame(x,y,z,heading)` uses radians. `facePoint(frame,left,up,forward)` also accepts banked road stations. `PrelitBatch` keeps Float32 colors so gains above one survive. `box` bakes directional light and fill once. Use positive dimensions and the default front-face culling for closed boxes. `beam(a,b,halfWidth,color,gain)` makes an open-ended support. `tri` and `quad` accept explicit gain. `quad` takes an optional UV crop after gain. Pass `true` after that crop to reverse winding while retaining UV orientation. A changing sun requires rebaking the directional shading.

## When normals matter

`new PackedFaces(name, { uv: 1, alpha: true })` stores Float32 positions, normalized signed byte normals and normalized RGB or RGBA bytes. Each vertex costs 18 bytes before optional alpha, UVs and indices. Call `face(color, a, b, c, d, crop)` with corners in winding order. Each corner is an array of X, Y, Z and optional gain and opacity. Skip `d` for a triangle. A final `true` after the crop reverses triangle winding and normals without moving UVs. A degenerate first triangle emits nothing. Color and alpha clamp to the unit range. Enable vertex colors on the material.

A nonzero `uv` projects world coordinates along the dominant normal in repeats per metre. A crop `[u0,v0,u1,v1]` overrides projection. Assign `pivot` as the default crop to encode repeated data for shader animation. `uv16: true` packs bounded atlas coordinates into four bytes per vertex. Use floating-point UVs for signed pivots or tiling. The [Three.js BufferAttribute reference](https://threejs.org/docs/pages/BufferAttribute.html) describes integer normalization.

Both writers grow on demand. `geometry()` and `build(material)` return independent snapshots. `clear()` reuses storage. `clear(true)` also drops the staging buffers and palette after the last build. `PrelitBatch.send(owner, material, name)` calls the owner's `mesh` factory and clears the batch after transfer. Built meshes have a fixed matrix. Call `updateMatrix()` after changing that transform. Dispose the generated geometry and release shared materials only after their last user. Partition a large site into spatial batches to keep culling effective.

## Recolouring a linear mask

An optional `facePalette(material, { green, blue, alpha })` mixes four pigments from one linear RGBA texture. The red weight scales the material and vertex tint. The other weights add the corresponding colours, including the alpha weight. Opacity stays independent. A supplied Three.js Color object stays live for palette animation. Keep weights near a combined value of one for ordinary paint. This changes diffuse colour before lighting. The fourth term does not emit light.

Use a dedicated MeshBasicMaterial, MeshLambertMaterial or MeshStandardMaterial with a `NoColorSpace` map and ordinary UVs. The helper owns that material's WebGL compilation hooks. Keep the map assigned. A [facade atlas](facade.md) supplies a matching data texture, optional authored edges and per-tile UV crops.

Run `node --test spec/face-batch.test.mjs` to inspect atlas bytes, HDR gains and the switch to 32-bit indices.
