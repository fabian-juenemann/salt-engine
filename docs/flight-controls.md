# Flight controls

bindFlightControls combines configurable keys, gamepad axes and optional touch widgets into a reusable pilot sample.

## Fly a camera rig

Supply your canvas and [FlightCamera](flight-camera.md). This example controls a free-flight vehicle with a custom key map and a single view command.

```js
import {bindFlightControls, flightKeys} from 'saltkit-webgl/flight-controls'
import {FlightPilot} from 'saltkit-webgl/flight-pilot'

/**
 * @param {HTMLCanvasElement} canvas
 * @param {import('saltkit-webgl/flight-camera').FlightCamera} camera
 */
export function attach(canvas, camera) {
  const pilot = new FlightPilot({
    presets: [{mode: 'free', y: 320, speed: 46, throttle: .64}]
  })
  const controls = bindFlightControls(canvas, {
    camera, keys: {...flightKeys, view: 'KeyV'},
    action(name) {
      if (name === 'view') camera.setView(camera.mode === 'orbit' ? 'chase' : 'orbit')
      if (name === 'flaps') pilot.cycleFlaps()
    }
  })
  return {
    step(dt = 1/60) { return camera.update(pilot.advance(dt, controls.sample(dt)), dt) },
    dispose: controls.dispose
  }
}
```

## Inputs and ownership

The canvas is the default keyboard target. Use `keyboard: false` to disable keys or explicitly pass the owner window for a full-page game. `keys` replaces the map. Codes are unique. Extra named keys call `action(name)` on the initial press. Escape and slash invoke `escape` and `help`. Arrows, left Shift and left Control also drive the main axes. The optional camera receives pointer drag, pinch, wheel and double-click reset.

Pass DOM elements for `stick`, its optional `thumb`, a vertical `throttle` and an iterable `holds` whose elements set `data-hold` to a flight axis such as `brake` or `rudderLeft`. The host chooses their layout. The [pointer capture API](https://developer.mozilla.org/en-US/docs/Web/API/Element/setPointerCapture) keeps a drag attached to its control. `request` can wake an idle renderer. Use `modal` to suppress the flight controls while a dialog is open.

A standard [gamepad](https://developer.mozilla.org/en-US/docs/Web/API/Gamepad_API/Using_the_Gamepad_API) maps left stick to flight, right stick to view, triggers to thrust, shoulders to yaw and B to braking. A, X and Y trigger flaps, pilot and view on their rising edges. Choose a `gamepad` index or pass `false` to disable polling. Gamepad access can be unavailable.

## Cost and checks

`sample(dt)` returns the same object each frame. The absolute throttle is defined only during a lever drag. Read it before the next sample. `clear()` releases held input and pointer capture. Call it when pausing. `dispose()` or aborting the supplied `signal` removes listeners and restores temporary touch styles. No listeners are installed until binding. Verify touch cancellation, focus loss and press edges with `node --test spec/flight-controls.test.mjs`.
