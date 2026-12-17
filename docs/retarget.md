# One animation for multiple bodies

`PoseRetargeter` transfers motion from one character onto a second skeleton. The target character keeps its own bone lengths, rest-pose joint axes, and placement in the scene. Feet, hands, and a seat point can rest on specified targets simultaneously, even while a bench or table is moving.

The module can be imported standalone from `saltkit-webgl/retarget`. It uses [models and the two-bone solver](./models.md). For planting a single hand or foot on an already animated model, [LimbPlant](./ik.md) is also available.

## Rest pose and mapping

This example uses the project files `examples/actors/adult.glb` and `examples/actors/person.glb`. Place them next to the HTML page as `adult.glb` and `person.glb` for testing. Animation clips come from the first file; the second provides the visible character. Scene scale is 1 meter per unit, with +Y up and +Z forward.

Construct the retargeter while both characters are in their rest poses. The constructor snapshots their current local transforms and accepts a Three.js `Skeleton`, a `SkinnedMesh`, or any scene node containing named `Bone` objects. Joint array ordering does not matter.

```js
import { Group, Matrix4, Quaternion, Vector3 } from 'three'
import { loadModel } from 'saltkit-webgl/models'
import { PoseRetargeter } from 'saltkit-webgl/retarget'

const [motion, body] = await Promise.all([
  loadModel('./adult.glb'),
  loadModel('./person.glb')
])
const source = motion.instantiate()
const actor = body.instantiate()
const scene = new Group()
scene.add(actor.root)

const transfer = new PoseRetargeter(source.root, actor.root, {
  names: { Chest: 'Spine2' },
  scaleFrom: 'LeftFoot',
  maxShift: .12,
  directions: {
    LeftArm: 'LeftForeArm', LeftForeArm: 'LeftHand',
    RightArm: 'RightForeArm', RightForeArm: 'RightHand',
    LeftUpLeg: 'LeftLeg', LeftLeg: 'LeftFoot',
    RightUpLeg: 'RightLeg', RightLeg: 'RightFoot'
  }
})

source.sample('Walk', 0, { loop: true })
transfer.update(0, { cut: true })

function disposeActors() {
  transfer.dispose()
  actor.dispose()
  source.dispose()
  body.dispose()
  motion.dispose()
}
```

Attach `scene` to your visible scene. For additional characters, create a separate `PoseRetargeter` instance sharing the same source. Evaluate `source.sample` or `source.update` once per simulation step; each target character maintains its own contacts and calls its own `update`. Distinct gait phases each require their own source pose.

| Option | Meaning |
|---|---|
| `hip` | Name of the root motion joint on the target. Defaults to `Hips`, or falls back to a single top-level named bone. |
| `names` | Maps target bone names to source bone names. Omitted entries match by identical name; `null` excludes a target bone. Missing implicit matches are skipped, while explicit mismatches or duplicate names throw an error. |
| `alignment` | Quaternion aligning the axes of both skeletons in their respective hip parent spaces, independent of scene-object rotation. |
| `directions` | Aligns a segment's rest axis with the corresponding source segment direction. Each value names a direct child bone, and the parent-child link must be direct on both skeletons. Useful when rest arm poses differ. |
| `scale` or `scaleFrom` | Either a non-negative scale factor for hip translation (default 1), or a mapped target joint name. In the latter case, the factor is the ratio of straight-line hip-to-joint distance on the target versus the source in rest pose. |
| `hipInfluence` | A `Vector3` of per-axis weights from 0 to 1 in target space (default three 1s). For a separately moved character, `new Vector3(0, 1, 0)` transfers only vertical bob. |
| `maxShift` | Maximum automatic pelvis correction in world units (default 0). An explicit seat contact takes precedence. |
| `iterations`, `tolerance` | At most 1 to 64 refinement steps for remaining conflicts (default 16). Step-size convergence threshold defaults to 0.000001 world units. |

Hip translation is computed relative to the rest position, while all other mapped joints transfer rotation. Any skipped helper bone along the chain to a mapped child still contributes its rotation; unmapped target joints keep their local rotations. When parent hierarchies match, the shared animated parent frame cancels out, reducing per-joint work to two precomputed factors and the local source rotation. `transfer.mapped` lists the mapped target names and `transfer.scale` exposes the active hip-translation factor.

