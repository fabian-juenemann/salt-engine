# Horizontal navigation

Use one `NavGrid` per floor and clearance radius. It accepts objects with world `x` and `z` coordinates, including Three.js vectors. The game owns movement, vertical placement and collision response. For vehicles that follow connected 3D lanes use [Traffic](traffic.md).

## A door that can close

This example advances one actor along the route. Call `step(dt)` with elapsed seconds. When a door closes during a crossing, the game must either delay closing it or move a trapped actor back onto clear ground before calling `replan()`.

```js
import { NavGrid } from './engine/navigation.js'

const grid = new NavGrid({ width: 96, depth: 64, cellSize: 0.25, radius: 0.3 })
const actor = { x: 2, z: 8 }
const goal = { x: 21, z: 8 }
grid.block('wall', { minX: 10, minZ: 0, maxX: 11, maxZ: 7 })
grid.block('pier', { minX: 10, minZ: 9, maxX: 11, maxZ: 13 })
const route = grid.request(actor, goal)
let next = 1

function door(closed) {
  if (closed) grid.block('door', { minX: 10, minZ: 7, maxX: 11, maxZ: 9 })
  else grid.remove('door')
}

function replan() {
  route.replan(actor)
  next = 1
}

function step(dt) {
  if (route.status === 'stale') replan()
  grid.update(1024)
  const target = route.points[next]
  if (!target) return
  const dx = target.x - actor.x, dz = target.z - actor.z
  const distance = Math.hypot(dx, dz)
  if (distance <= dt * 3) {
    Object.assign(actor, target)
    next++
  } else {
    actor.x += dx * dt * 3 / distance
    actor.z += dz * dt * 3 / distance
  }
}
```

For many actors, enqueue all replans, call `grid.update(work)` once, then move actors whose routes are ready. Stop following a route if another system displaces the actor. Replan from its new position.

## Geometry and costs

- `width` and `depth` count cells, with at most 1,048,576 total. The lower corner `x, z` defaults to zero. `cellSize` defaults to one. Upper bounds are exclusive. Use a local origin if a cell is too small to represent reliably at the world's coordinates.
- `block(id, bounds)` inserts or moves one axis-aligned rectangle. Use a nonempty string or safe integer ID. Rectangles can overlap. `remove(id)` returns whether a rectangle was present. A rectangle moved fully outside the grid removes its earlier footprint. Each edit costs work proportional to the affected cells.
- `radius` expands rectangles in both axes and reserves an inner border around the world. The grid blocks entire cells overlapped by the expanded area. This conservative approximation can close narrow passages. Use smaller cells to preserve them. Grid coordinates within `1e-10` of a grid line are treated as aligned.
- `walkable(point)` checks occupancy. `visible(a, b)` checks the entire segment, including both sides of an internal grid line and both cells adjacent to a corner. Touching a blocked cell fails. These queries are synchronous.
- `find(a, b)` finishes immediately on the calling thread. A clear direct segment skips A*. Otherwise an eight-neighbor search uses orthogonal cost 1, diagonal cost `sqrt(2)` and the octile heuristic. Smoothing probes progressively longer shortcuts, then refines a blocked interval. It guarantees clear segments but may miss a globally shorter route. Pass `{ smooth: false }` for the grid path with exact endpoints.

## Scheduling and lifetime

`request(a, b)` returns a route immediately. `update(work = 256)` shares the budget across queued routes in arrival order and returns units spent. One unit starts a search, advances a grid crossing, pops a node and checks up to eight neighbors, follows one parent, or advances a smoothing decision. Heap operations depend on frontier size. The budget limits operations, so milliseconds vary. The first obstructed search allocates its arrays. The resident grid uses 4 bytes per cell, rising to 36 with the search arrays. `bytes` excludes JavaScript objects and the temporary second planner that `find` can create during an active queued search.

| `route.status` | What to do |
| --- | --- |
| `pending` | Keep updating. A changed grid automatically restarts the running search. |
| `ready` | Follow `points` including the original start and goal. Identical endpoints give one point. `length` is in world units. |
| `blocked` | Wait for an edit or change the start or goal with `replan(from, goal)`. |
| `stale` | A raster edit occurred anywhere. Replan from the current actor position. |
| `cancelled` | `cancel()` removes a request. `grid.dispose()` cancels all routes and releases grid storage. |

Read `route.points` each step. It is empty outside `ready`. Earlier array references remain snapshots. `work` includes automatic restarts and `visited` counts expanded cells in the latest attempt. Manual `replan` resets both. Avoid writing moving crowds into this grid every frame. Continuous topology changes can prevent a queued search from finishing.

## Acceptance checks

Run `node --test spec/navigation.test.mjs spec/traffic.test.mjs` and `node tools/nav-bench.mjs`. Tests compare grid costs with independent Dijkstra, check contact against closed rectangles and exercise 60 mid-search door closures. The CPU check requires clear smoothed segments, no more than 256 operations per update, a blocked route after closing a gate and a ready route after reopening. [Local measurements](../checks/navigation.json) include both per-update time and the sum of those updates per path. A path needing 45 updates has 45 frames of latency if you run one such update per frame. Increase the shared budget if that delay is too long.

## Source and license

The grid planner is local. `LaneSearch.search` and `getPath` in [traffic.js](../engine/traffic.js) and the reference comparison in [traffic.test.mjs](../spec/traffic.test.mjs) adapt [Yuka's Dijkstra implementation](https://github.com/Mugen87/yuka/blob/10591304811222d6856020d5de129b39ef43b58d/src/graph/search/Dijkstra.js#L57-L166). The lane planner settles the source immediately, reuses typed arrays, decreases a queued cost in place and reverses the predecessor chain once. Its heap is local. No Yuka runtime is needed.

The four-lane regression includes a cycle and a cheaper route discovered later. Both searches select `0, 2, 1, 3` at cost 3. The reference uses Yuka's frontier rules with a sorted queue to count operations. It records six queue insertions and three entries at peak. The lane planner records four insertions, one in-place decrease and two entries at peak. These counts apply to that graph. They do not measure upstream runtime.

Keep the [original MIT notice](https://raw.githubusercontent.com/Mugen87/yuka/10591304811222d6856020d5de129b39ef43b58d/LICENSE) with copies of the adapted code.

```text
The MIT License

Copyright © 2023 Yuka authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
