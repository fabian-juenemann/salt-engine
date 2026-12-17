# Cross-browser rendering check

Firefox 162 and Chrome 158 both selected WebGL 2 on this Windows laptop. With WebGL disabled at browser startup, both selected the CPU rasterizer and presented its frames through Canvas 2D. The test scene contains a moving box on a plane, changing sunlight, a camera orbit and, on WebGL, a cached sun shadow and instanced rain.

For each backend the SHA-256 digests of the dry and cloudy images matched between browsers. WebGL and CPU lighting differ. Enabling the sun shadow darkened 4,095 pixels by more than three levels on average across RGB. Adding rain changed 2,557 pixels by more than three levels in at least one RGB channel. The CPU test exercises the change in sunlight. It omits shadow maps and rain particles.

The [comparison](../checks/portable.json) links the [Firefox record](../checks/portable-firefox.json) and [Chrome record](../checks/portable-chrome.json). Their bundle hashes match. Each record includes the user agent, reported renderer, viewport, buffer sizes, texture samples, image comparisons, lifecycle counters, raw frame intervals and derived timings.

Both browsers delivered trusted context loss and restoration events while rendering continuously and while paused. Every restored 480 × 270 rain frame matched its pre-loss image in all 129,600 pixels. The test invalidated the shadow map explicitly and observed one new shadow capture per restoration. The stage rendered zero frames while the context was lost or while the restored stage was still paused.

## Measured frame times

Both headless browsers reported a 1920 × 1200 viewport at device pixel ratio 1. The table shows the CSS canvas size and the internal drawing buffer. CPU auto means that the browser refused WebGL. CPU explicit means the application requested Canvas 2D directly. Low 1 s is the lowest full rolling second of each run.

| Browser | Backend | CSS canvas | Buffer | FPS | Low 1 s | p95 ms | Max ms | CPU p95 ms | GPU p95 ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Firefox | WebGL 2 | 1920 × 1080 | 1920 × 1080 | 60.3 | 59 | 23.50 | 27.54 | 1.00 | n/a |
| Firefox | WebGL 2 | 1920 × 1200 | 1920 × 1200 | 60.0 | 60 | 16.68 | 23.68 | 1.00 | n/a |
| Firefox | CPU explicit | 480 × 270 | 480 × 270 | 60.0 | 60 | 16.68 | 16.68 | 3.00 | n/a |
| Firefox | CPU auto | 1920 × 1080 | 826 × 464 | 60.0 | 60 | 16.68 | 16.68 | 6.00 | n/a |
| Firefox | CPU auto | 1920 × 1200 | 782 × 488 | 60.0 | 60 | 16.68 | 16.68 | 6.00 | n/a |
| Firefox | CPU explicit, WebGL off | 480 × 270 | 480 × 270 | 60.0 | 60 | 16.68 | 16.68 | 3.00 | n/a |
| Chrome | WebGL 2 | 1920 × 1080 | 1920 × 1080 | 60.0 | 59 | 16.80 | 17.10 | 0.90 | 2.06 |
| Chrome | WebGL 2 | 1920 × 1200 | 1920 × 1200 | 60.0 | 59 | 16.80 | 16.90 | 0.50 | 2.44 |
| Chrome | CPU explicit | 480 × 270 | 480 × 270 | 60.0 | 59 | 16.90 | 17.40 | 2.70 | n/a |
| Chrome | CPU auto | 1920 × 1080 | 826 × 464 | 60.0 | 59 | 16.80 | 16.80 | 7.90 | n/a |
| Chrome | CPU auto | 1920 × 1200 | 782 × 488 | 60.0 | 59 | 16.80 | 16.80 | 8.00 | n/a |
| Chrome | CPU explicit, WebGL off | 480 × 270 | 480 × 270 | 60.0 | 59 | 16.70 | 16.80 | 2.40 | n/a |

The lowest full second across these 12 windows contained 59 frames. All 1,152 intervals stayed within the 33.33 ms budget for 30 FPS. Firefox's 1080p run included intervals from 5.80 to 27.54 ms. Its short-window average of 60.3 FPS reflects timestamp variation. It cannot establish a display refresh above 60 Hz. The recorded pass flags cover functional checks. The timing figures apply to this workload.

## Limits

