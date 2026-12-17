# Camera-relative coordinates

Use `WorldPoint` for distant anchors and `FloatingOrigin` for a camera that
can approach one of them. One world unit means one metre in these examples.
Geometry, child transforms, rigid bodies and path data keep their small local
coordinates. Only the root translations are rewritten before the frame.

```js
import { Group, PerspectiveCamera, Vector3 } from 'three'
import { FloatingOrigin, WorldPoint } from 'saltkit-webgl/origin'

const camera = new PerspectiveCamera(40, 16 / 9, .001, 12)
const housing = new Group() // add local geometry here
const anchor = new WorldPoint(4e16, -1.3e16, 2.4e16)
const eye = anchor.clone().add(new Vector3(0, 0, .062))
const frame = new FloatingOrigin().add(housing, anchor)
const target = new Vector3()

frame.update(eye, camera)
camera.lookAt(frame.toLocal(anchor, target))
console.log(housing.position.z) // approximately -0.062

// Convert a camera-relative hit back into world coordinates.
const hit = frame.toWorld(new Vector3(.003, 0, -.062))
console.log(hit.relativeTo(anchor).x) // approximately 0.003

frame.dispose()
```

## Updating a view

1. Store a `WorldPoint` for each root and the camera. Add the root under an
   identity parent and register it with `frame.add(root, point)`. Registration
   borrows the point. Mutating it moves the root on the next update. Adding
   the same root again replaces its anchor.
2. Integrate small motions with `point.add({ x, y, z })`. For a fixed local
   offset from an orbiting parent, use `point.copy(parent).add(offset)`.
   Rotate the offset first if it belongs to a rotated local frame.
3. Call `frame.update(eye, camera)` once before rendering. It snapshots the
   eye, zeros the camera position, updates all root translations and leaves
   rotations intact. Orient the camera in this new frame. Update world
   matrices before culling, projecting or picking outside the renderer.
4. `frame.toLocal(point, outVector)` and `frame.toWorld(vector, outPoint)`
   use that eye snapshot. Optional outputs avoid per-frame allocations.
   A local vector here is in world axes relative to the camera. Apply the
   view matrix separately for camera axes.
5. `remove(root)` detaches one binding. `dispose()` releases all bindings.
   The caller still owns the roots and their resources.

## Precision and scope

Each component has a safe integer cell and a double-precision remainder in
`[-32768, 32768)`. `WorldPoint.cellSize` is 65,536. Cell indices from
`-(2^52 - 1)` to `2^52 - 1` allow an exact integer difference between either
end. `getCell()` and `getOffset()` return copies or write into a supplied
`Vector3`. For a lossless round trip use `setCell(cx, cy, cz).add(offset)`
with the saved components. `set(x, y, z)` accepts ordinary finite coordinates.
A single JS number such as `4e16 + .001` has already lost the millimetre
before calling the API. Split large and small translations at their source.

`a.relativeTo(b, out)` computes the signed displacement `a - b` on the CPU.
The result is a conventional vector whose precision declines with distance.
Use a short near/far range for local triangles. The [orbital example](cosmos.md)
draws a planet and stars separately at the far depth. Very distant anchors
still need an appropriate visibility and level-of-detail policy.

Use unparented cameras and roots with identity parents, standard TRS matrices
and normal world-matrix updates. A custom root matrix with shear will be
recomposed from TRS. A second view needs another update before its render.
Shared physics, shadow maps and temporal reprojection need their own stable
frame or the corresponding camera-motion correction.

## Checks and background

`node --test spec/origin.test.mjs` checks signed cell crossings, one-micrometre
displacements through a large round trip, manual matrices, invalid input and
1,001 projected samples with float32 camera-relative inputs. The browser
test in `tools/check-cosmos.mjs` compares real framebuffer bytes before and
after moving the same apparatus across a cell boundary.

For comparison, [Cesium EncodedCartesian3](https://cesium.com/downloads/cesiumjs/releases/b22/Documentation/EncodedCartesian3.html)
encodes high and low parts for vertex buffers. The implementation here was
written independently. It keeps whole cells and offsets on the CPU and sends
the final relative transforms through Three's regular object matrices.
