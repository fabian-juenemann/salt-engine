# Making characters fall and get back up

With `Ragdoll` from `saltkit-webgl/ragdoll`, physics takes over an animated humanoid skeleton. Legs, hands, and head can collide independently with floors, steps, and other bodies. A get-up clip or custom pose then takes back control; you decide where and when the character stands up.

## First fall

Place `examples/actors/adult.glb` next to the page as `adult.glb`. Add `actor.root` to your Three.js scene and call `tick` once per frame with seconds. Pass `stumble` once after at least two animated frames. `person.glb` works as well; use `Idle` as its starting clip.

```js
import { loadModel } from 'saltkit-webgl/models'
import { Ragdoll } from 'saltkit-webgl/ragdoll'

const asset = await loadModel('./adult.glb')
const actor = asset.instantiate()
const doll = new Ragdoll(actor.root, { mass: 72, ground: 0 })
actor.play('Walk')

function tick(dt, stumble = false) {
  if (doll.physical) {
    doll.update(dt)
    return
  }
  doll.restore()
  actor.update(dt)
  doll.update(dt)
  if (stumble) doll.activate({ part: 'chest', impulse: [0, 0, 26] })
}

function finish() {
  doll.dispose()
  actor.dispose()
  asset.dispose()
}
```

The character must be in an upright, neutral rest pose when constructing `Ragdoll`. Units are meters, seconds, and kilograms; +Y is up, and the example models face +Z. Rotating or applying positive uniform scale to the character before setup is supported. Skeleton nodes must auto-update their matrices. Recreate the ragdoll after any scale change.

`actor.root` remains under scene control. Physics drives the world position of the hips and the orientation of the 15 controlled bones. Fingers, clavicles, and any intermediate bones keep their local pose until recovery. Do not move ancestor nodes or run the animation mixer while falling or sleeping. Disable any existing character collider during the fall or isolate it via collision masks.

## Joints and bone mapping

| Role | Expected bone names | Bodies in `doll.bodies` |
|---|---|---|
| Torso | `Hips`, `Chest` or `Spine1` | `hips`, `chest` |
| Head and neck | `Neck`, `Head` | `head` |
| Arm | `LeftArm`, `LeftForeArm`, `LeftHand` | `leftArm`, `leftForeArm`, `leftHand` |
| Leg | `LeftUpLeg`, `LeftLeg`, `LeftFoot` | `leftThigh`, `leftShin`, `leftFoot` |
| Foot direction | optional `LeftToeBase` | helps determine the knee bend plane |

For the opposite side, replace `Left` with `Right` and `left` with `right`. For custom rigs, pass a mapping such as `{ names: { Hips: 'Pelvis', Chest: 'Spine_02' } }`. Each name must match exactly one bone. Arms must descend from the chest and legs from the hips, with limbs arranged as continuous chains.

