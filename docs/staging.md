# Drop-In Mirror Floors & Live Door Portals (`saltkit-webgl/staging`)

Two zero-boilerplate helpers wrapping `PlanarReflection` and `Portal` so you can drop an alternate-reality mirror floor or a live 3D doorway into another scene in 3 lines without writing custom `ShaderMaterial`, `epoch`, `layers`, or `+Z` orientation glue.

## Alternate-Reality Mirror Floor (`makeMirrorFloor`)

```js
import { makeMirrorFloor } from 'saltkit-webgl/staging'

// Automatically creates PlaneGeometry, ShaderMaterial, PlanarReflection, enables layer 2 on scene lights & registers stage.use():
const mirror = stage.own(makeMirrorFloor(stage, {
  size: [80, 80],
  y: 0.01,
  alternateLayer: 2, // meshes added via mirror.addAlternate() appear ONLY in the reflection!
  tint: 0.82
}))

// Add an alternate-world monument visible only inside the reflected floor:
mirror.addAlternate(hiddenCathedralGroup)
```

## Live 3D Doorway Portal (`makeDoorPortal`)

```js
import { Scene } from 'three'
import { makeDoorPortal } from 'saltkit-webgl/staging'

const otherWorld = new Scene()
// Build destination geometry along standard Three.js -Z (makeDoorPortal automatically orients exitYaw = Math.PI & shares stage.scene.environment!):
otherWorld.add(altLight, altMonument)

const doorway = stage.own(makeDoorPortal(stage, {
  destination: otherWorld,
  size: [3.6, 5.4],
  position: [0, 2.7, -12],
  frameColor: 0x26292e
}))

// Cleanly open/hide without dark fallback boxes:
doorway.setOpen(true)
```
