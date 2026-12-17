# Give windows a view into a room

Use `WindowDepth` from `saltkit-webgl/window-depth` for upper floors or distant
shops. Place the material on the glazed area only. The camera ray hits a
room behind the pane. A side step reveals a different part of a bookcase,
counter, lamp and back wall. Each generated window uses the surface draw,
with no extra model, interior texture, ray marching loop or render target.

Use [a room plan](room-plan.md) for a place characters can enter. The
`clear` option lets the projected room fade into actual geometry on approach.

## Place a row of upper windows

```js
import {Group, PlaneGeometry} from 'three'
import {Lighting} from 'saltkit-webgl/lighting'
import {staticBatch} from 'saltkit-webgl/batches'
import {WindowDepth} from 'saltkit-webgl/window-depth'

const light = new Lighting()
const root = new Group()
const glass = new PlaneGeometry()
const windows = new WindowDepth(light, {
  depth: 3.2, seed: 27, lit: .18, blinds: .25, curtains: .7
})
const batch = staticBatch(root)
for (let floor = 0; floor < 4; floor++) {
  for (let i = 0; i < 10; i++) {
    batch.stamp(glass, windows.material,
      (i - 4.5) * 3, 5 + floor * 3.1, 0,
      1.47, 1.8, 1, 0xffffff)
  }
}
const meshes = batch.finish()
windows.lit = .74
```

Add `root` to the scene and view it from positive Z. A plane uses XY,
+Z facing outwards and UV from 0 to 1 with the origin at the lower left.
Translate and rotate its parent freely. Use positive scales. Keep frame
geometry slightly in front of the glass to provide physical reveals. Apply
only one projection to a window split by real mullions.

`lit` is the smoothly varying fraction of lit rooms, from 0 to 1. Update
it with the scene's dusk curve. `light.uniforms.saltDay.value` controls the
cool ambient contribution. `power` scales the light from occupied rooms.
`warm` and `cool` are Three.js colours. Instanced rooms use their local
positions and the supplied seed. Individual meshes with the same seed use
the same interior, which is useful when adjacent openings look into one room.

## Describe the opening

| Option | Default | Meaning |
| --- | --- | --- |
| `preset` | `'home'` | A desk, chair, cabinet and pendant. `'shop'` gives a counter, till and full-width shelves. |
| `size` | `[1, 1]` | Width and height of the plane geometry before any object or instance scale. |
| `depth` | `2.7` | World metres from glass to back wall along the inward normal. |
| `aperture` | `[.255, .227, .49, .643]` | Left, bottom, width and height in fractions of the front wall. Shops default to `[.064, .132, .872, .746]`. |
| `curtains` | `.72` | Fraction with pleated drapes. Boolean allowed. |
| `blinds` | `.24` | Fraction with partly lowered slats. Boolean allowed. |
| `lean` | `false` | Omit fine wall and shelf details. Fade to average radiance earlier as the footprint shrinks. |
| `clear` | `null` | Use `[near, far]` in metres for a window with real objects behind it. |
| `furniture` | `null` | Up to 16 axis-aligned bounds with colours. An empty array gives bare walls. |
| `cube` | `null` | A room colour cube, owned by its caller. Replaces the procedural furniture. |

Curtains and blinds default to zero on shop and cube variants. A zero value
omits that shader block. The day, lamp and reflection colours are linear
inside the shader. Use the other [Lighting surface options](lighting.md) to
choose reflections, environment, shadows or probe sampling.

A window 1.5 m wide, centred on a 4 m wall, covers `1.5 / 4 = .375` of its
width. It starts at `(1 - .375) / 2 = .3125`. If the sill is 0.9 m high,
the clear height is 1.8 m and the room is 3 m tall, use
`aperture: [.3125, .3, .375, .6]`. A smaller opening exposes more space to
the side when a viewer walks past.

## Reuse a walkable plan

`windowPlacements(plan)` produces one placement per exterior window. Each
placement includes the room ID, wall side, portal index, world position,
Y rotation in radians, dimensions and normalized aperture. It uses the
actual finished floor, ceiling, and inside of the opposite wall. Leave
shared interior glass and doors to the room renderer.

```js
import {Mesh, PlaneGeometry} from 'three'
import {compileRooms} from 'saltkit-webgl/room-plan'
import {WindowDepth, windowPlacements} from 'saltkit-webgl/window-depth'

export function shopWindows(parent, light) {
  const plan = compileRooms({rooms: [{
    id: 'bakery', at: [0, 0, -3], size: [8, 3.4, 6],
    openings: [
      {kind: 'door', side: '+z', width: 1.35, height: 2.45},
      {kind: 'window', side: '+z', offset: -2.2, width: 2.2,
        height: 2, sill: .46, panes: 2},
      {kind: 'window', side: '+z', offset: 2.2, width: 2.2,
        height: 2, sill: .46, panes: 2}
    ]
  }]})
  const surfaces = []
  for (const {at, yaw, size, depth, aperture} of windowPlacements(plan)) {
    const view = new WindowDepth(light, {
      preset: 'shop', size, depth, aperture, seed: 89,
      clear: [16, 30], lit: 1
    })
    const panel = new Mesh(new PlaneGeometry(...size), view.material)
    panel.position.set(...at)
    panel.rotation.y = yaw
    parent.add(panel)
    surfaces.push(panel)
  }
  return {plan, surfaces}
}
```

