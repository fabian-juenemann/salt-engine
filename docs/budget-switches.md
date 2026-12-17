# Where Resize Delay Comes From

In the [short load-burst comparison](../checks/budget-bursts.json), the longest frame interval reached 183.3 ms, occurring six draw calls after a downscale. The follow-up experiments below examine the timing and cost of resolution switches. They run on the same Radeon GPU under Chrome using the unmodified controller. These findings led to a change in draw order; alternative thresholds and output buffers are included solely for comparison.

## Isolating the Drawing Surface

For the [root-cause test](../checks/budget-cause.json), all four variants rendered 100 intervals containing 36 heavy frames using the same fullscreen shader load. In two variants, rasterized width and height dropped from 1,920 x 1,080 to 1,594 x 896 on the ninth heavy frame. Four runs rotated the execution order so each variant ran once in every position.

| Method | Longest `setSize` call | Longest frame interval | Intervals over 34 ms (out of 400) |
| --- | ---: | ---: | ---: |
| Keep full size | no switch | 116.8 ms | 131 |
| Resize actual canvas | 93.8 ms | 149.9 ms | 69 |
| Shrink viewport only | below measurement resolution | 66.8 ms | 84 |
| Preset to 1,594 x 896 before test | no switch | 66.4 ms | 77 |

Shrinking only the viewport leaves an unused border and is used here purely to isolate rasterization area. The four true canvas resizes occupied the main thread for 62.7 to 93.8 ms, measured as wall time directly around `renderer.setSize` (which may include time spent waiting on other processes).

The longest frame interval in each case (100 to 149.9 ms) appeared five or six draw calls after that resize call, even though the main-thread draw call itself took only 0.1 to 0.2 ms. The spacing between browser callbacks and the duration of JavaScript work must therefore be evaluated separately. These measurements cannot reveal the exact internal sequence inside browser, driver, and GPU, and a slow frame can also occur without a resize.

## Waiting Longer to Confirm

In the [timing comparison](../checks/budget-timing.json), 32 light frames were followed by either 12 or 28 heavy frames, with both cases tested twice and GPU timings hidden from the controller. After 16 consecutive fast frames, two test variants waited for additional budget deficit: they accumulated per-interval deviation from the target, capped each individual loss at one frame budget, and credited earlier time surplus, never letting the deficit account drop below zero.

| Variant | Resizes | Over 34 ms (out of 680) | Longest interval | Lowest per-second minimum |
| --- | ---: | ---: | ---: | ---: |
| Current controller | 10 | 50 | 149.9 ms | 18 |
| Four extra frame budgets | 8 | 50 | 133.3 ms | 18 |
| Twelve extra frame budgets | 4 | 67 | 133.3 ms | 14 |
| Fixed full size | 0 | 71 | 67.0 ms | 15 |

The medium delay avoided two switches without improving the slowest one-second window. The longest delay worsened sustained load bursts, and a single resize still blocked the main thread for up to 131.8 ms.

## Full-Frame Output at Fixed Canvas Size

The [pre-allocated color target test](../checks/budget-stable.json) renders the active subregion into an RGBA8 texture and upscales it across the full canvas. At 1,920 x 1,080, color storage alone adds 7.91 MiB of memory, plus one fullscreen pass per downscaled frame. The test shader does not require a depth buffer.

Across four pairs with an identical schedule, the longest main-thread draw duration dropped from 73.2 to 1.9 ms. The largest frame interval fell from 133.3 to 83.3 ms, and intervals over 34 ms dropped from 75 to 62 out of 440. Under automatic control, results were mixed: 23 versus 20 long intervals for 28 heavy frames, and 27 versus 30 for 96 heavy frames. After upscaling, the static comparison pattern filled the full output and scored SSIM 0.970 against full resolution.

The existing `LensPass` already has a scene target and a fullscreen final pass, allowing internal resolution changes without an extra buffer. In the [simple camera setup](../checks/budget-lens.json), total long intervals rose from 96 to 105. [With temporal anti-aliasing, bloom, and blur](../checks/budget-lens-fx.json), they dropped from 87 to 83, and under sustained load the largest interval fell from 116.7 to 50.2 ms - though one of those runs ended at the lowest resolution tier. Static outputs at fixed canvas size achieved SSIM 0.999 and 0.993, respectively, against the upscaled legacy output.

Fixed canvas output eliminated the long synchronous canvas resize call, but the final pass shaded more pixels. The occasionally better spikes are therefore not enough to prefer this mode unconditionally.

