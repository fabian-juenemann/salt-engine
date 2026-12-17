# Vehicle contacts with roadside objects

`VehicleContacts` sweeps a car's rectangular footprint through one fixed simulation step. Use upright circles for poles and tree trunks, or rotated boxes for guardrails, crates and parked vehicles. The same contact can change the car's motion, mark its body with [Dents](./dents.md) and trigger a visual effect. The module has no runtime imports and creates no render objects.

## A complete first drive

Use VehicleContacts to catch fast cars against poles and rotated rails, apply contact impulses and report local dents or breakaway props. This ES module runs without a canvas. The car meets a light marker and then a solid rail. Run the contact handler at physics frequency. Render separately with `car.sample(pose)` and reuse the pose object.

```js
import {Vehicle} from 'saltkit-webgl/vehicle'
import {VehicleContacts} from 'saltkit-webgl/vehicle-contacts'

const events = []
const world = new VehicleContacts({
  onHit(hit) {
    events.push({id: hit.id, time: hit.time, speed: hit.speed, broken: hit.broken})
  }
})
const marker = world.add({x: 0, z: 3, radius: .15, breakSpeed: 2, damping: .03})
const rail = world.add({x: 0, z: 8, width: 12, length: .12, minY: .35, maxY: .85})
const trunk = world.add({x: -5, z: 6, radius: .28})
const car = new Vehicle({afterStep: world.afterStep}).reset({speed: 15})
for (let frame = 0; frame < 36; frame++) car.advance(1 / 60)
console.log(events, world.active(marker), world.active(rail), world.active(trunk))
```

Expect a break event for the marker followed by a solid impact at the rail. The active flags are false, true and true. Register the actual visible models in the same world coordinates. Keep their meshes and the returned numeric IDs in your scene.

## Attach to an existing driving simulation

A [Vehicle](./vehicle.md) can have one `afterStep` function. Use the bound `world.afterStep` directly or compose it with existing hooks. Call `world.resolve` first and exactly once for each active fixed step. It reconstructs the beginning of that step from the integrated pose, velocity, yaw rate and duration. Any earlier change to those values would alter the swept path.

The following module accepts an existing vehicle, a compatible body mesh and a map from obstacle ID to visible object. A borrowed hit is valid only during the callback. Consume its point immediately or copy its arrays before storing it. Queue deferred effects with numeric values.

```js
import {VehicleContacts} from 'saltkit-webgl/vehicle-contacts'
import {Dents} from 'saltkit-webgl/dents'

export function attachRoadside(car, body, objects) {
  const dents = new Dents(body, {radius: .88, depth: .32, damage: true})
  const previous = car.afterStep
  const world = new VehicleContacts({
    onHit(hit) {
      dents.impact(hit.point, hit.inward, hit.severity)
      const object = objects.get(hit.id)
      if (hit.broken && object) object.visible = false
    }
  })
  car.afterStep = (vehicle, h, time) => {
    world.resolve(vehicle, h, time)
    previous?.call(vehicle, vehicle, h, time)
  }
  return {
    world,
    restart() {
      world.reset()
      dents.reset()
      for (const object of objects.values()) object.visible = true
      car.reset()
    },
    dispose() {
      car.afterStep = previous
      world.clear()
      dents.dispose()
    }
  }
}
```

Call `world.add` for each placed object and populate the map after attachment. Use one controller per vehicle body. The driving example already owns a damage controller through `DriveCar.impact(point, inward, severity)`. Call that method directly in its handler. Avoid a second controller for the same mesh.

The solver runs on active simulation steps. Call `car.wake()` when activating a nearby obstacle under a sleeping car. With a custom `afterStep` hook, use the entering wheel samples for ground effects such as [terrain tracks](./terrain-scars.md). Vehicle synchronizes wheel XZ with the final corrected pose after the hook. Let the following fixed step resample road height and suspension. Keep hit callbacks synchronous. Queue respawns and other physics changes until the step is complete.

## Match the coordinate frames

All lengths are metres and angles are radians. The horizontal world axes are X and Z. Y points up. With yaw zero a car faces +Z, and +X is the driver's left. Positive yaw rotates +Z toward +X. Use the same convention for boxes.

| Field | Frame and meaning |
| --- | --- |
| `car.state.x, y, z` | World centre of gravity. Its local body coordinates are `[0, car.cg, 0]`. |
| `width, length` | Full dimensions along local X and Z, centred beneath the CG for a vehicle, or about the supplied XZ centre for a box. |
| `bottom, top` | Vehicle heights above the local road origin. World bounds are the instantaneous CG height minus `car.cg` plus each limit. |
| `minY, maxY` | Absolute world elevations for an obstacle. Either may be omitted for an open extent. |
| `hit.x, y, z` | World point on the vehicle at the resolved contact. Solid contacts include a 0.05 mm separation allowance. |
| `hit.nx, 0, hit.nz` | Horizontal unit normal pointing from the obstacle into the car. Negate it for the direction away from the car. |
| `hit.point` | Local point for a metre-scale mesh whose road-level origin lies directly below the CG at rest. |
| `hit.inward` | Unit direction into the same local mesh. A centred front hit gives approximately `[0, 0, -1]`. |

The local conversion inverts the car's YXZ Euler rotation, including pitch and roll. A translated or scaled submesh needs a further transform into its undeformed geometry coordinates. Use the world point for sound and particles. A tilted body still uses an upright collision footprint. The optional vertical interval filters contacts throughout the sweep. A bridge deck, ramp or ground plane that supports the wheels belongs in the [road sampler](./road-surface.md).

## Tune reactions and events

