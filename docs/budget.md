# Automatic Render Resolution

`Stage` starts with `fps: 0` and `minFps: 30`. The browser may request every available frame, while `minFps` sets the timing target for internal pixel count. Setting a positive `fps` caps the output frame rate; if it is lower than `minFps`, it also governs resolution scaling.

The 30 FPS target is not a guarantee for every one-second window. In the [current load test](#comparison-after-the-fix) starting at 1,920 x 1,080 pixels, resolution dropped to 1,382 x 778; the weakest second contained 23 frames during startup and 35 during the final measurement window. For predictable load spikes with a strict timing budget, pre-selecting a fixed resolution is also worth considering.

```js
import { Stage } from 'saltkit-webgl/runtime'

const stage = new Stage({
  canvas: document.querySelector('canvas'),
  adaptive: true,
  minScale: 0.62,
  maxScale: 1,
  maxPixels: 1920 * 1080
})

stage.start()
```

`scale` multiplies both side lengths, so `0.8` keeps roughly 64 percent of the pixels. By default, `scale` ranges from 0.62 to 1. `maxPixels` caps the baseline area first. The actual size is stored in `stage.dimensions` and rounded to even pixel dimensions. CSS layout is unaffected.

- `stage.quality(1, false)` selects fixed full resolution within the configured bounds.
- `stage.quality(1, true)` enables adaptive scaling from a fresh starting scale.
- `stage.budget.clear(true)` clears previously rejected sizes after a known scene transition without immediately changing the current size. A normal pause keeps learned bounds intact.
- `stage.report()` returns frame times plus CPU and available GPU measurements. For sliding one-second minimums, use `frameAudit` on a continuous sequence of real frame intervals, keeping pauses in separate measurement segments.

## When the Resolution Changes

Automatic adjustments are decided after drawing, and `Stage` applies them immediately before the next draw - prior to `step` and all tasks. Until then, `afterDraw`, `report()`, `dimensions`, and `budget.scale` still refer to the frame just drawn, allowing the browser to present it intact. A manual `stage.draw()` with zero timestep also applies a pending switch.

In on-demand mode, the controller requests a follow-up frame, and any extra `request()` issued inside `onResize` is preserved. Pausing, stopping, locking via `hold()`, context loss, or a viewport resize discards any pending decision. `quality()` applies the new size immediately; calling `stage.quality(stage.budget.scale, true)` preserves the current size while discarding a pending change. `resize()` also takes effect synchronously. In a custom loop, place both calls before drawing the next frame, because changing canvas dimensions clears the completed drawing buffer.

## Custom Render Loop

`ResolutionBudget` and the TypeScript type `ResolutionOptions` are exported from `saltkit-webgl` and `saltkit-webgl/runtime`. The controller itself does not schedule frames, and its memory footprint stays constant regardless of frame count.

```js
import { ResolutionBudget } from 'saltkit-webgl/runtime'

const budget = new ResolutionBudget({ target: 30 })

let currentScale = budget.scale

function beforeDraw() {
  if (budget.scale === currentScale) return
  resizeTargets(budget.scale)
  currentScale = budget.scale
}

function afterDraw(intervalMs, freshGpuMs, cpuMs, refreshMs) {
  budget.sample(intervalMs, freshGpuMs, cpuMs, refreshMs)
}
```

`resizeTargets` represents resizing your output and any intermediate buffers (`Stage` already handles this automatically). All timings are in milliseconds. `intervalMs` is the elapsed time between two actually drawn frames; passing a clamped simulation delta would hide overload. For `freshGpuMs`, pass only a newly completed query result - pass `0` when no result is ready, when the timebase is disjoint, or when the timer extension is unavailable. `refreshMs` is the estimated display refresh period, falling back to 60 Hz.

## How the Controller Decides

1. Three consecutive large overruns can trigger an immediate downscale. When intervals vary strongly and no GPU timing is available, a fourth frame confirms the drop. A single long interval in a normal alternating short/long display cadence must not trigger this path on its own.
2. Otherwise, eight intervals are evaluated. For the short decision window, the two longest intervals and one peak each from CPU and GPU timings are trimmed; minor overruns typically require a second window. Across 32 intervals, surpluses and repeated drops are also tallied so periodic single-frame drops (which would always be trimmed as the longest sample in the short window) still get caught. When one or two sharp outliers occur, at least one full frame budget of cumulative deficit must remain across 32 intervals after trimming. If CPU time exceeds the frame budget in more than two intervals, this extra attempt is skipped. The [counter-test](../checks/ring-budget.json) also illustrates the limit of this mechanism: when frame intervals cannot change, frame rate stays unchanged despite a single resize.
3. Target pixel area is derived from available time and measured work, and its square root gives the new axis scale. Each downscale targets 72 to 96 percent of the current side length, clamped by `minScale`. After an additional sample point, a resolution-independent work fraction can be estimated. The original area rule comes from Afterlight WebXR; attribution is listed in [NOTICE.txt](../NOTICE.txt).
4. Eight presentations are ignored after a downscale and four after an upscale, because in-flight frames and freshly allocated buffers can briefly reflect the previous state. `Stage` also discards stale GPU queries on resize.
5. With proven headroom, quality can step up after 1.2 seconds of evaluated frame time; weaker evidence requires at least 3.6 seconds. A failed upscale reverts to the last proven scale, and further retries require changed measurements or an explicit scene change.

When the CPU is already the bottleneck, shrinking the render surface rarely helps. With unknown display refresh rate and missing GPU timings, one brief probe may still be needed; if it shows no measurable gain, the search stops. Even the minimum scale cannot guarantee a specific frame rate.

At 30 Hz without a GPU timing signal, an unloaded scene can continue reporting the exact same frame intervals as before unloading, preventing the controller from detecting new headroom after a failed upscale. After a known scene change, call `stage.budget.clear(true)` to re-open probing.

## Model Simulations

The [reproducible traces](../checks/budget-traces.json) compare the frozen [previous version](../spec/budget-reference.mjs) against the current class. In the baseline model, CPU and GPU overlap, 80 percent of GPU work scales with pixel area, and presentations snap to integer display refreshes. Ten display rates span 30 to 240 Hz, with GPU timings delayed by one or three frames, arriving every frame, every fourth frame, or not at all.

Each of the 4,800 combinations ran for 540 intervals, with final metrics measured over the last 180. In 2,364 combinations, an interval of at most 331/3 ms was achievable at minimum scale even under the worst modeled timing jitter.

| Metric | Previous | Current |
| --- | ---: | ---: |
| Achievable cases with fewer than 30 frames in the worst final 1 s window | 572 | 48 |
| Intervals over 34 ms across those 2,364 final windows | 84,296 | 93 |
| Interventions in 1,152 cases already fast enough at full quality | 120 | 0 |
| Persistent downscales in 1,164 clearly CPU-bound cases | 280 | 0 |
| Total resizes across all 4,800 traces | 4,532 | 4,274 |
| Traces with resizes during the final 180 frames | 236 | 0 |
| Maximum resizes in a single trace | 4 | 5 |

The 48 remaining misses occur at 59.94 Hz: two display refreshes equal 29.97 FPS, so some one-second windows fit only 29 frames even when every interval stays within the 2/3 ms tolerance. A separate run with `minFps: 34` as extra margin achieved at least 30 frames in the worst final window across all 48 cases, keeping 52.3 percent of baseline pixels on average. That setting raises the minimum target while leaving the upper frame rate uncapped.

With 45 ms of GPU work and two frames of query latency, the controller reacted after 3 intervals instead of 64. With 33 ms CPU work, 38 ms GPU work, and three frames of latency, it performed a single effective downscale after 6 intervals. Across 1,266 additional tests at integer display rates from 30 to 240 Hz, timestamp jitter up to +/-1.6 ms, and up to two glitches per 73 frames, healthy 30 FPS pacing remained at full resolution.

JavaScript overhead increased. Across nine local runs of 262,144 calls each in Node 24.19, median cost with a GPU signal was around 57 ns per call (previously 19 ns), and around 76 ns versus 16 ns without a signal, including loop overhead. Bundled standalone with its dependencies, the minified class measures 2,171 bytes gzipped.

## First WebGL2 Measurement

In the initial browser comparisons, both controllers resized immediately after drawing. [The resize-switch investigation](budget-switches.md) documents the presentation glitch discovered there and re-runs the comparison with the corrected order. The numbers below record the starting baseline.

The [desktop log](../checks/budget-browser.json) captures real intervals between drawn frames in Chrome 158 on Windows using ANGLE over Direct3D 11 on AMD Radeon Graphics. Output started at 1,920 x 1,080 with no FPS cap, loaded by a single fullscreen shader quad. After warm-up, the chosen loop count yielded a median calibrated GPU time of 47.31 ms at full size. Both variants received the same shader and load curve, and the legacy comparison preserves its 16-frame startup delay.

| Desktop test | Intervals | Over 34 ms (before) | Over 34 ms (new controller) | Slowest second (before) | Slowest second (new controller) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full load from start | 174 | 86 | 11 | 17 | 25 |
| 28 heavy frames, GPU timings available | 200 | 18 | 8 | 23 | 26 |
| 28 heavy frames, GPU timings hidden | 200 | 4 | 10 | 31 | 27 |
| 112 heavy frames then unload, GPU timings hidden | 420 | 64 | 11 | 18 | 26 |

At startup, the first resize happened after 283.4 ms instead of 3,999.7 ms, stepping directly to 1,440 x 810 pixels, whereas the previous version took two switches to reach 1,478 x 832. Over the final 84 intervals, the new controller averaged 33.60 FPS with a one-second minimum of 32, up from 30.00 FPS with a minimum of 28. The first resize itself remains costly: one of the following eight intervals reached 100 ms.

After 112 heavy frames without a GPU signal, the new controller recovered to full resolution, while the previous version stopped at 87 percent axis scale. Both light control runs of the current controller stayed at full size and roughly 60 FPS, with no extra frames drawn during the three observed browser cycles after stopping.

For brief load spikes, the benefit is less certain. In the desktop test with 28 heavy frames and hidden GPU timings, downscaling hurt: the previous version stayed at full size throughout and had six fewer slow intervals. Work already queued on the GPU and the cost of resizing can outlast a short burst. When GPU timings were hidden, real queries continued running for independent measurement while the budget received `0`.

In [four additional comparison pairs](../checks/budget-bursts.json), each variant went first twice. Calibration measured 48.53 ms, and all eight runs then used the same 28-heavy-frame shader burst with hidden GPU timings.

| Metric across four runs | Previous | New controller |
| --- | ---: | ---: |
| Intervals over 34 ms (out of 800 each) | 89 | 54 |
| Slowest second in each pair | 21, 17, 18, 23 | 19, 25, 19, 19 |
| Resizes | 3 | 9 |
| Longest single interval | 67.0 ms | 183.3 ms |
| Runs finishing at full size | 1 | 4 |

Slow-interval counts dropped in all four pairs, while the slowest one-second window improved in two and worsened in two. The longest interval occurred within eight frames of a downscale. For predictable short effects, comparing against a pre-selected fixed resolution is therefore worthwhile.

## Mobile Viewport and Image Quality

For the [mobile viewport test](../checks/budget-mobile.json), Chrome emulated touch and a device pixel ratio of 1.75 on the same desktop GPU, starting with an 844 x 390 drawing buffer. This measures a smaller viewport rather than real phone performance.

Calibration gave a median GPU time of 49.63 ms. At startup, intervals over 34 ms fell from 83 to 7, and the first resize occurred at 266.7 ms instead of 3,899.7 ms. Over the last 84 intervals, mean FPS rose from 30.92 to 37.90 and per-second minimum from 29 to 37. Across the full startup including the first resize, the minimum was 29 versus 18 previously. After sustained load without a GPU signal, the new controller returned to full size while the previous version stopped at 88 percent axis scale.

After timing measurements, a static test pattern with fine rings and spokes was re-rendered at each resolution actually used and bilinearly upscaled back to baseline size. Luminance comparison uses complete 8 x 8 pixel blocks, where SSIM 1 means exact match with the reference. The numbers below apply to this high-detail pattern at the final resolution reached under startup load.

| Baseline size | Previous | SSIM (before) | New controller | SSIM (after) |
| --- | --- | ---: | --- | ---: |
| 1,920 x 1,080 | 1,478 x 832 | 0.959 | 1,440 x 810 | 0.956 |
| 844 x 390 | 650 x 300 | 0.742 | 608 x 280 | 0.711 |

On the smaller canvas, the pattern diverges more noticeably from the reference. Scenes with critical fine contours may benefit from a higher `minScale`, trading away some headroom for absorbing load spikes.

## Comparison After the Fix

In the [desktop measurement](../checks/budget-current-browser.json) and [mobile viewport measurement](../checks/budget-current-mobile.json), both comparison arms now share the same order: size changes are applied right before the next draw. The legacy controller still keeps its original 16-frame startup wait. The numbers below compare both controllers under identical presentation order; the [separate switch-timing comparison](budget-switches.md) holds the controller constant instead.

Recalibration measured a median GPU time of 48.64 ms at 1,920 x 1,080 and 49.92 ms at 844 x 390. Again, the mobile run used desktop-GPU emulation, and frame rates remained uncapped in both runs.

| Startup under full load | Desktop before | Desktop new | Mobile before | Mobile new |
| --- | ---: | ---: | ---: | ---: |
| First resize | 4,283.0 ms | 350.0 ms | 3,049.8 ms | 316.5 ms |
| Intervals over 34 ms (out of 174) | 80 | 13 | 45 | 10 |
| Lowest frames in any 1 s window overall | 15 | 23 | 21 | 29 |
| Mean FPS over the final 84 intervals | 32.73 | 37.06 | 28.32 | 35.75 |
| Lowest frames in any 1 s window within the final 84 intervals | 31 | 35 | 24 | 34 |
| Final size | 1,478 x 832 | 1,382 x 778 | 776 x 358 | 624 x 288 |
| Test-pattern SSIM at final size | 0.963 | 0.955 | 0.816 | 0.724 |

The final window met the target in both viewports, while individual seconds during startup dipped below 30 FPS. The new controller also reduced slow-frame counts under changing loads, though during 28 heavy frames without a GPU signal on desktop, the longest interval reached 83.3 ms versus 50.3 ms previously.

| Intervals over 34 ms | Desktop before | Desktop new | Mobile before | Mobile new |
| --- | ---: | ---: | ---: | ---: |
| 28 heavy frames with GPU signal (200 intervals total) | 25 | 8 | 14 | 8 |
| 28 heavy frames without GPU signal (200 intervals total) | 24 | 10 | 26 | 9 |
| 112 heavy frames without GPU signal (420 intervals total) | 96 | 20 | 37 | 12 |

After all three load transitions, the new controller returned to full resolution, whereas the legacy controller ended five of the six runs at reduced size. Under light load, full resolution was preserved in both viewports: all four light control runs averaged roughly 60 FPS with at least 59 frames in the weakest one-second window.

## Reproducing the Measurements

Run these commands from the project root. The browser tests use Chrome, a local test server, and the shared GPU measurement queue. Calibration requires WebGL2 with the timer query extension, though the controller itself works without it. JSON logs include SHA-256 checksums of the measured sources.

Without `--at-end`, the browser benchmarks write `budget-current-browser.json` and `budget-current-mobile.json`. Passing `--at-end` reproduces the legacy order and is also used by the repeated short-burst test. Re-running overwrites the corresponding log under `checks`; GPU load and measurements vary between runs.

```sh
node --test spec/budget.test.mjs spec/pacer.test.mjs spec/runtime.test.mjs spec/resources.test.mjs spec/worker-stage.test.mjs spec/upload-queue.test.mjs
node tools/check-budget-traces.mjs
node tools/check-budget.mjs
node tools/check-budget.mjs --mobile
node tools/check-budget.mjs --at-end
node tools/check-budget.mjs --at-end --mobile
node tools/check-budget-bursts.mjs
```
