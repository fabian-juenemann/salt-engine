# Flight pilot

FlightPilot steers the existing game aircraft through take-off, waypoint tours and approaches using the same physical control surfaces as manual input.

## Survey a lake

This example starts a camera aircraft on a flat route above a lake. Add a renderer only if you need a visible flight.

```js
import {FlightPilot} from 'saltkit-webgl/flight-pilot'

const pilot = new FlightPilot({
  runway: {x: 340, y: 30, z: 0, yaw: .45, width: 34, length: 1250},
  heightAt: (x, z) => x < -400 && z > 0 ? -8 : 30,
  seaLevel: 0,
  wind: {x: .6, z: -.4, gusts: .2},
  route: [
    {x: 0, y: 290, z: 1300},
    {x: -1800, y: 310, z: 1300},
    {x: -1800, y: 290, z: -900},
    {x: 0, y: 290, z: -900}
  ],
  presets: [
    {mode: 'tour', x: 0, y: 260, z: -650, yaw: 0, speed: 46, throttle: .63},
    {mode: 'start', flaps: .25}
  ]
})

export const advance = (dt = 1/60, axes = {}) => pilot.advance(dt, axes)
export function depart() {
  pilot.reset(1)
  pilot.setAuto(true)
}
```

## Guidance and contacts

The constructor accepts `vehicle` options for mass, power, assist and hard landing speed, plus world-space box `obstacles`. Supply a synchronous `heightAt(x,z)` in metres. It defaults to runway elevation. The runway is a flat rectangle centred at `x,y,z` with yaw in radians from +Z toward +X. An optional `paved(x,z,width)` adds taxiways at that elevation. Water contacts activate only with a numeric `seaLevel`. Omit it for dry ground at zero elevation. Wind uses horizontal metres per second and an optional gust amplitude.

`start` selects a zero-based preset. A `start` preset places the wheels on the ground, by default 4% along the runway. A `tour` preset starts guidance immediately and needs at least two XYZ waypoints. The route loops. `approach` and `free` start with manual control. Set approach coordinates on the runway centreline before the threshold and give the aircraft forward speed. `setAuto(true)` chooses approach, departure or a nearby tour leg according to the current situation. Without waypoints, a guided departure hands control back after climbing through 70 m above ground.

`advance(dt, axes)` takes seconds and returns the same interpolated `state` object each frame. Share it with the model, camera and audio. For smooth controls, use steps up to 0.1 seconds. Signed pitch, roll, yaw, trim and thrust range from -1 to 1. Brake and absolute throttle range from 0 to 1. A direct input takes control, including an explicit throttle of zero. `cycleFlaps()` advances through four settings. `sensitivity` scales pitch and roll. `invertPitch` affects manual input. `assist` can be changed between steps.

Inspect `auto`, `course`, `completed`, `touch`, `last`, `damage`, `failure` and `crashTime`. A callback in `onImpact` receives a contact with a `sea` flag. Reset outside the callback. `reset(index)` clears contact history and damage. `sim` exposes the underlying [Aircraft](aircraft.md).

## Cost and checks

Only an advancing pilot runs the 120 Hz physics and guidance. A tour evaluates five terrain probes ahead of the aircraft per update. Keep the height sampler cheap. Guidance cannot guarantee clearance in tight turns or steep terrain. The model is for games. Check approach contacts at your field height and orientation with `node --test spec/flight-pilot.test.mjs`.
