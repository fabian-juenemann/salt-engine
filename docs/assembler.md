# Procedural Block Assembler & Shape Morpher (`saltkit-webgl/assembler`)

Turn **any** Three.js mesh, group, `makeSign3D`, or custom sculptural sampler into thousands of oriented blocks in a **single draw call (`InstancedMesh`)** with seek-safe `setProgress(0..1)` choreography (`'scatter'`, `'swarm'`, `'stack'`, `'rise'`, `'collapse'`) and live **`morphTo(nextTarget, progress)`**!

Works natively with `WorldWarp`, `RealitySwap`, `Director` scrubbing, and `Stage.own()`.

## Quick Usage

```js
import { Assembler } from 'saltkit-webgl/assembler'

// 1. Assemble any Three.js sculpture or makeSign3D from scattered ground rubble in 1 draw call:
const sculpture = stage.own(new Assembler({
  target: heroSculptureGroup,   // Mesh, Group, makeSign3D, point array, or { sample(i, pos, color, scale) }
  count: 1600,
  blockSize: 0.42,
  style: 'scatter',             // 'scatter' | 'swarm' | 'stack' | 'rise' | 'collapse'
  scatterRadius: 30
}))
stage.scene.add(sculpture.mesh)

// Inside Director sample(t) - reversible & scrub-safe:
sculpture.setProgress(progress)

// 2. Morph the assembled sculpture smoothly into a completely different shape or word:
//    Pass optional { arcHeight, spin, stagger } to keep blocks tightly framed mid-morph (default arcHeight: 0.65).
sculpture.morphTo(secondShapeGroup, morphProgress, { arcHeight: 0.65 })
```

## Notes
- **Automatic Per-Mesh Color Inheritance:** When your `target` is a Three.js `Group` or `extrudeSilhouette()` multi-zone mesh whose child meshes have colored `MeshStandardMaterial`s, each instanced block **automatically inherits its source mesh's material color** (even when `color` is omitted - `color` is only the fallback when a source mesh has no material color).
- Feed `extrudeSilhouette()` meshes directly into `new Assembler({ target })` to assemble crisp, multi-colored, immediately recognizable silhouettes in 1 draw call!
