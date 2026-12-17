# Flight camera

FlightCamera keeps a moving vehicle framed through turns, supports a cockpit mount and adjusts depth precision with ground clearance.

## Follow a survey drone

A camera can follow a plain pose without loading a model or the flight simulator. Y is up and +Z is forward at yaw zero.

```js
import {PerspectiveCamera} from 'three'
import {FlightCamera} from 'saltkit-webgl/flight-camera'

const camera = new PerspectiveCamera(50, 16/9)
const rig = new FlightCamera(camera, {
  distance: 19, followRoll: .16, reducedMotion: true,
  heightAt: (x, z) => 16 + 4 * Math.sin(z * .01)
})
const drone = {x: 0, y: 56, z: 0, pitch: 0, roll: 0, yaw: 0}
export function frame(dt = 1/60) {
  drone.z += dt * 30
  return rig.update(drone, dt)
}
```

## Views

The default `chase` mode damps relative yaw along the shortest arc. Translation follows the current pose immediately. `orbit` rotates until the first manual drag. `cockpit` uses the world transform of `model.cockpit` and requires that mount. Supply a model with a `root` and optional `setCockpit(active)`. Call `model.update(pose)` before `rig.update(pose, dt)`. Keep the Three.js camera in world coordinates with no transformed parent. Set aspect and call `updateProjectionMatrix()` after resizing.

Call `setView('orbit')` or `setView('chase')` to change view. `reset()` restores the view's home angles and zoom. `drag(dx,dy)` and `dolly(amount)` accept pixel deltas. `look` scales drag sensitivity. `viewportHeight` can be a number or a callback returning CSS pixels. A `paused` callback allows immediate drags at zero dt. `request` asks a demand-driven host to redraw. `strike(speed)` drives a brief landing jolt. `reducedMotion` disables shake and automatic orbit.

Set `snap = true` after a teleport. If the scene uses [TravelLens](travel-lens.md), also call its `cut()`. Choose the lens speed margin from camera speed, including turns.

## Cost and checks

The rig reuses its vectors and quaternions. It samples `heightAt` under the outside camera, with one additional lookup if the pose lacks `agl`. It clears the higher of terrain or `seaLevel` by 1.05 m. It does not test buildings between camera and subject. The outside near plane ranges from 0.33 to 1.65 m. The cockpit uses 0.078 m to preserve nearby details. Default `far` is 46,000 m. Vertical `fov` and `cockpitFov` are degrees. Use `node --test spec/flight-camera.test.mjs` to check wraparound, cockpit orientation, paused gestures and ground clearance.
