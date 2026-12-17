# Hanging cloth

`Cloth` simulates a small hanging surface on the CPU and exposes one indexed Three.js `BufferGeometry`. Put the fabric, its anchors, the wind and all colliders in the mesh's local coordinates. The examples use meters, seconds and positive Y up.

## Recipe

```js
import { DoubleSide, Mesh, MeshStandardMaterial, Sphere, Vector3 } from 'three'
import { Cloth } from './engine/cloth.js'

const ball = new Sphere(new Vector3(0, 1.12, 0.58), 0.24)
const cloth = new Cloth({
  cols: 24, rows: 14, width: 2.3, height: 1.3,
  origin: [0, 2, 0], pins: 'top', quality: 'medium',
  ground: 0, spheres: [ball],
  wind(t, out) {
    out.set(0.8 * Math.sin(1.7 * t), 0.2, 1.7 + 1.15 * Math.sin(2.15 * t))
  }
})
const material = new MeshStandardMaterial({ color: 0x818e98, roughness: 0.9, side: DoubleSide })
const sheet = new Mesh(cloth.geometry, material)
scene.add(sheet)

function frame(dt, elapsed) {
  ball.center.x = 0.42 * Math.sin(0.9 * elapsed)
  ball.center.z = 0.4 + 0.18 * Math.cos(2 * elapsed)
  cloth.advance(dt)
}

function leaveScene() {
  sheet.removeFromParent()
  cloth.dispose()
  material.dispose()
}
```

`origin` is the top center of the flat sheet. Columns progress along +X and rows down Y. Front normals initially point along +Z. `cols` and `rows` count vertices, including boundaries. Wind is a velocity. The force depends on its speed relative to each particle along the fabric normal. A varying Z component will move a front-facing sheet.

Pass the elapsed frame delta to `advance`, or `domains.world.delta` if using the time domains module. The solver runs at 60 ticks per simulated second. The return value is the fractional tick remainder. An update accepts at most 0.25 seconds and by default processes up to three ticks. `report().dropped` records discarded time in seconds.

## Grab a point

Use the UV from a Three raycast on the sheet. Project later pointer rays onto a drag plane through the initial hit, and pass their world-space intersections to `move`. The saved offset prevents the selected grid point from snapping to the triangle hit.

```js
const hand = new Vector3()
const offset = new Vector3()
const local = new Vector3()
let held = -1

function down(hit) {
  up()
  held = cloth.uvIndex(hit.uv.x, hit.uv.y)
  cloth.point(held, hand)
  offset.copy(hand).sub(sheet.worldToLocal(local.copy(hit.point)))
  cloth.grab(held, hand)
}
function move(worldPoint) {
  if (held < 0) return
  sheet.worldToLocal(hand.copy(worldPoint)).add(offset)
}
function up() {
  if (held >= 0) cloth.release(held)
  held = -1
}
```

Call `up` on pointer cancellation too. A temporary grab overrides a permanent pin. Releasing restores the original anchor, including any movement it made during the drag. `unpin(index)` removes a permanent attachment. Use `pins: 'corners'`, `'none'` or an array of vertex indices to change the starting attachments.

`cloth.index(col, row)` uses zero-based coordinates. `pin(index)` fixes a point where it is. Pass a live vector or a callback for an animated hook. The wind, gravity and hook callbacks receive simulation seconds and a reusable vector. Write into the vector or return another XYZ vector or triple. Do not retain the scratch vector.

```js
cloth.pin(cloth.index(0, 0), (t, out) => out.set(-1.15, 2 + 0.02 * Math.sin(t), 0))
```

## Tuning and costs

| Control | Default | Effect |
| --- | --- | --- |
| `quality` or `setQuality(value)` | `'medium'` | Low, medium and high use 2, 4 and 6 short steps per tick. An integer from 1 to 12 selects a custom count. |
| `stiffness`, `shear`, `bend` | 1, 0.72, 0.18 | Structural, diagonal and two-hop distance constraints. Stiffness is positive up to 1. Shear and bend accept 0 to disable the corresponding sweeps. |
| `gravity`, `drag`, `damping` | [0, -9.81, 0], 0.85, 2.6 | Acceleration, response to moving air and velocity decay per second. `maxSpeed` limits predicted free motion to 18 units per second. |
| `ground`, `thickness`, `friction` | 0, 0.005, 0.22 | Floor height, contact offset and tangential velocity loss. Set `ground: null` to disable the floor. |
| `sleepSpeed`, `sleepAfter` | 0.018, 0.45 | Sleep when every particle stays below the speed threshold for this many seconds. `sleep: false` disables automatic sleep. |
| `maxSpheres`, `maxBytes` | 8, 2,097,152 | Limits on external colliders and allocated typed-array data. The index buffer allows up to 65,535 vertices. |

Each short step predicts motion, visits each XPBD distance constraint once, limits tension down hanging columns and projects contacts. The upper hem gets extra support between taut anchors. Bend uses a two-edge chord approximation. Inputs are sampled once per fixed tick. Live anchors and spheres interpolate over its short steps. Keep the same `Sphere` object when moving it. Sleeping sheets still sample inputs and wake when a hook, collider, ground or force changes. `sleep()` clears motion and `wake()` resumes the solver explicitly.

The hot loops reuse flat buffers. A central-difference pass updates normals, culling bounds and the sleep test. Treat the position, normal and inverse-mass arrays as read-only. `point(i, target)` copies a point without allocating when given a target. Call `report()` outside the frame loop to inspect peak relative edge extension, particle penetration and costs.

| Grid | Triangles | Typed arrays | Dynamic position and normal data |
| --- | ---: | ---: | ---: |
| 24 × 14 | 598 | 24,032 B | 8,064 B |
| 64 × 32 | 3,906 | 146,636 B | 49,152 B |

Figures use the default eight collider slots and exclude JavaScript object overhead and GPU memory. Start with the smaller grid. Move to a denser one for close views or small colliders.

## Contact limits and verification

Contacts act on free particles. A margin based on the cell diagonal reduces clipping between vertices on coarse grids. Anchors take priority. Very fast movement, tiny spheres, sharp folds or overlapping colliders can still cause surface clipping. There is no self-collision, general triangle collision or force returned to the sphere.

Run `node --test spec/cloth.test.mjs` for solver and interaction tests. Run `node tools/cloth.mjs` to regenerate [the CPU timing and geometry report](../checks/cloth.json). Each case warms up, measures 360 fixed ticks with moving wind and one sphere, then repeats the motion and checks every indexed triangle against the sphere. The report includes median and 95th percentile step times, maximum relative edge extension, minimum surface gap, penetration, and a separate floor drop. Rendering and diagnostic scans are outside the timed interval.
