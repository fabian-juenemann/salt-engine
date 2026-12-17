# Walking, running, and braking with Gait

`Gait` generates full-body poses from traveled distance and a stride phase. The character shifts weight, counter-rotates pelvis and torso, and rolls the shoe across its sole. When running, the arms bend more sharply and the fingers curl loosely if the skeleton has individual finger joints. The same call works for a human rig with fewer joints.

## A four-meter walk

This example expects a Three.js scene and `examples/actors/adult.glb` next to the page. The second project model `person.glb` works the same way. One unit equals one meter. In local model space, +Y points up, +Z forward, and +X toward the left hand.

```js
import { loadModel } from 'saltkit-webgl/models'
import { Gait } from 'saltkit-webgl/gait'

const model = await loadModel('./adult.glb')
const actor = model.instantiate()
const gait = new Gait(actor.root)
scene.add(actor.root)

function drawAt(seconds) {
  gait.travel({ time: seconds, steps: 8, duration: 4.8, distance: 4 })
  actor.root.position.copy(gait.origin)
  actor.root.rotation.y = gait.heading
}
drawAt(0)
```

Call `drawAt` with elapsed time in seconds. After 4.8 seconds, the character stands four meters ahead. Time may jump backward; evaluation requires no prior frames. In `travel`, `steps` counts individual steps including the final closing step, with a minimum of two. `start` specifies the starting offset along the path. Here `distance` is the total travel distance; when omitted, distance follows from the step pattern and the acceleration and braking phases.

`gait.duration` returns the duration in seconds. Without an explicit duration, each walking step takes 0.6 seconds and each running step takes 0.368 seconds. Speed follows a smooth curve, and the character plants both feet at the start and end. For a longer path, increase the step count first. For long strides, check `leg.reachable` and `leg.error` for both legs.

## Continuous motion and curves

For a playable character or an animation atlas, `sample` is the direct interface. Here `distance` is the current position along the path, and `stride` is the length of one full two-step cycle. Distance and phase must match. This example walks the character around a three-meter-radius circle.

```js
function circle(s, out) {
  const yaw = s / 3
  out.set(3 - 3 * Math.cos(yaw), 0, 3 * Math.sin(yaw))
  return yaw
}
function walk(seconds) {
  const phase = seconds / 1.2
  gait.sample({ phase, distance: phase * 1.21404, path: circle })
  actor.root.position.copy(gait.origin)
  actor.root.rotation.y = gait.heading
}
```

| Setting | Walk | Run |
|---|---:|---:|
| `run` | 0 | 1 |
| Cycle length `stride` | 1.21404 | 1.886 |
| Recommended cycle duration (seconds) | 1.2 | 0.736 |
| Stance phase fraction `gait.stance` | 0.61 | 0.36 |

Intermediate values for `run` are supported. For a fixed stride length, compute phase increment as distance increment divided by `stride * weight`. Changing stride length or motion weight mid-stance shifts the geometric anchor. For starts and stops, use the built-in distance curve of `travel`. For standing idle, `gait.sample({weight: 0, idle: seconds})` plants both feet and subtly shifts chest and hips.

A `path(s, out)` callback writes the point on the centerline into the provided vector and returns the yaw angle around +Y in radians. With `sample`, it must also be defined ahead of and behind the current position; lookahead along the curve drives gaze and banking. `turn` overrides curvature in radians per unit length. With `travel`, all samples stay inside the planned span. Without a path, `origin` returns `(0, 0, distance)`.

Built-in contact correction targets horizontal surfaces. Path elevation changes shift the foot vertically without resolving terrain normals or exact step edges. On stairs, slopes, or moving props, an additional [LimbPlant](./ik.md) can handle final alignment.

## Joints, events, and additional animations

Construct `Gait` once in the unloaded rest pose with soles at local Y = 0. The constructor requires a common parent node above `Hips`. On each side, `LeftUpLeg → LeftLeg → LeftFoot` and the mirrored right chain must be direct parent-child links. `ToeBase`, arms (`Arm → ForeArm → Hand`), fingers, neck, and head are optional. Prefixes such as `mixamorig:` are stripped automatically. Custom bone names can be mapped with `new Gait(root, {names: {LeftLeg: 'Knee.L'}})`.

