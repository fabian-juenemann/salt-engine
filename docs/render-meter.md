# Measuring rendered frames

Use one `RenderMeter` per active stage or custom loop. It starts disabled, schedules no animation callbacks and changes no frame cap. Feed it once after each completed draw. Read the report at the refresh rate of the diagnostics panel. Reading calculates percentiles and collects pool reports, so keep it outside the frame loop.

## Check the active GPU in the lab

Open a WebGL scene in the live lab or a kit built with `--meter`. Press **F2**, expand the full panel if necessary, then choose **Ressourcen → GPU-Details lokal anzeigen**. Canvas 2D scenes omit this button.

The button reads the current renderer’s WebGL context once. It shows the driver’s renderer label when the browser permits `WEBGL_debug_renderer_info`, the maximum texture edge in pixels and availability of `EXT_disjoint_timer_query_webgl2`. A software renderer may appear here. A masked label leaves the other checks available. The panel does not create a context, contact a server for these details or include them in the JSON download. Closing the details, switching to compact mode, hiding the page, losing the context or changing scenes clears the device fields.

**GPU P95 / Bildbudget** uses the existing five-second GPU samples and the Stage target in milliseconds. Custom loops without a target use 33.33 ms for 30 FPS. **Budgetanteil** estimates the percentage of that time used by the scene’s GPU commands at P95. For example, 40 ms at a 33.33 ms target is 120%. A dash means no valid GPU times are available. Timer support alone cannot supply a duration. The separate Windows **Gesamtsystem** panel covers all processes.

In the checkout, one shared script serves the instrumented live lab pages. After changing only the meter, rebuild this script and reload the page.

```sh
node --input-type=module -e "import {buildMeter} from './tools/lab-js.mjs'; await buildMeter('dist/lab-next')"
node tools/lab-next.mjs --quay
```

For private kit exports, start MCP with `--meter` or connect with `meter:true` and call `salt_build` again. Serve the newly returned directory. Keep previous content-addressed builds intact.

## Stage integration

This main-thread example preserves an existing draw hook and starts a fresh measurement after each visibility change.

```js
import {RenderMeter} from 'saltkit-webgl/render-meter'
import {memoryOf} from 'saltkit-webgl/lifetime'

export function observe(stage) {
  const meter = new RenderMeter({
    stage,
    measureMemory: () => memoryOf(stage.scene)
  })
  const previous = stage.afterDraw
  function record(current) {
    meter.stageFrame()
    previous?.call(current, current)
  }
  const visible = () => meter.enable(!document.hidden)
  stage.afterDraw = record
  document.addEventListener('visibilitychange', visible)
  visible()
  return {
    meter,
    dispose() {
      document.removeEventListener('visibilitychange', visible)
      if (stage.afterDraw === record) stage.afterDraw = previous
      meter.dispose()
    }
  }
}
```

The meter shares the stage timer and restores the previous measurement setting on disable. For passive monitoring use `new RenderMeter({stage, timer: false}, {enabled: true})`. This leaves `stage.measure` unchanged while still reading GPU data already produced by adaptive quality or another stage setting. Call `stageFrame()` once after every completed draw. The meter checks `stage.frame` so repeated notifications cannot inflate FPS. A genuine first frame after sleep can have zero elapsed simulation time and no CPU sample. Custom adapters without a draw counter count every notification.

The meter takes the latest fresh CPU sample and drains available GPU batches within the current timing epoch. At an epoch change it accepts only a fresh final GPU timing to avoid carrying old query results across a resize or context reset. Each GPU sample is dated when observed, even if its work was submitted several frames earlier. The GPU history retains up to `capacity` results independently of the frame count. A single completion can retire multiple results. Their timings cannot be paired with the current CPU cost.

For an intentional pause call `meter.enable(false)`. Resume with `meter.enable(true)` when the game is visible again. Changing this flag clears the measurement window, interrupted draws and cached inspection. Calling `reset()` clears them while keeping the current mode. Leaving the meter enabled during a pause includes elapsed wall time and reports idle after a second with no draws. Keep unexpected hitches in the trace.

