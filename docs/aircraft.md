# Free Flight for a Civilian Touring Aircraft

`Aircraft` simulates a single-engine low-wing monoplane with an 11 m wingspan, 15 m² wing area, and fixed tricycle landing gear. The center of gravity is the model origin. The module requires neither a renderer nor a general physics world. It is designed for games and staged sequences. All parameters and maneuvers described here apply only to the game model.

## Getting Started

Units are meters, seconds, kilograms, and radians. `ground` and the visible surface must use the same elevation. Omit `y` for a ground start; on a level runway, this places the center of gravity 1.04 m above the surface. An explicit height always refers to the center of gravity.

```js
import { Aircraft } from 'saltkit-webgl/aircraft'
import { RoadSurface } from 'saltkit-webgl/road-surface'

const ground = new RoadSurface({
  material: 'grass', height: 8,
  zones: [{ rect: [-16, -550, 16, 550], material: 'asphalt', feather: .35 }]
})
export const plane = new Aircraft({ ground, assist: true })
plane.reset({ x: 0, z: -500, yaw: 0, flaps: .25 })
const pose = plane.sample()

export function frame(dt, controls, model) {
  plane.advance(dt, controls).sample(pose)
  model.position.set(pose.x, pose.y, pose.z)
  model.quaternion.set(pose.qx, pose.qy, pose.qz, pose.qw)
  return pose
}
```

`frame` runs once per rendered frame. Reuse a single control input object and the same pose for camera, visuals, audio, and instruments. `plane.state` is the current simulation state. Do not pass it as the target for `sample`. It is especially useful for gameplay logic, such as checking wheel contact with the runway.

## Axes, Controls, and Readouts

+Y points up, +Z points forward, and +X points left. The quaternion rotates the local aircraft frame into world space. Euler angles use YXZ order. Near vertical pitch, heading and roll become ambiguous as individual values. Use the quaternion for rendering.

| Input from −1 to +1 | Positive command | Corresponding readout |
|---|---|---|
| `pitch` | Raise nose | `-pose.pitch` increases |
| `roll` | Lower left wing | `pose.roll` becomes negative |
| `yaw` | Yaw nose left; on the ground, steer nosewheel left | `pose.yaw` increases |
| `trim` | Bias elevator for a higher nose attitude | `pose.trim` tracks the target |

`throttle`, `brake`, and `flaps` each range from 0 to 1. Throttle, flaps, and trim retain their last target value; all other inputs return to neutral when omitted. `assist` can be overridden for a single call to `advance`. The default assist trims the elevator, levels bank angle when roll input is neutral, and counters crosswinds on the ground. It drives the control surfaces without directly altering position or attitude. With `assist: false`, you control the surfaces directly while aerodynamic damping remains active.

- `airspeed` is the magnitude of velocity relative to the air. `groundSpeed` is horizontal speed relative to the ground. `speed` is the signed projection of world velocity onto the longitudinal axis.
- `altitude` and `y` denote the height of the center of gravity. `height` is the terrain elevation below. `agl` is the difference. `verticalSpeed` equals `vy`. `distance` counts horizontal meters traveled.
- `alpha` is the angle of attack and `beta` is the sideslip angle. `stall` ranges from 0 to 1 and works well for a soft stall warning. `stalled` indicates the post-stall regime when airflow is moving over the wing. `loadFactor` measures felt acceleration along the local vertical axis in g. `lift`, `drag`, and `thrust` are forces in newtons.
- Good audio inputs include `rpm`, `airspeed`, `stall`, wheel load, and surface roughness. `propeller` is the continuous rotation angle in radians. At high RPM, a soft rotor-disc representation avoids apparent backward rotation.

## Three Ready-to-Use Scenes

The takeoff run below uses a level runway, calm air, and the default mass. For manual control, replace the test input with keyboard or stick input. `startRoll` stops taking over as soon as you assume control.