`add({x,z,radius})` creates a circle. `add({x,z,width,length,yaw})` creates an oriented box with yaw defaulting to zero. Both accept `minY`, `maxY`, `breakSpeed` and `damping`. Provide positive dimensions. Obstacle IDs start at zero and remain stable until `clear()`. Inputs are copied into the index. Moving a Three.js mesh does not move its static obstacle.

| Setting | Default | Effect |
| --- | ---: | --- |
| Vehicle `width`, `length` | 1.88, 4.44 | Full horizontal footprint. Match the body shell. |
| Vehicle `bottom`, `top` | .16, 1.66 | Upright overlap limits. |
| `restitution` | .08 | Solid bounce fraction, 0 to 1. Speeds below 1 m/s settle without bounce. |
| `friction` | .25 | Limit on tangential impulse at compression, 0 to 1. |
| `minSpeed` | .45 | Incoming normal speed needed for an ordinary notification, in m/s. |
| `cooldown` | .15 | Seconds between notifications for one vehicle and one obstacle. Contact response continues. |
| `fullSpeed` | 16 | Normal speed reaching severity one on a solid obstacle. |
| Obstacle `breakSpeed` | Solid | Incoming normal speed in m/s that disables an obstacle before its break callback. |
| Obstacle `damping` | .15 | Fraction of the stopping impulse applied on breakthrough, 0 to 1. Use a small value for a light marker. |

`hit.speed` is closing speed at the contact including angular motion. `hit.impulse` is the magnitude of the normal impulse in N s. Severity is closing speed divided by `fullSpeed`, multiplied by damping on a breakthrough, and capped at one. Use `hit.broken` to hide or replace a prop. A break event bypasses the notification threshold and cooldown. A zero-damping break can have zero severity. Static overlap correction alone is silent.

`hit.time` is the simulation time in seconds at impact. `hit.fraction` is the corresponding fraction of the current fixed step. Multiple hits within one step arrive in time order. `resolve` returns the number of resolved contacts, including silent corrections. For a solid head-on approach, the normal impulse uses the midpoint of the shared bumper span. An off-centre strike acts through its actual lever arm via `vehicle.impulse`. A break frees the path immediately. The application owns the released object's movement, sound and lifetime.

## Bound CPU and storage

| Option | Default | What to watch |
| --- | ---: | --- |
| `cellSize` | 8 | Metres per sparse grid cell. Small cells trade local candidates for more links. |
| `maxObstacles` | 32,768 | Maximum registered obstacles, including inactive shapes. |
| `maxLinks` | 131,072 | Maximum references from cells to shapes. Long rotated boxes use a clipped strip. |
| `maxContacts` | 4 | Between 1 and 16 contacts per step. A dense cluster may need more. |

Inspect `count`, `cells`, `links` and `bytes` after construction. The byte count includes typed-array capacity for obstacle data, the grid, links and contact vectors. It excludes JavaScript objects, sparse per-car cooldown maps, models and graphics memory. Storage grows on insertion. Invalid shapes or exhausted budgets throw before changing the index.

`candidates` counts active shapes considered in the latest call. `tested` counts those needing a geometric sweep. A candidate is visited once per sweep even if it spans many cells. A further impact in the same step starts another sweep. Outside the entire occupied rectangle there are zero candidates. Extremely long sweeps can fall back to one linear scan when they would visit more cells than a full scan costs.

One world can serve several cars sequentially if their footprints match. Cooldowns are separate per car. A broken or disabled shape is inactive for all of them. Use `active(id)` and `setActive(id, enabled)` for a single prop. `reset()` reactivates all shapes and clears cooldowns. `clear()` releases the index and invalidates IDs. Moving car pairs, stacked boxes and vertical collision response need another solver.

If `limited` is true, the solver clamped the remaining horizontal motion after exhausting the contact budget or the 32-iteration search for a certified impact. Vertical suspension time still advances. An unresolved interval produces no synthetic damage. Use the default 120 Hz vehicle steps, avoid coincident barriers and monitor the flag before increasing `maxContacts`.

The source workspace includes `node --test spec/vehicle-contacts.test.mjs` and an optional `node spec/vehicle-contacts.test.mjs --bench`. The latter times four CPU cases with 15,000 mixed obstacles. The fixture reserves 2,162,736 typed-array bytes across 17,953 occupied cells. The browser's rendering budget needs a separate measurement.

Use `node spec/vehicle-contacts.test.mjs --sweep` for a 150,000-path CPU comparison. Each path is checked against an independent Three.js shape pair at up to 65 evenly spaced times. If only the sweep detects a hit, the test also checks the event fraction with 1.1 micrometres of tolerance. The shorter default run uses 480 paths.

## Implementation references

The narrow phase uses a circle-to-box closest point or four separating axes for two oriented rectangles. Conservative advancement follows the principle in [Erin Catto's continuous collision notes](https://box2d.org/files/ErinCatto_ContinuousCollision_GDC2013.pdf). A second bound rotates the separating plane with the car during difficult glancing passes. [Rapier's JavaScript CCD guide](https://rapier.rs/docs/user_guides/javascript/rigid_body_ccd/) explains the tradeoff between motion clamping and additional sweeps.

The effective mass accounts for angular leverage, following the [Box2D contact solver](https://github.com/erincatto/box2d/blob/main/src/contact_solver.c). The index uses the cell-size tradeoff described in [Chipmunk2D's spatial hash guidance](https://github.com/slembcke/Chipmunk2D/blob/master/doc-src/chipmunk-docs.textile). The independent CPU checks sample contacts with [Three.js OBB](https://threejs.org/docs/pages/OBB.html). These projects informed the implementation. No additional physics package is required.
