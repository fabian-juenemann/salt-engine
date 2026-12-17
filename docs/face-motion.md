# Face and studio motion

Coordinate sparse expressions, eye convergence, blinks, studio fades and a returning orbit on a caller-owned clock.

Import only the helpers you use from `saltkit-webgl/face-motion`. They schedule no timers or draws. Supply seconds for elapsed time and radians for rotations.

## Give a creature a blink and a converging gaze

```js
import {Group, Vector3} from 'three'
import {ExpressionMixer, EyeAim, blinkPulse} from 'saltkit-webgl/face-motion'

const head = new Group(), left = new Group(), right = new Group()
left.position.x = -0.035
right.position.x = 0.035
head.add(left, right)
const gaze = new EyeAim(head, [left, right])
const pose = new ExpressionMixer(2, {rates: {1: 0}})
const goals = new Float32Array(2)
const target = new Vector3(0, 0.05, 0.6)
function frame(dt = 1 / 60, time = 0) {
  gaze.aim(target)
  goals[0] = 0.45
  goals[1] = blinkPulse(time, 1.3)
  return pose.step(dt, goals)
}
frame()
```

Place each eye under its group facing local +Z. Apply `pose.weights` to a [SparseMorphs](morph.md) instance with the same channel order after every step. The result of `step` tells you whether easing still needs time. Always apply the last step. A scheduled blink or moving target still requires the caller to advance time.

- `maskMorphs(morph,mask)` permanently attenuates position and normal deltas in a private, neutral sparse table. Use `buffer.slice(0)` before constructing the morph if the source is shared. The callback receives a borrowed rest point and its index. Return a fraction in [0,1]. It runs once per vertex before playback with an eight-byte temporary weight per vertex.
- `ExpressionMixer(count,{rate,rates,snap})` supports 1 to 4,096 channels. The default decay rate is 9 per second. `rates` maps channel indices to overrides. Each unique positive rate needs one exponential per step. A zero rate copies the direct signal, useful for `blinkPulse(time,start)`, which closes and opens within 0.191 s. The default snap threshold is 0.0004.
- `EyeAim(head,eyes,{yaw,pitch,toe,lens,tearline,corner})` expects direct children of the head. `aim(point)` transforms the target once for all eyes. Set the second argument to true for local targets. Clamp yaw symmetrically and pitch with a minimum and maximum. `toe` applies a signed horizontal correction. Supply the `cornealEye` lens Vector4, a wet `PortraitLight.eye({cornea:true})` mesh and a [patched eye corner](skin-detail.md) as needed. `respond(dt,blink,pupil,snap)` fades the wet margins and adjusts pupil size. Blink ranges from 0 to 1. With a lens, pupil must be at least 0.01 and below 0.96.

## Retarget lights on a product turntable

```js
import {PortraitLight} from 'saltkit-webgl/dermis'
import {OrbitArc, StudioBlend} from 'saltkit-webgl/face-motion'

const light = new PortraitLight()
const rig = new StudioBlend(light.uniforms, [
  [[1,1,1], [3,2,1], [-1,1,-1], [1,1,2], [0.3,0.3,0.4], [0.1,0.1,0.1]],
  [[-1,1,1], [2,2,3], [1,1,-1], [2,1,1], [0.2,0.3,0.4], [0.1,0.1,0.2]]
])
const orbit = new OrbitArc({arc: 0.65, speed: 0.48})
rig.select(1)
rig.step(1 / 60)
const yaw = orbit.step(1 / 60, 1.1)
```

`StudioBlend` accepts 1 to 64 presets. Each contains key direction, key RGB, rim direction, rim RGB, sky RGB and ground RGB. Use nonzero directions, avoid opposite vectors and supply linear intensities. Preset zero is applied immediately. `select(index,snap)` retargets from the current weights over `duration` seconds, default 0.351. With three presets an optional `plate` Vector3 receives the same weights. `step(dt,glow)` returns false on a held rig. A changed nonnegative cue only updates settled rim energy by a factor of `1 + boost * glow`. Invalidate affected shadow maps when moving lights.

`OrbitArc({arc,speed,ramp})` eases from a manual yaw, including a start outside the arc. Pass `step(dt,yaw,false)` during manual control to track the new start, then enable it again. The ramp lasts 0.56 s by default, with extra time for the residual angle.

Run `node --test spec/face-motion.test.mjs`. Check a retarget mid-fade, a held pose, and eye convergence while the parent turns.