## What Actually Reaches the Screen

Resizing at the end of a draw call can clear the finished frame before presentation. In the [first color test](../checks/budget-frame.json), the scene drew solid teal on frame 4 and blue on frame 5. Frame 4 triggered a downscale from 640 x 360 to 480 x 270. The harness halted immediately after either frame 4 or frame 5, then inspected a pixel in a screenshot captured two browser cycles later.

With the old order, frame 4 displayed the purple page background (RGB 124, 52, 108), while reading the drawing buffer directly in `afterDraw` returned black. The same screen glitch occurred without any readback. With no resize, or when deferring the resize until right before the next draw, frame 4 appeared teal as expected (RGB 24, 200, 151). Frame 5 was blue (RGB 40, 78, 193) in all cases.

The [second color test](../checks/budget-presentation.json) exercises the fixed `Stage` in the normal browser loop, with `continuous: false`, and with externally triggered `stage.draw()`. All eight checks on this path produced the expected colors and sizes. In on-demand mode, four requested frames were enough for the pending switch to also draw the fifth frame, after which the scene requested no further frames. Stopping after frame 4 left frame 4 visible.

This color check is separate from performance benchmarks and inspects a halted frame in Chrome. How often the display actually shows the page background during continuous animation cannot be inferred from `requestAnimationFrame` timestamps alone.

## Switching at the End vs. Start of a Draw Call

Each series contains eight alternating-order pairs at 1,920 x 1,080 with no FPS cap. Four pairs downscale to 83 percent after frame 41 and return to full size after frame 90, so frame 42 is the first reduced-resolution frame in both variants. Two more pairs use automatic scaling over 28 heavy frames without a GPU timing signal, and two pairs run 96 heavy frames with a GPU signal. Actual GPU time was recalibrated per series, so comparisons are only valid between the two variants within the same series.

In the old order, reallocation happens immediately after drawing; in the new order, immediately before the next draw. In the logs, `Tail` denotes the old order and `Head` the new order. `changes[].draw` counts frames already drawn at that point. `completeDraw` measures total time including reallocation before the first work item, whereas the nested `cost` measurement starts at `step` and excludes reallocation.

| Measurement series | Calibration median | Over 34 ms (out of 1,232), old / new | Longest interval, old / new | Longest `setSize`, old / new | Weakest second, old / new |
| --- | ---: | ---: | ---: | ---: | ---: |
| [First test with deferred switch](../checks/budget-order.json) | 51.00 ms | 135 / 131 | 183.2 / 133.4 ms | 174.7 / 103.7 ms | 16 / 17 |
| [Final Stage, direct output](../checks/budget-order-current.json) | 52.15 ms | 91 / 118 | 133.4 / 116.7 ms | 78.2 / 74.4 ms | 21 / 18 |
| [Final Stage with LensPass](../checks/budget-order-lens.json) | 52.45 ms | 111 / 126 | 166.7 / 116.7 ms | 152.7 / 83.6 ms | 15 / 20 |

In the first test, the interval immediately following a 174.7 ms `setSize` call lasted 183.2 ms. For the original 183.3 ms spike, six draw calls lay in between; similar duration alone does not prove an identical cause.

Across 24 pairs, the worst delay dropped in 18 pairs, stayed equal in 3, and rose in 3. Slow-frame counts showed 11 improvements, 11 regressions, and 2 ties. Even with a fixed switch schedule, load fluctuated: with direct output, slow frames across the four fixed pairs rose from 44 to 64; with `LensPass`, they fell from 63 to 59.

The new order stays because of the verified presentation bug. These measurements do not support claiming a consistently higher frame rate, and reallocation costs remain visible. Controller thresholds, intermediate buffer count, and default target frame rate are unchanged by this fix.

## Reproducing the Measurements

These commands use the same local test environment and GPU queue as the [controller comparison](budget.md). The [harness for the legacy order](../spec/budget-at-end.mjs) applies the newly computed size immediately inside the isolated browser script; the first five commands below use that legacy order. Logs include SHA-256 checksums for the measured builds. The earliest runs predate the fix and shader warm-up changes. For the final `Stage`, the second and third table rows and the second color test are authoritative.

```sh
node tools/check-budget-switches.mjs cause
node tools/check-budget-switches.mjs timing
node tools/check-budget-switches.mjs stable
node tools/check-budget-lens.mjs
node tools/check-budget-lens.mjs --effects
node tools/check-budget-order.mjs
node tools/check-budget-order.mjs --lens
node tools/check-budget-frame.mjs
```