Joint orientations may use arbitrary local axes. Joint scales must be positive and uniform. After changing the hierarchy or internal scaling, rebind the model in its rest pose. The root may be placed anywhere in the scene. Keep path distances in the same units as the local character. For smaller characters, `gait.scale` provides a reference for shorter stride lengths. `splay` sets outward foot rotation in radians.

- `gait.legs[0]` is left and `gait.legs[1]` is right. Left contact starts at phase 0 and right contact at 0.5. `gait.hit` alternates between the two indices. For footstep sounds, detect index changes during forward time with `weight > 0`, and reset the previous index after any time jump.
- `leg.contact` is 1 during stance contact and 0 otherwise. `leg.ground` is the flat-foot anchor, and `leg.ankle` is the ankle target including roll-off. Both points and `leg.orientation` lie in character space. For world-space measurements, use e.g. `actor.root.localToWorld(leg.ground.clone())`. Result objects are reused across calls.
- Layer grips or waves onto the pose after evaluating gait. Pass `fingers: false` to keep finger joints free for other animations. Before handing off to physics, snapshot the current pose prior to calling `restore()`. `restore()` returns all controlled joints to their rest pose.
- For swapping characters or applying a full clip, use [PoseRetargeter](./retarget.md). When removing the character, calling `actor.dispose()` and `model.dispose()` remains the caller's responsibility.

## Runtime and measurements

At bind time, the module inspects sole vertices on the `SkinnedMesh` instances. Each foot keeps two small tables of 157 Float32 values each for height and forward offset. A skinless skeleton falls back to an approximated shoe profile. Per frame, evaluation requires only local joint transforms and two analytical leg solves. On unchanged `sample` calls without a path, the solver reuses the previous pose and repairs any joints modified in the meantime. For a completely frozen character, the call can be skipped.

For crowds, pre-baked cycles shared per rig are often enough. Evaluate poses without a path. For walking, store phases 0, 0.11, 0.5, and 0.61 in addition to regular intervals, and account for the actual spacing when interpolating. A character copy on a tight curve needs its own stance-foot corrections.

The CPU test `node --test spec/gait.test.mjs` verifies both real skins and joint matrices. The benchmark ran two cycles along an arc of radius 2.06 m followed by a straight line, using 144 intervals per cycle and an initial phase offset of 0.228. Baseline values come from the earlier version of `examples/actors/stride.js`, SHA-256 `8717fd450d1a1602447740ef6c49fe2fa980d07f2037239dfe66bf4c469785f9` with LF line endings. Each version uses its own contact windows.

| Rig and motion | Peak contact slide before / now (mm) | Peak ground penetration before / now (mm) | Peak vertical hip acceleration before / now (m/s²) |
|---|---:|---:|---:|
| Adult, Walk | 0.0533 / 0.0125 | 0.475 / 0 | 2.08 / 1.96 |
| Adult, Run | 0.0675 / 0.0015 | 0.350 / 0 | 270.29 / 10.58 |
| Person, Walk | 0.1479 / 0.0021 | 0.799 / 0 | 58.63 / 2.30 |
| Person, Run | 0.2044 / 0.0027 | 0.715 / 0 | 271.24 / 11.10 |

For each consecutive frame pair within the same stance phase, the test tracks the shoe vertex with the lowest average height and measures its horizontal displacement. During roll-off, the closest contact point is allowed to change. At the measured stance points, soles stayed 0.445 to 0.810 mm above the ground. Acceleration is computed from second differences. These numbers apply specifically to the tested path and sampling intervals; they do not imply real-time frame rate, cumulative slip distance, or visual quality.

Domain reference came from [AAPM&R gait phases and weight transfer](https://now.aapmr.org/biomechanics-normal-gait/). For separating locomotion from ground contact, [Daniel Holden's Motion Matching](https://github.com/orangeduck/Motion-Matching/blob/main/controller.cpp) and [Godot Motion Matching](https://github.com/ItsAshn/godot-motion-matching) were reviewed. The implementation computes poses and contact curves directly; it is an independent solution containing no third-party clip data, copied source code, or search database.
