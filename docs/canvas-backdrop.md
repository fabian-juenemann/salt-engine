# Canvas landscape fallback

BackdropCanvasRenderer composes a cached sky, distant shoreline and approximate water reflection directly into the CPU rasterizer's colour buffer.

Opt in on a fresh canvas when WebGL is unavailable. The same geometry can stay in a compact navigation trainer while the sky fills only untouched pixels. The foreground depth buffer protects opaque shapes that happen to match the clear colour.

```js
import {BackdropCanvasRenderer} from 'saltkit-webgl/canvas-backdrop'

const preview = new BackdropCanvasRenderer({
  canvas, maxPixels: 180000, maxTriangles: 24000,
  environment: {seed: 47, stars: 150, water: {level: 0},
    moon: {at: [14, 6, -70], radius: 4, color: '#ffead2'}}
})
preview.setSize(640, 360, false)
preview.time = 1.5
preview.render(scene, camera)
```

## Controls and limits

Use `#rrggbb` colours. Set `time` in seconds before each render. Use `preview.effects.burst(position, tint, seconds)` with a Vector3 for a temporary halo and `preview.glows.add(sprite)` for a persistent glow. Remove borrowed sprites from the set when done. `effects.reset()` clears the burst history.

The sky cache is rebuilt on resize or when the projected moon changes. An auxiliary 2D canvas is required. The visible canvas receives one full-frame pixel upload and any additive halos. The background copy takes four bytes per pixel, recorded in `report().backdropBytes`. The browser also owns a scratch canvas. Full-frame updates override partial redraw. Budget for the CPU pixel loop. Water mirrors rows of the image, so it only approximates a 3D surface. Other [CanvasRenderer limits](fallback.md) still apply.

## Checks

Run `node --test spec/canvas-backdrop.test.mjs`. Look for an opaque foreground object matching the clear colour, one presentation per draw and no readback from the visible canvas. Call `dispose()` to release the cache and CPU buffers.
