# Shared motion for floating geometry

MovingFleet animates many floating objects with one shader clock and distinct pivots carried in the mesh UV stream.

## A line of floating markers

Bake world coordinates into the vertices. Use a common water level and an origin X smaller than every pivot X.

```js
import { DoubleSide, MeshLambertMaterial } from 'three'
import { PackedFaces } from 'saltkit-webgl/face-batch'
import { MovingFleet } from 'saltkit-webgl/moving-fleet'

export const fleet = new MovingFleet({ wind: 1.8, originX: -10, level: 2 })
const writer = new PackedFaces('Markers', { uv: 1 })
for (const x of [-4, 0, 4]) {
  writer.pivot = fleet.pivot(x, 0)
  writer.face(0xff8244, [x - .3, 2, 0], [x + .3, 2, 0], [x, 2.8, 0])
}
const mat = fleet.bodies(new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }))
export const markers = writer.build(mat)
markers.frustumCulled = false
```

Add markers to a lit scene at identity. For large areas, split into patches and give each conservative animated bounds. Advance `fleet.update(dt)` in seconds or supply an absolute playback time as `fleet.update(0, seconds)`. The latter makes rewinding deterministic. The shader estimates surface motion and leaves original normals in place.

## Independent options

- `pivot(x,z,true)` encodes a fabric flag in the sign of the X offset. Use floating-point UVs. Supply a normalized `sun` vector for transmitted light. `bodies(material)` installs the animation on a dedicated Lambert material. Ordinary texture coordinates are unavailable on that channel.
- `ribbons(material)` animates transparent Basic material strips at the surface. These strips use actual XZ pivots repeated as UVs. Wind changes drift and the viewing angle changes their reach. Use alpha and disable depth writes. This is an artistic reflection cue.
- Both methods own the [Three.js material compilation hooks](https://threejs.org/docs/pages/Material.html). Apply them before first use with WebGLRenderer. They add no per-object update loop. The caller owns the materials and geometries.
- `coastalWater(light, { sea, deep })` returns an optional shader material for a plane with world-space vertices. Update the supplied Lighting clock separately. It samples animated noise and sky light without a second scene render. Geometry reflections, refraction and underwater views require separate techniques.
- `createBeacon([x,y,z], { diameter, depth, color, name })` adds a camera-facing additive halo in one draw. Set `material.opacity` explicitly, initially zero. Depth moves the halo toward the camera in world units. Keep this small to avoid lighting through walls. Dispose the returned geometry and material when done.

Run `node --test spec/moving-fleet.test.mjs spec/formula-harbour.test.mjs` to check pivots, shared uniforms, absolute playback, program patches and motion bounds.
