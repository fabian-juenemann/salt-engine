# DriverInput

Use one `DriverInput` per browser canvas. It supplies vehicle controls from a keyboard, standard gamepad and optional touch strip. The application owns the simulation clock, camera and car model.

## Wire a car to a stage

This example assumes a continuous `Stage` named `stage` and a vehicle mesh named `model` facing local +Z. Click the road or tab to the canvas to take control. A start button can explicitly focus the canvas in its click handler with `stage.canvas.focus({preventScroll:true})`. Pause any other adapter that owns the same driving keys.

```js
import {DriverInput} from 'saltkit-webgl/driver-input'
import {Vehicle} from 'saltkit-webgl/vehicle'

if (!(stage.canvas instanceof HTMLCanvasElement)) throw Error('Driving requires a DOM canvas')
const input = stage.own(new DriverInput(stage.canvas))
const car = new Vehicle()
const controls = {}, pose = {}

stage.start(dt => {
  car.advance(dt, input.sample(controls))
  const p = car.sample(pose)
  model.position.set(p.x, p.y, p.z)
  model.rotation.set(p.pitch, p.yaw, p.roll, 'YXZ')
})
```

Pass elapsed seconds once per frame. `Vehicle` handles fixed substeps and steering response. Reuse the two output objects to avoid allocating controls and poses in the loop. If the stage already has a step callback, put the advance and pose updates there. For an OffscreenCanvas worker, keep the input on the main thread and forward the five values to the simulation.

## Bindings

| Field | Physical keys | Standard controller | Touch |
| --- | --- | --- | --- |
| `throttle` | W or Up | RT, button 7 | Slide up on Gas |
| `brake` | S or Down | LT, button 6 | Slide up on Bremse |
| `steer` | A or Left, D or Right | Left stick X, axis 0 | Slide horizontally on the left pad |
| `handbrake` | Space | South face button, index 0 | Hold H |
| `reverse` | Tap Q | North face button, index 3 | Tap R |

Brake to a stop before requesting reverse, then use the same throttle. `reverse` is the requested direction. Read the actual gear from the vehicle pose because the gearbox waits for low speed before changing direction. Holding the switch or repeating a key does not toggle the direction again.

All three pedals range from 0 to 1. The strongest input wins for each pedal independently. Steering ranges from -1 on the right to +1 on the left. A held touch pad has priority, followed by keyboard and finally stick input. Opposite keys center the steering. The keyboard uses [physical key locations](https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent/code), so printed letters can differ by layout. Modified shortcuts, composition and text fields remain available.

## Add touch controls

Place a separate overlay in the same positioned wrapper as the canvas. Let unused space pass through to the scene. The strip respects bottom and side safe areas. For a HUD along the bottom, increase `--drive-bottom`.

```html
<div style="position:relative">
  <canvas id="road"></canvas>
  <div id="thumbs" style="position:absolute;inset:0;pointer-events:none;--drive-bottom:14px"></div>
</div>
```

```js
import {DriverInput,touchAvailable} from 'saltkit-webgl/driver-input'
const road = document.querySelector('#road')
const touch = touchAvailable(road)
document.body.toggleAttribute('data-drive-touch', touch)
const input = new DriverInput(road, {
  touch: touch ? document.querySelector('#thumbs') : false,
  labels: {steer:'Steer', throttle:'Gas', brake:'Brake', handbrake:'Handbrake', reverse:'Reverse'}
})
```

Omit `touch` or pass `false` for no overlay. The controls use a shadow root with embedded CSS. Override `--drive-accent` and `--drive-brake` on the overlay to match the scene. Keep the two visible pedal names short. Each button owns a separate pointer, so the driver can turn and modulate a pedal together. [Pointer capture](https://developer.mozilla.org/en-US/docs/Web/API/Element/setPointerCapture) keeps a drag active beyond its original button. Releasing the steering pad centers it unless a key or stick still steers. Geometry is read on contact and refreshed after a resize or scroll. Loss of [pointer capture](https://www.w3.org/TR/pointerevents3/#the-lostpointercapture-event) during a live press keeps the drag active through window listeners. An actual release or cancellation clears it.

`touchAvailable(canvas)` checks the canvas window for touch points and for any coarse pointer, including a secondary one on a laptop with a mouse. It returns a snapshot. Use that same result for layout, for example with `[data-drive-touch] #speed { bottom: 150px }`. It is independent of your rendering quality settings.

Steering and pedal positions are absolute. Each movement updates input immediately. `sample()` applies the latest indicator positions together. Four movements between two samples need at most one CSS update per changed indicator. There is no separate animation loop.

## Focus, polling and cleanup

- `input.sample(out)` fills and returns the same object. Omitting `out` creates a fresh one. An unfocused, paused or disposed input returns neutral values.
- A keyboard tap that starts and ends between samples appears once in the next sample. Multiple taps of the same pedal within one sample interval share a single value. Read once per simulation update and pass the result to all consumers.
- `input.active` reports a held control, an unconsumed key tap or a pending direction change. A selected gear alone does not count once sampled. A rolling car can still need simulation when controls are idle.
- `onChange: () => stage.request()` can wake a sleeping view for keys, touch or gamepad connection changes. Stick movements and trigger pressure require regular sampling while driving. The module schedules no timers or animation frames.
- `input.pause()` clears controls and hides the strip. Call `input.pause(false)` when gameplay resumes. Assigning the boolean `input.paused` follows the same cleanup path. `input.reset()` clears holds and requests forward without changing pause state. Blur, a hidden tab, page navigation or freeze also release input. Previously held controller channels must return to neutral to rearm them.
- `stage.own(input)` disposes the controls when the stage closes. Otherwise call `input.dispose()` at teardown. Disposal removes listeners, pending captures, the mounted strip and the tab index added by the input.

## Controller integration

The default selects the first connected pad with the [standard mapping](https://www.w3.org/TR/gamepad/) and keeps that slot while connected. Supply `gamepad: 1` for slot 1, or `gamepad: false` to skip controller access. The horizontal stick dead zone defaults to 0.14. Choose `deadzone` from zero up to, but excluding, one. The remaining range is scaled back to full steering.

[PlayCanvas](https://github.com/playcanvas/engine/blob/main/src/platform/input/game-pads.js#L800-L917) and [Phaser](https://github.com/phaserjs/phaser/blob/master/src/input/gamepad/GamepadPlugin.js#L258-L321) combine connection events with polling. This implementation checks the current browser snapshot inside `sample()` and stops polling if no usable pad is present. A connection event, focus return or reset retries discovery. [Browser policy and secure context requirements](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/getGamepads) can restrict access. Keyboard and touch continue to work in that case.

## Verify locally

Run `node --test spec/driver-input.test.mjs` to exercise device traces and real vehicle movement. Run `node spec/driver-input.test.mjs --touch-browser` for a Chrome phone emulation test with GPU rendering disabled. It checks four viewports, concurrent contacts, cancellation, focus and disposal. Test a physical pad on the target browser to confirm mapping and stick drift.