These are short headless compatibility runs on a single Windows laptop. They exercise two browser engines, Gecko and Blink, on the same host. Both reported an AMD ANGLE renderer using Direct3D 11. Firefox qualified its renderer string with `or similar`, so it cannot identify the physical adapter. Chrome exposed parallel shader compilation and GPU timer queries, returning 95 GPU timings for each 96-frame sequence. Firefox exposed neither extension in this run.

The Firefox profile used the temporary preference `webgl.disabled`. Chrome used `--disable-webgl --disable-gpu`. The latter also changes browser acceleration outside WebGL. Canvas rasterization happens on the CPU in both cases. Their presentation pipelines can differ. The scene remained functional when the browser refused to create a WebGL context at startup. Disabling WebGL on this laptop cannot predict the speed of a lower-power device.

The check found no Edge binary in the supported installation locations. It covers neither WebKit nor a physical phone, a separate low-memory machine, a projector or the complete lab application. Longer runs on complex scenes may have different frame times. See [CPU renderer limits and larger-scene timings](fallback.md).

## Reproduce the check

From a Windows checkout with the project's build dependencies installed, run the following command.

```powershell
node tools/check-portable.mjs
```

The runner checks exact Firefox, Edge and Chrome executable paths under standard Program Files and local application installation roots. It skips missing installations and fails if it cannot find any. To check a single installed browser, use `--only=firefox`, `--only=chrome` or `--only=edge`. A single-browser run updates its own detail file. Run the full command again to compare a common bundle across browsers.

The runner bundles [the instrumented scene](../spec/browser/portable.js) in memory. A temporary loopback server serves only the test resources and accepts a bounded result for this launch. The runner requests a fresh GPU slot for every launch, preserves the disk reserve and uses a separate temporary profile for each process. The browser's headless screenshot mode waits for a one-pixel image until the page has submitted the result. This lets the page run real animation callbacks before the load event. The final screenshot and profile are removed with the scratch directory. The test uses no WebDriver, debugging port, installed extension or existing user profile.

## How the scene is checked

1. The page paints a known color on a separate Canvas 2D surface and attempts a WebGL 2 clear and readback on another canvas. If the context is available, the returned color must match within one level per 8-bit channel.
2. On a new canvas, `createPortableStage` selects the backend. The test changes a one-pixel sRGB texture twice and checks the center of the image. Every launch repeats the scene with `mode: 'canvas'` on another canvas. The [fallback guide](fallback.md) covers supported CPU material features.
3. At 480 × 270 the scene holds the camera, geometry and background fixed. It compares a dry weather key with a cloudy, wet key at the same hour. The CPU path uses the changed sunlight in its approximate material. WebGL also tests the receiver with and without a cached 256 × 256 sun shadow and adds 768 instanced raindrops in a separate pass. RGB differences and SHA-256 digests are computed from pixel readbacks with the same top-left origin.
4. Where available, `WEBGL_lose_context` exercises the browser's loss and restoration events. The test waits while lost, attempts a draw, observes the frame reset and checks restored pixels. A second loss while paused must produce zero frames on restoration until an explicit resume. The application explicitly calls `shadow.invalidate()` when the context returns because the shadow render target needs fresh pixels. The test requires one fresh capture and compares the frame with its pre-loss image. A driver crash can behave differently.
5. The moving scene updates camera, object, lighting and weather on each frame. It refreshes the shadow every frame on WebGL. The automatic WebGL pass permits native 1920 × 1080 and 1920 × 1200 buffers. The automatic CPU pass uses the same CSS sizes with its profile pixel budget. An explicit CPU pass uses 480 × 270. Adaptive changes are disabled to keep the size of each buffer constant. Each size gets 12 warmup frames and 96 consecutive measured intervals. Two pixel samples check foreground contrast after motion.
6. The test separately verifies pause, resume, stop, restart, six idle animation callbacks and exactly two draws on demand. After disposal it also checks that the CPU renderer reports zero retained buffer bytes.

The intervals are differences between uncapped animation timestamps captured by `Stage`. The table uses `frameAudit` and includes the lowest number of completed frames in a full rolling second. Pauses, warmup, context interruptions and pixel readbacks are outside these timed windows. CPU time measures submission and rendering work on the page thread. GPU time is absent when the browser does not expose a usable timer. Browser callbacks cannot establish monitor presentation times.
