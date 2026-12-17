# Metered stages and fixed pixel output

Create a Stage class with switchable drawing resolution, accurate pixel density and optional completed-frame measurement.

## Inspect a jewellery design

Run after the document body is ready. This viewer draws its first frame and sleeps until a change requests another draw. F2 toggles the optional [panel](./meter-panel.md).

```js
import {Mesh, MeshNormalMaterial, TorusGeometry} from 'three'
import {Stage} from 'saltkit-webgl/runtime'
import {meterStage} from 'saltkit-webgl/meter-stage'
import {mountMeter} from 'saltkit-webgl/meter-panel'

const canvas = document.body.appendChild(document.createElement('canvas'))
canvas.style.cssText = 'display:block;width:60vw;height:40vh'
const panel = mountMeter({open:true})
const Preview = meterStage(Stage, {meter:panel, timer:false})
const view = new Preview({canvas, continuous:false})
const ring = new Mesh(new TorusGeometry(.65, .075, 24, 96), new MeshNormalMaterial())
view.scene.add(ring)
view.camera.position.z = 3
view.start()

function closePreview() {
  view.dispose()
  panel.dispose()
  ring.geometry.dispose()
  ring.material.dispose()
  canvas.remove()
}
```

## Choosing a policy

- `meterStage(Stage, options)` returns a constructor that accepts [Stage options](./runtime.md). Reuse it across views. It enables offscreen suspension unless the instance specifies `offscreen:false`. The usual display cadence applies. Explicit FPS limits remain effective unless the factory receives `uncapped:true`.
- For a project without a panel, use `const Preview = meterStage(Stage, {resolution:'fhd'})`. Call `view.setResolution('auto')` to restore the previous scale and adaptive setting. Calls to `view.quality(scale, auto)` during fixed output update the policy that will be restored.
- A [LiveMeter](./live-meter.md) or panel passed as `meter` supplies the initial preference. Use its `setResolution(mode)` for subsequent changes so its readout follows the same policy. A controller tracks one active view. Give simultaneous views independent controllers.
- `timer:false` allows the meter to use existing Stage timings without enabling extra GPU queries. Leave `meter` unset for a pure resolution adapter with no measurement source.

## Cost and limits

`auto` delegates sizing to Stage. `fhd` uses `fitPixels` from `saltkit-webgl/render-size` with at most 2,073,600 pixels and 4096 on the longest edge. This overrides the automatic pixel ceiling for WebGL and can increase cost on a small device. At 16:9 the buffer is 1920 × 1080. Portrait and wide views keep their proportions with even dimensions. Canvas renderers keep their own budget. `view.resolution` reports the active mode and `view.resolutionScale` the square root of the actual buffer area divided by the logical CSS area.

The adapter chooses fixed output before allocating a first automatic buffer. In a paused scene, multiple resizes share one queued repaint with zero simulation delta. An owner that already calls `view.draw(0)` in `onResize` consumes that repaint. Context recovery waits until the restore hook has run. The meter starts on the first active completion. It excludes preparatory and paused draws and drops the interval across a known interruption.

## Checks

Run `node --test spec/meter-stage.test.mjs spec/browser-edge.test.mjs`. Inspect the first buffer allocation, input coordinates at different scales, restoration after a hidden resize and the absence of a persistent update loop.
