# Warming textures on a shared device

Use `warmDevice` for one incoming scene while the current scene stays on screen, or before `Stage.start()`. It compiles the chosen material variants when given a camera, then checks the current material slots and injected sampler uniforms. [Three r187](https://github.com/mrdoob/three.js/blob/r187/src/renderers/WebGLRenderer.js) can retain old sampler bindings until its next material refresh. The helper ignores these stale copies and the renderer's own `dfgLUT` texture. Give new shader samplers distinct names. It leaves the frame rate, visible scene, render resolution, image data and ownership alone. It installs no recurring task. Use `UploadQueue` for concurrent producers on a running stage.

## One chapter

The scene builder owns the textures and keeps the previous scene alive through the handoff. The example assumes `stage`, a [DeviceBudget](device-budget.md) called `budget`, an incoming `scene` and a cancellation `signal`.

```js
import {warmDevice} from 'saltkit-webgl/device-transfer'

const warm = await warmDevice(stage, scene, budget, {
  camera: stage.camera,
  scene,
  signal,
  background: stage.running && stage.continuous,
  budgetMs: 0.75
})
signal.throwIfAborted()
console.log(warm.textures, warm.slices, warm.deferrals, warm.peakMs)
```

For Voyage, keep the chapter's `SceneStream` signal and pass `lens.main` as the target. Use `background: !blocked` only if playback continues while loading. In WorldKit, use one call per cold world before starting the stage. Maintain separate lifetimes for scripts, shared textures and outgoing objects. The helper resolves on submission. A later draw may still pay for vertex buffers or deferred driver work.

Update the budget on completed draws with `budget.frame(stage, gl)` using the existing context. Forward `onActivity` to `budget.setActive`. A background job rejects with `AbortError` when inactive. Cancel its signal when abandoning the transition, hiding the scene, or disposing its owner. Signal cancellation and context loss also interrupt outstanding animation-frame or compile waits. The renderer can still finish a submitted driver operation.

The helper selects the default pass at the actual compile boundary. If the owner explicitly disposes a requested target during the preceding wait, the job rejects with `AbortError`. A [Three target resize](https://github.com/mrdoob/three.js/blob/r187/src/core/RenderTarget.js) remains valid. The prior binding is restored synchronously before waiting for a shader link. Only the synchronous part of [compileAsync](https://threejs.org/docs/pages/WebGLRenderer.html) spends CPU budget. A costly launch can defer the first texture submission. The selected output and current scene lights determine the variants. Check shadow passes in the real scene separately.

## Limits

| Option | Default | Effect |
| --- | --- | --- |
| `maxUploads` | 4 | Maximum maps in a slice. |
| `maxBytes` | 8 MiB | Estimated map bytes including mipmaps. |
| `budgetMs` | 2 | CPU budget before yielding. Zero submits one map per slice. |
| `maxDeferrals` | 2 | Maximum additional frame boundaries per slice. Set 0 to disable optional delays and fences. |
| `background` | false | Wait for spare budget up to the deferral limit. |
| `fences` | true | Allow a nonblocking completion check after a heavy slice. |
| `yieldFrame` | browser animation frame | An optional replacement must cross a real frame boundary. |
| `target` | current pass's main WebGL target when present | Compile for this output. Use null for screen. |

An unchanged ordinary texture previously submitted by this helper on the same renderer can skip the upload entirely. The cache uses weak keys for renderer property records and compares the texture version. Keep the same texture objects alive through shared leases. Mark edits with `texture.needsUpdate = true`. Disposal, context restoration or a different renderer invalidates the match. Engines without property records follow the regular path. Video, external and incomplete images are excluded.

The smaller of the configured and current device limits wins. An indivisible map can exceed either limit alone, so size and admit it before decoding. Reserve CPU image copies, the mip chain and replacement overlap. This helper implements pacing for already admitted content. It cannot stop a single oversized upload from stalling. Data saver and chapter priority belong at admission time.

`textures` includes the `reused` subset. `bytes` and `peakBytes` estimate newly requested bytes including mips. A cached map can already be resident. `peakMs` is the largest sum of CPU submission times in one slice and `maxMs` measures the slowest single call. `totalMs` includes waiting. `yields` counts all waits between animation frames, `deferrals` counts only optional delays. `fenceChecks`, `fenceStalls` and `fenceFailures` count completion checks, unsignaled results and rejected or failed checks. Each check covers previous commands in the same context. It cannot identify the cost of one texture or measure system GPU utilization.

## Browser behavior

[Safari's WebGL 2 implementation](https://webkit.org/blog/11989/new-webkit-features-in-safari-15/) uses Metal. The same browser API can run on very different drivers. Select by measured headroom and supported calls. The local browser test covers Chrome on this laptop. The WebKit and Gecko checks below are source reviews.

- [Filament's frame skipper](https://github.com/google/filament/blob/main/filament/src/FrameSkipper.cpp) uses delayed fences to detect command backlog. Here a late fence defers subsequent uploads. Display frames continue on the existing stage clock.
- [Chromium](https://chromium.googlesource.com/chromium/src/%2B/208eff98b054570a1450953fd03e48f81db2b188/third_party/blink/renderer/modules/webgl/webgl2_rendering_context_base.cc), [WebKit](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/html/canvas/WebGLSync.cpp) and [Gecko](https://github.com/mozilla/gecko-dev/blob/master/dom/canvas/ClientWebGLContext.cpp#L5214-L5269) implement delayed or cached completion checks. A slice of at least 1 MiB with more maps pending can create one fence. If both batches fit the available staging budget after decoder reservations and handoff space, the first check can wait for the following slice. This leaves an extra frame boundary for the browser to publish completion. All checks use zero timeout. At most one sync object is held. An unused last check is discarded when the remaining maps fit. Failed checks fall back to ordinary slicing. The final slice never inserts a fence.
- [MDN's WebGL recommendations](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices) explain browser frame boundaries and avoiding synchronous calls. During continuous rendering, the helper relies on the normal frame boundary. On a stopped or on-demand stage, it calls `flush` once immediately after inserting a fence. It never uses `finish`, pixel reads or a blocking wait. The [WebGL 2 specification](https://registry.khronos.org/webgl/specs/latest/2.0/#CLIENT_WAIT_SYNC) distinguishes command dispatch from waiting for completion. [PlayCanvas](https://github.com/playcanvas/engine/blob/main/src/platform/graphics/webgl/webgl-gpu-profiler.js) illustrates disjoint handling. The existing stage timer owns that check. The budget reads its epoch and never consumes the driver flag itself.

## Reproduce

Run `node --test spec/device-budget.test.mjs spec/device-transfer.test.mjs`. The device harness uses the project's GPU lock, a temporary local site and the installed Chrome. It prints results and removes the site on exit.

```sh
node spec/device-transfer-browser.mjs
node spec/device-transfer-browser.mjs --voyage --reverse
node spec/device-transfer-browser.mjs --no-timer
node spec/device-transfer-browser.mjs --voyage --repeat
node spec/device-transfer-browser.mjs --repeat --reverse
node spec/device-transfer-browser.mjs --cold
node spec/device-transfer-browser.mjs --cold --reverse
```

For live runs A uses `warmResources` with one map per frame and B uses `warmDevice`. Both use a 0.75 ms CPU slice and preload identical maps while a lit sphere rotates at 1920 × 1080. The mixed case uses 16 textures. The Voyage case loads the eight Earth chapter images at the small-device dimensions. Decoding and shader compilation are outside the timed comparison. An offscreen contact sheet is hashed after each timing window. The benchmark checks the same output, resource release, uncapped frame pacing and actual buffers at full and 75% resolution. Inspect the reported p95 and missed intervals together with total warmup time. A faster warmup can still hurt the visible frame. The GPU timer covers stage draws and may exclude uploads outside a draw. This short test does not certify a minimum sustained FPS.

## Local observations

On the laptop with an integrated AMD Radeon, Chrome through ANGLE and a 1920 × 1080 drawing buffer, a short interleaved comparison gave the following mean submission times. This cold-start comparison preceded the later reuse and long-gap checks. Each row represents two runs per method, including the waits between submissions.

| Incoming maps | One per frame | Budgeted | Range of observed p95 frame intervals across both methods |
| --- | ---: | ---: | ---: |
| 16 mixed sizes, ABBA | 248.75 ms | 101.35 ms | 16.7 to 17.1 ms |
| 16 mixed sizes, stage timing queries off, BAAB | 249.95 ms | 125.20 ms | 16.7 to 16.8 ms |
| 8 larger Voyage maps, BAAB | 118.20 ms | 121.15 ms | 16.7 to 16.8 ms |

The mixed set requested 16,318,448 bytes and the Voyage set 30,758,232 bytes per cold run. The two paths produced matching contact-sheet hashes for each set and released their test textures. The large-map set still took seven frame boundaries with either method. The GPU timer varied substantially across runs. These results concern submission latency. They do not establish lower GPU load.

A separate `--voyage --repeat` run kept the same eight texture objects alive. After initial submission, the helper reused eight maps with zero additional submissions or waiting frames. The baseline still yielded seven times. This run also had long scheduling gaps in both methods, including a p95 above one second, so it cannot support a frame-rate comparison. The budget now pauses optional work after such gaps even when an older GPU sample looks cheap. A chapter that releases its image leases before returning cannot reuse disposed textures.

## Cold browser probe

The `--cold` harness keeps the stage stopped. It submits four 512 × 512 RGBA8 textures on the same laptop, with 92% of a 24 MiB **simulated** budget charged. The third case queues four small 512 × 256 passes ahead of the uploads. The test allocates no artificial system-wide memory load and runs no other GPU client. In both test orders A suppresses explicit dispatch, B flushes each new fence and P uses the engine policy. Times are averages over four trials per case.

| Scheduling while stopped | A | B | P |
| --- | ---: | ---: | ---: |
| Animation frames | 88.15 ms | 42.35 ms | 39.50 ms |
| 16 ms timer | 97.28 ms | 51.40 ms | 51.65 ms |
| Queued passes | 86.03 ms | 41.38 ms | 43.50 ms |

The reversed and normal runs agreed on the image hash. Replacing four maps after a draw previously re-submitted four disposed textures and an internal lookup table. The corrected pass requested 4,194,304 bytes instead of 8,389,632. The test also checks immediate target disposal, a pass swap during admission, cancellation, zero idle stage frames and cleanup on a [context-local loss event](https://developer.mozilla.org/en-US/docs/Web/API/WEBGL_lose_context/loseContext) where available.

A live `--repeat --reverse` run after the fixes measured 249.95 ms versus 108.35 ms for the 16 mixed maps. A second call reused all 16 in 0.25 ms on average, with zero submissions. All 136 observed frame intervals were within 34 ms. Those short measurements depend on device and workload.
