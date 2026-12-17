# Facades

Batch static architecture by district, pack four optical masks into one mipmapped atlas and blend distant walls into the sky.

## A greenhouse

This example uses an existing WebGL Stage and Lighting rig. The ground floor repeats a pane with a timber frame. Each mask is painted once and the windows light up by changing one number.

```js
import {facadeAtlas, facadeBatch, facadeFinish, skyFade} from 'saltkit-webgl/facade'

const dusk = {value: 0}
const atlas = stage.own(facadeAtlas({
  columns: 2, tile: 64, padding: 3,
  paint(id, pixels, n) {
    for (let y=0; y<n; y++) for (let x=0; x<n; x++) {
      const pane = id === 1 && x>6 && x<n-7 && y>6 && y<n-7
      const k = 4*(y*n+x)
      pixels[k] = pane ? 25 : 180
      pixels[k+2] = pane ? 185 : 0
      pixels[k+3] = pane ? 140 : 0
    }
  }
}))
const finish = facadeFinish({}, {atlas, dusk})
const material = lighting.surface(skyFade(finish, 100, 150))
const bed = facadeBatch(atlas, {flatTile: 0})
for (let i=0; i<12; i++) bed.panel(-6+i, 0, 0, 1, 2, 0x375934, 1)
bed.box(-.5, 2.08, 0, 12, .16, .15, 0xa9b8a5)
const house = bed.finish(stage.scene, material, 'Glasshouse')
stage.own(house.geometry)
dusk.value = .8
```

## Choosing a wall

- Use `brickFinish(options, {size, joint})` on static axis-aligned walls. Size is pitch in metres, joint is a pair of fractions of that pitch. Integrated running-bond mortar, a bevel and grain blend by pixel footprint. For glazed floors use ceramicTiles. For a painted road, append `coverageGLSL` to a fragment header. Call `saltStripe(float distance, float halfWidth)` on signed line distance or `saltSeam(vec2 cell, float halfWidth)` for a repeated grid. Supply continuous coordinates for screen derivatives.
- Use `windowRows(options, {size, dusk})` for repeated distant windows on a simple mesh, without an extra texture. For near windows with parallax use InteriorRooms.
- Use `facadeFinish(options,{atlas,dusk,edit})` for flat detail. Red modulates the vertex colour, green adds warm stone, blue supplies a sky reflection and alpha powers lit windows. The optional trusted GLSL edit can change `facadeMask` before shading. Dusk may be a scalar uniform or a number. The default material is double-sided and skips expensive near-view lighting. Keep both sides for open frames.
- `skyFade(options,near,far)` blends the shaded colour with the Lighting sky. Keep far below the camera cutoff. This blend still writes depth. Avoid visible objects behind the faded layer.

## Geometry and cost

`facadeAtlas` calls the synchronous painter with a reused RGBA8 tile, bottom row first. Draw the interior. Each edge repeats into the specified padding before a lean 2 × 2 average. For a custom border, paint the entire tile and set `authoredEdges:true` to keep those texels. The same padding still determines the crop. Lean halves dimensions, retaining narrow strokes. Full size is at most 4096 per side, with tiles up to 1024. Allow four bytes per output pixel plus mip levels and a single scratch tile at source resolution. Very coarse mip levels can still blend neighbours. `crop(id)` returns a borrowed centre-to-centre UV rectangle. Dispose the atlas once after all its users.

`facadeBatch(atlas)` accepts `face`, `panel`, `box`, `round` and open-ended `bar`. The default tile is zero. Passing `true` for the final `flip` argument on `face` reverses the normal and triangle winding while keeping each UV fixed. Optional `flatTile` samples one point of that tile. A panel starts at its bottom centre facing negative Z, with optional rotation in radians. A box uses its centre. Round posts start at their base and take bottom and top radii, with optional upper cap. Finish each district separately to keep tight bounds for every camera. One batch uses one material, indexed Float32 positions, RGB8, signed byte normals and normalized UV16. The builder resets on finish. The scene owns the returned mesh and geometry. Lighting owns its material.

For a rigid InstancedMesh, call `fitStaticBounds(mesh)` once after placement. For a newly returned `staticBatch(root).finish()` mesh use `{fresh:true}` to reuse its current sphere. The helper also encloses the transformed local boxes and adopts the tighter sphere. It returns true on a reduction. This adds one pass over the instances during setup. Every eye, mirror and shadow still uses its own frustum. Keep shear, skinning, displacement and moving instances out of this path. Recompute after changing any transform.

`dialHands(fractionalHours,out)` writes two XY endpoints into a Vector4. `dialInstances(mesh)` returns a function for an InstancedMesh of two centred unit boxes. Hand tuples give width, length and centre offset. The fixed bounding sphere encloses every angle. Repeating an hour skips GPU writes.

## Checks

Run `node --test spec/facade.test.mjs spec/quay-skyline.test.mjs` to compare every reduced mask texel against the full image and check spatial bounds and idle uploads. The packed buffers follow the [Three.js geometry contract](https://threejs.org/docs/pages/BufferGeometry.html).
