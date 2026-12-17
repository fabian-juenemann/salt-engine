# Stage, frame timing and ownership

A Stage hosts one canvas, one active scene, one camera, and an optional final rendering pass. Browser applications can use the clock, simulation, asset pools and offline utilities independently.

```js
import {Stage} from 'saltkit-webgl/runtime'
import {BoxGeometry, Mesh, MeshBasicMaterial} from 'three'

export async function makeView(canvas) {
  const stage = new Stage({canvas, continuous: false, offscreen: true})
  const shape = new Mesh(stage.own(new BoxGeometry()),
    stage.own(new MeshBasicMaterial({color: 0xee5338})))
  stage.scene.add(shape)
  stage.camera.position.set(1.7, 1, 3)
  stage.camera.lookAt(0, 0, 0)
  const turn = () => {
    shape.rotation.y += 0.3
    stage.request()
  }
  canvas.addEventListener('pointerdown', turn)
  stage.own({dispose() { canvas.removeEventListener('pointerdown', turn) }})
  await stage.warmup()
  stage.start()
  return stage
}
```

Give the canvas a CSS width and height, e.g. `display:block;width:100%;height:100%` in a sized parent. Use `stage.dispose()` at teardown. A renderer created by the Stage is released by it. A renderer passed in belongs to its caller. `stage.own(item)` registers the item's `dispose` function and returns the item. The Stage does not walk arbitrary scene children to infer ownership. A resource referenced by siblings should have just one owner. See [streaming](./streaming.md) for shared assets.

## Order and units

1. Set `stage.pass`, if any, before warming programs. `stage.warmup()` targets a compatible pass's `main` render target, otherwise the currently bound target. `warmup(null)` explicitly chooses the screen. A [LensPass](./lens.md) can warm concurrently with `Promise.all([stage.warmup(), lens.warmup(stage)])`. Warm all visible material variants, including first-use states at a cut. Mesh compilation alone does not guarantee texture residency.
2. `start(step)` supplies `step(dt, time, stage)` with simulated seconds. Large deltas in the browser loop are capped at 0.12 s for integration. Frame measurements use the actual interval. Put collision integration on a fixed step when necessary.
3. `stage.use((s, dt) => ...)` registers a pre-render task and returns a function that removes it. Register dependent tasks in order. Update controls, animation, shadow casters, secondary cameras and light maps before drawing the visible scene. `stage.afterDraw` runs after submission.
4. `request(n)` wakes a noncontinuous Stage. Repeated requests coalesce. A request can maintain an easing tail by requesting another frame while a value is moving. `pause(true)` and `stop()` are explicit controls. `hold()` returns an idempotent release function. Capture and modal UI can hold the same view at the same time. Always release in `finally`.
5. `onActivity(active)` reflects eligibility to render, including loss, pauses, visibility and nested holds. Sleeping between requests is still eligible. Use a single application handler to pause the audio mixer and clear pressed keys. `onContext(lost)` should invalidate all dependent render targets and re-prime any raw GL resources after recovery. Keep sources alive for textures that Three.js must recreate. See [browser events](./browser-link.md), [portability](./portability.md) and [upload scheduling](./upload-queue.md).

## Image size and timing

`fps: 0` follows browser animation frames. `minFps: 30` is a resolution controller target. It cannot guarantee delivery during OS scheduling, device loss, shader compilation, thermal throttling or backgrounding. `maxPixels` and `scale` affect the drawing buffer. `stage.width` and `height` describe the layout. Inspect `stage.dimensions` and `stage.report()` for the actual pixels. CSS scale and device pixel ratio can differ. The [resolution guide](./budget.md) explains the controller.

Automatic changes are committed at the start of the next render. Resizing a WebGL drawing buffer immediately after submitting a frame can clear the image before presentation. Explicit `resize()` and `quality(scale,auto)` remain synchronous. An adaptive Stage reads asynchronous GPU timers when available. For fixed quality pass `measure: true` if timing is needed. A missing measurement is unknown. A near-zero reading cannot be inferred. For multi-pass accounting check the renderer's `info.autoReset` setting.

`stage.report()` summarizes the recent frame, CPU submission and query rings. Read it periodically. For a full route use [FrameAudit](./frame-audit.md). For CPU-only rendering see the [fallback guide](./fallback.md). For worker ownership use [WorkerStage](./worker-stage.md). The reference for the host is [runtime.d.ts](../engine/runtime.d.ts).

## Permanently removing a private canvas

Use `stage.dispose()` for ordinary teardown. If a component owns both the HTML canvas and its WebGL renderer, it can also [release the context early](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices#lose_contexts_eagerly) when permanently removing that view from a page that stays open. Use this once, after all consumers have finished with the image. Keep the context for reuse, shared renderers and back/forward cache restores. Skip this step on navigation.

```js
// Final removal of the private canvas passed to makeView above.
export function retireView(stage, canvas) {
  const gl = stage.renderer.getContext()
  const loss = gl.getExtension('WEBGL_lose_context')
  stage.dispose()
  canvas.remove()
  if (!gl.isContextLost()) loss?.loseContext()
}
```

Drop application references in either case. In one paired Windows test on Chrome 158 and AMD graphics, both runs removed the fifth Kai 17 canvas at 1920 × 1080. After ten seconds the GPU process reported 317 MiB of shared GPU memory with removal alone and 281 MiB with explicit context loss. After forced garbage collection in the test, those readings were 271 and 281 MiB. This suggests earlier release with no clear lasting savings. The counter covers the GPU process, including other browser work. Run `node tools/check-final-canvas.mjs` to reproduce `checks/final-canvas.json` in the source checkout.
