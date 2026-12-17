# Four-wheel vehicle physics

`Vehicle` simulates a car with four independently sprung wheel contacts, a chassis body, a six-speed automatic transmission, reverse gear, ABS, and traction control. The same simulation runs in both the browser and Node, requiring neither a renderer nor an external physics library.

## From launch to the first corner

This car drives down a nine-meter-wide road flanked by grass, with a six-meter wet patch down the center of the road. Your visible road mesh must represent that geometry and wet patch separately.

```js
import { Vehicle } from 'saltkit-webgl/vehicle'
import { RoadSurface } from 'saltkit-webgl/road-surface'

export const ground = new RoadSurface({
  material: 'grass', height: 8,
  zones: [
    { rect: [-4.5, -30, 4.5, 400], material: 'asphalt' },
    { rect: [-2, 24, 2, 30], material: 'asphalt', water: .008 }
  ]
})
export const car = new Vehicle({ ground, drive: 'awd' })
car.reset({ z: -12 })
const pose = car.sample()

export function frame(seconds, input, body, tyres) {
  car.advance(seconds, input)
  car.sample(pose)
  body.position.set(pose.x, pose.y, pose.z)
  body.rotation.set(pose.pitch, pose.yaw, pose.roll, 'YXZ')
  for (let i = 0; i < 4; i++) {
    const w = pose.wheels[i]
    tyres[i].position.set(w.x, w.y, w.z)
    tyres[i].rotation.set(w.spin, pose.yaw + w.steer, 0, 'YXZ')
  }
  return pose
}
```

The chassis origin sits at the center of gravity. The four tires are independent siblings of the chassis under an untransformed world node, with their local axles parallel to the X-axis, ordered front-left, front-right, rear-left, rear-right. For a model whose origin rests on the road surface, offset the body mesh locally by `-car.cg` along Y inside the center-of-gravity node.

+Y points up, +Z forward, and +X left. Positive steering increases `yaw`. Positive `pitch` dips the nose; positive `roll` raises the left side. Angles are in radians, distances in meters, and times in seconds. Multiply `pose.speed` by 3.6 for km/h. Horizontal world speed magnitude is `Math.hypot(pose.vx, pose.vz)`.

## Controls and timing

- Call `advance` once per frame with elapsed seconds; the same input applies to all substeps run during that call. `throttle`, `brake`, and `handbrake` range from 0 to 1; `steer` ranges from -1 to +1. Omitted pedals and steering return to neutral.
- The handbrake acts on the rear wheels and reduces their lateral grip. To reverse, brake below 0.6 m/s longitudinal speed, hold `reverse: true`, and apply throttle; `gear` switches to -1.
- `reset({ x, z, yaw, speed })` aligns the car from four ground samples and resets the clock. `speed` is signed. Pass `y` to set absolute center-of-gravity height (for example, to launch a jump); without `y`, the center of gravity rests at `cg` above flat ground.
- `advance` returns the interpolation alpha, which `sample(pose)` reads automatically. Rendering blends between the last two simulation states with up to one step of latency; `sample(pose, 1)` reads the latest computed state directly. `state` is the mutable simulation state-use a separate pose object with its own wheel entries for rendering.
- `afterStep(car, h, time)` runs after each active simulation step. Inside it, `state.wheels` still holds the contact positions used for force calculation; once it returns, the engine updates XZ wheel centers to the final chassis position. `sample` reconstructs them from the interpolated chassis pose even through turns, while height and surface data come from the suspension solve, avoiding a second ground query.
- Defaults are 120 Hz and up to 12 substeps per call (typically four substeps at 30 fps). The simulation imposes no upper frame-rate cap. After long stalls, `clock.dropped` reports accumulated discarded time; reset your external frame timer when returning to a tab. Exact replays require the same fixed step rate and identical inputs per substep.

## Ground contact, grip, and wheel load

`ground` accepts a `RoadSurface`, an object with `sample(x, z, out)`, or a function with the same signature. Overwrite every field of the reused `out` object directly. `roadContact` fills in material properties; supply height and slopes from the same geometry as the visible terrain. `dx` and `dz` are height derivatives per meter, not angles.

```js
import { Vehicle } from 'saltkit-webgl/vehicle'
import { roadContact } from 'saltkit-webgl/road-surface'

export const hill = {
  wetness: 0,
  revision: 0,
  sample(x, z, out) {
    roadContact(Math.abs(x) < 4 ? 'gravel' : 'grass', this.wetness, out)
    out.height = .3 * Math.sin(.2 * z)
    out.dx = 0
    out.dz = .06 * Math.cos(.2 * z)
    return out
  }
}
export const car = new Vehicle({ ground: hill, travel: .17 })
```

Longitudinal and lateral forces share a friction ellipse in the local road plane, so hard braking reduces available cornering grip. `wetness` from 0 to 1 shifts material properties. `water` is standing water depth in meters and increasingly affects the car as speed rises. At high speed, the simulation smooths procedural surface roughness while preserving bumps and ruts supplied by `height`.

