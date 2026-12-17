# Optional F2 performance panel

Mount a German-language performance drawer for a Stage or a custom renderer without modifying the page's styles or exposing a global object.

## Add a diagnostic overlay

Call after the document body exists. This example starts a static product preview and keeps the panel closed until the user presses F2 or clicks its handle.

```js
import {Stage} from 'saltkit-webgl/runtime'
import {meterStage} from 'saltkit-webgl/meter-stage'
import {mountMeter} from 'saltkit-webgl/meter-panel'

const canvas = document.body.appendChild(document.createElement('canvas'))
const panel = mountMeter()
const Preview = meterStage(Stage, {meter:panel})
const preview = new Preview({canvas, continuous:false})
preview.start()

function release() {
  preview.dispose()
  panel.dispose()
  canvas.remove()
}
```

Use `panel.custom(source)` for an application with its own loop. It returns a bound [RenderMeter](./render-meter.md). See the [custom chart example](./live-meter.md). Use one panel per document. Bind the new source when a scene changes. `panel.dispose()` removes the drawer, all page listeners, observers, any active stream and the measured binding. The project still owns its renderer.

## Controls

| Option | Default | Effect |
| --- | --- | --- |
| `open` | `false` | Start with the panel expanded |
| `hotkeys` | `true` | F2 toggles the panel, Alt+Enter fills the screen, Escape leaves that view or closes the panel |
| `resolution` | `'auto'` | Initial mode, with `'fhd'` available for compatible sources |
| `remember` | `false` | Save mode changes per tab in session storage |
| `system` | `false` | Allow system telemetry from a tagged local lab server |

`open()`, `close()` and `setResolution(mode)` are also available directly. `fit(width,height)` calculates an even buffer within the Full HD pixel budget. See [metered stages](./meter-stage.md) for sizing and restoration. Fullscreen requires a user gesture and [browser permission](https://developer.mozilla.org/en-US/docs/Web/API/Element/requestFullscreen). A CSS overlay keeps the canvas visible when native fullscreen is unavailable.

## Cost and privacy

No monitoring interval or network connection runs while closed. The compact and full layouts update twice per second when active. The graph retains up to 60 FPS readings. The scene memory scan and driver disclosure require explicit actions. The local JSON download includes sampled reports and omits the driver label. `read()` adds `cinema` and `system` to the [LiveMeter report](./live-meter.md). A missing or stale system sample is null.

System sampling is opt-in. The host must be `localhost` or `127.0.0.1` and include `saltLocal` in its navigation server timing. Only then can an active meter open the same-origin `/live/measure` event stream. On hide, loss, release or closure the panel [closes the stream](https://developer.mozilla.org/en-US/docs/Web/API/EventSource/close). The host measures the whole computer. GPU time per frame and system-wide GPU utilization answer different questions.

## Checks

Run `node --test spec/meter-panel.test.mjs spec/live-meter-gpu.test.mjs`. Verify F2, screen filling, automatic restoration, a clean unmount and zero streams without explicit opt-in.
