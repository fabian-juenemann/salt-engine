# Rooms behind windows and static scenes

A single rectangle is enough to look through a window. For each visible pane, `InteriorRooms` computes the first wall behind the glass. Eye height, viewing angle, and distance to the facade shift the perspective. An enterable apartment still requires real geometry behind the door; the window provides neither collision surfaces nor room acoustics.

## A building with fifty rooms

```js
import { Group, PlaneGeometry } from 'three'
import { Lighting, InteriorRooms, staticBatch } from 'saltkit-webgl'

const house = new Group()
const glass = new PlaneGeometry(1, 1)
const light = new Lighting()
const rooms = new InteriorRooms(light, { depth: 2.45, lit: 0.1, seed: 35 })
const builder = staticBatch(house, {
  cell: x => Math.floor(x / 12),
  threshold: 15
})
for (let floor = 0; floor < 5; floor++) {
  for (let col = 0; col < 10; col++) {
    builder.stamp(glass, rooms.material,
      col * 2.7, 1.65 + floor * 3.2, 0,
      1.4, 1.9, 1, 0xffffff)
  }
}
const batches = builder.finish()
rooms.lit = 0.73
```

Add `house` to the scene and initially place the camera in front of the facade on the +Z side. Each apartment's brightness responds to the continuous `rooms.lit` parameter via a local threshold, switching without shader recompilation, render targets, or instance re-uploads. Apartments sharing the same local origin and seed receive the same state; when placing multiple buildings with identical floor plans, give each building its own seed. Lit windows appear as emissive surfaces; if they should illuminate the street, add selected local lights.

The plane has local XY coordinates and +Z as its front face, with UVs spanning 0 to 1 across the pane. `size` is the width and height of the **unscaled** geometry - for example, `size: [2, 1.5]` for `new PlaneGeometry(2, 1.5)`. Object and instance rotation and scaling remain free, provided scales are positive and nonzero; negative instance scales are not supported in Three.js. Room depth is in world units. Intersection distances for every wall are compared in rational form, so axis-parallel rays never divide by zero even at corners.

| Option | Default | Effect |
| --- | --- | --- |
| `depth`, `size` | 2.7 and 1 x 1 | Depth perpendicular to the pane and local dimensions |
| `lit`, `power` | 0.4 and 1 | Fraction of occupied rooms and linear gain |
| `warm`, `cool` | `0xffc080`, `0xd4eaff` | Two interior light colors |
| `atlas`, `grid` | no atlas, 1 x 1 | Custom room photo per tile, column and row counts |
| `backScale` | 0.46 | Width fraction occupied by the back wall in a perspective room photo |
| `seed` | 1 | Room distribution seed |

All `Lighting.surface` options are also accepted. By default, the shader generates wall colors, frames, screens, curtains, and a front furnishing plane. It is designed for viewing from outside; when walking along a facade, the glass can reflect the environment or a precomputed reflection probe. For an interior capture, hide the exterior planes.

## Custom image atlas

Load the full photo before setup and check `texture.image.width` and `.height`. Mark color images as sRGB. Supply one photo per equal-sized cell looking from outside toward the center of the back wall, including floor, walls, and ceiling. Keep the back wall centered with the same aspect ratio as the room; the middle plane stays flat when using photos. With `grid: [4, 2]`, a 1024 x 512 atlas splits into eight 256 x 256 tiles starting from the top left. Tile boundaries must be integer pixel coordinates. At grazing angles, derivatives of the projected room coordinate select the mip level, which the shader clamps to integer-aligned tiles. At tile edges, each mip level uses its own half-texel inset so neighboring apartments do not bleed in when minified. Power-of-two tile dimensions and an anisotropy of 1 are recommended for small mipmaps.

## Static batches

`staticBatch(parent)` builds one `InstancedMesh` per material-geometry combination at build time. Repeated `finish()` calls return only newly added meshes. The optional `cell(x,y,z)` key partitions large collections into smaller objects for frustum culling. `threshold` applies across all copies of a material-geometry pair; when the count is small, cells are merged. Instance order is preserved within each cell, while cells follow their order of first use. For transparent objects that must be individually depth-sorted per camera, use separate sorting.

`stamp` sets position, scale, color, and optional X, Y, Z rotation in radians using YXZ Euler order. `beam` aligns the local Y axis between two points; source geometry should have height 1 centered at the origin, and coincident endpoints are skipped. Shadow cameras and mirrors reuse the same instance matrices. Transforms require 64 bytes and linear RGB color requires 12 bytes per copy, plus material, geometry, and driver overhead.

On teardown, remove the created meshes from the scene and call `dispose()` on each. Afterward, call `glass.dispose()`, `rooms.dispose()`, and `light.dispose()` once if nothing else still depends on them. The optional atlas stays owned by the caller. `disposeTree(house)` is an alternative when the hierarchy exclusively owns its resources.

## Verification in the source repository

`node --test spec/interiors.test.mjs spec/batches.test.mjs` tests instancing, growth bounds, invalid parameters, axes, and corners. `node tools/check-interiors.mjs` also evaluates intersections on the GPU and compares them against an independently constructed camera reference across perspective, orthographic, and combined non-uniform scales. The color test grids contain 64 and 256 windows, and the 1080p comparison draws 4,096 panes in a single draw call. That measurement covers only the test-scene windows including surface lighting; the walkthrough in "Kai 17" also includes traffic, pedestrians, clouds, and reflections.

Upstream sources and modifications for the two MIT-licensed window techniques are listed in [Provenance](provenance.md).
