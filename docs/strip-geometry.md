# Strip geometry

Build an indexed surface a row at a time, then optionally reduce distant triangles and limit which nearby objects are visible.

## A moving conveyor

This belt has five columns and 65 evenly spaced rows. The writer receives one set of typed arrays for the whole mesh.

```js
import {stripGeometry, stripLod, StripVisibility} from 'saltkit-webgl/strip-geometry'

const belt = stripGeometry(5, 65, (i, j, k, {position, uv}) => {
  position[3*k] = i - 2
  position[3*k + 1] = 0.1 * Math.sin(j * 0.4)
  position[3*k + 2] = j
  uv[2*k] = i / 4
  uv[2*k + 1] = j / 64
})
const select = stripLod(belt, 5, 4)
const visibility = new StripVisibility()
visibility.add(rollerGroup, 0, 64, 40)
function beforeDraw(cameraZ) {
  const distance = Math.max(-cameraZ, cameraZ - 64)
  select(distance > 95)
  visibility.update(cameraZ)
}
```

Before switching to the coarse index range, move intermediate vertices onto the coarse surface. For an untransformed belt, pass the following fields to `Lighting.surface`. Apply the draw range per camera if a reflection or another view shares the geometry.

```js
const vertexHeader = 'attribute vec2 saltStripOffset;'
const deform = 'pos.xy += saltStripOffset * smoothstep(50., 90., abs(cameraPosition.z - pos.z));'
```

## API and costs

- `stripGeometry(columns, rows, write, attributes)` creates position, UV and normal buffers and one index buffer. Pass additional component counts such as `{color:3}` or `{normal:3,lane:3}`. The latter lets the writer supply normals across chunk boundaries. Vertices are written left to right, then row by row. Duplicate a boundary row when splitting a long mesh. Use the same positions and normals on both sides. The caller owns the returned geometry.
- The default mesh has two triangles per cell. The index type changes from 16 to 32 bits at 65,536 vertices. Each additional float component costs four bytes per vertex.
- `stripLod(geometry, columns, step, components)` is opt-in. It edits an unmodified strip in place. The number of intervals must divide evenly by `step`. Uniform Z rows use the default two XY offsets. For a winding path with varying Z, pass 3, declare `attribute vec3 saltStripOffset` and add the weighted offset to all of `pos`. Storage is four bytes per component per vertex and one extra index for every `step` original indices.
- The selector accepts `true` for the far range and `false` for full detail. It changes the geometry's draw range. When sharing geometry, select it before every mesh and camera draw. Both ranges share vertex data. A four-row step draws one quarter of the triangles. Finish the vertex transition before the nearest point of the chunk reaches the switch distance.
- `new StripVisibility(period)` manages static objects along an open axis, or along a loop with a positive period. Register an object with `add(object, start, end, range)`. For a segment across a loop seam, use an end greater than the period. `update(position)` changes flags strictly inside the range and returns the number changed. Empty instance meshes stay hidden. At an unchanged position, the method skips the entire list. Call `update(position,true)` after a count changes. Each new position takes one pass over the entries. `remove(object)` and `clear()` release references. The caller retains ownership.
- `stripLineGLSL` supplies `saltStripLine(distance,halfWidth,aa)` with a positive antialiasing half width. `stripSpecularGLSL` supplies `saltStripSpecular(nv,nl,nh,lh,alpha,f0,dn)`, a scalar GGX highlight with normal variance filtering. Provide clamped normal/view, normal/light, normal/half and light/half dot products, squared roughness, normal incidence reflectance and `fwidth(normal)`. Multiply by incident energy and the light cosine.

Compute UV and normal derivatives outside material branches. For a scaled UV inside a branch, call `textureGrad(map, uv * scale, gx * scale, gy * scale)` with `gx = dFdx(uv)` and `gy = dFdy(uv)` evaluated before branching. The [GLSL ES specification](https://registry.khronos.org/OpenGL/specs/es/3.0/GLSL_ES_Specification_3.00.pdf#page=111) explains the limit on derivatives in nonuniform control flow.

## Checks

Run `node --test spec/strip-geometry.test.mjs` to check shared rows, index ranges, folded positions, visibility across the seam and the live Formula and Rally course generators. On a device, pan slowly across a wet stripe at a low angle and compare near and far draw counts for the same mesh.
