# Limit simultaneous texture uploads

`warmResources` already spreads work for one object. If several objects become ready together, each has its own allowance. Give these producers one `UploadQueue` to share a count, estimated byte budget and CPU time per frame.

```js
import { Stage } from 'saltkit-webgl/runtime'
import { StreamWorld } from 'saltkit-webgl/resources'
import { UploadQueue } from 'saltkit-webgl/upload-queue'

const canvas = document.querySelector('canvas')
if (!canvas) throw Error('Missing canvas')
const stage = new Stage({ canvas })
const uploads = stage.own(new UploadQueue(stage))
const world = stage.own(new StreamWorld({
  parent: stage.scene,
  prepare: (root, { camera, signal }) =>
    uploads.prepare(root, { camera, signal, scene: stage.scene })
}))
// Register the project's cells with world.add().
stage.start((dt, time) => world.update(stage.camera, stage.dimensions.y, { time }))
```

Use the WebGL branch of a portable stage. Start Stage before awaiting the work. The queue only runs on Stage draws and requests them when needed. A paused or hidden stage can leave a promise waiting until it resumes. For a one-time load before starting Stage use [warmResources](../engine/lifetime.js).

## Scheduling and ownership

- `upload(textures, { signal })` takes an iterable of ready, ordinary Three.js textures. Keep new texture data marked for upload as usual. Stage multiple materials together by awaiting all uploads before swapping their maps. Call `stage.request()` after the swap for an on-demand scene.
- `prepare(root, { camera, scene, target, signal })` discovers source textures on a detached object. Supplying a camera first runs [compileAsync](https://threejs.org/docs/pages/WebGLRenderer.html#compileAsync) so compiled material uniforms can contribute maps. Supply the destination scene for lighting. One compiler call can be in flight. While waiting, the queue can admit other textures and needs no polling frame of its own.
- Three chooses the output shader when compilation starts. Both `stage.warmup()` and `uploads.prepare()` use the pass's main WebGL render target when available, otherwise the current binding. Use `target: null` for the screen, or `stage.warmup(null)`. To prepare a detached model before starting Stage with a lens, use `warmResources(renderer, root, { camera, scene, target: lens.main })`. The original binding returns before waiting for compilation.
- Defaults are `maxUploads: 3`, `maxBytes: 16777216` and `budgetMs: 2`. Time limits apply between starts. A single upload can take longer or exceed the byte cap. It can still progress alone. When the remaining bytes cannot fit the next map, the queue checks at most three more candidates. The oldest waiting map gets the first slot on the next upload turn. With a zero time allowance the queue admits one operation per frame, alternating shader starts and textures when both are ready.
- With the default `feedback: true`, a burst starts at one texture and grows by one per healthy frame. It can start at up to three in a measured, continuously rendered light scene. This requires at least 14 ms per frame, three frame samples, a normal recent interval and CPU and GPU samples below one quarter of the interval. Missing GPU timing keeps the conservative start.
- A long interval, high CPU time, a GPU query exceeding one frame or two consecutive queries above 75% of the interval halve the allowance. Each GPU result counts once. If several delayed results arrive together, the queue checks each of them and halves the allowance at most once per draw. One texture can always progress. After three healthy intervals the allowance can grow again. The queue reads existing samples, respects an explicit frame cap and never skips a Stage draw. Use `feedback: false` for fixed limits.
- Pending batches share texture objects. A later request can reuse a map that a sibling already submitted while waiting for other maps. Changing its version or disposing the GPU allocation makes it eligible again. The queue keeps no long-term residency cache. `pending` counts unfinished batches. An abort drops only the requesting batch. An in-flight browser compile can still complete. Context loss rejects outstanding work. Submit again after restoration.
- Completion means the CPU submitted [initTexture](https://threejs.org/docs/pages/WebGLRenderer.html#initTexture) calls. The GPU can still be working. For a separate preloading barrier, use `settled(renderer)` from the runtime. Keep the decoded sources for context recovery. Queue disposal detaches its task and rejects pending jobs. The caller retains ownership of textures and materials.

## Evidence

The shared allowance follows the scheduling idea in [PixiJS PrepareSystem](https://pixijs.download/v8.18.1/docs/rendering.PrepareSystem.html). Admission runs before the draw, following [WebGL guidance on uploads](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices). Byte counts come from `textureBytes`, including mip estimates. They describe the texture payload. Actual driver copies, allocation sizes and memory bus traffic are outside this measurement.

Run `node --test spec/upload-queue.test.mjs` and `node tools/check-upload-queue.mjs`. The latter writes `checks/upload-queue.json`. Eight detached objects with three 1024-square RGBA textures each use the same decoded inputs in four alternating runs. Independent calls to `warmResources` and a shared queue both render an animated foreground at 1920 × 1080 with uncapped Stage pacing and fixed resolution.

The test groups calls by [animation frame timestamp](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame). It measures CPU time around each upload, uses WebGL timer queries if available and records both submission time and an asynchronous completion fence. It checks full-frame pixels after timing, then releases all test textures. File decoding and network time are excluded.

The 24 maps contain 96 MiB of decoded data. Their mip chains bring the texture estimate to 134,217,696 bytes. A 16 MiB budget needs at least eight upload frames here. At 60 Hz the gap between the first and eighth starts is already about 116.7 ms. CPU submission and GPU completion can take longer.

For additional comparisons, run `node tools/check-upload-queue.mjs` with one of these flags.

| Flag | What changes |
| --- | --- |
| `--sweep` | Measure whole GPU frames in the light scene. Compare fixed limits, gradual ramp and the current feedback policy in forward and reverse order. |
| `--pressure` | Render eight meshes with a physical material under twelve point lights. Compare the same policies and an experimental fence check. After timing, interrupt a partial upload with actual context loss when supported. |
| `--memory` | Use an isolated browser and the [residency observer](../tools/check-residency.mjs). Pause at decoded, half-uploaded, fully uploaded and released states. Force collection and take three samples per state outside all frame timing. |
| `--staging` | Compare native WebGL2 uploads from a byte array or an ImageBitmap with fresh or reused storage in four fresh browser sessions. |
| `--drain` | After the last forced collection, watch native counters again at 2, 5, 10 and 20 seconds without further explicit collection. |
| `--history` | Navigate away and restore a completed, half-uploaded or cancelled batch. Add `--require-bfcache` to fail if the page reloads. |

On Windows, separate process private bytes, V8 backing storage and GPU shared usage describe different views of memory. Some pages appear in more than one view. [Microsoft explains the overlap](https://devblogs.microsoft.com/directx/gpus-in-the-task-manager/) and [counter limitations](https://learn.microsoft.com/en-us/troubleshoot/windows-client/performance/gpu-process-memory-counters-report-wrong-value). Keep the columns separate. A missing counter or ambiguous adapter produces a null summary.

## Local results

The headless Chrome 158 run used the AMD integrated GPU via ANGLE D3D11. The WebGL context requested high performance and disabled antialiasing. Each row gives the two runs in execution order. All four final RGBA8 frames produced checksum `151926fb`.

| Scheduling | Most maps started together | Longest browser callback gap | Longest gap between completed JS draws | GPU barrier complete |
| --- | ---: | ---: | ---: | ---: |
| Eight independent loaders | 13 / 14 | 66.7 / 33.4 ms | 89.7 / 61.5 ms | 166.6 / 116.9 ms |
| Shared queue | 3 / 3 | 16.9 / 16.9 ms | 18.6 / 17.2 ms | 166.8 / 166.9 ms |

The shared queue reduced the longest gap between draws in both comparisons. The GPU barrier for the full batch completed about 0.2 ms later in the first pair and 50.0 ms later in the second. In `checks/upload-queue-sweep.json`, the first feedback run received a 22.9 ms and a 4.3 ms GPU sample together on its seventh turn. The queue saw the earlier spike and kept the limit at one map. This run took 15 upload turns and the second took eight.

Under the twelve-light foreground in `checks/upload-queue-pressure.json`, the shared feedback policy reached 45.3 and 17.3 ms between completed JS draws. Its GPU barriers resolved after 500.5 and 300.3 ms. A fixed three-map limit finished in 317.1 and 233.6 ms with worst draw gaps of 40.7 and 26.2 ms. An expensive individual map or foreground can still miss a frame. These times describe browser callbacks, submission and GPU synchronization. Display scanout was outside the test.

The pressure run also forced real WebGL context loss after the first 12 maps. Both direct uploads and detached scene preparation rejected the interrupted batch. Old texture disposal listeners fell from 12 to zero. A fresh request after restoration prepared all 24 maps and recovered the same frame checksum.

The [back/forward cache](https://web.dev/articles/bfcache) test used 24 smaller 128 × 128 maps. Chrome delivered trusted `pageshow` events with `persisted: true` and preserved the live context in all three cases. Finished uploads stayed at 24 actual `texSubImage2D` calls. A stage held after 12 uploads finished at 24 when released. Both produced checksum `40810c1` at 640 × 360. A cancelled batch stayed at 12 and reported zero remaining textures. After explicit collection, none of the 24 source texture objects remained reachable through the test's weak references. Collection timing in a running game is up to the browser.

### Delayed release

In `checks/upload-queue-drain.json`, three production queue cycles each returned Three.js texture counts to baseline. V8 backing storage went from 1.3 to 97.3 and back to 1.3 MiB. GPU process private bytes took longer to settle.

| Sample | Warm | Last release | +2 s | +5 s | +10 s | +20 s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| GPU process private MiB | 223.5 | 594.7 | 582.7 | 346.4 | 214.1 | 214.2 |

The separate native controls in `checks/upload-queue-staging.json` updated 24 RGBA8 textures with 11 mip levels four times per session. A one-pixel tag verified each of the 384 updates after a GPU fence. The bitmap arms closed each temporary ImageBitmap after upload. Reusing the same 24 storage allocations left GPU process private bytes at 391.2 MiB for arrays and 381.1 MiB for bitmaps five seconds after release. Fresh allocations per batch ended at 219.5 and 215.1 MiB. A separate reused-array run still showed 379.4 MiB after 20 seconds against a 201.3 MiB warm baseline. These observations depend on the driver and browser. Process counters alone cannot identify a leak or predict the memory cost on another machine.

## Off-thread bitmap decode (`uploadDecoded`)

Use `await uploads.uploadDecoded(texture, { signal })` to decode `HTMLImageElement` textures (including `CubeTexture` 6-face arrays) off the main thread via `createImageBitmap` before calling `renderer.initTexture(texture)`. The original `<img>` reference is always restored in a `finally` block (preserving WebGL context-restore) and every temporary `ImageBitmap` is immediately closed so no extra CPU copy stays resident. It returns `true` when the bitmap upload ran and `false` when the caller should fall back to direct `upload([texture])`.

| Browser | `flipY: false` (e.g. cubemaps) | `flipY: true` (e.g. equirectangular) |
| --- | --- | --- |
| Chromium / Edge (modern) | `ImageBitmap` off-thread | `ImageBitmap` (`imageOrientation: 'flipY'`) |
| Firefox (modern) | `ImageBitmap` off-thread | Verified via `probeBitmapFlipY()`; `<img>` fallback if ignored |
| Safari 17+ | `ImageBitmap` off-thread | Verified via `probeBitmapFlipY()` |
| Safari 15-16 / older engines | `ImageBitmap` off-thread | `probeBitmapFlipY()` returns `false`; stays on `<img>` path |
