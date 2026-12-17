# Device budgets

Use `DeviceBudget` when a scene streams textures, models and sound while drawing. Give it the render dimensions, device hints and either `Stage` timings or your own timings. It reports how much optional work fits, how many loads may start and how much memory the project has charged. By default it creates no timers, listeners, contexts, workers or GPU queries. Rendering remains uncapped by default.

## Connect a stage

Install the observer before `stage.start()`. The example uses a WebGL stage with its render pass already assigned. It preserves any existing hooks.

```js
import {DeviceBudget} from 'saltkit-webgl/device-budget'
import {features} from 'saltkit-webgl/capabilities'
import {FrameAudit} from 'saltkit-webgl/frame-audit'

export function watchDevice(stage, fixedBytes = 0) {
  const gl = stage.renderer.getContext()
  const hints = features(stage.canvas, {context: 'createVertexArray' in gl ? gl : null})
  const audit = new FrameAudit(3600)
  const budget = stage.own(new DeviceBudget(hints, {
    targetFps: 30,
    width: stage.dimensions.x,
    height: stage.dimensions.y,
    passBytes: stage.pass?.bytes ?? 0,
    extraBytes: fixedBytes,
    audit
  }))
  const draw = stage.afterDraw
  const activity = stage.onActivity
  stage.afterDraw = function (current) {
    budget.frame(current, gl)
    draw?.call(current, current)
  }
  stage.onActivity = function (active) {
    if (active) audit.reset()
    budget.setActive(active)
    activity?.call(stage, active)
  }
  return {budget, audit}
}
```

Use `new Stage({canvas, fps: 0, minFps: 30, adaptive: true})` for adaptive resolution. Fixed 1080p can use `adaptive: false, measure: true` to retain the asynchronous GPU timer when available. The stage controls resolution and cadence. DeviceBudget only recommends settings and gates admissions through its own leases. It never writes to the stage. For a canvas renderer pass `{webgl2: false}` as the first argument instead of collecting WebGL hints.

Call `frame(stage)` once per completed draw. It observes the latest CPU sample and newly arrived GPU samples from `FrameStats`, including batches of delayed measurements. A timer reset or resize discards old timing history. The optional second argument in `frame(stage, gl)` uses the browser's [allocated drawing buffer](https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/drawingBufferWidth) on resize and resync. A smaller allocation can change the charge for screen surfaces while the pass still owns its full attachments. There are no pixel reads or additional timer queries. A paused or hidden stage needs `setActive(false)` to suspend new admissions, because its after-draw callback will usually stop firing. In a still scene submit work on demand. No periodic callback is necessary.

For a custom render loop, call `sample(frameMS, cpuMS, gpuMS)` with the real interval between completions. Omit a cost when unavailable. Submit each timer result once. Call `resize(width, height, passBytes)` on attachment changes. Call `reset()` after a scene cut to reconsider feedback while keeping the current detail and charges. The optional caller-owned audit tracks complete positive intervals including stalls longer than one second. Reset that audit between runs and inspect its `minFps1s` and `p95` outside the frame loop.

## Optional browser CPU pressure

Add `pressure: true` to the existing budget options when a scene can defer speculative work. The default is off. This example assumes a stage named `stage` and device hints named `caps`. Connect `setActive` and `frame` as shown above.

```js
import {DeviceBudget} from 'saltkit-webgl/device-budget'

const budget = stage.own(new DeviceBudget(caps, {
  width: stage.dimensions.x,
  height: stage.dimensions.y,
  pressure: true
}))
const canPrefetch = bytes => budget.canLoad('texture', bytes, {preload: true})
```

