# Live Spatial Rule/Style Wipes & Triplanar Materials (`saltkit-webgl/reality-swap`)

Transform the look and rules of your entire Three.js scene in real time as the visitor moves a handle, expands a pulse, or crosses a threshold - plus world-space triplanar architectural grain and upward-facing surface weathering for procedural geometry.

## Spatial Reality Wipe (`RealitySwap`)

`RealitySwap` injects into `#include <opaque_fragment>` so blueprint grids and palette shifts stay high-contrast and crisp even under blazing midday sun (zero sunlight washout).

```js
import { RealitySwap } from 'saltkit-webgl/reality-swap'

const swap = stage.own(new RealitySwap({
  shape: 'sphere',        // 'sphere' | 'plane' | 'height'
  style: 'blueprint',     // 'blueprint' (crisp cobalt + wireframe grid) | 'palette' | 'thermal'
  origin: [0, 0, 0],
  radius: -1,             // expand to 40m to sweep across the scene!
  edgeWidth: 0.55,
  edgeColor: 0xff5a2b,    // glowing HDR laser seam triggering LensPass bloom
  edgeGlow: 3.0,
  altColor: 0x0a1628,
  gridColor: 0x38c6ff,
  gridScale: 0.8
}))
skyMesh.userData.noSwap = true
swap.apply(stage.scene)

// Drive live from GrabRig or Director sample(t):
swap.radius = progress * 55
```

## World-Space Triplanar Grain & Top-Surface Weathering (`applyTriplanar`)

Eliminates stretched UVs on procedural boxes, extruded walls, and scaled monoliths while adding realistic dust/mineral settling on upward-facing ledges:

```js
import { MeshStandardMaterial } from 'three'
import { applyTriplanar } from 'saltkit-webgl/reality-swap'

const concrete = stage.own(applyTriplanar(
  new MeshStandardMaterial({ color: 0xc8bfb0, roughness: 0.88, metalness: 0.04 }),
  { scale: 0.65, contrast: 0.16, dustColor: 0xe2d2b5, dustAmount: 0.35 }
))
```

## Stacking Order

`applyTriplanar`, `WorldWarp`, and `RealitySwap` chain cleanly on the same `MeshStandardMaterial`:

```js
applyTriplanar(mat)
warp.apply(stage.scene)
swap.apply(stage.scene)
```
