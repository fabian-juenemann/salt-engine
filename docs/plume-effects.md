# Plume effects

Attach a shallow mist bank to an existing atmosphere pass and draw velocity-aligned particles from static seed buffers.

## Steam rising from a vent

Assume a stage with Lighting. Set up one atmosphere before constructing its lens. Keep stage ownership of the atmosphere, lens and streak batch separate.

```js
import {Atmosphere} from 'saltkit-webgl/atmosphere'
import {LensPass} from 'saltkit-webgl/lens'
import {floorMist,vortexStreaks} from 'saltkit-webgl/plume-effects'

const air = stage.own(new Atmosphere({lighting:light, flame:0, smoke:.35}))
floorMist(air,{steps:3, radius:5, density:.07, color:[.11,.16,.17]})
stage.pass = stage.own(new LensPass(stage.renderer,{atmosphere:air}))
const steam = stage.own(vortexStreaks({
  count:180, scale:[.44,.78,.44], start:[.46,.65,.7], end:[.12,.2,.26]
}))
stage.scene.add(steam.mesh)
stage.use(() => {
  air.seek(stage.time)
  steam.seek(stage.time,stage.dimensions.y)
})
```

`floorMist(air, options)` modifies a fresh Atmosphere once. It shares the current depth-clipped ray and volume tile. The floor box defaults to a nine-unit half-width and sits under the emitter at world Y zero. Change `center` or uniform `scale` to place it. `color` and `heat` are linear RGB. A pressure wave follows the source burst. Only intersecting rays contribute. Diffuse fog and a flame, smoke or burst must be active. A positive density adds one filtered noise lookup per step on those rays, with 1 to 24 samples and six by default. It requires the standard atmosphere composition.

`vortexStreaks` returns a StreakBatch with optional seed, count, XYZ scale, HDR start and end colours and a borrowed `energy` uniform. `seek(seconds, physicalHeight)` updates uniforms only. Set visibility explicitly outside the intended effect. Dispose the batch to detach and release the geometry and material.

## Source motion

```js
import {StreakBatch} from 'saltkit-webgl/plume-effects'

const traces = stage.own(new StreakBatch({
  count:150, source:{geometry:rotorGeometry},
  motion:`
    float age=fract(seconds+seedA.x);
    velocity=vec3(seedB.x-.5,1.,seedB.z-.5);
    p=perch.xyz+velocity*age;
    width=.02;
    shutter=.03;
    glow=vec4(1.,.51,.19,1.-age);
  `
}))
rotor.add(traces.mesh)
stage.use(() => traces.seek(stage.time,stage.dimensions.y))
```

Supply trusted GLSL. A motion body may `return false` to cull a particle. On every other path assign the five outputs above in local space, with shutter in seconds. `seedA` and `seedB` are fixed normalized vec4 inputs. An optional source generates one `perch` per particle, containing a sampled local vertex and the first channel of the named attribute, or zero. The source geometry remains borrowed. Matching source animation must be supplied in `header` or `motion`.

A batch draws one instanced quad per seed. The seed cost is 16 bytes, plus 16 for an optional anchor. Perspective velocity correction and small-width alpha compensation default on. The perspective-camera shader enforces a 1.6 pixel minimum width. Additive overlap can become fill-rate limited. Use fewer particles on smaller devices. The dynamic envelope disables automatic frustum culling, so hide a whole distant batch explicitly.

Run `node --test spec/plume-effects.test.mjs` and inspect a burst with fog disabled and enabled. Check sampled anchors after a rewind. Three describes [instanced buffers](https://threejs.org/docs/pages/InstancedBufferGeometry.html) and [3D texture storage](https://threejs.org/docs/pages/Data3DTexture.html).
