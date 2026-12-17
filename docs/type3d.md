# Offline 3D Typography & Stencil Decals (`saltkit-webgl/type3d`)

Put bold, projector-readable words directly inside 3D space with zero external font files or network downloads.

## Extruded 3D Architectural Signs (`makeSign3D`)

`makeSign3D(text, options)` builds watertight, spike-free clipped 3D block letters (`A-Z`, `0-9`, punctuation, multi-line `\n`) in three typographic styles (`'brutalist'`, `'condensed'`, `'stencil'`) that cast real shadows, accept any `MeshStandardMaterial`, support O(1) no-op live `setText()` updates (automatically preserving attached `WorldWarp` / `RealitySwap`), progressive `reveal()` choreography, and one-line kinetic `shatter()` / `sampleShatter()`.

```js
import { makeSign3D } from 'saltkit-webgl/type3d'

const sign = stage.own(makeSign3D('SECTOR 04\nASSEMBLY', {
  style: 'condensed',         // 'brutalist' | 'condensed' | 'stencil'
  height: 1.4,
  depth: 0.28,
  bevel: 0.03,
  align: 'center',
  color: 0x262320,
  roughness: 0.72,
  separateLetters: true
}))
sign.group.position.set(0, 3.2, -5)
stage.scene.add(sign.group)

// Safe to call every frame in Director.sample(t) - O(1) no-op when string is unchanged,
// and automatically preserves WorldWarp frustumCulled=false + bent shadows!
sign.setText('CALIBRATION READY')

// Progressive letter-by-letter reveal ('stomp' | 'rise' | 'typewriter' | 'wave'):
sign.reveal('stomp', progress)

// Kinetic ballistic letter collapse (or seek-safe sampleShatter(elapsedSec) inside Director.sample):
// sign.sampleShatter(Math.max(0, t - 6.0), { speed: 6, up: 4.5, floorY: 0 })
```

## Weathered Concrete Stencil Decals (`makeStencilDecal`)

`makeStencilDecal(text, options)` renders crisp high-DPI canvas typography (string or string array joined as lines) onto a shadow-receiving subdivided plane (`segments` / `segmentsX` / `segmentsY` lets it bend cleanly under `WorldWarp`) with `polygonOffset` (zero z-fighting on walls or floors) and deterministic grit erosion (`wear: 0..1`).

```js
import { makeStencilDecal } from 'saltkit-webgl/type3d'

const plaque = stage.own(makeStencilDecal(['BAY 01', 'PRESSURE NOMINAL'], {
  width: 5.0, height: 1.3,
  segments: 12,
  color: '#181614',
  bg: '#d94b2b',      // or null for transparent paint directly on concrete
  border: '#181614',
  wear: 0.22
}))
plaque.mesh.rotation.x = -Math.PI / 2
plaque.mesh.position.set(0, 0.02, -3)
stage.scene.add(plaque.mesh)
```