```js
import { Aircraft } from 'saltkit-webgl/aircraft'

export const aircraft = new Aircraft({ ground: 8 })
aircraft.reset({ z: -500, flaps: .25 })
const input = { throttle: 1, pitch: 0 }

export function startRoll(dt) {
  const s = aircraft.state
  input.pitch = s.airspeed >= 27 && s.agl < 4 ? .65 : 0
  aircraft.advance(dt, input)
}
export function cruise() {
  aircraft.reset({ y: 440, speed: 48, throttle: .65 })
}
export function approach() {
  aircraft.reset({ y: 51, z: -1150, speed: 32, vy: -1.6, flaps: .7, throttle: .25 })
}
```

In the CPU test, the default low-wing aircraft lifts off in calm air after about 189 m with this takeoff command. Exact figures depend on mass, power, surface, and wind. For the approach test, cut throttle to zero below `agl < 3` and apply `brake: .8` after touchdown. On touchdown, the impact check uses the velocity perpendicular to the surface at each wheel; aircraft rotation contributes to this speed as well.

| Constructor option | Default | Allowed range |
|---|---|---|
| `mass` | 1,050 kg | 800 to 1,400 kg |
| `power` | 140,000 W | 90,000 to 190,000 W |
| `hardLanding` | 3.2 m/s | 1.5 to 8 m/s |
| `assist` | `true` | `true` or `false` |

In `reset`, `speed` sets the initial horizontal speed along the heading. Explicit `vx`, `vy`, and `vz` values take precedence. For an airborne start without `pitch`, the module estimates attitude from airspeed, wind, flaps, and flight path. For cinematic cuts, you can supply initial angles and body-frame angular rates with `pitchRate`, `yawRate`, and `rollRate`.

## Wind, Collision, and Audio

`wind` is the air velocity in world axes. `[0, 0, -3]` is a headwind for an aircraft facing +Z. Instead of a constant vector, you can provide a spatially and temporally varying wind function that writes directly into `out`. The call below uses impact callbacks for audio and gameplay damage.

```js
import { Aircraft } from 'saltkit-webgl/aircraft'

export function field(playImpact, damage) {
  return new Aircraft({
    ground: 8,
    wind(x, y, z, t, out) {
      out.x = .55 + .3 * Math.sin(.6*t + .005*z)
      out.y = .12 * Math.sin(.85*t + .004*x)
      out.z = -1.85
      return out
    },
    obstacles: [
      { id: 'hangar', x: 90, y: 13, z: -60, width: 40, height: 10, depth: 55 }
    ],
    onImpact(e) {
      playImpact(e.part, Math.min(1, e.speed / 5))
      if (e.type !== 'landing') damage(e.type, e.energy, e.id)
    }
  })
}
```

`onImpact` reports `landing`, `hard-landing`, or `collision` with `part`, `speed`, `energy`, `x`, `y`, `z`, `time`, and an optional `id` for obstacles. The event object is reused across calls: copy any values you need immediately and apply aircraft state changes only after `advance` returns. Energy in joules is an approximation for gameplay reactions. The module does not decide damage or restarts. Rapid contact bursts are coalesced in time.

`obstacles` are static axis-aligned boxes defined by center position and full dimensions. Collision checks sweep contact points on the fuselage, wings, tail, and propeller from one simulation step to the next. This hull is coarser than the visual mesh. Use the ground function for runways and traversable hills; sharp terrain ledges and vertical building walls belong in `obstacles`. Obstacle boxes are captured during initialization.

## Landing Gear and Model

`ground` accepts a constant Y height, a `RoadSurface`, or a function `(x, z, out)`. A function may return just a height or write `height`, `dx`, `dz`, `material`, `wetness`, and `water` into `out`, where `dx` and `dz` are height derivatives. Missing friction values are filled in from `roadContact`. Avoid temporary arrays and objects inside the query callback, as multiple points are sampled per step near the ground.

