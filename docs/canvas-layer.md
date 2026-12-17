# CanvasLayer

Cache a static Canvas 2D layer at backing resolution and paint moving objects over it without rebuilding paths or gradients.

Use this optional module for a platform map, caption plate or skyline behind a moving foreground. It has no WebGL dependency. The painter receives a context in backing pixels and a key, even if the foreground uses a world transform. A stable key uses one bitmap. Switching keys, resizing in pixels or calling `invalidate()` repaints it.

```js
import {CanvasLayer} from 'saltkit-webgl/canvas-layer'

const map = new CanvasLayer((ctx, station) => {
  ctx.fillStyle = '#122025'
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  ctx.strokeStyle = '#65d5bf'
  ctx.stroke(station.railPath)
}, {alpha:false, bytes:8 * 1024 ** 2})

function draw(ctx, station, x, y, zooming) {
  map.draw(ctx, station, !zooming)
  ctx.fillStyle = '#ffcb88'
  ctx.fillRect(x - 2, y - 2, 4, 4)
}
```

- `draw(target, key, cache = true)` compares keys with `Object.is`. Mutating a key in place requires `invalidate()`. The method returns true when it copied the layer. With `cache = false`, over budget or without a second 2D context it paints directly. Empty surfaces skip rendering.
- Keep the painter independent of previous pixels and explicitly set its fill, stroke and transform. Start a new path for each shape. The caller should use normal compositing and an unclipped destination. Use the default transparent layer for overlays. Use `alpha:false` when painting the whole background.
- `bytes` reports width × height × 4 for the backing bitmap. The default 8 MiB cap admits one 1920 × 1080 bitmap at 7.91 MiB. Driver copies and the destination cost extra. There is no pixel readback. A cached frame still copies the bitmap. Bypass caching during continuous changes or if direct painting is faster.
- Call `invalidate(true)` to return the bitmap when hiding a page. Call `dispose()` on permanent teardown. Changes to fonts, images or the world transform require explicit invalidation.

The technique follows [MDN's Canvas optimization guidance](https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API/Tutorial/Optimizing_canvas). Run `node --test spec/canvas-layer.test.mjs` to check cache hits, invalidation, direct rendering, failure recovery and teardown.
