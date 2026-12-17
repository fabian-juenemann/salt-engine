# Sheltered rain

Share a static sky-exposure mask between instanced rain, CPU ripple events and other effects, with adjustable near-camera clearance.

## A train platform

```js
import {ShelteredRain} from 'saltkit-webgl/sheltered-rain'

const rain = stage.own(new ShelteredRain({
  min: [-12,-6], max: [12,6], resolution: [192,96],
  exposure: (x,z) => Math.abs(x) < 9 && z < 1 ? 0 : 1
}))
stage.scene.add(rain.mesh)
stage.use((s,dt) => {
  rain.update(dt, .9, null, s.dimensions.y)
})
rain.clearance = 1.2
const fraction = rain.sample(3, -2)
```

The example keeps the covered platform dry and leaves the tracks exposed. Pass `rain.sample` to WetGround or read it at the listener for sheltered audio. Set clearance in view-space metres when entering a cab. This affects the streak centre test. Ground splashes keep their own range.

## Activation and cost

The subclass is opt-in. It accepts Rain options except `field` and `depthScale`. Construct it with `exposure(x,z)` returning 0 to 1. Its SurfaceContacts map stores one byte per cell, default 128 × 128. The function runs once per cell. CPU and vertex lookups use bilinear filtering. Samples beyond the rectangle clamp to the edge. For moving cover, edit `contacts.data` and call `contacts.invalidate()` after the batch. The rainfall is registered at impact XZ. A slanted path across a roof edge may need a separate `ground` contact height.

`update(dt,intensity,waves,pixels,levelAt)` defaults to the shared mask for CPU events. A custom fifth argument replaces the CPU lookup, and null disables it. Keep the base Rain path for water-depth decoding. A guarded shader substitution at construction exposes the otherwise fixed near threshold. Threshold changes require no recompilation. `dispose()` owns both rain and field.

## Checks

Run `node --test spec/sheltered-rain.test.mjs` to check registration, eye changes, wave suppression, invalid inputs and resource ownership.
