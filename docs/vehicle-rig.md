# Vehicle rig

Three opt-in wheel animation paths let distant traffic, single-mesh vehicles and visible suspension share a physics pose without rebuilding geometry.

Use metres, radians and seconds. Use +Z forward, +X left, +Y up, with front left, front right, rear left and rear right in that order. Bind a `Vehicle.sample()` pose after advancing physics. The render helpers borrow all geometry, materials and scene objects.

## One moving mesh

A survey rover can carry mud and water across a camera cut. Keep the state alive even when skipping the expensive transforms.

```js
import {WheelSkin, wheelFinish} from 'saltkit-webgl/vehicle-rig'
const rig = new WheelSkin(rover)
const finish = {}
function animate(dt, pose, wetness, rain) {
  if (vehicleMesh.visible) vehicleMesh.updateWorldMatrix(true, false)
  rig.update(pose, vehicleMesh.visible ? vehicleMesh.matrixWorld : null, wetness, rain)
  wheelFinish(finish, pose, rover.radius, dt)
}
```

`new WheelSkin({track,wheelbase,radius,front=.5,minDepth,freeDepth,load=5800,camber=.014})` accepts a `Vehicle`. Use full track width, front load fraction, minimum compressed depth (default .79 radii), airborne depth (1.063 radii), load at full pressure in newtons and base camber angle. Set the unscaled mesh transform before `update(pose, world, wet=0, rain=0, time=pose.time)`. Four carrier transforms in `matrices` align the wheels with the ground in local mesh space. A null world matrix leaves the transforms and `spin` alone. The soil and moisture histories still advance. Rewinding time clears their history.

Bind `matrices`, `spin` and `road` directly as uniform arrays. Include `wheelRigGLSL` in the vertex header. For a rotating part, call `saltWheelDeform(q,n,tint,rough,spin[i],road[i].z,radius,side,rubber)` on wheel-relative position, normal, linear colour and roughness before multiplying by the carrier matrix. Use side +1 on the left and -1 on the right, and a boolean for rubber. Brake carriers skip this call. Spin vectors store cosine, sine, depth and apparent motion. Road vectors store soil, retained moisture and load fraction in XYZ. `dirt` (0 to 1) and `grounded` (wheel count) describe the whole vehicle.

`wheelFinish(out, pose, radius, dt)` separately smooths brake glow `heat` and water `wet`, estimates apparent motion `motion` and sets `warning` on ABS or traction intervention. Keep one result object per vehicle. Reset it on replay seeks. These are cosmetic cues. Neither helper changes stopping distance or grip.

## Exposed suspension

`new WheelLinks({tyres,brakes,rods,wheels,radius,camber,rate})` uses one [InstancedMesh](https://threejs.org/docs/pages/InstancedMesh.html) for four tyres, one for four brake carriers and, if needed, one for all rods. Supply exact visible counts and conservative bounds covering full travel. Adjust the front and rear camber pair (default [.026,.014]) and the rate per metre of compression (.072). Each wheel description has a dedicated scratch `pivot` (Object3D), `scale` and resting `origin` (Vector3). Optional `anchors` contain `{a,b,r}`, the fixed chassis point, pivot-local carrier point and link radius. Author unit rods along Y from 0 to 1.

```js
import {WheelLinks} from 'saltkit-webgl/vehicle-rig'
import {Quaternion} from 'three'
const links = new WheelLinks({tyres, brakes, rods, wheels, radius:.29})
const inverse = new Quaternion()
function articulate(pose) {
  links.sync(pose, inverse.copy(chassis.quaternion).invert(), chassis.position)
}
```

This example uses an unscaled chassis under an identity parent. Supply inverse world rotation and world position. Missing wheel centres fall back to rest offsets plus compression. Missing spin falls back to travelled distance divided by radius. At rest unchanged matrices skip all uploads. A rolling-only change touches the tyre buffer. Steering or travel updates the brake and link buffers too. Standalone `linkMatrix(matrix,a,b,radius)` also fits a unit strut between two points, collapsing it when they coincide. Dispose the borrowed meshes with their owner.

## Fleet path

`packWheelSignal(id,brake,speed,radius,spokes,dt)` packs a 17-bit nonnegative ID, a 6-bit spoke attenuation estimate and brake fraction into one high-precision float. Use signed speed in m/s and positive radius and spoke count. Large IDs leave less fractional precision for brakes. Keep IDs small for smooth dimming. Include `trafficRigGLSL` and unpack with `saltWheelSignal(channel)` in the vertex shader. XYZ contain ID, attenuation and brake intensity.

`saltRide(pointLocal,n,centre,wheel,rolling,ride)` rotates position and normal in place about the part centre. It returns the signed indicator. Provide boolean wheel and rolling flags and a vec4 of pitch, roll, spin and `steer + 2 * indicator`. Keep absolute steer below one radian and indicator at -1, 0 or 1. Only positive-Z wheels steer. This path models body lean and wheel spin without individual suspension travel.

Run `node --test spec/vehicle-rig.test.mjs spec/drive-car.test.mjs spec/formula-car.test.mjs spec/quay-cars.test.mjs`. Check parked instance versions, vertical links, airborne wheels, signed speed and a move from wet soil to dry pavement.
