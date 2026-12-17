# First-person walking

Use `Walk` for a Y-up, unparented Three.js camera. It moves a standing capsule in world coordinates and controls the eye separately. Units are meters, seconds and radians. [Input](input.md) owns keyboard, gamepad, mouse and touch events. This example assumes a configured stage, a native mouse-look button and a footstep sound function.

```js
import { Input } from './engine/input.js'
import { Walk, WalkWorld } from './engine/walk.js'

const input = stage.own(new Input(stage.canvas, { touch: 'split' }))
const world = new WalkWorld({ surface: 'tile' })
world.block('wall', { min: [-3, 0, -4], max: [3, 3, -3.95] })
world.block('step', { min: [-1, 0, -2], max: [1, 0.18, -1.65] }, 'wood')
world.block('landing', { min: [-1, 0, -3], max: [1, 0.36, -2] }, 'wood')
const walk = stage.own(new Walk(stage.camera, {
  world, feet: { x: 0, z: 1 }, speed: 1.65, runSpeed: 3.65,
  onStep: (surface, side) => playFootstep(surface, side)
}))
mouseLookButton.onclick = () => input.lock()
stage.start(dt => walk.update(input.frame(), dt))
```

Request pointer lock only in the button's activation handler. Dragging works when lock is unavailable or declined. Remove the button handler when leaving this view. The controller never requests lock. Split touch uses a left-side movement stick and a right drag to turn. Keyboard and gamepad look use `turnSpeed` in radians per second. Pointer deltas use `sensitivity` in radians per CSS pixel, applied once per frame. Use `invertY` for vertical pointer inversion.

## Movement and collision

- `feet` is the base of the capsule. The default radius is 0.28, height 1.8 and `eyeHeight` 1.62. Set `feet.y` to spawn on a raised platform. Without `feet` the camera sets the initial pose, with the terrain as a lower bound. Read `feet` and `velocity` as borrowed vectors.
- `response` and `braking` are exponential rates, initially 10 and 16 per second. Higher values accelerate or stop sooner. `stop()` zeros velocity. Optional `jumpHeight` defaults to zero. Gravity defaults to 9.81. The controller takes at most 16 substeps over 0.125 seconds, accumulating discarded seconds in `droppedTime`.
- `world.block(id, bounds, surface)` copies a world-space Three.js `Box3` or min and max XYZ triples. Repeat the ID to move it. `remove(id)` and `clear()` update stationary players too. Give stairs real treads. A rise of at most `stepHeight`, initially 0.29, needs headroom. Short drops follow the tread. Longer drops fall under gravity.
- Horizontal motion sweeps the capsule against box faces and rounded corners. Up to four contacts per substep allow stepping and sliding. `blocked` reports obstruction. If a box moves into the player, `stuck` freezes movement until the box is removed or `teleport(feet, yaw, pitch)` succeeds. A rejected teleport leaves the previous pose intact.
- For an upright, equal-scale [portal](portal.md), map the feet and yaw into the next world. Call `next.handoff(previous, feet, yaw, pitch)` to turn momentum with the destination heading and preserve the current stride. Move input control to `next` only if it returns true. The controllers retain independent counters. A destination on the floor clears vertical velocity.
- Use `new WalkWorld({ ground: (x, z) => heightAt(x, z) })` for a sampled floor. Return `null` for forbidden terrain. `maxSlope` limits uphill travel over the sampled height change, defaulting to 45 degrees. Ground samples are discrete. Give narrow barriers actual boxes. The controller scans the local boxes during motion, so keep distant sectors out of the set. It handles static boxes and edits between frames. Moving platforms, rotating geometry and impact forces need separate logic.

## Camera and effects

`bob` sets vertical travel, `lean` sets lateral roll and `stepLength` controls foot contacts. These follow distance actually moved. `onStep(surface, side, walk)` receives the support material, falling back to the box ID or the ground surface. Use it for audio or opt-in [haptics](haptics.md). `reducedMotion` initially follows the device preference when available. Change it at runtime to suppress bob, sway and roll. Stair height still eases and footstep events still run.

Call `input.pause()` and `walk.pause()` before handing control to a director. To resume, place the camera at a valid eye height, check `walk.sync()`, then unpause both. `walk.dispose()` leaves a supplied world and input intact. Run `node --test spec/walk.test.mjs` for speed, touch, sliding, ramps, stairs, head clearance, gravity, pause and randomized collision checks.