| Wheel in `pose.wheels` | Static local center (m) | Radius (m) |
|---|---|---|
| 0, nosewheel | `[0, -0.83, 1.81]` | 0.21 |
| 1, left | `[1.42, -0.785, -0.36]` | 0.255 |
| 2, right | `[-1.42, -0.785, -0.36]` | 0.255 |

World centers are `wheel.x`, `wheel.y`, and `wheel.z`. Alternatively, in model space you can add `compression` to the static local Y coordinate (range −0.105 to +0.125 m). `steer` rotates around +Y and `spin` around +X. `omega` is angular velocity, and `load` is wheel load in newtons. `grounded` is reported per wheel and for the aircraft as a whole; `contacts` counts loaded wheels. Material, wetness, water depth, grip, and roughness are available on each wheel for tracks and audio. High above the ground, the last surface values simply remain cached.

The left aileron rotates by local X angle `aileron`, and the right aileron by its negation. Elevator and flaps rotate around X by `elevator` and `flap`. `rudder` rotates around Y. The propeller sits at `[0, 0.12, 2.52]` and rotates around Z. The nose tip is at Z = 2.70 m and the tail at Z = −5.30 m. Geometry and moments of inertia match this fictional aircraft.

## Stepping and Cost

Simulation runs in fixed steps of 1/120 s. At 30 FPS this is typically four steps per frame, catching up by at most twelve steps per call. `plane.clock.dropped` tracks discarded seconds after long pauses. `sample` interpolates the latest step, including a normalized quaternion and wheel states, so the rendered frame trails the simulation by up to one step while rendering stays decoupled from the simulation rate.

A parked aircraft pauses its simulation clock. Throttle or changed control inputs wake it. While parked, a small deadband prevents near-zero steering noise from keeping physics awake; once active, full input resolution is preserved. Call `wake()` after external changes to ground or wind. The wind function receives simulated time, which also stops when the clock is paused.

`node --test spec/aircraft.test.mjs` compares the same input sequence at 30, 60, and 144 Hz, including restarting from a parked state. Additional tests cover airflow, stall, attitudes, takeoff, approach, suspension, wet surfaces, braking distance, thin obstacles, and frame-time spikes. Tests run on the CPU; the rendering cost of any specific scene must be measured separately.

## Model and References

Local airspeed comes from world velocity minus wind. [Dynamic pressure (NASA Glenn)](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/dynamic-pressure/) scales with the square of this speed. The [lift equation](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/lift-equation/) and [induced drag](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/induced-drag-coefficient/), combined with a gameplay-tuned aerodynamic curve, determine wing forces. Air density follows a simplified [altitude model](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/earth-atmosphere-equation-metric/). [Propeller thrust](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/propeller-thrust/) uses an induced-flow approximation that still produces finite static thrust at zero airspeed.

Separating forces and moments follows the principle in the [JSBSim documentation](https://jsbsim-team.github.io/jsbsim-reference-manual/user/concepts/forces-and-moments/). [JSBSim's landing gear spring, damping, and friction model](https://jsbsim-team.github.io/jsbsim/python/FGLGear.html) informed wheel contacts. The smooth transition into separated flow draws on [FlightGear's YASim model](https://wiki.flightgear.org/YASim). Control surfaces generate [torques about the center of gravity](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/aircraft-rotations/). The module integrates body-frame angular rates and tracks orientation as a quaternion.

The browser projects [webgl-games/flight-sim](https://github.com/webgl-games/flight-sim) and [jonnyleigh/flight-simulator](https://github.com/jonnyleigh/flight-simulator) served as reference points for controls, warnings, and audio. [Civilian touring aircraft dimensions](https://www.diamondaircraft.com/en/private-owners/aircraft/da40/tech-specs/) provide order-of-magnitude scale. The shape, coefficients, and control assists are original game parameters; no source code was copied from these references.