[de Leva's segment masses](https://doi.org/10.1016/0021-9290%2895%2900178-6) provide baseline weights for distributing total mass. In the game model, pelvis and chest split abdominal mass, and lighter limbs receive slightly inflated moments of inertia for numerical stability. Boxes, capsules, and a sphere for the head approximate body volume. The distribution reflects a relative adult profile; if a character's proportions diverge significantly, verify mesh contact points.

Each of the 14 joints couples two anchors. One-sided angular limits brake motion toward stops, with no motors driving bones back to a rest pose. In local joint frames, knees bend from -142 deg to +2 deg and elbows from -3 deg to +145 deg. The neck allows pitch from -42 deg to +49 deg, yaw up to 61 deg, and lateral tilt up to 34 deg. Shoulders use a swing cone plus a separate twist limit. If an arm is strongly bent at startup, its bend plane is estimated once on initialization.

## Motion handoff and time steps

While animated, `update(dt)` tracks each center-of-mass velocity and angular velocity along the shortest quaternion arc. Call it after the mixer, root locomotion, and any final pass from [IK](./ik.md) or [retargeting](./retarget.md). When feet touch the ground, the last planted pose is preserved if `activate()` runs before releasing IK; calling `LimbPlant.dispose()` early restores the unadjusted pose.

- `activate()` inherits the most recently measured motion, scaled by `inherit` between 0 and 1. On the first sample, or when `dt` is under one microsecond or over 0.25 seconds, estimated velocities are cleared. After a timeline jump, re-seed with `update(0)`.
- `velocity` (in m/s) and `angularVelocity` (in rad/s) add a bulk world-axis motion around the pelvis center of mass. For an in-place walk clip, for example, use `doll.activate({ velocity: [0, 0, 1.3] })`, accounting for any root motion already measured.
- `impulse` is in newton-seconds and defaults to `part: 'chest'`. `offset` is a world-axis vector from the target part's center of mass to the application point. `doll.impulse('leftHand', [0, 1, 0], [.03, 0, 0])` wakes the entire character. `maxSpeed` and `maxSpin` cap both inherited motion and post-step velocities, defaulting to 18 m/s and 32 rad/s.
- A private physics world runs at 120 Hz with 20 solver iterations and at most 8 steps per frame; excess full steps after a pause are discarded. `sync()` interpolates between the previous and current physics steps using the remaining accumulator fraction, adding up to one physics step of latency. `sync(1)` displays the latest computed state immediately, independent of frame rate.
- `reset()` or `recover(0)` ends simulation or blending immediately and restores the last unblended animation pose. For scrubbing, re-simulate forward in fixed positive steps or pre-bake poses for playback; physics does not run in reverse.

## Shared physics and obstacles

Multiple characters can share a single [Physics world](./physics.md). Without `physics`, the ragdoll creates its own floor plane at Y = 0; with `physics`, `ground` defaults to `null` (passing `ground: 0` explicitly still adds a floor plane there too). The application calls `world.advance(dt)` once before updating all ragdolls.

```js
import { Physics } from 'saltkit-webgl/physics'
import { Ragdoll } from 'saltkit-webgl/ragdoll'

export function stageFall(actor) {
  const world = new Physics({ hz: 120, maxSteps: 8, iterations: 20 })
  world.add({ shape: 'plane' })
  const step = world.add({ size: [1.5, .4, .7], position: [0, .2, 1.05] })
  const doll = new Ragdoll(actor.root, { physics: world })
  doll.activate({ velocity: [0, 0, 1.1], impulse: [5, 0, 26] })
  return {
    tick(dt) {
      world.advance(dt)
      doll.update(dt)
    },
    removeStep() {
      world.remove(step)
    },
    dispose() {
      doll.dispose()
      world.dispose()
    }
  }
}
```

`group` and `mask` set collision bits across all 15 bodies. Directly connected neighbors do not collide with each other, and triggers do not produce supporting contacts. Use `world.remove` or `world.teleport` to wake sleeping neighbors when removing or moving a support. Defer any activation requested from a collision callback until after the current physics step finishes.

## Returning from the floor to a clip

Read the hips' world position before handoff. Pick a matching get-up clip (prone, supine, or side-lying) from the chest and head orientation, and place its starting pose as close to the body as possible. The helper below expects your clip name and a function that aligns the character on clear ground at the measured point.

```js
import { Vector3 } from 'three'

export function rise(actor, doll, clip, placeRoot) {
  const hips = actor.root.getObjectByName('Hips')
  if (!hips || !doll.physical) return
  const at = hips.getWorldPosition(new Vector3())
  doll.recover(.65).restore()
  placeRoot(actor.root, at)
  actor.play(clip, { fade: 0, loop: false }).update(0)
  doll.update(0)
}
```

`recover(.65)` snapshots the last visible pose (including intermediate bones and fingers) and removes the rigid bodies from the world. `restore()` writes back the unblended target pose before each new animation sample; release stale IK contacts after the first `restore()`. The initial `update(0)` preserves the previous world-space hip position and orientation even if the root was moved. Afterward, the regular animation loop drives the blend as `weight` eases smoothly from 1 to 0.

There is no dynamic collision during this blend. Check clearance, ground height, and reach for supporting hands and feet before standing up. Both example assets require a dedicated get-up animation; blending straight into `Idle` can leave the body visibly floating.

## Cost, sleep, and verification

| `state` | Behavior |
|---|---|
| `animated` | Tracks motion only; no dynamic bodies owned by the module. |
| `dynamic` | Simulates 15 bodies and 14 joints. |
| `sleeping` | Bodies stay in the world for collisions; joints and the step observer are detached. |
| `blending` | Blends the stored pose back into animation. |
| `disposed` | All owned bodies are removed; any shared world remains owned by the application. |

`physical` covers both `dynamic` and `sleeping`. Under gravity, the character requires a supporting contact before sleeping, and all bodies must move slowly enough to rest together. Defaults are `sleepSpeed: 0.12` m/s and `sleepAfter: 0.5` s. Fast rotations reset accumulated rest time, while brief fluctuations in angular velocity reduce it. In an otherwise empty private world, no further physics steps run until the ragdoll wakes. In a shared world, sleeping bodies remain visible to collision queries.

Restrict motion tracking to characters that could actually fall; after long inactivity, two fresh samples are enough to resume. First-time activation allocates bodies and joints, so benchmark that separately from steady-state falling. `report()` returns a diagnostic summary with step count, supporting contacts, peak velocity, joint angles, and anchor separation-sample it on demand. `maxError` reports the largest limit violation in degrees, and `maxGap` reports the largest anchor separation in meters.

Hard impacts can produce transient limit violations and visible interpenetration, amplified by a coarse physics rate, too few solver iterations, or a poor collision hull fit. Very thin obstacles can be tunneled through at high speed. Also inspect the actual mesh when needed, such as via `actor.bounds().min.y`; note that this evaluates vertices and costs far more than checking sleep state.

`node --test spec/ragdoll.test.mjs` runs against the real skeletons, skin weights, and clips of both GLB files without image decoding. Among other checks, it compares body positions and quaternions after 1.5 s at 30, 60, and 120 frames per second, the first and last blend frames, 48 restarts, rollback on a failed activation, and removing a support. This is a CPU test; measure skinning, material, shadow, and actual frame-rate costs on target hardware.

## Technical references

Body and joint layout follows the [cannon-es ragdoll example](https://github.com/pmndrs/cannon-es/blob/master/examples/ragdoll.html). Custom angular stops use the public [Equation interface](https://pmndrs.github.io/cannon-es/docs/classes/Equation.html). Pose handoff and lifecycle design took reference from [ezEngine](https://ezengine.net/pages/docs/physics/jolt/ragdolls/jolt-ragdoll-component.html) and [Jolt](https://github.com/jrouwe/JoltPhysics/blob/master/Jolt/Physics/Ragdoll/Ragdoll.h). The implementation uses the existing Three.js and cannon-es dependencies, with no source code copied from the examples.
