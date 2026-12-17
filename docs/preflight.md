# Initial resolution from up to three GPU measurements

`preflight` optionally checks before the first visible frame whether the prepared scene is likely too expensive at the chosen resolution. A fast first measurement is enough to keep full size. Scaling down requires two slow measurements at full size and one measurably cheaper measurement at a smaller area. Afterward, normal [resolution budgeting](budget.md) takes over. The module schedules no recurring tasks and changes neither `fps` nor `minFps`.

In the [1080p test](#measurement-in-full-hd), the heavy scene achieved at least 48 frames per second from the first frame according to browser timestamps. In exchange, internal resolution dropped to 1,190 × 670 and startup time increased. On the first WebGL context, the probe itself took 260.5 ms. It is most worthwhile when the opening scene is expected to impose heavy GPU load and waiting before the first frame is acceptable.

## Usage

```js
import { Stage } from 'saltkit-webgl/runtime'
import { preflight } from 'saltkit-webgl/preflight'

const stage = new Stage({ canvas, scene, camera, adaptive: true })
await stage.warmup()
const measurement = await preflight(stage, { headroom: 0.2, timeoutMs: 1000 })
console.log(measurement.status, measurement.scale, measurement.elapsedMs)
stage.start()
```

The camera, visible objects, and shader parameters should already match the first rendered frame and remain unchanged during measurement. Calls to `renderer.render(scene, camera)` trigger the normal render hooks of the scene and its objects, so those hooks should not advance simulation state. The probe calls neither `stage.step`, tasks registered via `stage.use`, nor `afterDraw`. The stage still begins at frame and time zero. Three.js may already compile geometry, materials, and shadows.

This function is suited to a scene rendered directly with WebGL across the full drawing buffer. It requires an unused GPU timer query. If a custom render pass is attached to the stage, the check terminates before drawing with `unsupported`; such a pass could bind its own targets or advance frame history. Color conversion of a standard render target can also differ from the actual screen pass. The estimate does not include gameplay logic or extra CPU work introduced later.

The check starts only when the document is visible and the actual drawing buffer size matches. The stage must not have started yet, and no GPU timer query may already be active. When transferring a canvas to a worker, `document` is typically unavailable there; in that case, the host can forward visibility state via an abort signal.

### What happens on call

1. A temporary texture with a depth buffer is allocated at `stage.dimensions`. The base area may already be capped by `maxPixels` or the chosen initial scale. At 1,920 × 1,080 pixels, RGBA8 color takes 7.91 MiB; with four bytes of depth per pixel, the total is roughly 15.82 MiB plus driver-dependent overhead.
2. The first GPU measurement renders at full initial size. If its time fits within budget, the probe ends. Otherwise, it runs one measurement at the reduced area corresponding to `minScale` and a second measurement at full initial size. Only the small measurement restricts the active area with viewport and scissor.
3. Only one probe is in flight at a time. Before waiting for the result, the default framebuffer is restored as the render target, and each timer query is deleted afterward. Control returns to the browser while waiting. Switching to a hidden tab aborts the measurement. The temporary render target is disposed on completion or abort.
4. When a measurement calls for downscaling, `stage.quality(scale, true)` applies the size once before startup. Neither the simulation nor frame statistics receive artificial timing values. The return value reports both the initial scale and the scale active upon completion.

### Decision

The per-frame budget comes from `stage.budget.ms` (about 33.33 ms at 30 FPS). If either full-size measurement stays within budget, the initial size is kept. The same holds if the smaller area saves at most 10% compared to the faster full-size measurement, or if the available areas differ by less than 10%.

The estimated cost of the full area is the mean of the two full-size times, capped at 1.2 times the faster one to limit the influence of a single slow outlier. The smaller measurement provides a second point, from which the function estimates a fixed time component and an area-proportional component. Negative fixed components are clamped to zero.

The `headroom` reserve applies only when downscaling is required. The default of 0.2 leaves about 26.67 ms for estimated work at 30 FPS. After subtracting the fixed component, the ratio of remaining times determines the allowable area, and its square root gives the linear scale factor. The function rounds the scale down to hundredths and respects `minScale`. With a large fixed component, even the smallest size may still exceed budget.

### Limitations

Before each subsequent measurement, the function checks whether the remaining time would still cover a repeat of the first full-size probe. In the worst case, a slow render submission already in flight remains active after cancellation and its remaining runtime cannot be reliably bounded. An overly heavy single frame can still cause a long stall.

The first measurement can take longer due to compiling new shader variants or a still-low GPU clock. Timer validity is checked before the first probe and after each completed probe; a reported disjoint event aborts the run. The second full-size measurement can prevent an overly conservative downscale if it meets the time budget. This cannot predict long-term thermal or power throttling.

The small measurement reuses the full-size texture with a smaller viewport and scissor region. On tile-based GPUs or hardware with optimized clears, this can differ from an actually smaller render target. The function compares the WebGL drawing buffer dimensions directly against the stage dimensions; if they diverge (for example, after a later change to pixel ratio), no adjustment is applied.

## Return value and errors

`PreflightResult` contains `status`, `startScale`, `scale`, `frameMs`, `headroom`, the planned small-area ratio `area`, the measured GPU times in milliseconds `samples`, and elapsed wall time `elapsedMs`. When downscaling occurs, `fixedMs` is also included. On failed runs, `samples` may be empty or incomplete.

| Status | Meaning |
| --- | --- |
| `scaled` | The stage applied the reduced size. |
| `fits` | At least one full-size measurement fit within budget. |
| `flat` | The smaller area did not reduce cost enough. |
| `fixed` | Adaptive scaling is disabled or the available scale range is too narrow. |
| `busy` | The stage is already started, disposed, hidden, or busy; another target, XR session, or timer query may be active. |
| `unsupported` | Required features are missing or the render path is unsuitable (such as multisampling, a custom render pass, or a restricted viewport). |
| `stale` | The stage or its preconditions changed during measurement. |
| `lost` | The WebGL context was lost. |
| `disjoint` | The GPU reported an invalid timer state. |
| `invalid` | A timing value was missing or unusable. |
| `timeout` | The timeout expired, or the remaining time after the first measurement is unlikely to cover another probe. |

`headroom` must be at least 0 and less than 1, and `timeoutMs` must be finite and positive; invalid values throw a `RangeError`. The timeout cannot interrupt a synchronous draw call already in progress. An optional `AbortSignal` (`signal`) rejects the promise with its abort reason. Errors thrown by rendering code propagate normally.

## Measurement in Full HD

The [browser test](../checks/preflight.json) uses the same full-screen shader and 618 loop iterations as the [reference measurement](../checks/budget-current-browser.json). In that reference, the first second from the first drawn frame contained 24 additional frames, and the weakest sliding one-second window started 33.3 ms later with 23 frames. That reference defines the workload; fresh control runs are used for the actual comparison.

Two freshly launched Chrome processes on the same AMD Radeon under Windows each ran one heavy pass with and one without the probe. The first process ran without the probe first; the second ran with the probe first. Each run used a new WebGL context, the same prepared scene, `fps: 0`, `minFps: 30`, and standard adaptive resolution. Because the first context in a process was especially expensive, the table compares the first and second runs across both processes separately. The CSS viewport stayed 1,920 × 1,080 pixels throughout.

| Heavy scene | First context without probe | First context with probe | Second context without probe | Second context with probe |
| --- | ---: | ---: | ---: | ---: |
| Canvas, Stage, and scene setup | 286.2 ms | 336.2 ms | 8.3 ms | 13.7 ms |
| `stage.warmup()` | 21.9 ms | 24.4 ms | 10.8 ms | 11.6 ms |
| Additional `preflight` call | 0 ms | 260.5 ms | 0 ms | 273.2 ms |
| Time from setup start to first submission | 311.7 ms | 636.7 ms | 32.4 ms | 313.4 ms |
| Submissions in first second from setup | 19 | 17 | 30 | 36 |
| Frames in first second after first frame | 31 | 55 | 30 | 53 |
| Frames in weakest 1-second window | 27 | 48 | 27 | 51 |
| Mean frame rate over 174 intervals | 32.03 | 53.00 | 30.00 | 53.82 |
| Intervals over 34 ms | 23 | 1 | 17 | 0 |
| Longest interval | 150.0 ms | 99.9 ms | 66.7 ms | 33.6 ms |
| Size changes after drawing began | 1 | 0 | 1 | 0 |

With the probe, both heavy runs sustained at least 30 frames in every complete one-second window starting from the first frame. On a cold start including setup, submissions in the first second dropped from 19 to 17, and time to first submission increased by 325.0 ms. Because that includes context-creation variance, the table reports the standalone `preflight` call duration separately.

Submission timestamps come from `afterDraw`, measured from canvas creation (excluding browser launch and page load). As in the reference, frame rates are based on `requestAnimationFrame` timestamps for frames that actually drew, across all 174 consecutive intervals. An additional check of intervals between `afterDraw` calls showed at least 47 and 51 frames per second respectively with the probe, though individual gaps still reached 92.3 ms and 37.6 ms. Physical scanout time was not measured.

### Image quality and light scene

On the first context, the three GPU timer queries measured 111.27 / 33.39 / 76.78 ms; on the second, 98.98 / 35.95 / 81.49 ms. Both probed runs started at the 0.62 floor and remained there across the roughly 3.3 seconds measured. At the smaller size, median steady-state GPU times were 17.40 ms and 17.47 ms. The much higher startup figures show that the initial estimate can be overly conservative for sustained operation; longer-running scenes remain governed by normal adaptive scaling.

| Heavy scene | Initial size | Final size | Initial SSIM | Final SSIM |
| --- | ---: | ---: | ---: | ---: |
| First context without probe | 1,920 × 1,080 | 1,516 × 854 | 1.000 | 0.966 |
| First context with probe | 1,190 × 670 | 1,190 × 670 | 0.930 | 0.930 |
| Second context without probe | 1,920 × 1,080 | 1,556 × 874 | 1.000 | 0.968 |
| Second context with probe | 1,190 × 670 | 1,190 × 670 | 0.930 | 0.930 |

After the timing runs, these resolutions were compared on a static test pattern with fine spokes and rings, upscaled bilinearly to 1,920 × 1,080 pixels. SSIM was computed on luminance over complete 8 × 8 pixel blocks. Fine edges can visibly lose sharpness under a cold-start downscale estimate.

The light control scene (103 loop iterations) ran last in both processes. A single GPU measurement of 10.38 ms sufficed and full resolution was kept. Both runs sustained roughly 60 FPS over 78 intervals with zero intervals above 34 ms. The extra measurement took 24.4 ms, bringing time to first submission to 64.4 ms with the probe versus 32.8 ms without. When load is known to be light, skip `preflight`.

### Why measurements run sequentially

An [earlier experiment](../checks/preflight-batch.json) submitted three passes together after a small warmup, making it impossible to cancel them once queued. The current implementation waits for each result in turn and can skip subsequent passes.

| Call duration | Batched submission | Sequential submissions |
| --- | ---: | ---: |
| Heavy scene on first context | 232.8 ms | 260.5 ms |
| Heavy scene on second context | 159.9 ms | 273.2 ms |
| Light scene | 56.9 ms | 24.4 ms |

Sequential submissions added lead time under heavy load, while cutting the light scene from three measurements down to one. Because the two experiments ran at different times, GPU load and clock speeds may also have differed between them. `preflight` remains strictly optional; applications with a tight time-to-first-frame budget can call `stage.start()` directly.

## Reproducing measurements

Run these commands in the source repository. The browser check requires Chrome with WebGL2 and the `EXT_disjoint_timer_query_webgl2` extension, using the shared queue across two separate browser sessions. The reference file remains untouched; re-running replaces `checks/preflight.json` with time series, quality metrics, and SHA-256 checksums of the relevant sources. Bundled standalone with Three.js externalized, the module measured 4,001 bytes minified and 1,827 bytes gzipped.

```sh
node --test spec/preflight.test.mjs spec/budget.test.mjs
node tools/check-preflight.mjs
```
