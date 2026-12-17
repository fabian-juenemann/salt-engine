# Cloud layer

Combine moving volumetric clouds, daylight, a high sky, sun glare and shared shadows in a single weather field.

```js
import { Lighting } from 'saltkit-webgl/lighting'
import { createCloudLayer } from 'saltkit-webgl/cloud-layer'
import { TravelLens } from 'saltkit-webgl/travel-lens'
const light = stage.own(new Lighting({haze:0}))
const sky = stage.own(createCloudLayer(stage.scene, light, {
  clouds:{base:530, depth:410, seed:101, cover:.44},
  wind:{x:1.5,z:-.6},
  lights:[{}, {sun:[-.2,.14,.8], tint:0xffc48d, exposure:1.12}]
}))
const lens = stage.pass = stage.own(new TravelLens(stage.renderer, {
  atmosphere:sky, scale:.32, maxSpeed:100, autoExposure:true
}))
stage.use((s, dt) => {
  sky.update(s.time,dt,s.camera)
  lens.exposure=sky.exposure
})
sky.setLight(1)
```

Use a perspective camera with Y up in metres. Advance the layer after setting the camera. One layer owns the day's lighting values. It attaches a horizon to the scene and supplies the atmosphere to a lens. Attach `sky.filter` to a Lighting surface to integrate the moving cloud shadows. On a small moving subject, use `sky.subjectFilter` and supply its world position as the fourth argument to `update`. This samples one shadow footprint for the entire subject. `sky.sources` drives [lens glare](glare.md). The optional [sea](open-water.md) borrows the same sky. Release the water and lens before disposing the layer.

The fractional integration count grows the final segment continuously. This prevents a single extra sample from shifting every sample along the ray. `lean:true` sets a cap of 14 samples and a 32³ noise field. The default uses 22 samples and 48³. `clouds.cover:0` skips volume creation and integration while retaining the sky and high cirrus. `bytes` counts the weather and noise textures including weather mip levels. The lens owns its own targets. There is no assumption of a specific GPU or a frame-rate cap.

Change daylight with `setLight(index)` or set the second argument to true for an immediate switch. Sun vectors point up from the horizon. Energy and haze must be finite and nonnegative. `exposure` must be positive. These presets describe daylight. A nocturnal sky can use the separate [star field](cosmos.md). Keep a consistent seed to compare routes. The optional time-varying glare strength accounts for cloud shadow at the subject.
