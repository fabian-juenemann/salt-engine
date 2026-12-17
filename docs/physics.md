# Rigid bodies, wall collapse and replay

Use the optional `saltkit-webgl/physics` entry with Three.js r187 and the `cannon-es` 0.20.0 peer. One scene unit is one meter in this example. Time is in seconds, Y points up and gravity defaults to [0, -9.81, 0]. The same code can run without a renderer in Node.

## A wall and a movable camera

```js
import { BoxGeometry, InstancedMesh, MeshNormalMaterial, PerspectiveCamera, Scene } from 'three'
import { Physics } from 'saltkit-webgl/physics'
import { Structure, wallGrid } from 'saltkit-webgl/structure'
import { StructureReplay } from 'saltkit-webgl/replay'

const scene = new Scene()
const camera = new PerspectiveCamera(55, 16 / 9, 0.05, 60)
camera.position.set(2, 2.1, 7)
camera.lookAt(0, 0.8, 0)

const physics = new Physics({ impactRadius: 0.4, impactLimit: 8 })
physics.add({ shape: 'plane' })
const blocks = wallGrid({ cols: 32, rows: 16, size: [0.35, 0.214, 0.24], gap: 0.007 })
const mesh = new InstancedMesh(new BoxGeometry(), new MeshNormalMaterial(), blocks.length)
scene.add(mesh)
const wall = new Structure(physics, blocks, { mesh, maxBodies: 32, chunk: 16 })
const tape = new StructureReplay(wall, { seconds: 6, hz: 30, maxBytes: 262144 })
tape.record()
wall.edit({ remove: Array.from({ length: 12 }, (_, i) => 10 + i), velocity: [0.04, 0.02, 1.12] })

function frame(worldDelta) {
  return tape.advance(worldDelta)
}

function viewBack() {
  camera.position.set(-3, 2.1, -7)
  camera.lookAt(0, 0.8, 0)
  tape.play(-1)
}

function closeScene() {
  tape.dispose()
  wall.dispose()
  physics.dispose()
  mesh.removeFromParent()
  mesh.dispose()
  mesh.geometry.dispose()
  mesh.material.dispose()
}
```

Call `frame(worldDelta)` once per display update, including off-screen updates that should remain part of the take. Draw the scene with your own renderer. Call `viewBack()` during or after the fall, then continue supplying nonnegative deltas. The camera can move independently of world time. Use `tape.seek(0.735)` to hold a pose, `tape.play(0.5)` to play forward at half speed, and `tape.resume()` to restore the live mesh. A seek or camera move can require a redraw even with the simulation paused.

## Physics

- `physics.add(options)` returns a Cannon body. A positive mass creates a dynamic body, zero mass a static body. Use `mode: 'kinematic'` for driven motion. Shapes include boxes with full dimensions, spheres, a horizontal plane, cylinders and capsules. Capsule height is the central cylinder length. A `parts` array supplies per-shape offsets and rotations. Custom Cannon shapes also work.
- Supply a Three object or `object(body, alpha)` callback to follow each active body. The interpolator uses the previous and current fixed poses. `physics.teleport(body, point, quaternion?, stop?)` resets interpolation, refreshes inertia and wakes nearby sleepers. `physics.impulse(body, impulse, offset?)` takes an offset from the center. A sleeping body remains available to `physics.ray(from, to)`. Copy any data you need to keep from the reused ray result.
- `physics.link(a, b, options)` creates point, distance, hinge or lock constraints. Remove links with `unlink`. `remove(body)` also removes attached constraints. Let the wrapper own add, remove and teleport operations so its view, wake and sweep bookkeeping remains valid.
- Without a recorder, call `physics.advance(worldDelta)` followed by `wall.flush()` once per update. The defaults are 60 Hz, five fixed steps per advance and nine solver iterations. Whole surplus ticks accrue in `physics.clock.dropped`. The interpolation phase survives. With a recorder, `tape.advance` takes over both calls.
- `physics.before` and `physics.solved` are sets of callbacks receiving `(step, time, tick)` for actual simulation steps. The latter runs after clustered impact delivery. `physics.slept` runs when bodies go to sleep. An `after` callback also observes idle clock ticks and receives a fourth `running` argument. Only register one if you need that clock to continue in an empty scene. With no active body and no `after` observer the idle clock stops.
- `onImpact(speed, a, b, contact, cluster?)` and the optional `impactHandlers` set receive closing contacts above `threshold` (default 0.5). Separating bodies and triggers are ignored. The default delivers the first qualifying contact of a newly colliding body pair during the step. A positive `impactLimit` delivers up to that many events after the step. The strongest nearby event represents each group within `impactRadius`. The cluster contains world `x, y, z`, `speed` and `count`. Contacts and clusters are borrowed during the callback. Copy primitives and defer world edits until the update returns. `physics.impacts` counts pairs, merges, dropped candidates and emitted events.