Mapping direction and hip-axis weighting follow [Three.js SkeletonUtils, r187](https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/jsm/utils/SkeletonUtils.js#L16-L151). Licensing and origin are recorded in [NOTICE.txt](../NOTICE.txt) and [Provenance](./provenance.md). [Babylon.js](https://doc.babylonjs.com/features/featuresDeepDive/animation/animationRetargeting), [UPF-GTI](https://github.com/upf-gti/retargeting-threejs/blob/main/docs/Algorithm.md), and [three-vrm](https://github.com/pixiv/three-vrm/blob/dev/packages/three-vrm-core/src/humanoid/VRMHumanoidRig.ts) served as additional references for rest poses and joint axes. Contact solving and geometric pelvis compensation were developed for Salt.

## Stance phases

The following snippet extends the first example. Stance phases correspond to the 1.2-second `Walk` clip sampled at 60 Hz. The local offset from each ankle joint to the shoe sole was measured on the target model; the exact walk speed and frame numbers are specific to this clip.

```js
const sole = new Vector3(0, -.0887, .04)
const groundUp = new Vector3(0, 1, 0)
const feet = ['LeftFoot', 'RightFoot'].map(name => {
  const joint = actor.root.getObjectByName(name)
  if (!joint) throw new Error('Missing foot joint')
  const pin = transfer.contact(name, {
    offset: sole, pole: new Vector3(0, 0, 1)
  })
  return { joint, pin }
})

function walkFrame(step = 0) {
  const time = step / 60
  const phase = step % 72
  source.sample('Walk', time, { loop: true })
  actor.root.position.z = time * 1.0117

  if (phase === 11) feet[0].pin.release()
  if (phase === 43) feet[1].pin.release()
  if (step === 0 || phase === 64 || phase === 25) {
    transfer.update()
    const foot = feet[phase === 25 ? 1 : 0]
    const point = foot.joint.localToWorld(sole.clone())
    point.y = 0
    foot.pin.lock({ point, normal: groundUp })
  }
  transfer.update(1 / 60)
}
```

Call `walkFrame` with incrementing step numbers starting at 0. The extra `transfer.update()` at foot strike resolves the current unpinned pose before locking. In a live application, animation events and ground raycasts can supply contact points directly; a single `release()` suffices on lift-off.

The general frame order is: source animation, character and prop movement, contact events, `transfer.update(dt)`, and finally look-at or facial layers. Retargeted joints do not need a second mixer driving the same channels. Use `LimbPlant` and `PoseRetargeter.contact` on disjoint joint chains.

## Sitting and bracing

The third snippet reuses the same character and previously registered foot contacts. The bench starts at the identity transform with its seat surface at 0.43, and the tabletop lies at 0.79. Each hand marker is the lowest mesh vertex rigidly weighted to the wrist in the desired hand orientation, with local coordinates rounded to six decimal places.

```js
transfer.reset()
actor.root.position.set(0, 0, 0)
const bench = new Group()
const table = new Group()
scene.add(bench, table)

transfer.contact('Hips', { offset: new Vector3(0, -.1435, 0) }).lock({
  point: new Vector3(0, .43, 0),
  rotation: new Quaternion(),
  anchor: bench
})

for (const sign of [1, -1]) {
  const side = sign === 1 ? 'Left' : 'Right'
  transfer.contact(side + 'Foot').lock({
    point: new Vector3(.145 * sign, 0, .37),
    rotation: new Quaternion()
  })
  const offset = sign === 1
    ? new Vector3(-.054485, -.110124, .067154)
    : new Vector3(.054428, -.112401, .065849)
  const basis = new Matrix4().makeBasis(
    new Vector3(0, sign, 0),
    new Vector3(0, 0, -1),
    new Vector3(-sign, 0, 0)
  )
  transfer.contact(side + 'Hand', {
    offset, pole: new Vector3(.75 * sign, -1, -.15)
  }).lock({
    point: new Vector3(.26 * sign, .79, .32),
    rotation: new Quaternion().setFromRotationMatrix(basis),
    anchor: table
  })
}

function seatedFrame(step = 0) {
  const t = step / 60
  source.sample('Idle', t, { loop: true })
  bench.position.x = .015 * Math.sin(.7 * t)
  table.position.z = .026 * Math.sin(t)
  table.rotation.y = .055 * Math.cos(t)
  transfer.update(1 / 60)
}
```

Call `seatedFrame` starting from step 0. Subtle upper-body motion from `Idle` is preserved. All input positions for `lock` are in world space, so these examples assume an untranslated, unrotated scene origin during setup. For an already transformed prop, convert its local markers with `localToWorld` first and supply the world rotation to keep hand orientation aligned.

## Contacts, reach, and cached poses

Register each contact once via `transfer.contact(name, options)`; calling it again without options returns the same contact handle. A hand or foot contact requires three consecutive mapped joints beneath the hip. End-joint names identify the chains, which must not overlap.

- `offset` is the contact marker relative to the end joint (zero means the joint itself). It follows character rotation and scale.
- `pole` specifies the bend direction in the upper arm or thigh's local parent space. When omitted, the animated bend serves as a hint. If the direction becomes collinear with the target vector, the solver carries forward the previous bend plane and recovers at up to two revolutions per second for positive time steps.
- `up` is the local alignment axis for surface contact (default +Y). `fade` sets smooth blend-in and blend-out duration in seconds; zero takes effect immediately on the next update.
- `lock({ point, rotation, normal, anchor })` copies inputs on engagement. Without `point`, the marker's current world position is held. Without `rotation`, a hand or foot joint holds its current world rotation, and `normal` then aligns the `up` axis. A seat contact with neither `rotation` nor `normal` lets the hips keep rotating with the animation.
- With `anchor`, the contact stores its world targets relative to the given object; translation, rotation, and uniform scale of that object move the target. The anchor must remain independent of the solved hip subtree.
- `release()` starts blending out: `locked` becomes `false` immediately, `active` stays `true` until the fade completes, and `weight` reports the current blend weight. While inactive, `reachable` is `null`.
- `reachable` indicates geometric reachability at full weight. `error` measures the actual marker distance after blending in world units, and `angleError` measures orientation error in radians. During fade-in, a reachable target can still exhibit measurable distance.

For a limb with segment lengths a and b, reachable target distances lie between |a - b| and a + b. The solver subtracts the rotated marker offset from the desired contact point and finds pelvis positions that satisfy reach for each limb, forming spherical shells. For up to four independent limbs, the solver tests direct radial shifts alongside two-sphere intersection circles and three-sphere intersection points, preferring the shortest solution within the shift budget. For conflicts or larger contact sets, bounded refinement steps reduce weighted squared residual error. A fully locked seat contact dictates the pelvis position directly and may exceed `maxShift`.

`transfer.update(dt)` returns `true` when it writes a pose and `false` when inputs, target pose, parent transform, anchors, and transitions are all unchanged. Running another mixer that rewrites the same joints defeats this cache hit. Unchanged source rotations can still be reused even when anchors move. `update(dt, { cut: true })` forces a full recomputation without active blends or bend-plane history; after a scene cut, ensure contacts match the new situation.

`stats` is a reused object. `active`, `unreachable`, `maxError`, and `maxAngle` summarize the most recently solved contacts. `shift` holds the total world-space pelvis displacement including any seat contact-clone this vector if storing it. `candidates` counts evaluated shift candidates and `iterations` counts refinement steps; `applied` and `cacheHits` count pose writes and skipped updates since the last `reset()`. Calling `reset()` clears prop bindings and restores the target pose saved at construction while keeping contact definitions intact. `dispose()` also restores the rest pose; dispose characters and model assets separately.

### Limitations

Source and target skeletons must be distinct. Joints, anchors, and their ancestors require automatic matrix updates, normalized quaternions, and positive uniform scale (small floating-point rounding tolerances from imported assets are accepted). Changing bone lengths, joint scales, or chain hierarchy requires recreating the retargeter. Local translations on animated source joints below the hip are not transferred. Geometry, clips, and inverse bind matrices are left untouched.

The application supplies contact timings, orientations, and markers, and remains responsible for terrain raycasts, finger animation, joint angle limits, self-collisions, and surface deformation. Conflicting targets leave a residual distance with no guarantee of a global optimum. Always verify contact markers against the actual target mesh-error measured solely at the bone joint says little about where skin or shoe soles sit.

## Measurements

The records in `checks/retarget.json` include hashes of both GLBs, raw benchmark batch times, contact errors, and environment details. Tests use only the project models and synthetic skeletons. Results apply strictly to Salt and make no claims about the runtime performance or implementation of GTA VI.

### Walking, sitting, and bracing on the real mesh

Geometry checks on Node 24.19.0 used the full skeletons, clips, and skin weights of both GLBs (without image decoding). The target character was parented under an object rotated by 0.54 radians and scaled by 1.12.

- **Walking.** Two loops of `Walk` produced 144 steps, 5 foot-strike events, and 74 samples across the defined stance phases. Maximum sole-marker error dropped from 42.76 mm to under 0.001 mm, with a peak automatic pelvis shift of 4.00 mm.
- **Shoe sole.** Across both variants, 15,538 positions were evaluated for the same 420 near-ground mesh vertices weighted almost entirely to their respective foot. Maximum horizontal slip relative to foot strike dropped from 44.56 mm to under 0.001 mm. Lowest tested vertex height ranged from -3.386 to +12.276 mm unpinned, versus +0.055 to +0.160 mm pinned.
- **Sitting.** `Idle` ran for 240 frames while bench and table moved independently. All 5 contacts held across 1,200 total contact samples. Each frame measured the smallest distance from mesh vertices inside the calibrated bench region to the seat surface, ranging from 0.094 to 0.450 mm. That region covers local |x| below 0.22 and z from -0.18 to 0.145 at height 0.43.
- **Hands.** 719 left and 758 right rigidly weighted hand vertices were checked against tabletop height. The lowest vertices-indices 593 and 12,665 in the model-held their markers within less than 0.001 mm. This check covers the selected mesh vertices; full triangle collision and complete table geometry were not tested.

### Edge cases

On two additional skeletons with combined leg lengths of 0.65 m and 1.10 m and arm lengths of 0.495 m and 0.70 m prior to a shared 1.15 scale factor, both figures held the same 5 contacts over 360 frames each beneath a parent rotated by 0.66 radians. Peak position error stayed below 0.001 mm and peak orientation error below 0.000001 radians.

Across 1,000 deterministically generated poses with four simultaneously reachable targets near maximum extension or flexion, peak position error remained under 0.001 mm. Another test placed a hand 60 cm out of reach; after at most 9 cm of pelvis shift, the expected 51 cm residual remained and `reachable` was `false`.

Tracking a moving bar with two nearly extended arms over 600 frames showed up to 10.83 mm grip drift using 16 purely radial refinement steps, compared to under 0.001 mm with geometric pelvis compensation. Passing through a grip position collinear with the pole direction reduced peak upper-arm rotation per frame at 60 Hz from 88.32 degrees (independent single frames) to 8.36 degrees with bend-plane continuity.

### Browser CPU timings

Headless Chrome 158 on Windows, Three.js r187, with WebGL and GPU disabled. Timings via `performance.now()` covered batches of updates, rotating variant order between batches. Tables show microseconds per update, and percentiles summarize batch means (individual slow frames can average out). Loading, skinning, and rendering are outside the timed windows.

The first benchmark transferred a walk cycle from 80 joints to 19 joints, with 10 warmup batches and 45 measured batches of 72 steps per variant. The eight target characters had distinct positions, rotations, and parent scales from 0.82 to 1.24, all walking in phase. The last two rows report total time for the entire group of eight characters.

| Walk clip in browser | Mean (us) | Median | p95 |
|---|---:|---:|---:|
| Source clip only | 9.91 | 9.72 | 11.11 |
| One target character | 19.69 | 19.44 | 23.61 |
| One target character with foot contacts | 22.99 | 22.22 | 26.39 |
| Eight target characters with foot contacts, one shared mixer | 117.96 | 118.06 | 131.94 |
| Eight target characters with foot contacts, eight mixers | 198.86 | 198.61 | 222.22 |

Sharing one source clip reduced mean group CPU time by 40.7% here. A separate 144-frame verification compared 21,888 joint transforms and 592 sole markers: all local rotations, positions, and world matrices matched identically, and sole markers stayed within 0.001 mm of their targets.

The second benchmark used 21-joint skeletons with 16 warmup batches and 88 measured batches of 128 updates each. The first three rows evaluated the same source animation including its world matrices. The Three.js variant calls [SkeletonUtils.retarget](https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/jsm/utils/SkeletonUtils.js#L16-L151) directly and updates target world matrices at the end. Across 120 comparison poses on matching reference skeletons, peak divergence was under 0.000001 m and 0.000001 radians.

| 21-joint benchmark | Mean (us) | Median | p95 |
|---|---:|---:|---:|
| Source animation only | 3.19 | 3.13 | 4.69 |
| Source animation and Three.js SkeletonUtils | 25.62 | 26.56 | 31.25 |
| Source animation and PoseRetargeter | 9.49 | 9.38 | 12.50 |
| Seated test with smaller body, contacts free | 9.11 | 9.38 | 11.72 |
| Same seated test, five contacts active | 28.75 | 29.69 | 34.38 |
| Two hands on a moving bar, still source pose | 13.49 | 14.06 | 17.19 |
| Unchanged seated pose, forced recomputation | 24.23 | 24.22 | 30.47 |
| Unchanged seated pose, cached solution | 1.75 | 1.56 | 2.34 |

Including warmup, joint rotations remained exact across 13,312 forced recalculations and 13,312 cached skips. The minified module bundle including its internal helpers measured 18,910 bytes, or 6,535 bytes gzipped, with Three.js and its add-ons externalized.

You can reproduce these checks in the development directory.

```sh
node --test spec/retarget.test.mjs
node tools/check-retarget.mjs
```
