# Live frame measurement

Record completed draws and recent canvas interactions while a view is visible, without adding a render loop or a polling interval.

## A custom chart renderer

```js
import {LiveMeter} from 'saltkit-webgl/live-meter'

const canvas = document.body.appendChild(document.createElement('canvas'))
const painter = canvas.getContext('2d')
if (!painter) throw Error('Canvas unavailable')
const live = new LiveMeter({enabled:true})
const frames = live.custom({canvas, backend:'Canvas 2D', timer:false})
frames.begin()
painter.fillRect(12, 12, 135, 22)
frames.end()
const snapshot = live.read()
live.dispose()
canvas.remove()
```

In a running project call `begin()` and `end()` only around completed drawing work. Call `frames.cut()` when a known interruption abandons a draw. A manual loop can instead report `frames.frame(cpuMS, gpuMS)`. To integrate a Stage, use [meterStage](./meter-stage.md) or call `frames.stageFrame()` once after a successful draw. The [F2 panel](./meter-panel.md) owns an instance of the same controller.

## Lifecycle

- A new `LiveMeter` defaults to closed. `open()` and `close()` toggle measurement. `enabled` is the user's choice and `active` reflects current recording. `custom(source)` replaces the previous [RenderMeter](./render-meter.md) and returns the bound instance. Disposing either owner detaches the binding.
- Recordings stop on hidden documents, freeze, navigation or WebGL context loss. A cached page and a frozen page share one Stage hold. Restoring a page releases only that hold. Normal page exit disposes the binding. See [back and forward cache](https://web.dev/articles/bfcache).
- `custom` accepts a RenderMeter source plus an optional `loading` getter and `setResolution(mode)`. A direct canvas source with this callback uses [ResizeObserver](https://developer.mozilla.org/en-US/docs/Web/API/ResizeObserver) for CSS area while active. Set the initial `resolution` to `'auto'` or `'fhd'`. The callback receives the current preference immediately.
- `read()` returns a timestamped snapshot. `measured()` returns just the render report and `recentInput()` just the latest interaction. Missing observations are null. `reset()` clears history. An optional `onChange` callback runs at state changes, outside steady frame sampling.

## Cost and limits

Frame rings and observers exist only during active measurement. The last five seconds of [Event Timing](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceEventTiming) cover discrete keys, clicks and pointer presses or releases targeting this canvas. Durations start at 16 ms and browsers round them. Fast events, free movement and scanout remain unobserved. Stage sleep is distinguished from a stalled active loop. The first second has no FPS value.

`webglRenderer(source)` finds an existing WebGL renderer. Call `inspectGPU(source)` only after a user action for local device information. It creates no context or timer query. [Driver information](https://developer.mozilla.org/en-US/docs/Web/API/WEBGL_debug_renderer_info) can be hidden. It stays outside reports. `gpuBudget(report)` compares a sampled GPU P95 against the frame target, using 30 FPS as a reference when no target is available. The percentage may exceed 100. System utilization is a separate measurement.

## Checks

Run `node --test spec/live-meter.test.mjs spec/live-meter-gpu.test.mjs`. Close or hide a running view and confirm observer cleanup, then switch to an unrelated canvas and verify that no older interaction or device label appears.