### Cost controls

`Sweep` uses fresh axis-sorted lower AABB bounds on every query. A reverse pass links each body to the next awake moving candidate, skipping static and sleeping pairs. The sparse contact matrices use stable body IDs. A custom `broadphase` and `sparse: false` allow direct comparisons with the peer.

Large compounds batch shape registration before one mass and radius refresh. For all-box pairs with at least 128 shape combinations, `compoundCull` caches transformed shape centers and conservatively tests sphere overlap in double precision. It passes surviving shape windows in order to the synchronous built-in box resolver. The full arrays are restored before body callbacks and on errors. This still tests a quadratic number of sphere pairs in the worst case. Use `compoundCull: false` with a custom resolver that inspects body arrays. `physics.compoundStats` counts examined combinations and retained candidates.

## Support and collapse

`wallGrid` numbers blocks by row from bottom to top. The first row is anchored. For custom blocks, provide center positions, positive sizes, mass and optional `anchor` or `capacity`. A missing anchor flag uses the lower face relative to `floor` and `gap`. The mesh should be a dedicated identity-transformed instanced mesh of centered unit boxes. The caller owns its geometry and material. A separate `write(id, position, quaternion, state, block)` hook receives temporary Three values for live updates.

The support graph uses axis-aligned face overlap within the vertical `gap` tolerance (default 0.02). The supporting area must reach `minSupport` times the block footprint (default 0.01). Loads flow downward in proportion to the remaining contact areas. Capacity and additional loads use the same units as mass. Removing a support can overload its neighbors. The model omits bending, mortar, tensile forces and stress propagation through moving fragments. It is intended for visual simulation.

- `wall.edit({ remove: [4], release: [8], loads: [[63, 2]], velocity: [0, 0, 0.4] })` hides standing block 4, releases block 8 and sets two units of additional load on block 63. It returns the number of newly released blocks, including queued ones. Load edits replace the previous extra value. Failures persist until `wall.reset()`.
- `wall.state` uses 0 for standing or waiting, 1 for a live fragment (including a sleeper), 2 for a retired static fragment, and 3 for removed. Queued fragments lack support but retain their collider until a body slot is available. The physics plane is independent of the graph floor.
- Use `chunk: 1` and enough `maxBodies` for one body per block. Larger chunks batch standing colliders. A lower dynamic budget couples connected fragments into rigid compounds about their mass center. Each disconnected region gets a slot before additional splits. Excess regions wait for a sleeper. When a slot is needed, a sleeping group can become permanently static until reset. Grouping and retirement change motion and contact ordering.
- Only affected regions rebuild their static colliders. Dirty support and load queues run in opposite height orders. The mesh caches a local bounding box per spatial chunk and recomputes the mesh bounds from those boxes. Unchanged Float32 matrices incur no upload request. The renderer consumes coalesced update ranges. Unacknowledged writes persist across off-screen updates and more than 48 ranges collapse to a covering interval. Reserve the instance matrix for this component. `wall.stats` reports visits, builds, bounds work, matrix writes and flushes.

