# Sightline-Aware Self-Building Crowds & Cities (`saltkit-webgl/populate`)

`populateFront()` generates a subdivided `InstancedMesh` architectural formation (`'city'`, `'colonnade'`, `'ruins'`, or `'pylons'`) that rises and recedes smoothly along a seek-safe `0..1` front wave while keeping a guaranteed clear sightline corridor for your hero typography and interactive controls.

## Quick Start

```js
import { populateFront } from 'saltkit-webgl/populate'
import { makeConcreteMaterial } from 'saltkit-webgl/surfaces'

const concrete = stage.own(makeConcreteMaterial({ tint: '#bdb4a6', repeat: [2, 4] }))
const city = stage.own(populateFront({
  count: 260,
  style: 'city',                                // 'city' | 'colonnade' | 'ruins' | 'pylons'
  area: { minX: -52, maxX: 52, minZ: -90, maxZ: -8 },
  clearCorridor: { width: 10, centerX: 0 },     // guarantees hero text & camera stay unblocked!
  keepClear: [{ center: [0, 0, -14], radius: 6 }],
  minHeight: 2.5, maxHeight: 16,
  material: concrete,
  segmentsY: 4                                  // bends smoothly under WorldWarp!
}))
stage.scene.add(city.mesh)

// Patch with WorldWarp / RealitySwap if desired:
warp.apply(city.mesh)
swap.apply(city.mesh)

// Inside Director sample(t) - reversible & seek-safe:
city.setProgress(progress)
```
