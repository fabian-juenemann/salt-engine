# Camera shake (`CameraShake`)

`CameraShake` provides universal, allocation-free trauma-based camera shake that works with any Three.js camera, `Director`/`CameraTrack`, or custom orbit/walk controller.

## Quick start

```js
import { CameraShake } from 'saltkit-webgl/camera-shake'

const shake = new CameraShake({
  maxOffset: 0.28, // world units at trauma = 1
  maxRoll: 2.2,    // degrees at trauma = 1
  decay: 2.5,      // trauma decay per second
  frequency: 28    // oscillation speed
})

// Trigger on an impact, explosion or Director cue:
shake.impact(0.75)

// Inside stage.start(dt), AFTER Director / CameraTrack writes the base pose:
stage.start(dt => {
  film.advance(dt)
  shake.apply(stage.camera, dt)
})
```

## Using with a stateful camera controller (e.g. orbit rig)

If your camera controller reads back `camera.position` or `camera.quaternion` from the previous frame, call `shake.restore(camera)` before updating the controller so the shake never accumulates drift:

```js
stage.start(dt => {
  shake.restore(stage.camera)
  orbitRig.update(dt)
  shake.apply(stage.camera, dt)
})
```

## API

| Method / Property | Effect |
| --- | --- |
| `impact(strength = 0.6)` / `add(strength)` | Adds trauma in `[0, 1]` (clamped at 1). Displacement scales quadratically (`level * level`) for punchy initial hits and smooth settle. |
| `trauma(amount)` | Sets trauma level directly in `[0, 1]`. |
| `apply(camera, dt)` | Advances decay and applies local right/up translation and Z-axis roll to `camera`. |
| `restore(camera)` | Reverts the last applied shake transform on stateful cameras. |
| `cut()` / `reset()` | Clears trauma immediately (call alongside `lens.cut()` on hard cuts). |
| `active` | `true` while trauma is above threshold. |
| `offset`, `roll` | Last applied world offset (`Vector3`) and roll angle in degrees. |