## Playback and storage

`StructureReplay` stores a rigid pose per allocated moving body and retains each block's local offset, activation time, retirement time and channel. A retiring fragment frees its channel. A generation change prevents interpolation across an unrelated binding. Removal, birth and retirement appear at sample boundaries. A take may begin during motion.

- `record()` clears history, increments `take` and captures the present scene. Start it before editing to include the intact wall. Each nonzero advance can add at most one sample, so an input rate below `hz` reduces temporal resolution. Dropped physics ticks do not extend the take. The tape stops growing with the wall at rest.
- `play(rate)` supports either sign. Reaching an endpoint holds that pose. `seek(time)` clamps to the retained time range. The borrowed `span` supplies the last display interval and a changing ID so event readers can consume a crossing once. A seek has rate zero. During a solver step, subtract `timeOrigin` from its timestamp to get seconds into the take. The recorder adjusts this offset across idle intervals.
- Playback changes the instance matrices and their bounds. Live physics bodies, queries and callbacks stay at their paused positions. Use the mesh for historical picking. The camera, lights, external objects and sound are separate. A wall edit automatically resumes the live scene. `clear()`, `wall.reset()` and `wall.dispose()` clear a recording. Dispose the tape before releasing its wall.
- Let N be the block count and K the smaller of N and `maxBodies`. Structure metadata uses 109N + 133K bytes. The pose ring adds 29K staging bytes and 29K + 8 bytes per sample. The limit covers typed arrays owned by the recorder. JavaScript objects, maps, mesh data, peer memory and the graphics driver are separate. A budget too small for staging and two samples throws. Expired samples leave the ring in timestamp order.
- Use `PoseTrack` independently for a fixed number of other transforms. Call `write(index, position, quaternion, state)` for changed objects and `capture(time)` once per sample. Times must be monotone. Equal times replace the most recent sample. `track.sample(t).read(i, position, rotation)` writes into a Three vector and quaternion and returns the state byte. Positions interpolate linearly, rotations use the shortest spherical path and a state change makes a cut.

## Optional local gravity

```js
import { LocalGravity } from 'saltkit-webgl/gravity'

const fields = new LocalGravity(physics, { maxZones: 4 })
const id = fields.add({ center: [0, 1, 0], radius: 2, gravity: [0, -0.8, 0], feather: 0.3 })
fields.update(id, { radial: 0.25, mask: 1 })
const acceleration = fields.sample([0.6, 1.2, 0])
fields.remove(id)
fields.dispose()
```

Use one field manager per simulation. A zone sets target acceleration at each matching dynamic body's center. The spherical boundary can blend smoothly inward over `feather` meters. Later fields override earlier ones in the fully weighted interior. Positive radial acceleration points inward and tapers to zero in the inner 5% of the radius. The mask matches the collision group. Editing a zone wakes affected sleepers and removing the last field detaches its simulation hook.

Cost grows with the number of awake bodies times the zone count. Large shapes use a single center sample without tidal torque. The peer's friction approximation still uses global gravity magnitude. Changing local gravity leaves the wall's initial vertical support graph intact. A weak field should still pull a free body through the normal sleep timeout. The solver wrapper checks resisting contacts and joints before allowing a slowly accelerating body to fall asleep.

## Reproducing the measurements

Run `node tools/wall.mjs` in the source checkout. The optional argument `primary`, `costs` or `replay` selects one report. Run the four matching `spec/*.test.mjs` suites with `node --test`. The figures below come from the Windows Node 24.19.0 reports. Repeated trials rotate order. Process CPU counters include runtime work, have coarse resolution and can vary under other host loads. These are CPU measurements. GPU frame times, driver transfers, total memory and other devices require their own tests.

### Four supports removed, 60 of 512 blocks falling

