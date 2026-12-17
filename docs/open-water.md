# Open water

Draw a horizon-sized surface in one mesh with camera-relative positions, filtered waves, shared cloud shadow and optional shoreline foam.

```js
import {Lighting} from 'saltkit-webgl/lighting'
import {createCloudLayer} from 'saltkit-webgl/cloud-layer'
import {createOpenWater} from 'saltkit-webgl/open-water'
import {TravelLens} from 'saltkit-webgl/travel-lens'

const light=stage.own(new Lighting({haze:0}))
const sky=stage.own(createCloudLayer(stage.scene,light,{clouds:{cover:.32}}))
const sea=stage.own(createOpenWater(stage.scene,sky,{waves:.71,level:12}))
const lens=stage.pass=stage.own(new TravelLens(stage.renderer,{
  atmosphere:sky,scale:.32,maxSpeed:92
}))
stage.use((s,dt)=>{
  sky.update(s.time,dt,s.camera)
  lens.exposure=sky.exposure
  sea.update(s.time)
})
```

The surface is horizontal in world coordinates with Y up. Units are metres and seconds. Use a perspective camera above the water, a linear scene target with a display transform, and an untransformed parent. The default horizon extends 80 km from the camera along each axis. A cubic 16 by 16 grid keeps the centre dense, reducing depth error at the coast. It costs 512 triangles in one draw. Unresolved slopes widen the solar reflection through the mip chain. The default 256² wave field has 349,524 bytes including mips. The 128² lean field has 87,380 and skips the three ridge probes. The `bytes` property also includes the local geometry.

Without a depth field, the shader omits shallow-water tint, foam, terrain and all ridge queries. For coastlines supply `depth` as in [relief grid](relief-grid.md), or pass uniforms and a trusted shader header defining `float landHeight(vec2 xz)`. Return absolute world elevation, even on a mountain lake. Use explicit texture LOD inside the function. The caller owns the terrain and sky. Their uniforms are borrowed. Dispose the sea first. Ridge occlusion is a low-frequency estimate. The water is opaque from above. For refraction and diving use the dedicated pool and submerged surface APIs.

In a local development checkout compare the two cloud variants and coastal depth in `spec/flight-stability.test.mjs`. Test arbitrary elevations in `spec/open-landscape.test.mjs`. Near-plane values for close interiors still affect actual depth precision.
