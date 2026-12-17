# Ripple mirror

RippleMirror draws horizontal water with animated ripples and a clipped planar reflection that can reuse its last image between frames.

This example adds a reflecting pool to a sculpture gallery. Supply a WebGL renderer and a perspective or orthographic camera. Keep the receiver horizontal and outside any transformed parent. Call `update` once before the main render, never from a mesh render callback.

```js
import {RippleMirror} from 'saltkit-webgl/ripple-mirror'

const pool = stage.own(new RippleMirror({
  level: 0.12, extent: 8, edge: 320, hz: 12, waves: 0.1
}))
stage.scene.add(pool.mesh)
stage.use(({renderer, scene, camera, time}) => {
  pool.update(renderer, scene, camera, time, false)
})
stage.canvas.addEventListener('webglcontextrestored', () => pool.invalidate())
```

## Refresh policy

- `update(renderer, scene, camera, seconds, animated = true)` returns true when a new reflected image was captured. A changed camera pose, layer mask, projection or backward time jump refreshes immediately.
- The example passes `false` for a still gallery. Call `invalidate()` after an edit. For moving sculptures omit the flag so the view refreshes at the configured cadence. The water distortion still advances every main frame.
- The oblique clip plane rejects submerged geometry. Below the surface or without a valid capture only the tinted water remains. The effect provides no underwater refraction. Use `mirror.exclude(object)` on a non-null mirror to omit another receiver.

## Cost and checks

`edge` ranges from 8 to 4096 pixels and defaults to 382. A fresh capture can render nearly the entire scene again. Shadow map updates are disabled during capture. The default 85 ms interval applies only to a still camera. Setting `reflection:0` omits the colour and depth target. `bytes` estimates these attachments and owned noise, excluding driver overhead. A supplied repeating noise `grain` remains yours. Release the rig with `dispose()` and remove any host listeners when leaving the gallery.

In `node --test spec/ripple-mirror.test.mjs` check a submerged marker, a rotated camera, a failed pass and restoration of the previous render target. In a browser measure GPU time while both standing still and orbiting.
