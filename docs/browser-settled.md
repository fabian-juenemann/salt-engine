# Browser warmup completion

Wait once for an existing WebGL submission with cancellation, a deadline and page lifecycle cleanup.

A tile viewer can warm the first sheet of a large map before replacing a thumbnail. Submit the draw first. Pass the renderer and the signal owned by this view.

```js
import {browserSettled} from 'saltkit-webgl/browser-settled'

const lifetime = new AbortController()
const completion = browserSettled(stage.renderer, {
  signal: lifetime.signal,
  timeout: 1200
})
const ready = await completion
```

Call `lifetime.abort()` on teardown and handle rejection at the view boundary. Keep the thumbnail or continue progressively if `ready` is false. A successful wait says nothing about display scanout or the cost of the next frame.

Pass a WebGL renderer and an optional scene-lifetime `AbortSignal`. The default deadline is 4,000 ms. A completed [WebGL fence](https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/fenceSync) resolves to `true`. Hidden pages, page exit, freeze, missing support, a failed wait and timeout resolve to `false`. A signal cancellation rejects with its reason. Context loss rejects with an error so the caller can rebuild resources.

A new fence cannot report completion until the browser regains control under the [WebGL 2 specification](https://registry.khronos.org/webgl/specs/latest/2.0/). The helper begins on the next animation frame and checks [without blocking](https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/clientWaitSync) at most once per frame. A separate deadline lets an outstanding wait finish when [animation frames are suspended](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame). Browser scheduling can delay callbacks. The helper also releases pending work on [page lifecycle events](https://developer.chrome.com/docs/web-platform/page-lifecycle-api). It removes its listeners, frame callback, deadline and fence when finished.

[Three.js](https://github.com/mrdoob/three.js/blob/dev/src/utils.js#L423-L456) and [PlayCanvas](https://github.com/playcanvas/engine/blob/main/src/platform/graphics/webgl/webgl-graphics-device.js#L2582-L2602) also use asynchronous fence checks. Keep this optional wait outside the frame loop. For initial resolution selection use [preflight](./preflight.md) on an unstarted stage before its first draw. That module already waits for its own measurements.

The 1.1 [BrowserLink](./browser-link.md) entry re-exports this function. The direct subpath also works in a development checkout whose original runtime is still frozen. Importing the helper starts no timer and creates no GPU resources.

## Checks

Run `node --test spec/browser-settled.test.mjs spec/browser-edge-settled.test.mjs` in the source checkout. These CPU fixtures exercise one flush, zero blocking waits, denied scheduling, frozen tabs, aborted work and a lost context.
