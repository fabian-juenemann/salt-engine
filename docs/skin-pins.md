# Surface pins and weighted sampling

Bind small details to moving triangles once, then stream changed anchor coordinates from a posed CPU mesh.

Import `SurfacePins` or `weightedSurface` from `saltkit-webgl/skin-pins`. Both expect indexed triangles with packed local XYZ Float32 positions and Uint16 or Uint32 indices. Keep the underlying arrays and index order stable. Neither utility owns a mesh, timer or renderer.

## Attach a beacon to a folding panel

The fourth vertex of this square moves while the opposite edge stays fixed. The beacon is a single point in the same coordinate system.

```js
import {BufferAttribute, BufferGeometry, PlaneGeometry, Points, PointsMaterial, Vector3} from 'three'
import {SurfacePins} from 'saltkit-webgl/skin-pins'

const panel = new PlaneGeometry(1, 1)
const roots = new BufferAttribute(new Float32Array(3), 3)
const beacon = new Points(new BufferGeometry().setAttribute('position', roots),
  new PointsMaterial({size: 0.02}))
beacon.frustumCulled = false
const pins = new SurfacePins(panel, roots, {
  area: [-0.5, -0.5, 0.5, 0.5], lift: 0.001, trackVersion: true
})
if (!pins.project(0.25, -0.25, new Vector3())) throw Error('Missing panel')
pins.update()
function fold(z = 0.1) {
  const pos = panel.getAttribute('position')
  pos.setZ(3, z)
  pos.needsUpdate = true
  return pins.update()
}
fold()
```

Add `beacon` alongside the panel mesh. For larger sets, supply conservative bounds in place of disabling culling. Release your geometries and materials on teardown.

## Choose a binding

- `new SurfacePins(surface, roots, options)` writes to dedicated, non-interleaved Float32 XYZ attributes. Supply `guide` with the same capacity for rotating tangents. Create pins before the first upload.
- `area` is a local XY rectangle. `project(x,y,out)` appends the front-facing triangle with the largest local Z at that point. A miss returns false and keeps `count` unchanged. Set `minDepth` or filter triangles with `accept(i,j,k)`. `lift` shifts along +Z. The optional lookup grid defaults to 32 by 8 cells.
- `edge(i,j,t,out)` interpolates a pair of vertices for a fold, eyelid or seam. Use `t` in [0,1]. Both placement methods write the rest position into `out`. The new slot is `pins.count - 1`. Call `hinge(restY,restZ)` immediately after a placement to rotate the guide around local X while preserving X.
- `seal()` discards the grid. `update(angle)` seals automatically, follows the current CPU positions and returns whether a root or guide changed. Supply radians. With `trackVersion: true`, each source edit must set `position.needsUpdate = true`. This skips static root scans. Shader-only deformation needs a CPU pose first.
- Queue partial ranges for one renderer per attribute. Hidden layers retain their pending spans until drawn. [Three.js BufferAttribute](https://threejs.org/docs/pages/BufferAttribute.html) uses component offsets. A pin reserves 18 bytes up to 65,536 vertices and 24 above, plus 16 per hinged guide and array overhead. Maximums are one million pins, one million triangles, 256 grid cells per axis and four million triangle references.

## Scatter by density

`weightedSurface(surface, weight)` also requires matching vertex normals. It builds an area distribution with 512 lookup bins. The optional callback receives three indices followed by centroid XYZ and returns a finite nonnegative multiplier. A zero multiplier excludes a triangle. Draw into reusable vectors.

```js
import {PlaneGeometry, Vector3} from 'three'
import {weightedSurface} from 'saltkit-webgl/skin-pins'
import {random} from 'saltkit-webgl/math'

const cloth = new PlaneGeometry(2, 1, 20, 10)
const pick = weightedSurface(cloth, (i, j, k, x) => x > 0 ? 2 : 1)
const point = new Vector3(), normal = new Vector3(), next = random(17)
pick(point, normal, next)
```

Each pick consumes three draws in [0,1). Rebuild after substantial rest-area changes and release the sampler when finished. Its tables cost about 12 bytes per triangle plus 2 KiB. See also the [Three.js surface sampler](https://threejs.org/docs/pages/MeshSurfaceSampler.html).

Run `node --test spec/skin-pins.test.mjs`. Check a held pose twice for a stable destination version, rotate just the hinges and verify that a hidden layer still receives earlier edits when shown.
