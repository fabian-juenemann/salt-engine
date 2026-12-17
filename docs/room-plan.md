# Build walkable rooms from JSON

Use `compileRooms` from `saltkit-webgl/room-plan` for a building with actual
interior space. The same geometry describes the view through a window, the
passage through a door, collision and the visibility of furniture behind it.
The compiler is synchronous and has no runtime dependencies.

## Make a shop with a back room

Save this as `rooms.json`. The street is on the positive Z side. The floor is
level with the pavement. The second door belongs to both rooms.

```json
{
  "rooms": [
    {
      "id": "cafe",
      "size": [8, 3.4, 6],
      "openings": [
        {"kind": "door", "side": "+z", "width": 1.35, "height": 2.5},
        {"kind": "window", "side": "+z", "offset": -2.2, "width": 2.2, "height": 2, "sill": 0.46, "panes": 2},
        {"kind": "window", "side": "+z", "offset": 2.2, "width": 2.2, "height": 2, "sill": 0.46},
        {"kind": "door", "side": "-z"}
      ]
    },
    {"id": "stock", "at": [0, 0, -6], "size": [8, 3.4, 6]}
  ]
}
```

```js
import {compileRooms} from 'saltkit-webgl/room-plan'
const spec = await (await fetch('./rooms.json')).json()
const plan = compileRooms(spec)
const street = plan.visibleFrom([0, 1.6, 6])  // cafe, stock
const rear = plan.visibleFrom([0, 1.6, -12]) // empty
const inside = plan.roomAt([1, 1.6, -5])     // stock
```

## Authoring rules

All distances are metres. Use Y up, X across, Z along depth. A room's `at`
is the centre of its finished floor and defaults to `[0,0,0]`. Its required
`size` contains X, Y, Z in that order. X and Z measure from one wall
centreline to the other. Y is floor to floor. To stack another storey add
this height to `at[1]`. Stacked floors are solid. Vertical travel needs a
separate connection.

| Field | Default | Meaning |
| --- | --- | --- |
| `wall` | 0.18 | Full wall thickness, shared by every room |
| `slab` | 0.16 | Floor thickness across two storeys |
| `frame` | 0.055 | Jamb, mullion and head width, also allowed per opening |
| `side` | required | `"+z"`, `"-z"`, `"+x"` or `"-x"`, outward from this room |
| `kind` | required | `"door"` for an open passage, `"window"` for fixed glazing |
| `offset` | 0 | Signed distance from wall centre, towards +X on either Z wall or +Z on either X wall |
| `width` | door 1, window 1.4 | Space between the two jambs, including any mullions |
| `height` | door 2.1, window 1.4 | Clear height above sill |
| `sill` | door 0, window 0.85 | Bottom of opening above floor. A door always has zero sill |
| `panes` | 1 | Divide a window into 1 to 16 panes across its width |

For each wall use `abs(offset) + width/2 + frame <= (span - wall)/2`.
At a T junction leave at least `wall/2` between the outside of either
frame and the junction centre. Separate adjacent openings by the total
width of their two jambs. All openings occupy distinct horizontal spans.
Keep `sill + height + frame <= size[1] - slab`. A positive sill must support
the lower frame. Use `sill: 0` for floor glazing or `frame: 0` for an
unframed opening. A flush doorway has no baseboard or lip. Give the avatar
clearance beyond its diameter and height, including the space to approach.

For the sample, the café interior is 7.82 × 3.24 × 5.82 m. The outer wall
extends 0.09 m past each centreline. The lower slab starts 0.08 m below the
floor. Its other half belongs to the ceiling of a lower storey, if present.
For a storefront whose outer face must be at Z = -14, the centre Z of this
6 m room is `-14 - 3 - 0.09`. Trim contiguous ground surfaces at the shop
front to keep two coplanar floors from shimmering.

Arrange neighbouring rectangles on matching floor and ceiling levels.
They can share full walls, partial walls or corners. Use just one declaration
for a shared opening. For separate buildings leave at least one wall
thickness between centreline footprints. Plan boundaries snap to 0.1 µm so
decimal arithmetic can describe coincident edges. Use local coordinates near
the origin for rendering.

The compiler rejects unknown keys, nonfinite values, invalid spans, duplicate
room IDs and overlapping rooms. It reports the offending field or pair, for
example `rooms[0].openings[1].height`. Use 1 to 1,024 rooms with unique
nonempty string IDs of up to 96 characters and at most 4,096 openings in the
whole plan. Absolute input lengths and coordinates can be up to 100,000 m.
Wall and slab thicknesses and aperture width and height start at 0.001 m.
Each room needs positive clear interior dimensions. Keep inputs in JSON
and recompile to modify the plan. Treat all outputs as read-only.

## Draw the shell once

Pass an illuminated Three.js scene as `scene`. A unit cube and two materials
are enough for an initial check. Use separate materials per surface for
proper albedo, roughness and normal maps in a finished world. Put furniture
inside the clear dimensions. Keep the opaque parts of the shell in every
pass so a hidden room never makes a shared wall disappear.

```js
import {BoxGeometry, MeshStandardMaterial} from 'three'
import {staticBatch} from 'saltkit-webgl/batches'

const cube = new BoxGeometry()
const solid = new MeshStandardMaterial({roughness: 0.76})
const glass = new MeshStandardMaterial({
  transparent: true, opacity: 0.14, depthWrite: false, roughness: 0.08
})
const colors = {
  floor: 0x81624e, ceiling: 0xf3ebdc, wall: 0xe7d5be,
  frame: 0x26433f, glass: 0xb9d7de, trim: 0x694532
}
const batch = staticBatch(scene)
for (const part of plan.boxes) {
  const material = part.surface === 'glass' ? glass : solid
  batch.stamp(cube, material, ...part.at, ...part.size, colors[part.surface])
}
const meshes = batch.finish()
for (const mesh of meshes) {
  mesh.castShadow = mesh.material === solid
  mesh.receiveShadow = mesh.material === solid
}
```

