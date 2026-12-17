# Sculptural Silhouettes & Architectural Kitbashing (`saltkit-webgl/sculpt`)

Build bold, recognizable multi-color 3D silhouettes and industrial/architectural kitbash forms directly in JS - zero external GLBs, zero `.sculta` roundtrip, 100% compatible with `Assembler`, `PresenceRig`, `WorldWarp`, and `RealitySwap`!

## Multi-Zone SVG Silhouette (`extrudeSilhouette`)

```js
import { extrudeSilhouette, Assembler, makeRibbedBeam, makeCatenary, makePiston } from 'saltkit-webgl/create';

// 1. Extrude a multi-color SVG silhouette directly into a grounded 6m 3D sculpture:
const sculpture = stage.own(extrudeSilhouette([
  { name: 'arch', path: 'M 0 10 L 0 4 Q 0 0 5 0 Q 10 0 10 4 L 10 10 L 7.8 10 L 7.8 4.4 Q 7.8 2.2 5 2.2 Q 2.2 2.2 2.2 4.4 L 2.2 10 Z', color: 0xc83a24, depth: 1.4 },
  { name: 'keystone', path: 'M 4.1 -0.4 L 5.9 -0.4 L 5.5 2.6 L 4.5 2.6 Z', color: 0x20242a, depth: 1.8, z: 0.1 }
], { height: 6.5, bevel: 0.12 }));
scene.add(sculpture);

// Or feed the multi-color silhouette straight into Assembler (automatically inherits every zone color!):
const blocks = stage.own(new Assembler({ target: sculpture, count: 2400, blockSize: 0.28, style: 'rise' }));

// 2. Industrial / architectural kitbash primitives (WorldWarp-ready):
const beam = stage.own(makeRibbedBeam(18, { width: 0.8, height: 1.0, ribs: 8 }));
const cable = stage.own(makeCatenary([-9, 4.5, 0], [9, 4.5, 0], { sag: 1.6, radius: 0.05 }));
const piston = stage.own(makePiston([-4, 0, 0], [-4, 3.2, -1], { radius: 0.14 }));
// Update live every frame as gantry moves:
cable.setEndpoints([-9, 4.5, gantry.position.z], [9, 4.5, gantry.position.z]);
piston.setEndpoints([-4, 0, 0], [-4, 3.2, gantry.position.z]);
```
