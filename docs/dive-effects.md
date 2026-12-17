# Underwater particles and swimmer interactions

Use `saltkit-webgl/dive-effects` to light drifting particles, connect swimmers to surface ripples and handle a camera that repeatedly crosses the waterline.

## A flooded mine shaft

The [stage](runtime.md) below already has a perspective camera in a shaft with water at Y = 4 m. For a visible surface, wire the same `RippleField` to `WaterWaves` and supply those waves to `Waterline`. This example only handles suspended particles and the movement of air bubbles.

```js
import { Underwater } from 'saltkit-webgl/underwater'
import { Waterline } from 'saltkit-webgl/waterline'
import { RippleField } from 'saltkit-webgl/ripples'
import { BubbleWake } from 'saltkit-webgl/bubbles'
import {
  DiveField, DiveParticles, DiveBreath, bubbleRings, trackWaterline
} from 'saltkit-webgl/dive-effects'

const line = new Waterline({level:4, depth:9, bounds:[-2,-2,2,2]})
const sea = stage.own(new Underwater({line}))
const field = new DiveField(sea)
const silt = stage.own(new DiveParticles(field, {
  bounds:[-2,-5,-2,2,3.98,2], count:900, seed:71
}))
const rings = stage.own(new RippleField({size:48, span:5}))
const air = stage.own(new BubbleWake({level:4, life:6}))
const breath = new DiveBreath(air, line, {period:3.2})
stage.scene.add(air.mesh, silt.mesh)
let cut = true
stage.use(({camera,time,dimensions},dt) => {
  camera.updateMatrixWorld()
  sea.seek(time)
  trackWaterline(camera, line, dt, cut)
  cut = false
  breath.update(camera, time, dt)
  bubbleRings(air, rings, dt)
  air.update(dt, dimensions.y, line.fraction)
  rings.update(dt)
  silt.update(time, dimensions.y, line.fraction)
})
```

## Light and cost

- `new DiveField(volume,{filter,slots})` borrows live [Underwater](underwater.md) uniforms. The default filter comes from the projected light. A filter defines vertex-compatible `vec3 tintAt(vec3 worldPoint)`. Pass `null` for white transmission. The field has no GPU allocation or disposal step. Keep the volume and any filter alive.
- `field.emit(point)` starts an expanding shell of light in world metres. The default zero slots disable pulses. Allocate 1 to 16 slots to enable them, each one a `vec4`. The next pulse replaces the oldest if full. Call `field.update(dt,night)` once per simulation tick with seconds and a night fraction from 0 to 1. `field.clear()` cancels pulses. `field.header` and `field.uniforms` expose `saltDivePulse(p)` and `saltDiveNight` to custom shaders.
- `new DiveParticles(field,{style,count,seed,bounds,layer})` owns one mesh or point cloud. Bounds are min XYZ followed by max XYZ in world metres before drift. Use identity transforms. `silt` uses 16 bytes per instance plus one quad, a projected pixel footprint and the optional spotlight from the borrowed atmosphere. `plankton` uses six bytes per seed, light pulses and night emission. Point size is [hardware limited](https://threejs.org/docs/pages/PointsMaterial.html). Both paths make one draw per visible pass.
- `batch.update(seconds,bufferHeight,coverage,count)` changes uniforms and the submitted range. Set coverage to the wet fraction, or zero to hide the batch. The last argument can reduce the visible count without replacing the [geometry buffers](https://threejs.org/docs/pages/BufferGeometry.html). Height is the internal render resolution. `batch.bytes` counts geometry payload only. Dispose the batch before its volume.

## Crossings and input

- `trackWaterline(camera,line,dt,cut,drops,lens)` replaces the frame's `line.update`. It returns true on an eye crossing. Optional [drops](droplets.md) clear on entry and splash on exit. The optional lens resets its temporal history. Cuts silently seed the state. Pass `waterlineDroplets(drops,line)` as the `LensPass` droplets option to refract the meniscus and mask underwater beads. Continue updating drops separately.
- `waterlineLayers(camera,line,{dry,wet,margin})` is an optional shortcut for sealed volumes separated by opaque water. The defaults are layers 0 and 2, with a 0.18 m transition margin. Enable both on the water mesh. The function only changes the two primary camera [layer bits](https://threejs.org/docs/pages/Layers.html) and returns true for a fully submerged view. Keep capture cameras independent. Omit this call with transparent water or openings to the air.
- `DiveBreath` uses a dedicated `BubbleWake` with the same level as the line. Set `first`, `period` and `variation` in seconds, a local XYZ `offset`, minimum eye `depth` and wall `inset` in metres. A true update exposes the reusable `breath.point` for audio. Exiting and `reset()` clear that wake. `bubbleRings(wake,ripples,dt,{speed,radius,strength})` samples a mean arrival once per plume, before advancing the wake by the same step. It returns the accepted stamp count. Deep plumes can expire before reaching the surface.
- `new SwimmerWake(ripples,{bed})` takes the bottom's world Y. Call `trail.update(swimmer,time,dt)` after [Swim](swim.md) movement and before ripple simulation. It returns 1 for contact, -1 for exit and 0 otherwise. Its optional `interval`, `radius`, `strength` and `depth` shape an alternating wake that fades near the bottom. `reset(immersed)` seeds contact on teleport.
- `new WaterPointer().set(camera,ndc,lens)` uses display coordinates in [-1,1], Y up. Supply the active lens to undo distortion. `splash(line,ripples,wake)` returns `'wave'` or `'bubble'` on success and `null` on a miss. `at(target,{horizontal,range})` intersects a plane through a target, falling back to the target on a miss. `disturb(school,radius)` maps that same point into [school](school-effects.md) space. Its radius is local. Clone `pointer.point` before storing a hit.

## Checks

Run `node --test spec/dive-effects.test.mjs spec/underwater-descent.test.mjs`. Check that the CPU seed buffer version stays constant as coverage changes. Enter and leave water twice, then teleport. History should reset on crossings and cuts should produce no exit splash.
