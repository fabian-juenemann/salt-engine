# Sleeping breakaway instances

BreakawayParts animates only detached pieces of an instanced mesh and stops updating matrices and terrain contacts once the debris settles.

## Break two theatre flats

Bind existing instance indices after placing them and before the first render. Coordinates are in the frame used by the height sampler. A world-space sampler needs an identity mesh transform.

```js
import { BoxGeometry, InstancedMesh, Matrix4, MeshBasicMaterial } from 'three'
import { BreakawayParts } from 'saltkit-webgl/breakaway'
import { RoadSurface } from 'saltkit-webgl/road-surface'

export const flats = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 3)
for (let i = 0; i < 3; i++) flats.setMatrixAt(i, new Matrix4().makeTranslation(i, 1, 0))
const parts = new BreakawayParts(flats, new RoadSurface()).bind('set', [1, 2])
export function drop() {
  parts.hit({ id: 'set', broken: true, speed: 6, nx: 0, nz: -1 })
}
export function step(dt) { return parts.step(dt) }
export function restore() { parts.reset() }
```

Connect `hit` to a VehicleContacts hit callback by registering the same obstacle ID in `bind`. The feedback object is consumed immediately. Each slot belongs to a single group. Duplicate break events never create duplicate moving bodies. `hits` includes unbroken contacts, `broken` counts activated groups and `moving.length` counts live pieces.

## Cost and constraints

The optional settings `bounce`, `drag`, `lift` and `gravity` default to 0.23, 6, 0.069 m and 9.81 m/s². Use short positive time intervals. This is a visual approximation for upright posts and flat panels. It samples floor height, turns pieces around their local axes and approximates rest after impact. It does not solve collisions between fragments. Allow space for motion in the mesh bounds or disable frustum culling for that one batch.

The controller saves 64 bytes per registered instance for rest matrices, reported in `bytes`. Each active step combines changed matrices into one pending component range, following the [Three.js BufferAttribute update convention](https://threejs.org/docs/pages/BufferAttribute.html). Widely separated active slots can widen the range. Group neighbouring fragments together and let this controller own their matrix writes. `reset()` restores the original matrices for broken groups. Reset external contacts separately. `dispose()` clears the controller. Mesh, geometry, material and ground remain yours.

Run `node --test spec/breakaway.test.mjs` to verify bounded uploads, sleep, reset and the six-piece road barrier.
