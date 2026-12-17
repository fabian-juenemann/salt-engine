# Road loops and path following

RoadLoop samples a banked closed path at uniform horizontal intervals and indexes its segments for fast wheel, camera and placement queries.

## A river ferry route

Use metres with +Y up, +Z forward and +X left. The optional fourth knot component gives crossfall in degrees. Place the ferry on the centreline and sample a parallel quay four metres to the left.

```js
import { RoadLoop, speedEnvelope } from 'saltkit-webgl/road-loop'

export const loop = new RoadLoop([
  [0, 0, 0], [0, 0, 90], [70, 0, 110], [92, 0, 12]
])
const limits = speedEnvelope(loop, { maxSpeed: 6, lateral: .8 })
const boat = {}, quay = {}
export function locate(metres) {
  loop.at(metres, 0, boat)
  loop.at(metres, 4, quay)
  return limits[Math.floor(boat.s / loop.ds) % loop.count]
}
```

## Geometry and cost

Construction fits a closed centripetal curve, samples it at roughly `precision` metres per chord and resamples the horizontal length with at most `spacing` metres per station. Defaults are 0.85 and 1.85 m. Provide at least three finite knots, omit the repeated endpoint and keep consecutive XZ positions distinct. Inspect `length`, `ds`, `count`, `nodes` and `indexBytes`. The last counts only the typed grid lists. Construction rejects excessive sample or grid budgets. The centripetal parameter is related to [Three.js CatmullRomCurve3](https://threejs.org/docs/pages/CatmullRomCurve3.html). Height and bank share the horizontal parameter.

- `at(s, u, out)` wraps distance and returns the offset position, unit XZ tangent `tx,tz`, grade, bank slope, bank rate `change` and signed `curve`. Positive `u` moves left. `wrap(s, length)` and `deltaAlong(to, from, length)` handle the seam.
- `project(x, z, out)` returns a centreline point and signed offset `u`. It searches nearby segments through cells of `cellSize` metres within the configured `margin`. Defaults are 32 and 20 m. Outside the corridor it may scan every segment. Self-intersections are ambiguous in XZ.
- `coarse(x, z, out, stride, reach)` visits every seventh node by default, then projects along the tangent up to seven metres. Reserve this approximation for background terrain.
- `surface(bed, x, z, out, halfWidth, curb)` samples a `RoadSurface` authored in lateral and longitudinal coordinates. Use a flat bed for the base bank alone. A positive curb width enables a raised textured strip on both sides. Reuse an output object per caller.

## Motion

`speedEnvelope` creates one Float32 speed per station. It smooths signed curvature over a radius of `window` samples, then passes braking and acceleration constraints through the seam. It maintains a running sum and starts both passes at the slowest station. Setup work scales with the route length in stations plus the window, even when the window wraps repeatedly. Recompute it only after editing the path or limits. Speeds are m/s and acceleration limits are m/s². Use `pursuitSteering(pose, dx, dz, car)` with a world-space displacement to a point ahead and a Vehicle steering setup. It returns a normalized steering command. The steering geometry follows [pure pursuit](https://github.com/ros-navigation/navigation2/tree/main/nav2_regulated_pure_pursuit_controller).

For a separate open route that always advances along +Z, pass `new ForwardGuide((path, z, out) => { out.x = path.x; out.yaw = 0 })` a writer and optionally `wheelbase`, `steering`, `steerFalloff`, `cruise` and `boost`. Each `guide.update(pose, path, stopZ, out)` samples four points and writes a full set of driving controls. In bends or rain the target drops towards cruise. Real speed and stopping distance depend on vehicle tuning and grip. The helper supplies no path planning around obstacles.

Run `node --test spec/road-loop.test.mjs` to check spatial lookup against brute force, banking, the seam and the stopping command. The longer `node tools/check-formula-race.mjs` exercise also checks braking, tyre contact and replay on a complete course.
