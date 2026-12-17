# Packed parametric parts

A part builder combines shaped panels, profile bands, rods and swept tubes into one indexed mesh for each rigid frame and shared material.

## Turn a ceramic pendant shade

```js
import {Group, DoubleSide} from 'three'
import {Lighting} from 'saltkit-webgl/lighting'
import {skin, finish} from 'saltkit-webgl/packed-parts'

export const fixture = new Group()
const light = new Lighting()
const coat = light.surface({
  packed: true, vertexColors: true, side: DoubleSide, deform: 'tint*=tint;'
})
const clay = finish(0x935339, .67, .04)
const brass = finish(0xae865b, .27, .73)
const body = skin(true)
body.profile([0, 0, 0], [
  [.26, 0, brass], [.26, .02, clay], [.08, .27, brass], [.04, .29]
], 20, 1.2)
body.rod(brass, [0, .29, 0], [0, .6, 0], .012)
const mesh = body.mesh(fixture, coat, 'Pendant')
export function release() {
  mesh.removeFromParent()
  mesh.geometry.dispose()
  light.dispose()
}
```

## Geometry

`skin(lean, textured)` creates an independent construction buffer. The default omits UVs. `finish(rgb, roughness, metalness, emission, ao)` shares `packFinish` with packed-surface. Decode the square-root tint in the Lighting vertex deformation hook. UVs occupy the full unit range.

- `grid(finish, columns, rows, sample, loop, weld)` calls `sample(u, v, column, row)` for each vertex. Return XYZ and optionally local AO, U and V in positions 3, 4 and 5. The builder retains two index rows to reuse adjacent points. Loop closes the circumference and needs at least three columns. Welding is on by default for untextured parts. Enable it on textured poles only if their UVs match.
- `profile(origin, rows, sides, stretch, yaw)` turns rings around +Y. Each row contains radius, height, finish and optional U,V. The finish colours the band ending at the next row. Independent bands preserve sharp edges. `lathe(finish, origin, axis, profile, sides)` uses a unit axis and pairs of axial distance and radius with optional AO. Its neighbouring sections share normals.
- `rod`, `bulb`, `tube` and `trim` construct tapered posts, ellipsoids, transported cross sections and sampled curves. Supply distinct tube points and avoid exact reversals. `face` accepts a convex perimeter. `pad` adds a rounded bevel on a frame returned by `plane(origin, xAxis, yAxis, zAxis)`. `X`, `Y`, `Z`, `add`, `sub` and `unit` operate on numeric arrays.
- `mesh(parent, material, name, pivot)` attaches a snapshot to the parent. A supplied pivot preserves vertex locations and provides a rotation centre. Keep independently animated parts in separate builders.

## Cost and checks

Positions are Float32. Normalized Int16 normals, RGB8 tint and four material bytes bring each vertex to 25 bytes before indices. Optional UV16 adds four bytes. Three.js chooses the index width. Construction uses temporary arrays, so release the builder after the mesh is made. The caller owns the generated geometry and supplied material. Geometry batching trades per-part culling for fewer draws. Run `node --test spec/packed-parts.test.mjs` to check pole welding, normal lengths, UV precision and pivots.
