# Lane traffic

`Traffic` simulates vehicles on directed 3D polylines. It owns positions and timing. The game owns meshes, audio and effects. Use world units and seconds. Use [NavGrid](navigation.md) for free movement on a floor.

## Join two approaches to one exit

This example uses three lanes with matching endpoints. Pass the camera's world position as `eye`. The game's `draw` function receives one slot and a borrowed pose. Hide unused slots from `count` onward after each frame.

```js
import { Traffic } from './engine/traffic.js'

const traffic = new Traffic({ seed: 7, near: 30, far: 180, maxActive: 48 })
traffic.addLane('west', [[-60, 0, 0], [0, 0, 0]])
traffic.addLane('south', [[0, 0, -60], [0, 0, 0]])
traffic.addLane('exit', [[0, 0, 0], [30, 2, 0], [80, 2, 0]], { limit: 9 })
traffic.connect('west', 'exit', { priority: 1 })
traffic.connect('south', 'exit')

const route = traffic.route('west', 'exit')
if (route.length) traffic.add({ id: 1, route, distance: 25, speed: 8 })
traffic.add({ id: 2, lane: 'south', distance: 25, speed: 8 })

function frame(dt, eye, draw) {
  const count = traffic.update(dt, eye)
  for (let i = 0; i < count; i++) draw(i, traffic.at(i))
  return count
}
```

`distance` is **rear bumper** arc length. Place the vehicle origin there with its nose along local +Z. For Three.js use `mesh.position.set(p.x, p.y, p.z)` and `mesh.rotation.set(-p.pitch, p.yaw, 0, 'YXZ')`. A centered mesh can be a child offset by half its length. `dx, dy, dz` give the forward unit tangent. A standalone `new Lane(points).sample(distance, out)` clamps to the endpoints and uses the outgoing tangent at joints. Position is continuous, heading can change abruptly. Supply enough vertices for smooth curves.

## Routing

- IDs are safe integers or nonempty strings. `addLane` accepts XYZ triples, objects with XYZ fields or a reusable `Lane`. Consecutive points must be distinct. Link endpoints must match within `1e-6` world units. The default speed limit is 14.
- `add({ id, lane })` starts at rest with length 4 and cruise speed 14. It returns false for a closed lane or insufficient space. Invalid IDs, duplicates and malformed routes throw. `remove(id)` releases any reservation.
- Without a route, vehicles pick an open outgoing link using its positive `weight`, default 1. Decisions are seeded per vehicle ID. Construct links in a consistent order for repeatable results.
- `route(from, to, { length, cruise })` returns lane IDs including both ends or `[]` when unreachable. Each turn costs `penalty` seconds plus time to travel the receiving lane at the lower of its limit and cruise speed. The source lane contributes zero. Closed destinations and lanes shorter than length plus gap are excluded. The query ignores congestion, barriers and priority. Call this synchronous planner when a destination or network changes. [Source, comparison and license](navigation.md#source-and-license) cover the adaptation from Yuka.
- An explicit `route` starts on the current lane and ends at the final lane's stop line. `setRoute(id, ids)` replaces the remaining itinerary. Pass `null` to restore automatic choice. A committed turn returns false until the rear bumper crosses the join. Keep empty search results out of `add` and `setRoute`.
- `close(id)` stops new entries. Current occupants and committed turns drain. Uncommitted automatic choices may change. Explicit routes wait for `close(id, false)` or a replacement itinerary. `barrier(id, distance)` sets one temporary stop line measured from the lane start. It returns false if the line would intrude into reserved bumper space. Vehicles beyond the line keep moving. `barrier(id)` clears it.

## Spacing and time

The default bumper `gap` is 2. A moving follower also targets `headway` of 0.65 seconds. Vehicles accelerate at up to 2.5 and normally brake at up to 5 world units per second squared. A safety check caps movement to available arc length and at most one lane transition per tick. Sudden hazards and unsafe starting speeds can force harder braking. Inspect `stats.hardBrakes` and `stats.transfers` after each advance.

Only the leading vehicle on an approach bids for a receiving lane. Higher link `priority` wins, with one extra point per four seconds waiting. Ties use estimated arrival and then vehicle ID. A turn gains exclusive entry when stopping before the join is no longer practical. Model conflicting approaches with a shared receiving lane. Geometrically crossing independent lanes have no collision test. Sharp bends can also reduce physical clearance between meshes. Dense cycles can gridlock, and a terminal vehicle stays parked until removed.

`advance(dt)` simulates all vehicles at `hz: 30` and runs at most `maxSteps: 5` ticks per call by default. Surplus whole steps accumulate in `stats.droppedTime`. Use `dt = 0` while paused. `travelled` is cumulative distance since spawn. Vehicles continue moving offscreen. Fixed ticks do not interpolate poses.

## Rendering and lifetime

`view(eye)` skips lanes whose bounds lie outside `far`, then selects the nearest `maxActive` vehicles. Defaults are 40 for `near`, 220 for `far` and 128 slots. `update(dt, eye)` combines advance and view. Both view calls return `activeCount`. `at(i)` yields a reused pose in nearest-first order with `range` and `lod` equal to `'near'` or `'mid'`. A slot can change vehicle IDs between frames. Use stable IDs for persistent effects. A new advance, spawn or removal invalidates the slot list. `sample(id, out)` reads any vehicle independently, always returning `lod: 'off'` and infinite range, or `null` for an unknown ID.

The tick and view loops reuse lists, poses and a selection heap. Pass existing observer and output objects. Omitting `out` in `sample` creates a result object. Route searches, network edits and spawns can allocate. A slot cap limits drawing. Simulation still scales with the whole fleet and view checks every vehicle on candidate lanes. `dispose()` releases all traffic state.

## Acceptance checks

Run `node --test spec/traffic.test.mjs` for route costs, closure handling, priority aging, braking, join clearance, frame-rate agreement and seeded changes. `node tools/nav-bench.mjs` records [local CPU measurements](../checks/navigation.json) for 4,096 vehicles on 64 independent loops, 256 lanes and at most 64 visible slots. It checks continued offscreen progress, nearest-first output, minimum final spacing and a five-step limit after a one-second stall. Times cover simulation and pose selection on the named machine. Browser rendering and GPU costs are outside this run.
