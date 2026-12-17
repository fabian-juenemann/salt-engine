# Instance updates and crowd visibility

Share compact instance data across meshes, update changed rows and keep distant representations inside a triangle allowance.

## A row of moving lanterns

The module is opt-in. The host creates a Three.js `InstancedBufferGeometry` and a shader that reads the two attributes. A second geometry can share either column. The loop below updates exactly one active prefix.

```js
import {instanceColumns,putRaw4,flushInstances} from 'saltkit-webgl/crowd-stream'

const columns = instanceColumns(80, {offset:'f32',glass:'unorm8'}, {track:['glass']})
for (const [name,attr] of Object.entries(columns)) geometry.setAttribute(name,attr)

function update(t, lights) {
  const count = Math.min(80, lights.length)
  for (let i=0; i<count; i++) {
    const lamp = lights[i]
    putRaw4(columns.offset,i,lamp.x,lamp.y,lamp.z,Math.sin(t+i))
    putRaw4(columns.glass,i,lamp.r,lamp.g,lamp.b,255)
  }
  flushInstances(columns.offset,count)
  flushInstances(columns.glass,count)
  geometry.instanceCount = count
}
```

`instanceColumns(capacity, layout, {track:[]})` creates dynamic [InstancedBufferAttributes](https://threejs.org/docs/pages/InstancedBufferAttribute.html). Each vec4 costs 16 bytes for `f32`, 8 bytes for `snorm16` or 4 bytes for `unorm8`. The latter two decode to normalized shader values. `putRaw4` takes raw integer codes for packed columns, `copyRaw4(dst,row,src,from)` copies equal formats and `packSigned4` clamps normalized inputs to [-1,1]. Validate capacity before writing. These hot paths assume valid row numbers. Use only these writers for tracked columns. Tracking compares stored values and costs CPU time, so prioritize slowly changing rows.

`uploadInstances(attribute,count,start=0)` accepts any non-interleaved [BufferAttribute](https://threejs.org/docs/pages/BufferAttribute.html), including a 16-component instance matrix. Units are complete rows. It unions pending updates before the renderer consumes them. `flushInstances(attribute,count)` narrows tracked writes to their changed region, deferring any inactive tail. Untracked columns upload the full active prefix. The first draw may allocate and populate the entire GPU buffer.

## Immutable instance selection

`compactInstances(attributes, {stable:false})` snapshots the original columns once. Call `reset()`, then `push(originalRow)` for each visible object. Assign `commit()` to every related draw count. Ordered mode preserves input order and repeated source IDs. Shrinking a prefix costs no copies. Each immutable snapshot duplicates its source array, with two additional ID arrays using one to four bytes per entry.

For opaque independent objects, `stable:true` preserves resident slots and fills holes. Push each original ID at most once. The result can change draw order between different camera histories. Keep ordered mode for blended layers, picking based on instance index or deterministic render order. Stable mode adds five bytes per source plus a small range cache. It queues up to eight changed runs per attribute, merging excess changes. Never edit the original columns externally after taking a snapshot.

## Visibility, sound and opaque transitions

- `new CrowdView({range:Infinity,radius:1,center:0,depthCenter:0,focal:2,band:2})` uses world coordinates. `depthCenter` defaults to `center`. Choose a conservative bounding radius including props. Call `begin(camera,seconds,state,height)` once per frame. The optional state key defaults to undefined, terrain to zero. A false result means the camera, clock, key and sampled ground are unchanged. Keep existing buffers. On a camera-only change, `timeChanged` is false so an absolute-clock route can reuse its last positions. Change the key or call `invalidate()` when external motion changes.
- On a changed frame advance each row's `x,z` and call `track(row,transition,base=0)`. True means its sphere intersects the view. The method writes `y`, `layer` and `blend`. Pair adjacent near and far layers, starting at an even base. Perspective depth is corrected for zoom against `focal`. Orthographic cameras keep the near representation. Spread transitions across actors to avoid synchronized jumps.
- `active` includes rows within horizontal `range` behind the camera. `nearest(x,z,range=Infinity)` scans that population and returns the nearest row inside a strict radius or null. It can drive a positional sound.
- `crowdBudget(levels,triangles)` takes paired entries with a `triangles` count. Call `reset()` and `reserve(layer, extraTriangles=0)` for every visible row before asking `blend(layer,row.blend)` for each second draw. The method returns zero when a transition is unaffordable. Mandatory geometry is always kept. Negative `remaining` means the base population itself exceeds the target.
- Add `crowdTransformGLSL` to a vertex header for `crowdPoint` and `crowdNormal`. Supply `crowdRoot` as xyz plus phase and `crowdScale` as sine, cosine, height and width. Include `crowdMaskGLSL` in a fragment header and use `if(crowdDiscard(fade))discard;` with a positive fade on the near pass and its negative on the far pass. This screen-space mask is intended for opaque geometry.

## Checks

Run `node --test spec/crowd-stream.test.mjs`. Compare ordered and stable selection for the same visible IDs. Measure pending byte ranges separately from browser GPU timings. Test camera motion while paused, a terrain edit, and an offscreen sound source.