`checks/wall.json` compares 180 steps at 60 Hz per trial. Setup is separate. The stock reference uses the same wrapper with Cannon SAP, bounding boxes and dense contact matrices. The hash includes Float32 positions and quaternions on **every** step. The table shows median totals from five trials.

| Mode | Elapsed ms | Process CPU ms | Candidate tests | Matches every sample |
| --- | ---: | ---: | ---: | --- |
| Stock SAP | 1350 | 1219 | 14,968,709 | reference |
| Sweep only | 1158 | 1000 | 179,066 | yes |
| Sweep and sparse contacts | 655 | 562 | 179,066 | yes |
| Structure with individual bodies | 709 | 672 | 179,066 | yes |
| Standing chunks of 32 | 616 | 593 | 144,341 | no |
| Eight moving groups | 85 | 94 | 1,748 | no |

The first four modes submitted the same 29,345 body pairs. The individual Structure used 44.9% less process CPU in this run. Standing chunks changed a sampled position component by up to 1.49e-8, despite identical final positions. Eight groups changed the final position by 1.67 meters RMS among released blocks.

### Limits and other cases

`checks/wall-costs.json` covers the following tests.

- A separate 512-fragment release used eight moving groups. Filtering combinations passed 53,183 of 9,397,080 shape pairs to the built-in resolver. The process median for the same grouped motion fell from 594 to 406 ms across 180 ticks. All sampled matrices and event counters matched. Comparing the grouped result with independent bodies gives a 2.14 meter final position RMS difference.
- In a 4096-tier stack, changing the base, middle or top extra load visited 1, 2049 or 4096 blocks respectively. Every result matched a complete recomputation. The top edit touched the whole path and took 8.15 ms total over 41 trials versus 9.49 ms for a full scan. Removing the top block preserved 127 of 128 static bodies and requested a single 64-byte matrix update. The median removal time was 0.49 ms versus 24.44 ms for forced rebuilding.
- Batched construction of 256 shapes reduced the median from 9.03 ms to 0.80 ms with matching bounds, radius and inertia. The eight-shape medians were 0.035 ms and 0.038 ms.
- The 60-fragment release took 33.67 simulated seconds to sleep with the default 0.24 speed limit. Small repeated collisions can delay rest. Raising the threshold to 0.36 shortened this to 8.62 seconds and changed the final poses. Every settling case then completed 600 advances with zero solver steps and zero matrix writes.
- Four local fields with 128 awake bodies took 0.090 ms per advance in the active case versus 0.090 ms with fields disabled. Neutral fields retained the exact position hash. For 36 simultaneous contacts, an eight-event limit and radius of 0.31 represented all pairs. A limit of two dropped 23 candidates. Final positions and rotations were identical across all three event modes.

`checks/wall-replay.json` runs the example above with 180 released blocks. It retains 166 samples over 5.5 seconds using 230,408 typed bytes, 91.5% fewer than a direct 512-channel pose ring. A 96 KiB cap retained 39 samples in 97,496 bytes. The mock upload client skipped 60 consecutive updates, then recovered every matrix. During the normal recording run the requested ranges totaled 1,050,432 bytes out of 5,406,720 bytes for full dirty frames.

The forward and reverse passes measured at most 4.77e-7 absolute matrix-component error. Two actual Three camera matrices projected one sampled point to different screen locations. Playback issued zero physics steps or collision callbacks and restored the live matrix buffer exactly. The idle recorder added no samples, solver steps or writes over 600 calls. The isolated 32-channel capture took 0.0044 ms median over 2000 repetitions. Whole-scene timing differences between record and live trials include noise from scheduling and garbage collection.

The implementation uses Three.js and cannon-es under their MIT licenses. Project notices include the license texts. Performance feedback from Gemini 4 Neon informed the chunk cache, bounded impact notifications and idle checks. The measurements exercise this implementation locally. The box shapes remain distinct to preserve gaps and CPU transforms remain available for picking and replay.
