# Packed rigid surfaces

Combine different opaque shapes and their per-part PBR finishes into one indexed mesh with 32 bytes per vertex before indices.

## Build a water valve

This optional builder assumes an existing Stage, Lighting and parent object. Start a new batch for the moving handle so its pivot can rotate independently.

```js
import {packedSurfaceBatch, packedSurfaceOptions} from 'saltkit-webgl/packed-surface'

const valve = packedSurfaceBatch()
valve.block([0x9a4641,.48,.12], [0,0,0], .8,.52,.7)
valve.spindle([0xa3a5ab,.18,.9], [0,.16,0], [0,.61,0], .095, 16)
valve.ring([0x71322c,.45,.4], [0,.61,0], .45,.045, [Math.PI / 2,0,0])
const material = light.surface({...packedSurfaceOptions, wet:false})
valve.mesh(stage, stage.scene, material)
```

`block` uses full dimensions. `spindle` joins two points with an open cylinder. `sphere` takes a radius. `ring` uses major and tube radii. `lathe` takes radius and height pairs. `add(geometry, finish, at, rotation, width, height, depth)` borrows any immutable triangle geometry with positions, normals and UVs. Indexed and raw triangles can coexist. Supply positive scales and either XYZ angles in radians with optional Euler order, an Euler or a quaternion. Repeated boxes, balls and rods reuse templates within a batch. All transforms and finishes are snapshotted. Draw ranges, material groups, animation and extra attributes are discarded.

`finish` is an array of colour, roughness, metalness, emission mask and ambient occlusion. Defaults after colour are 0.4, 0.8, 0 and 1. `packFinish(rgb, rough, metal, emit, ao)` is also available for custom generators. Its generic defaults are 0.44, 0.12, 0 and 1. It returns seven bytes for square-root linear RGB and four scalar channels. Give the builder the original finish array.

The builder counts first and writes into final arrays through GeometryTransfer. Float32 positions retain picking precision. Normalized integer attributes store four signed 16-bit normal components including padding, two 16-bit UVs, four 8-bit tint components and four 8-bit PBR components. UVs must fit approximately -1/6 to 7/6. Keep `packedSurfaceOptions.deform` to decode both tint and UVs. Indices switch from 16 to 32 bits above 65,535 vertices.

`geometry()` consumes the batch and hands ownership to the caller. `mesh(stage,parent,material,position)` also adds the object and registers its geometry with the stage. Both release internal templates. `clear()` abandons a pending batch. Dispose borrowed sources and materials separately. Avoid merging distant objects into a large shared culling bound. For many identical shapes prefer instancing.

Check `node --test spec/packed-surface.test.mjs spec/lab-metalwork.test.mjs`. Inspect highlights, pole seams and the sum of attribute and index byte lengths. Three describes [normalized BufferAttributes](https://threejs.org/docs/pages/BufferAttribute.html).