## Other render loops

Choose one method per frame.

- With known completion times, call `meter.frame(cpuMS, gpuMS, time)`. A plain `meter.frame()` counts the frame and leaves unknown durations empty. Finite CPU times start at zero. GPU times must be greater than zero and less than 5000 ms. Use a monotonic millisecond clock such as `performance.now()` throughout. Supply `{clock, enabled: true}` as the second constructor argument for an injected clock. A timestamp before the current run or the latest completed frame raises `RangeError`.
- For a custom renderer, construct `new RenderMeter({renderer}, {enabled: true})` and call `begin()` immediately before the work and `end()` after successful submission. If a draw aborts, call `reset()` to discard the unfinished measurement. Disable on WebGL context loss and re-enable after restoring rendering resources.
- Set `timer: false` on a custom WebGL source to avoid query creation. When available, [WebGL 2 timer queries](https://registry.khronos.org/webgl/extensions/EXT_disjoint_timer_query_webgl2/) are sampled every fourth draw, with at most four pending. The meter skips busy targets and discards outstanding timings after a disjoint event. It checks [query availability](https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/getQueryParameter) before reading any result and checks the disjoint marker once per ready batch. Unsupported timing remains `null`.

## Reading results

`meter.read()` returns a snapshot. Preserve `null` for unavailable fields in a HUD. A numeric zero is a measurement.

| Field | Meaning |
| --- | --- |
| `frames`, `seconds` | All submissions and elapsed seconds in the current run, including frames that have left the ring. |
| `fps` | Completed draws in the interval `(now - 1000 ms, now]`. Returns `null` while disabled, in the first second, or if the ring overflowed and every retained draw is still in that second. |
| `frame`, `cpu`, `gpu` | Millisecond distributions of completion intervals, CPU-side elapsed work and delayed GPU time. Each reports its own `samples`, `mean`, `p50`, `p95`, `p99` and `max`. Empty distributions return `null`. |
| `slow` | Retained intervals longer than `1000 / 30 + 0.01` milliseconds. This threshold stays fixed when the stage budget changes. |
| `cap`, `targetMS`, `adaptive`, `scale` | Configured pacing and resolution feedback. A cap of zero leaves the browser cadence unrestricted by the stage. |
| `drawScope` | With [renderer statistics](https://threejs.org/docs/pages/WebGLRenderer.html) reset per pass, draw counts cover the last pass. For frame totals with `autoReset = false`, reset the renderer counters once per frame. Stage handles that reset. |

Distributions use retained completions up to five seconds old, including the left boundary. The first completion initializes the interval clock. The default ring stores 2048 frames. Repeated reads reuse the percentile calculations while the retained samples remain unchanged. FPS, elapsed time, memory reports and renderer counters are still refreshed. Set `capacity` to an integer from 60 through 65536. For longer continuous benchmarks and worst sliding seconds use [FrameAudit](./frame-audit.md). These measurements describe rendering submissions. Display scanout and system-wide CPU and GPU utilization require separate measurements.

## Memory

`meter.inspect()` explicitly runs the optional synchronous `measureMemory` function. A successful result adds `measuredAt` and `costMS` in clock milliseconds. Later reports reuse that snapshot until another inspection or reset. Return `null` when an estimate is unavailable. The example uses `memoryOf` for geometry and image payloads. Supply `pools` with asset pools or their owners to see reservations and usage separately. Shared resources can appear in both reports.

`heapBytes` comes from the optional [browser heap counter](https://developer.mozilla.org/en-US/docs/Web/API/Performance/memory). A shared heap may include other pages or omit workers. Geometry and texture counts, managed pool usage and heap estimates describe different scopes. Avoid adding them into a single RAM or VRAM total.

See [TypeScript declarations](../engine/render-meter.d.ts) and [boundary tests](../spec/render-meter.test.mjs).