With a supported [PressureObserver](https://developer.mozilla.org/en-US/docs/Web/API/PressureObserver) the budget observes only the CPU and requests a [1,000 ms sampling interval](https://developer.mozilla.org/en-US/docs/Web/API/PressureObserver/observe). The browser controls delivery. Read `budget.pressure` for the latest [qualitative state](https://developer.mozilla.org/en-US/docs/Web/API/PressureRecord/state). It cannot tell you a utilization percentage, a temperature or which process caused the pressure.

| State | Effect of the browser hint |
| --- | --- |
| `null` | Disabled, unavailable, suspended, denied or waiting for the first update. |
| `nominal`, `fair` | Follow the normal memory and frame-time limits. |
| `serious`, `critical` | Set `limits.preloads` and `limits.compiles` to zero. Leave foreground admissions and existing leases intact. |

A recovery recomputes the allowed starts using current memory and frame conditions. The hint never changes image quality, resolution, the frame cap or the CPU and GPU timing estimates. Mark speculative leases with `{preload: true}`. Requests needed on screen should omit that flag.

The optional observer disconnects when the page is hidden, frozen or left, and when `budget.setActive(false)` runs. The budget suspends speculative starts while the page is hidden and forgets the previous hint. It reconnects when visible and active. Call `setActive(false)` explicitly for an offscreen stage or a worker without a document. `dispose()` removes the subscription and all lifecycle listeners.

Browser support requires a secure context and can be restricted by [Permissions Policy](https://www.w3.org/TR/compute-pressure/). The module makes no permission requests, starts no polling loop and keeps the original scheduling rules if the observer is unavailable or observation fails. The tests use simulated records and cover rejected subscriptions, stale callbacks, cancellation and foreground work under pressure.

## Use the live limits

`budget.limits` is the same object across frames. Treat it as read-only. `budget.report()` returns a detached snapshot suitable for diagnostics or a tool response. Reports use bytes, milliseconds and internal pixels.

| Value | Suggested use |
| --- | --- |
| `maxPixels` | Consider this ceiling at scene setup or when designing the next pass. It can reach zero if resources consume the plan. Choose a cheaper pass or free unused content in that case. |
| `targetBytes` | Backing surfaces plus pass attachments and fixed reservations. |
| `assetBytes`, `freeBytes` | Total shared asset allowance and its currently uncharged part. |
| `textureBytes`, `geometryBytes`, `audioBytes`, `streamBytes` | Initial pool shares. Geometry includes attributes, indices and instance matrices. Audio is decoded PCM. Stream includes transient decoder and transfer buffers. |
| `maxTexture` | Suggested upper side for a newly requested square PBR set of three RGBA8 maps with mips. Keep resident textures in place and use actual sizes for compressed payloads. |
| `streams`, `preloads` | Maximum pending leases and the speculative subset. Mandatory requests can still progress during frame pressure. |
| `workMS`, `uploadBytes`, `compiles` | Suggested optional CPU slice, upload volume and background compile starts for one frame. A zero value means defer optional work. |
| `detail` | Continuous 0.7 to 1 weight for distant detail. Keep the foreground independent. |
| `bottleneck` | `cpu`, `gpu` or `mixed` when sampled costs explain pressure. `cadence` indicates long intervals without enough evidence. `memory` takes priority when the ledger is tight. `unknown` means warming up, `none` means no current pressure signal. |

For a distant `StreamWorld` or `InstanceField`, use `world.update(camera, budget.lodHeight(), {time})` with absolute seconds. The helper quantizes the smooth weight to 2.5% increments so a stationary camera can reuse the projection. Use the existing cell fades, LOD hysteresis and coverage proxies. Keep the old lease through the replacement fade. A camera-dependent stream should prefetch its next mandatory landing area ahead of time. Optional requests may stay blocked throughout a heavy scene.

`budget.canWork(expectedMS, alreadySpentMS)` checks the remaining background slice. Count work started elsewhere in the same frame. Use `UploadQueue` for concurrent producers on a running stage. For one staged scene before startup or between chapters use [warmDevice](device-transfer.md). For a custom uploader call `budget.submitted(estimatedBytes, cpuMS)` once per upload slice. Pass zero bytes for synchronous shader launch work that might exceed the target frame time. Exclude asynchronous link waiting time. The reported `submitBytesPerMS` is a smoothed estimate of CPU submission throughput. Zero or tiny samples are ignored. Driver transfers may still be pending. At high refresh rates the suggested CPU slice is at most 12% of the observed display interval. Avoid queuing a whole library at startup. The foreground can exceed the optional per-frame recommendations for essential work, so split large units where possible.

## Account for each allocation once

Choose one accounting path per asset.

* For independently managed pools, call `budget.usage({geometry: pool.used + pool.reserved})` whenever their totals change. This sets an absolute count for the specified category. Omitted categories retain their counts. Include the bytes for pending work, decoded audio and transient copies. If a pool holds mixed payloads, use a single combined charge or split measured bytes, never both.
* For other assets, `reserve` atomically checks space and concurrent work. It returns `null` on refusal. Retry when a resource releases or conditions change. A successful ticket owns its charge until `release()`. `commit(measuredBytes)` ends the pending phase, removes temporary charges and records the resident payload. An overrun returns `false` and stays charged until release. Dispose that result before returning its charge.

```js
import {textureBytes} from 'saltkit-webgl/lifetime'

export async function tryMap(budget, load, expected, scratch, preload = true) {
  const ticket = budget.reserve('texture', expected, {tempBytes: scratch, preload})
  if (!ticket) return null
  let texture
  let retained = false
  try {
    texture = await load()
    if (!ticket.commit(textureBytes(texture))) return null
    retained = true
    return {
      texture,
      dispose() {
        if (!retained) return
        retained = false
        try { texture.dispose() } finally { ticket.release() }
      }
    }
  } finally {
    if (!retained) {
      try { texture?.dispose() } finally { ticket.release() }
    }
  }
}
```

The example assumes an ordinary owned texture and scratch storage freed on completion. Count any retained CPU image separately. For a whole scene use `memoryOf(root)` after a load or on explicit inspection. It visits unique geometry ranges and image sources, so avoid traversing it every frame. For PCM count `length * numberOfChannels * 4` for each distinct AudioBuffer. Release the actual GPU, decoder and audio objects in their owner. Budget disposal only clears accounting.

## Defaults and limits

WebGL exposes no portable free-VRAM figure. These defaults are conservative per-project planning values. The reported device memory is an approximate hint. It may be missing, rounded or clamped. The worker count is also only a hint. No renderer-name checks, device identifiers, OS telemetry or extra permissions are involved. See [MDN on WebGL memory](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices#budget_vram_conservatively), [device memory](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/deviceMemory) and [logical processors](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/hardwareConcurrency).

| Memory hint in GiB | ≤ 0.5 | ≤ 1 | ≤ 2 | ≤ 4 | > 4 | Unknown | Canvas |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Default plan in MiB | 48 | 72 | 96 | 144 | 256 | 128 | 32 |

Set `maxBytes` to a known project ceiling. Default internal size is 1280 × 720. `bytesPerPixel` reserves 12 bytes for browser surfaces per WebGL pixel or 8 for canvas. The actual browser and driver may use more. `frame(stage)` adds `stage.pass.bytes` when available, otherwise zero. `LensPass.bytes` includes the pass's own attachments. Include additional targets, MSAA, shadow maps, worker heaps and other known fixed costs in `extraBytes`. A 1920 × 1080 WebGL image with a 17,370,000 byte pass charges 42,253,200 bytes before fixed costs. The auto ceiling allows up to half the plan for targets, subject to existing charges and `chooseProfile`. Fixed sizes are billed in full. `overBytes` reports an overrun instead of discarding visible objects.

Optional loads respect their category allocations and leave 20% aggregate room for replacements. Foreground leases can borrow across categories within the total. The memory gate enters at 90% of asset allowance and clears below 77%. The lower suggestion for new maps then persists for another two seconds of active frame intervals. This avoids repeatedly switching texture sizes during overlapping transitions. Data saver disables speculative starts. An existing load retains its slot when limits fall. This module cannot prevent a browser, external pool or underestimated loader from allocating beyond the plan.

Two costly windows trigger a detail step. When a single GPU result is the only evidence of pressure in a window, the controller waits for a third costly window. Slow cadence without complete cost data pauses optional work and preserves the foreground stream. Missing timings alone never trigger a decrease in detail. Each window spans at least five samples and 240 ms of bounded intervals. The estimator discards one peak per channel when enough readings exist. A single stall pauses optional starts without dropping detail. Recovery waits for two seconds of headroom after the previous change has begun to settle. If probing a higher tier overloads the scene again, retry only after measured load falls by 18% or after `reset()`. If the GPU timer disappears, the measured load reduction also needs sustained fast frame intervals. A constant 45 ms CPU cost can still exceed the 30 FPS target. Check measured results on the intended device.

The design draws on [Cesium's memory-driven refinement hold](https://github.com/CesiumGS/cesium/blob/main/packages/engine/Source/Scene/Cesium3DTileset.js#L3215-L3298), [Babylon's priority stages](https://github.com/BabylonJS/Babylon.js/blob/master/packages/dev/core/src/Misc/sceneOptimizer.ts#L760-L810) and [Drei's instability detection](https://github.com/pmndrs/drei/blob/master/src/core/PerformanceMonitor.tsx). The controller is an independent implementation with no new runtime dependencies.

## Checks

Run `node --test spec/device-budget.test.mjs` in the development project. Tests exercise accounting, lifecycle, sparse timers, a real Stage with a stand-in renderer, and simulated feedback at 30 through 240 Hz. The stationary-camera test reduces projection invalidations from 100 to 13 across 650 submissions while preserving frustum coverage. The steep cost test exercises three artificial load curves and verifies a stable texture suggestion after warmup. These CPU tests establish behavior. To measure a device, capture real completed frame intervals with `FrameAudit`, keep `RenderMeter` readings outside the render loop, compare the same camera path with identical display settings and report any stalls or unavailable channels.

## CPU cost check

This synthetic check includes updating a real `FrameStats` ring, reporting three unchanged external pools, and consuming four delayed GPU results every fourth draw. It creates no renderer or graphics context. Run from the repository root with `node --input-type=module` and pipe in the code below. Use several rounds to account for JIT warmup and OS scheduling.

```js
import {DeviceBudget} from './engine/device-budget.js'
import {FrameStats} from './engine/runtime.js'

function run(n) {
  const b = new DeviceBudget({webgl2:true, memoryGiB:8, threads:8, maxTexture:8192, parallelCompile:true},
    {width:1920, height:1080, passBytes:17370000})
  const stats = new FrameStats()
  const buffer = {drawingBufferWidth:1920, drawingBufferHeight:1080}
  const stage = {dimensions:{x:1920,y:1080}, pass:{bytes:17370000}, pacer:{refresh:1000/120}, stats}
  const charges = {texture:55*1048576, geometry:10*1048576, audio:6*1048576}
  const t = process.hrtime.bigint()
  for (let i=0; i<n; i++) {
    stats.add(1000/120, 3)
    if (i%4 === 0) for (let k=0; k<4; k++) stats.gpuSample(4+k*.01)
    b.usage(charges)
    b.frame(stage, buffer)
  }
  const elapsed = Number(process.hrtime.bigint() - t)
  if (b.report().samples !== n) throw Error('Missing samples')
  return Math.round(elapsed/n)
}

run(10000)
console.log(Array.from({length:9}, () => run(50000)).sort((a,b) => a-b)[4], 'ns per update')
```

Two interleaved local Node 24.19 runs measured medians of 575 and 1,028 ns per update versus 1,094 and 1,670 ns respectively for the initial controller. Background activity varied between runs. The first implementation recalculated every limit on identical pool reports. In a separate 300-frame synthetic replay of 20 overlapping cuts and sparse timer results, the recommended texture size changed once versus 40 times previously. These counts describe the recommendation. Actual uploads depend on the caller's streaming policy.
