# Box visibility for static draws

BoxVisibility tests a group of draws against one local frustum and reuses the result while camera and group remain stationary.

## A row of museum display cases

```js
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera } from 'three'
import { BoxVisibility } from 'saltkit-webgl/box-visibility'

export const gallery = new Group()
const glass = new MeshBasicMaterial()
const geometry = new BoxGeometry(2, 1, 1)
for (const x of [0, 5, 10, 15]) {
  const box = new Mesh(geometry, glass)
  box.position.set(x, 1, -6)
  gallery.add(box)
}
const visibility = new BoxVisibility(gallery)
const camera = new PerspectiveCamera(50, 1, .1, 100)
export const draws = visibility.update(camera)
```

The example enables one of four direct children. Call `update(camera)` after camera controls and before each draw. Recompute the projection matrix after lens changes. The test transforms the frustum, so the entire group can move without rebuilding its boxes. The [Three.js frustum reference](https://threejs.org/docs/pages/Frustum.html) describes the primitive intersection test.

## Custom motion

- Default bounds use the local matrix of each ordinary mesh and a cached geometry box. For instancing, custom vertex motion or nested groups, supply a callback returning one `Box3` or a nonempty array of boxes in group coordinates. Every pose must fit. Disable the affected mesh's own sphere test if its sphere omits that motion.
- `pivotBounds(geometry, { minY, maxY, extraX, extraZ, stretch, pad })` reads **actual local XZ** pivots from floating-point UVs. Consecutive vertices with the same pivot form a run. One box covers each run through a full turn. The radius is `hypot(abs(dx) + extraX, abs(dz) * stretch + extraZ) + pad`. Provide the vertical limits in group coordinates. Use unencoded ribbon pivots here. Signed fabric flags need decoding first.
- This controller owns direct child visibility while active. Call `restore()` before manual changes, then `rebuild()` after editing children or their local transforms. Recompute stale geometry bounds separately. Omitted cameras and array cameras restore the original visibility. `dispose()` restores flags and forgets the children without releasing their resources.

The work per changed view scales with the number of boxes. Each draw stops at the first positive test. Prefer a few tight bounds for long, sparse rows. Measure triangles submitted as well as CPU time. The controller does no occlusion testing.

Run `node --test spec/box-visibility.test.mjs spec/formula-harbour.test.mjs` to check moving cameras, original flags and the motion bounds on the full harbour.