Build the opaque shell and place the furniture separately. In this example
all glass is external, so skip `box.surface === 'glass'` when drawing the
shell. For a plan with interior glazing skip only boxes satisfying
`box.surface === 'glass' && plan.portals[box.portal].to === null`.
Preserve the frame boxes. Use `plan.install(world)` for collision
and `plan.visibleFrom(eye)` for a conservative set of rooms to consider.

Only the selected windows use transparent, double-sided glass without depth
writes. Within 16 m of each pane centre, the actual room is visible. From
16 to 30 m the material blends towards a projected interior. Beyond 30 m
the projected room is opaque from outside. Looking out from the inside
always gives a glass view. Avoid overlapping transparent panes. For
consistently open doorways keep the actual interior loaded while visible
through a doorway, regardless of the window fade. The fade itself never
loads or frees a mesh.

## Match the actual furniture

Author a small set of boxes in world metres. Use the same dimensions for
the visible meshes or their coarse bounds. For a more detailed asset take
its world-space axis-aligned bounding box. Keep each box completely inside
the finished room. Pass the boxes belonging to one room only.

```js
import {WindowDepth, windowFurniture} from 'saltkit-webgl/window-depth'

export function bakeryView(light, placement) {
  const fixtures = [
    {at: [1.8, .45, -1.6], size: [2.4, .9, .74], color: '#955432'},
    {at: [1.8, .94, -1.6], size: [2.5, .08, .79], color: '#d8cbc1'},
    {at: [-1, 1, -5.3], size: [2.6, 2, .45], color: '#4b5c53'},
    {at: [-1, 2.2, -5.2], size: [2.6, .08, .12], color: '#ffc88e', emission: 1.2}
  ]
  return new WindowDepth(light, {
    ...placement, preset: 'shop', lit: 1, clear: [16, 30],
    furniture: windowFurniture(placement, fixtures)
  })
}
```

Use one `placement` from the bakery example. Its `side` string describes the
wall orientation. Apply `placement.yaw` to the mesh separately. A numeric
`side` remains a Three.js face-culling setting for opaque projection.

For independent procedural windows the material accepts `furniture` in
normalized coordinates directly. `at` is the centre and `size` the full span
in a unit room. From outside, X increases to the right, Y increases up and
Z increases from the glass to the back wall. `color` takes an sRGB integer
or six-digit hex with a leading `#`. `emission` is a nonnegative linear
multiplier. An occupied room adds warm or cool fill. Keep the same seed
across a shared room. The custom arrangement preserves the orientation of
the bounds and replaces preset props. The cube and custom boxes are separate
choices.

The custom path checks frontmost box depth. It reserves a 768-byte packed
array for up to 16 boxes per material, plus the active count and vertical
bounds. A ray that misses the occupied height range skips that loop.
Prefer two to six major forms in small windows. The preset and cube paths
have no such array or loop.

## Supply a custom interior

Pass a loaded `CubeTexture` or a completed `WebGLCubeRenderTarget.texture`
as `cube`. Capture the scene from the room centre with the camera rig
aligned with the pane's local axes. The back wall is along local negative Z.
Use sRGB metadata for colour photographs. The shader projects the room hit
onto this cube and samples it once, using implicit derivatives for mip
filtering. Keep the same physical room dimensions as in the capture.
Objects embedded in the capture share wall depth. Use real geometry near
the camera for independent movement. A perspective image atlas is supported
by [InteriorRooms](interiors.md).

For another material pipeline, call `windowSurface(options)` to obtain the
assembled `Lighting.surface` parameters. Compose the strings and pass them to
`light.surface(parameters)`. Custom `shade` runs after room colour, before air
perspective. Keep the `room` and `wd` shader prefixes reserved for this module.
A material built with `new WindowDepth` and one built from the same
`windowSurface` options receive the same GLSL.

## Limits and checks

The opaque projection writes the depth of the pane. A mirror sees its own
view ray, but a depth query, collision probe or focus pull sees the pane.
The lamp, shading and cast pools are local approximations. Add a real lamp
to light the pavement. Preset furniture silhouettes are projected analytically and
composed in a fixed order. The physical geometry should take over before
a close view of their edges. Use `light.glass` for permanently clear windows.
Dispose each mesh or batch, its geometry and its window material when their
last owner leaves. The caller retains the cube and lighting rig.

`node --test spec/window-depth.test.mjs spec/interiors.test.mjs` checks the
geometry formulas on the CPU, transformed and offset openings, distance
blending, shader composition and ownership. It does not measure a GPU.

The implementation reuses the room ray, dual basis, axis-parallel
intersection, hash, glow and uniform management in `InteriorRooms`. Its
[Three Interior Plane](https://github.com/emirhanyener/three-interior-plane/blob/31a5da2cc236fa298d87d276bd7ab5379ce5f1f7/ThreeInteriorPlane.js#L94-L149)
and [Three Fenestra](https://github.com/codedgar/three-fenestra/blob/d63feeb1d43fc0156d622eeb9f3e115532147113/src/shader/chunks.ts#L34-L71)
adaptations are covered in [provenance](provenance.md) and `NOTICE.txt`.
The box projections, room-plan alignment, furniture, light pools and
distance blend are additions here. The optional native cube path uses the
[room cubemap approach](https://godotshaders.com/shader/interior-mapping-shader/)
with Three.js cube conventions. No external shader or texture download is
needed at runtime.
