# Vehicle camera

VehicleCamera follows a rendered vehicle with a terrain-aware chase boom, a driver mount or a view over the nose.

## A warehouse inspection cart

This rig also works with a custom actor that supplies position and heading. The cart turns left in a wide aisle. The ground callback fills reusable storage.

```js
import { PerspectiveCamera } from 'three'
import { VehicleCamera } from 'saltkit-webgl/vehicle-camera'

export const camera = new PerspectiveCamera(55, 16 / 9, .1, 150)
const rig = new VehicleCamera(camera, {
  ground(x, z, out) { out.height = .03 * z },
  cg: .4, follow: 3, eye: 1.8, aim: 3, reducedMotion: true
})
const cart = { x: 0, y: .4, z: 0, yaw: 0, speed: 2 }
rig.update(cart, 0)
export function turn(seconds) {
  cart.yaw = Math.PI / 2
  return rig.update(cart, seconds)
}
```

Call `update(pose, dt, frame)` once per rendered frame after updating the model. Use seconds, metres and radians, with +Y up, +Z forward and +X left. An interpolated `Vehicle.sample(out)` provides the required position and yaw plus optional speed, roll, cornering, yaw rate and time. Set the camera aspect on resize. Keep the camera unparented or under an identity transform.

## Chase and curves

The default chase mode damps heading across angle wrap and height over slopes. `follow`, `eye` and `aim` control the distance behind, height above ground and forward look in metres. Use the actual centre height `cg`. Each chase update samples the ground twice, behind and ahead. Without a sampler the rig assumes a flat plane at the centre height minus `cg`. This is a geometric camera constraint, separate from vehicle contacts. Compare the pivot and collision concerns in [Cinemachine Third Person Follow](https://docs.unity3d.com/Packages/com.unity.cinemachine@3.1/manual/CinemachineThirdPersonFollow.html).

Supply a `route` with a RoadLoop-style projection and a positive `wall` distance greater than 0.53 m to restrict the boom to the road corridor. Pass `frame.offset` if the current lateral distance is already available. That saves a projection. The rear candidate only needs another projection near a side wall. This approximation cannot detect arbitrary foreground geometry. Optional `halfWidth` adds shoulder vibration. `frame.impact` adds a contact pulse in m/s. Set `shake` between zero and one or `reducedMotion` to suppress vibration and lateral lean.

## Mounts and cuts

The `model` option borrows a Three.js `root` for nose view and a `cockpit` node for driver view. Point the cockpit's local -Z along the driver's gaze. Nose defaults are 0.66 m above the road and 2.13 m ahead of the centre. Set `noseHeight` and `noseReach` for your model. The optional `model.setCockpit(inside)` receives cuts. Use `rig.mode` to choose a view or `cycle()` to skip unavailable mounts. Set `rig.nextCut = true` or pass `frame.cut` after a teleport. An optional `frame.time` overrides pose time. A true return from `update` signals that temporal effects should drop history.

`fov` and `cockpitFov` use vertical degrees. The [Three.js perspective lens](https://threejs.org/docs/pages/PerspectiveCamera.html) is refreshed for field changes above 0.04 degrees, changed near plane or changed aspect. After an authored establishing shot use `finish(fov, near)` to commit that custom pose and lens. Make the next update a cut. The rig reuses its vectors and samples. It installs no listeners and owns neither models nor render targets.

Run `node --test spec/vehicle-camera.test.mjs` to check 30, 60 and 144 Hz convergence, lateral wall limits, parented mounts, cuts and projection updates.
