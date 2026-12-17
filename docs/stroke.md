# Freehand 3D Drawing & Crease Input (`saltkit-webgl/stroke`)

`StrokePad` turns pointer drags on any 3D plane or mesh into clean, **horizon-safe** world-space strokes (`points`, `start`, `end`, `mid`, `dir`, `normalXZ`, `length`), live 3D ribbon geometry, `undo()` / `clear()` / `replay()` state history, and optional automatic `GroundCanvas` carving.

Unlike `GrabRig` (which moves an existing handle along a 0..1 range), `StrokePad` is built for **state-based, open-ended creations** - drawing walls, cutting hinges, sketching landscapes, or painting glowing trails directly in 3D space.

## Quick Usage

```js
import { StrokePad } from 'saltkit-webgl/stroke'

const pad = stage.own(new StrokePad({
  camera: stage.camera,
  domElement: stage.canvas,
  scene: stage.scene,
  planeY: 0,
  maxDistance: 75,         // horizon-safe clamp - never shoots to infinity!
  straighten: true,        // clean [start, end] line segments (false for freehand curves)
  previewColor: 0xd93829,
  ground: groundCanvas,    // optional: auto-carves into GroundCanvas
  onEnd(stroke) {
    console.log('Drew line:', stroke.start, '->', stroke.end, 'length:', stroke.length)
  }
}))

// Deterministic replay for capture.mjs playtests or Restart:
pad.replay([
  { start: [-6, 0, -4], end: [6, 0, -8] },
  { start: [4, 0, -2], end: [-4, 0, -14] }
])
```

## Pairing with `frameLiveBounds()`

After the visitor builds or draws arbitrary geometry, auto-frame the entire dynamic creation cleanly with `frameLiveBounds(objects, { from: openingPose, pitch: 72 })` from `saltkit-webgl/camera-guide` so the reveal shot never crops what they made!