| Wheel observation | Intended use |
|---|---|
| `grounded`, `load` in newtons | Avoid emitting skid marks or tracks when wheels are unloaded |
| `compression` in meters | Suspension compression around static ride height, clamped to +/-`travel` |
| `steer`, `spin` in radians, `omega` in rad/s | Per-front-wheel steering angle, cumulative wheel rotation, and angular velocity |
| `slip`, `angle`, `skid` | Longitudinal slip, slip angle, and combined skid intensity from 0 to 1 |
| `longForce`, `sideForce` in newtons | Tire forces along local longitudinal and lateral axes |
| `abs`, `traction` | Instantaneous intervention of each driver aid |

## Tuning

| Options | Default | Effect |
|---|---|---|
| `mass`, `front`, `cg` | 1560 kg, 0.50, 0.57 m | Total mass, static front weight distribution, and center-of-gravity height |
| `wheelbase`, `track`, `radius` | 2.688 m, 1.558 m, 0.367 m | Wheelbase, full track width, and tire radius |
| `frequency`, `damping`, `travel` | 1.66 Hz, 0.62, 0.135 m | Spring natural frequency, damping ratio, and one-way suspension travel |
| `drive`, `torque`, `gearing`, `redline` | `awd`, 282 Nm, 1, 6700 RPM | Drivetrain (`awd`, `fwd`, or `rwd`), peak torque, gear-ratio multiplier, and rev limit |
| `steering`, `steerFalloff` | 0.59 rad, 0.012 | Max steering angle and its reduction with squared longitudinal speed |
| `brakeForce`, `grip`, `abs`, `traction` | 1.32, 1, on, on | Brake torque normalized by vehicle weight and radius, grip multiplier, and driver aids |
| `drag`, `downforce` | 0.426 and 0 | Aerodynamic drag and downforce in N per (m/s)^2 |
| `hz`, `maxSteps` | 120, 12 | 90 to 480 Hz step rate, 1 to 128 substeps per frame |

Start by matching wheelbase, track width, and center of gravity to the visible model. Then test an emergency stop, a corner, and a bump in sequence from the same initial speed, changing one parameter per trial. Valid numeric bounds are defined in `engine/vehicle.js`; extreme values do not combine freely into believable vehicles.

## Collisions and cost

```js
import { Vehicle } from 'saltkit-webgl/vehicle'
import { VehicleContacts } from 'saltkit-webgl/vehicle-contacts'

export function barrier(onImpact) {
  const walls = new VehicleContacts({
    onHit(hit) { onImpact(hit.time, hit.impulse, hit.severity) }
  })
  walls.add({ x: 0, z: 15, width: 9, length: .12 })
  return new Vehicle({ afterStep: walls.afterStep }).reset({ speed: 13 })
}
```

When `afterStep` handles multiple tasks, call `walls.resolve(car, h, time)` first, followed by telemetry or control logic. The event object passed to `onHit` is reused, so copy any values you need immediately. For external impacts, `car.impulse(ix, iy, iz, x, y, z)` takes an impulse in newton-seconds and a world-space application point (defaulting to the center of gravity).

Each active substep samples the ground four times. Without `afterStep`, the engine avoids intermediate state copies while driving. Drive rendering, camera, and `VehicleSound.update` from the same pose. Skip expensive secondary work while `car.sleeping` is true; the clock and input checks still run during sleep. New inputs, impulses, or changes to `ground.wetness` or `ground.revision` wake the car; call `car.wake()` for any other ground changes.

The model assumes a single ground height per XZ coordinate, clamps pitch and roll angles, and does not simulate rollovers. For multi-level bridges, your sampler must select the appropriate deck. Static lateral obstacles belong in `VehicleContacts`. This game model is unsuitable for predicting real-world stopping distances.

## Verification and further reading

`node --test --test-concurrency=1 spec/vehicle.test.mjs spec/vehicle-contacts.test.mjs spec/road-surface.test.mjs` verifies identical input sequences across 30 to 144 fps, suspension bump stops, paved and loose surfaces, slopes, standing water, sleeping, and collisions. A complete driving line with braking markers is in `examples/formula-race.js`.

In the source workspace, `examples/rally-assist.js` demonstrates a driving assist for open courses progressing along +Z. `assist(car.state, world, input)` writes steering and pedal values into a caller-owned, reused object based on upcoming curves and tire wetness. With default tuning it targets 14 to 18.4 m/s and brakes up to twelve meters past the finish. It assumes the stock wheelbase and steering geometry and does not automatically steer around obstacles on the racing line.

The [Project Chrono terrain models](https://api.projectchrono.org/vehicle_terrain.html) explain querying height, normals, and friction. [PhysX Vehicles](https://nvidia-omniverse.github.io/PhysX/physx/5.5.0/docs/Vehicles.html) describes sprung wheel loads and coupled rigid-body motion. [Jolt's wheel controller](https://github.com/jrouwe/JoltPhysics/blob/master/Jolt/Physics/Vehicle/WheeledVehicleController.cpp) illustrates separating wheel rotation, slip, and friction. These projects serve as technical references; Salt runs its calculations locally in JavaScript.
