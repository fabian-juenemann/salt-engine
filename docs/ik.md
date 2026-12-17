# Foot and hand contacts

`LimbPlant` adds a persistent contact to the [two-bone solver](./models.md).
Use one instance per wrist or ankle on close actors. For a single target
without persistence, call `solveTwoBone` directly.

## Update order

This example uses the sample actor from `examples/actors/person.glb`. The app
provides contact events, moves the actor and updates any moving props. Call
`tick` once per rendered frame in place of the actor's usual mixer step.

```js
import { Vector3 } from 'three'
import { LimbPlant } from '../engine/ik.js'

const joint = name => actor.root.getObjectByName(name)
const foot = new LimbPlant(joint('RightUpLeg'), joint('RightLeg'), joint('RightFoot'), {
  pole: new Vector3(0, 0, 1),
  fade: .12
})

function tick(dt, contact, liftOff) {
  foot.restore()
  actor.update(dt)
  // Apply root motion and move the platform before solving.
  if (contact) foot.lock({
    point: contact.worldPoint,
    normal: contact.worldNormal,
    offset: .089,
    anchor: contact.platform
  })
  if (liftOff) foot.release()
  foot.update(dt)
}
```

Pass `contact` only at touchdown. Use a world-space hit point and normal.
For an ordinary mesh, transform a local face normal with its normal matrix.
The offset is the ankle height above the sole in world units. Tune it for the
model and its scale. A static surface needs no anchor. On a moving platform,
pass its Object3D at touchdown. The stored point and rotation then follow it.

Restore **all** active contacts before animating. A mixer can leave unchanged
tracks untouched, so restoring first prevents the previous correction from
feeding into the next pose. Apply all contacts after animation and before
bounds, skeleton reads or rendering. Keep updating through release until
`active` is false. Call `dispose()` before removing the actor to restore
its current animation immediately.

## Moving grip

Use the same update order for a hand. When the palm already touches the
handle, `hand.lock({ anchor: handle })` captures the current wrist pose.
For a precise grasp, provide the world pose of a wrist marker on the prop.

```js
import { Quaternion } from 'three'

const hand = new LimbPlant(joint('RightArm'), joint('RightForeArm'), joint('RightHand'), {
  pole: new Vector3(-1, -.5, -.4)
})
hand.lock({
  anchor: handle,
  point: marker.getWorldPosition(new Vector3()),
  rotation: marker.getWorldQuaternion(new Quaternion())
})
```

## Assumptions and limits

- Use three consecutive joints with nonzero segments. Positive uniform scales
  are supported through both parent chains. Keep world matrix updates enabled
  and joint matrices automatic. Avoid shear, reflection and nonuniform scales.
  The anchor must be independent of the solved limb.
- `pole` is a direction in the upper joint parent's local frame. When absent,
  the solver uses the animated bend. Give a pole for straight limbs. Near a
  parallel pole the previous bend is projected onto the new plane and recovery
  is limited to two turns per second. An initial singularity falls back to
  the pose or a stable perpendicular.
- `up` defaults to tip-local +Y. When a normal is supplied, this axis rotates
  onto it after applying the supplied or captured world rotation. Input values
  are copied once. Moving anchors also scale the captured offset.
- `fade` is the duration in seconds for each smooth transition. Zero applies
  immediately on the next update. `weight` is the current blend. `reachable`
  reports geometric reach for the full solve, including during a fade. It is
  null when no solve is available. If false, the limb stops at its length
  limit. The application can move the pelvis, step or release the contact.
- The layer rotates joints only. Terrain queries, step timing, root motion,
  joint angle limits, finger articulation and collision handling belong to
  the application. For timeline jumps reset and recapture contacts at the
  destination to avoid carrying bend history across the cut.

Run `node --test spec/ik.test.mjs` for moving roots and props, changing scale,
a pole crossing, interrupted fades and a GLB animation compared against a
separate unmodified actor.
