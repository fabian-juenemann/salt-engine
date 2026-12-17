# Geometric sound obstruction

`engine/acoustics.js` is an optional CPU module. It imports the `three-mesh-bvh` peer alongside Three. The mixer itself has no BVH dependency. Use a short list of coarse static meshes that represent solid walls, floors and ceilings.

```js
import { Box3, Vector3 } from 'three'
import { AcousticScene } from './engine/acoustics.js'
import { Mixer } from './engine/audio.js'

const room = new AcousticScene({ maxDistance: 45, maxSegments: 3 })
room.bake([leftWall, rightWall, floor])
room.setDoor('hall', new Box3(
  new Vector3(-0.08, 0, -0.5),
  new Vector3( 0.08, 2,  0.5)
))

const audio = new Mixer({
  obstruction: room.obstruction, maxProbes: 3, probeInterval: 0.1
}).arm()
await audio.load('fan', './sound/fan.wav')
audio.play('fan', { position: fan, loop: true, group: 'world' })

function update(camera, soundScale, cartBox, doorIsOpen) {
  room.setBlocker('cart', cartBox)
  room.setOpen('hall', doorIsOpen)
  audio.update(camera, soundScale)
}

function dispose() {
  audio.dispose()
  room.dispose()
}
```

`bake(meshes)` copies each selected mesh's triangle positions into a private world-space geometry and builds one double-sided BVH. Both indexed and non-indexed draw ranges work. Source geometry, transforms, materials and Three prototypes remain available to the renderer. The bake does not traverse children or filter by visibility, transparency or groups. Pass ordinary static meshes. Skinned, morphed, batched and instanced meshes require a separate static proxy. Bake again after changing a fixed wall. A failed replacement leaves the old tree intact.

## How a query works

1. A direct segment checks world-space axis-aligned blocker boxes and closed doors, then the static walls. An earlier static hit is reused only when the current finite segment still intersects that exact triangle. A clear path is never cached. The mixer supplies a separate weak cache key for each voice.
2. A clear segment returns 0. A blocked one returns 1 unless an indirect route succeeds. Open doors are candidates in increasing order of total travel length. Both legs from listener and source to the same door center must clear the geometry. A door needs an actual opening in the wall. The two legs overlap slightly at the center.
3. A viable detour returns `1 - (1 - through) * directDistance / pathLength`. The mixer ramps its low-pass cutoff to match. This approximates a muffled sound arriving through a nearby opening. It does not simulate wave propagation, travel delay, reflections, multi-door routing or a direction change at the portal.

Use `setBlocker(id, box)` again after a box moves. Box coordinates are copied. `setDoor(id, box, open)` defaults to closed. Changes to a door invalidate static hit certificates. `remove(id)` removes either kind of box. Updates become audible on the voice's next probe.

## Budgets and inspection

| Option | Default | Scope |
| --- | ---: | --- |
| `maxMeshes` / `maxTriangles` | 512 / 100,000 | Before baking a replacement |
| `maxBlockers` / `maxDoors` | 32 / 8 | Current world boxes |
| `maxDistance` | 80 | Beyond this many world units, skip testing and return 0. Distance attenuation in the mixer still applies. |
| `maxDetour` | 12 | Maximum extra length over the direct path |
| `maxSegments` | 3 | Per query, including the direct segment. Each additional candidate needs two remaining segments. An untested route stays blocked. |
| `through` / `epsilon` | 0.32 / 0.01 | Door obstruction floor and segment endpoint margin |

With three mixer probes and three segments per query, at most nine BVH raycasts run per update. Dynamic box checks and triangle reuse can reduce that number. This limits calls, while the work inside each traversal depends on the geometry.

`room.trace(listener, source, { key, indirect: false })` requests only the direct path. Use a stable object for `key` across queries. The default allows detours. The result gives `kind`, `obstruction`, `distance`, `door`, `path`, `segments`, `rays`, `reused` and `limited`. Read `path` for successful clear or door routes. The additional `via` field snapshots the chosen door center as a world-space Vector3 or returns null for every other route. [Soundscape](soundscape.md) uses it to redirect the apparent source to the opening. `room.report()` provides current geometry counts and cumulative query counters.

Run `node --test spec/acoustics.test.mjs` for a synthetic partition with an opening, moving blockers, cache revalidation and comparison against direct Three raycasts.