Each box has a centre `at`, dimensions `size`, an owning `room`, a `side`
and a `surface`. The central floor and ceiling use `-y` and `+y`. A doorway
floor carries its wall side. Each shared structural part has one owner.
Each glass box has a zero-based `portal` index. All panes of one opening
share this index. Glass is thin and transparent. Exclude it from opaque
shadow maps. Multiple overlapping transparent surfaces may need a separate
sorted draw. When using [window depth](window-depth.md) on the exterior,
skip a replaced box in the stamping loop with
`if (part.surface === 'glass' && plan.portals[part.portal].to === null) continue`.
Keep the actual panes on interior partitions and on any other windows
where the view should pass through to the furniture.

Each `plan.portals` entry describes an actual aperture with its world-space
`at`, `size`, `kind`, `side`, `room` and adjacent room `to`. A null destination
means outside. The normal component of size is the thickness of the wall.
These rectangles can locate a transom, a sign, audio or an interaction
trigger. They require no extra cameras or render targets.

## Walk through the building

```js
import {Walk, WalkWorld} from 'saltkit-webgl/walk'
const world = new WalkWorld({ground: 0})
const detach = plan.install(world, 'cafe-block')
const walk = new Walk(camera, {
  world, feet: {x: 0, z: 6}, yaw: 0, jumpHeight: 0.44
})
// Each simulation update
walk.update(input, dt)
const listenerRoom = plan.roomAt(camera.position)
```

`install` registers compact world-space boxes from `plan.colliders`. Their
`min` and `max` arrays work directly with `WalkWorld.block`. Glazed wall
sections block movement across the full wall thickness. Open doors have a
clear passage with floor support and a header. Register furniture separately.
Reserve the `prefix:integer` namespace for these blocks, or omit the prefix
for an automatic one. In large cities install the nearby buildings before
the player reaches them and detach distant colliders. `WalkWorld` checks its
active boxes during movement. The ground sampler must cover the interiors.
A pre-existing solid building collider or a pavement-only boundary can
still prevent entry.

`roomAt` returns a room ID or null. It uses nominal half-open centreline
bounds, including the lower edge and excluding the upper edge, from floor to
ceiling. Use the actual walk colliders to test an occupied point. The room ID
can also control [indoor reverb](room.md).

## Select furniture for the current eye

```js
import {View} from 'saltkit-webgl/visibility'
const view = new View()
const query = {frustum: view.frustum, into: new Set()}

// Call after updating the perspective camera. dressingByRoom maps IDs to groups.
function updateFurniture(camera, height, dressingByRoom) {
  view.update(camera, height)
  const visible = plan.visibleFrom(view.eye, query)
  for (const [id, group] of dressingByRoom) group.visible = visible.has(id)
}
```

`visibleFrom` starts inside the room or in the exterior and traverses both
directions through windows and doors. With no frustum it considers every
direction. A query keeps the starting room even when facing a blank wall.
Apertures behind a corner can fail the angular test. Narrow openings across
a straight corridor stay connected. Near-plane expansion keeps a room visible
as a camera crosses the threshold. `into` is cleared and returned, so store a
copy for comparisons between frames.

This is conservative selection for perspective views. Each traversal tests
the latest aperture cone and may keep extra rooms. Dense graphs fall back
to all rooms at a fixed work bound. Movable doors, furniture, mullions and
outdoor occluders do not prune the graph. Use the same coordinates for
eye, frustum and plan. For a second camera or reflection, combine visible
sets across cameras, or perform separate queries before each pass. Keep
shadow casters independently if hidden objects still affect a visible room.
For orthographic views keep the rooms and use regular frustum culling.

When unloading the example, release only the resources it owns.

```js
walk.dispose()
detach()
for (const mesh of meshes) {
  mesh.removeFromParent()
  mesh.dispose()
}
cube.dispose()
solid.dispose()
glass.dispose()
```

## Implementation and verification

The sorted wall sweep and window framing adapt Floorimate's
[wallPieces](https://github.com/junglebabydev/floorplay/blob/aff3959c58e74e142069b4b7132ac6fc1888ea8d/src/core/geometry.ts)
and [openingParts](https://github.com/junglebabydev/floorplay/blob/aff3959c58e74e142069b4b7132ac6fc1888ea8d/src/three/scene.ts).
The [MIT notice](https://github.com/junglebabydev/floorplay/blob/aff3959c58e74e142069b4b7132ac6fc1888ea8d/LICENSE)
is retained in `engine/room-plan.js`. Preserve legal comments when bundling.
This version splits walls at shared junctions, creates each corner once,
validates clearances and emits semantic boxes for instancing and walking.
The visibility model uses the room and aperture concept described in
[Godot's rooms and portals guide](https://docs.godotengine.org/en/3.5/tutorials/3d/portals/introduction_to_rooms_and_portals.html).
The local implementation uses a bounded queue and axis-aligned tests.
For distant buildings see [interior mapping](interiors.md).

Run `node --test spec/room-plan.test.mjs` in the source checkout. It
compares independently intersected sight lines with room selection, checks
the volume of a closed shell, walks through two doors and covers malformed
plans, shared walls and multi-storey layouts.

