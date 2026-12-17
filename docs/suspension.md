# Vehicle suspension and wheel motion

Use one `Suspension` per vehicle ID. It maps a [Traffic](traffic.md) sample to body pitch, body roll, front-wheel steering, wheel rotation and a brake lamp level. It is independent of Three.js and the rigid-body solver. The lane controller remains responsible for speed, stopping, spacing and route changes.

## From rear bumper to wheel hubs

```js
import { Traffic } from 'saltkit-webgl/traffic'
import { Suspension } from 'saltkit-webgl/suspension'

const traffic = new Traffic({ hz: 60, gap: 2 })
traffic.addLane('quay', [[-80, 0, 1.625], [80, 0, 1.625]], { limit: 12 })
traffic.barrier('quay', 77.5)
traffic.add({ id: 0, lane: 'quay', distance: 51, speed: 11, cruise: 11, length: 4.5 })

const ride = new Suspension({ radius: 0.339, wheelbase: 2.722 })
const pose = {}
const center = {}

function frame(dt, lag = 0) {
  traffic.advance(dt)
  const p = traffic.sample(0, pose)
  if (!p) return
  ride.update(dt, p, lag)
  const along = p.length * 0.5 + p.speed * lag
  center.x = p.x + p.dx * along
  center.y = p.y + p.dy * along
  center.z = p.z + p.dz * along
  return ride
}
```

This lane starts at x = -80 m. The virtual barrier sits at x = -2.5 m. With a 2 m bumper gap the car stops at x = -4.5 m, leaving the crossing clear. Call `traffic.barrier('quay')` to let it move again. Advance a shared controller once per frame. When driving several vehicles, run `traffic.view(camera.position)` and pass `traffic.at(i)` to the corresponding rig for every active slot. Slots can change order as the camera moves.

The model faces local +Z, with +Y up. Apply the lane transform at the vehicle center. Rotate the body around its sprung pivot using `ride.pitch` about X, then `ride.roll` about Z. Wheel hubs stay attached to the lane transform. Spin each wheel by `ride.wheel` about its local X axis and steer the front carriers by `ride.steer` about Y. A brake caliper follows the steering carrier. The lamp value `ride.brake` ranges from zero to one.

## Timing and limits

- Supply nonnegative elapsed seconds in `dt`, signed speed in scene units per second, heading `yaw` in radians and total path length in `travelled`. Use cumulative length across lane joints. The optional `lag` in seconds extrapolates only wheel travel. Use the same short lag for the chassis and camera. Keep it below one traffic tick to limit error at stops and corners.
- Wheel rotation comes directly from `(travelled + speed * lag) / radius + phase` modulo a full turn. It does not drift with the number of rendered frames. The default radius is 0.34 and wheelbase is 2.7 in scene units. Both must be positive.
- A speed change excites pitch. A change in the shortest wrapped heading excites roll according to speed. Between impulses each axis follows the closed-form damped oscillator. Natural frequency defaults to 1.72 Hz and accepts values above zero through 30 Hz. Damping ratio defaults to 0.76 and accepts values above zero through one. Pitch, roll and steering stay within 0.037, 0.053 and 0.56 radians respectively.
- Duplicate display frames between logical ticks hold the last steering command. An explicit `braking` flag or speed magnitude below 0.03 activates the lamps immediately. The release fades as the vehicle pulls away.
- `reset()` clears transient motion. Use it when reassigning an ID or seeking to an unrelated state. A gap over 0.25 seconds, large position jumps and reversed forward progress also reset the response. A restored trajectory recovers wheel phase immediately. To recover the exact chassis response, replay the preceding motion samples at their original intervals.
- This is a visual approximation. It assumes rolling without slip and applies no force to traffic. It omits contact patches on uneven surfaces, tire slip, individual spring travel and a steerable driving model.

## Quay rendering example

[QuayCars](../examples/quay-cars.js) is a local example using numeric IDs 0 through 31 on flat lanes. It owns its Three.js group, materials and buffers. Assign `cars.hero` before updating to favor a selected car when distributing geometry. Replacing `cars.traffic` resets the motion history but keeps the meshes, colors and initial wheel phases. Call `cars.dispose()` to release these resources. The application owns the traffic controller, renderer, lights and environment.

The example generates a [sportback](../checks/quay-cars-front.jpg), [estate](../checks/quay-cars-estate.jpg) and [crossover](../checks/quay-cars-crossover.jpg) locally. Each body fits within 4.5 m by 1.95 m at rest. Three indexed meshes per shape cover near, middle and distant views. All detail levels of a shape share the same wheel attachment points. The near and middle profiles have openings for the side glass and separate linings behind the rotating tires. The far profile uses simplified panels and wheels. Hysteresis limits switching as the camera changes distance. A change in silhouette can still be visible at a detail boundary.

