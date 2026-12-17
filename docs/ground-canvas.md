# Persistent Interactive Ground Surface (`saltkit-webgl/ground-canvas`)

`GroundCanvas` gives you a drop-in Three.js `MeshStandardMaterial` ground plane (pre-subdivided for `WorldWarp` and `RealitySwap`) backed by synchronized live **albedo + bump + roughness** `CanvasTexture` maps so the world permanently remembers raked tracks, footprints, craters, scorch burns, and ground text - with real bump-mapped shadows and instant `clear()` on restart!

## Quick Start

```js
import { GroundCanvas } from 'saltkit-webgl/ground-canvas'

const ground = stage.own(new GroundCanvas({
  size: 160,         // world meters
  resolution: 1024,  // texture pixels
  segments: 64,      // bends smoothly with WorldWarp!
  baseColor: '#d4c4a8',
  bumpScale: 0.22
}))
stage.scene.add(ground.mesh)

// Carve parallel raked grooves / bulldozer scrapes along world (x0,z0) -> (x1,z1):
ground.rake(0, 4, 0, -18, { width: 4.5, teeth: 7, depth: 0.8 })

// Stamp footprints, craters, cracks, crosses or ground text:
ground.stamp(-3, -6, { shape: 'foot', radius: 2.2, rotation: 0.2, depth: 0.85 })
ground.burn(4, -10, { radius: 4.0, intensity: 0.7 })
ground.drawText(0, -14, 'SECTOR 04', { size: 3.5, depth: 0.7 })

// Reset cleanly on Restart:
// ground.clear()
```