Camera culling and the geometry budget are independent of the traffic clock. The full profile allows 149,000 vehicle triangles. The lean profile allows 92,000. Both cap the fleet at eleven draws, including a contact shadow batch and a lamp batch. The opaque shader preserves the scene lighting, prefiltered environment and fog. It uses a view-dependent approximation for seats behind smoked glazing. The [evening pools](../checks/quay-cars-beams.jpg) project onto the lane plane. They do not illuminate arbitrary scene objects. Underpass shading follows the example's fixed bridge locations. A speed-dependent filter softens fine spoke reflections while keeping the rotation locked to distance.

Call `cars.update(dt, camera, evening, lag)` after `traffic.view()`. The `evening` blend runs from zero to one. Set `cars.signal` to `green`, `amber` or `red` for the crossing lights. A supplied Salt lighting object contributes the sun direction and `saltWet` value. The [wet view](../checks/quay-cars-wet.jpg) shows the lower coating roughness and a reflected post light. Nearest street lamps and both signal heads use their fixed scene positions. Window reflections use an approximate facade plane with a repeating light pattern. They can differ from actual shop geometry and occlusion. All local lighting is evaluated in the existing material.

The static mesh uses native three-component float positions, two signed 16-bit octahedral normal coordinates and two four-byte streams. These streams encode square-root RGB, roughness, metallic response, finish, pivot group and panel coordinates. The material decodes them in the vertex shader. Other Three.js materials would need the same decoding. The 24-byte layout leaves position precision unchanged at the narrow trim and lamp seams. Buffer statistics count typed array payloads. Shader programs, shared probes, JavaScript objects and driver storage are additional. A stationary pose and unchanged view require no new instance upload after settling.

## Verification

Run the following checks from the project directory.

```sh
node --test spec/suspension.test.mjs spec/quay-cars.test.mjs
node tools/check-quay-cars.mjs
```

The [browser test](../spec/browser/quay-cars.js) compares a controlled street with the same 32 active traffic agents in every run. The street baseline excludes vehicle graphics. Full and lean add the models. Each run warms for 24 frames, then measures 80 animation frames. CPU time covers the camera, traffic, display update and render submission. Asynchronous WebGL timer queries cover the scene render. Missing or disjoint GPU timings are excluded. The [recorded run](../checks/quay-cars.json) identifies the device, frame dimensions, timings and geometry counts. These figures apply to the calibration street. The complete riverside example has its own costs.

One Chrome WebGL2 run at 1600 by 900 on integrated AMD Radeon graphics produced the following results. Each model pass had up to 16 visible cars. The final two columns count only the additional vehicle graphics.

| Pass | FPS | CPU p95 in ms | GPU p95 in ms | Peak vehicle draws | Peak vehicle triangles |
| --- | ---: | ---: | ---: | ---: | ---: |
| Street and traffic logic | 60.0 | 0.50 | 3.26 | 0 | 0 |
| Full models | 60.0 | 1.10 | 5.96 | 10 | 92,660 |
| Lean models | 60.0 | 1.00 | 5.88 | 10 | 76,676 |

The 2,071,488 bytes of static mesh data include all detail levels and index buffers. Instance capacity adds 32,768 bytes. The full model pass requested up to 3,824 bytes of instance attribute updates per frame. A repeated parked view requested zero. The first upload allocates complete buffers. These measurements exclude allocation and shader warmup.

The test also compares rendered pixels at fixed positions. Each lighting value is the average of an 11 by 11 pixel region on the same display surface, with RGB values from 0 to 255.

| Sample | First state | Second state |
| --- | --- | --- |
| Brake light | Released 53, 2, 2 | Held 246, 92, 52 |
| Road under the headlamps | Spill off 72, 67, 61 | Spill on 173, 152, 118 |
| Wet roof | Between posts 131, 122, 115 | Beneath post 213, 190, 163 |
| Same roof and pose | Red signal 190, 144, 128 | Green signal 163, 175, 150 |

Two otherwise identical poses differ in accumulated travel by one 60 Hz tick at 10 m/s. Wheel rotation differs by 0.4916 radians. Of 9,409 pixels per region, 5,497 changed by more than ten channel levels around the wheel and 0 changed on the door.

The [earlier 41-byte capture](../checks/quay-cars-raw.json) and [packing-only capture](../checks/quay-cars-packed.json) isolate the attribute change with the same geometry. Static payload fell from 3,554,400 to 2,318,160 bytes. Full scene GPU p95 changed from 5.58 to 5.55 ms, too little to establish a frame-time improvement. Those captures identify earlier source revisions by SHA-256. The current checker measures the final geometry, distance thresholds and lighting together. Its timings vary with hardware and system load.
