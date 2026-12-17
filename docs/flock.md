# Fish schools (`FishSchool` in `saltkit-webgl/flock`)

> Scope note: The `flock` module (`FishSchool`) specifically animates **underwater fish schools** (not birds). For small bird flocks see `saltkit-webgl/birds`; for thousands of custom instances see `saltkit-webgl/batches`, `saltkit-webgl/instance-stream`, or `saltkit-webgl/particles`.

`FishSchool` renders a procedural fish species with Three.js and WebGL 2. A school shares a common current. Individual fish hold distinct lanes, beat their fins out of phase, and can evade a local pressure impulse. The application drives simulation time.

## Getting started

This example requires a visible `<canvas>` with a CSS size. All distances are local length units, and all times are in seconds. +Y points up. The school revolves in the XZ plane around the origin of `root`.

```js
import { Stage } from 'saltkit-webgl/runtime'
import { FishSchool } from 'saltkit-webgl/flock'

const canvas = document.querySelector('canvas')
if (!canvas) throw new Error('The aquarium requires a canvas')
const stage = new Stage({ canvas, measure: true })
const fish = stage.own(new FishSchool({
  count: 1200, seed: 70, radius: 5, size: .24, speed: .62,
  formation: 'ring', wake: .1
}))
stage.scene.add(fish.root)
stage.camera.position.set(0, 2.8, 12)
stage.camera.lookAt(0, 0, 0)
const stopUpdating = stage.use(({ camera, dimensions }, dt) => {
  fish.update(dt, camera, dimensions.y)
})
stage.start()

function leave() {
  stopUpdating()
  stage.dispose()
}
```

Call `fish.update(dt, camera, pixelHeight)` between moving the camera and rendering. Pass the height of the actual render buffer. Without a camera, the class draws the middle geometry tier for all sectors. An extra pass for a second camera uses `fish.update(0, otherCamera, height, { cut: true })`. The latest selection stays active until the next update. On a camera cut, `cut` resets hysteresis.

`stage.own` handles cleanup. In a custom game loop, call `fish.dispose()` once when leaving the scene. This detaches the group from its parent, releases GPU resources, and unregisters the graphics context loss listener if attached. A borrowed renderer remains owned by the application.

## Movement and controls

```js
fish.setFormation('ribbon', 2.6)
fish.setLight([-.35, .9, .42], 1.15, .82)
fish.wake = .16

function scatter(worldHit) {
  const localHit = fish.root.worldToLocal(worldHit.clone())
  return fish.disturb(localHit, 1.9)
}
```

- `setFormation(name, seconds = 2)` transitions between the circular `ring`, undulating `ribbon`, and downward-narrowing `vortex`. If interrupted, the transition carries over the current velocity up to an upper limit. Zero seconds switches immediately.
- `disturb(point, radius)` supports up to three simultaneous impulses. Additional calls during that window return `false`. Fish evade laterally and vertically, with an individual preferred direction helping break symmetry on head-on hits. The evasion impulse ramps up in 0.56 s and decays in 1.28 s, with vanishing first and second derivatives at both ends. The default radius is 44 percent of the orbit radius. The shader accounts for the time derivative of the displacement and the rotation of the local lateral axis when orienting the body.
- `pose(index, out?, { unperturbed }?)` returns the local position, unit direction, length, and speed of a single fish. Indexing starts at zero. For repeated queries, pass the previous result as `out`. With `unperturbed: true`, a camera target stays steady during local disturbances.
- `seek(seconds, camera?, pixelHeight?)` evaluates a timestamp directly. The current formation transition and at most three impulses remain stored. To replay earlier inputs in full, the application maintains an event list. `reset()` clears impulses and resets time and formation to the start.
- `setLight(direction, power, caustics)` accepts the world direction toward the light source, its intensity, and the strength of the moving caustic patterns. Both a `Vector3` and a 3-number tuple are valid for direction and impulse position. The material evaluates its own lighting parameters.

### Slow-motion camera

For tracking, replace the update block in the first example with the snippet below. The camera can keep moving while simulation time is stopped. `advance` only moves the clock forward; `update(0, ...)` then applies the new camera and separate time step for level-of-detail transitions.

```js
const tracked = fish.pose(0)
const focus = tracked.position.clone()
const speed = .2

const stopUpdating = stage.use(({ camera, dimensions }, dt) => {
  fish.advance(dt * speed).pose(0, tracked, { unperturbed: true })
  fish.root.localToWorld(focus.copy(tracked.position))
  camera.position.copy(focus)
  camera.position.z += 2
  camera.lookAt(focus)
  fish.update(0, camera, dimensions.y, { viewDt: dt })
})
```

## Architecture and cost

| Option | Description |
|---|---|
| `count`, `seed` | 1 to 65,536 fish, default 512. The seed is an unsigned 32-bit integer. |
| `radius`, `size`, `speed` | Mean orbit radius 4.5, body length 0.28 with up to 24 percent variation, nominal speed 0.65. |
| `spread`, `phase`, `beatHz` | Cross-path spread from 0 to 1.6, starting angle in radians, and base tail-beat frequency. |
| `sectors` | Up to 96 groups and at most one group per fish. Defaults to about 56 fish per group up to 40 groups. |
| `lodPixels`, `fade` | Two descending thresholds for estimated screen length. Default 226 and 48 pixels with 11 percent hysteresis and a 0.19 s crossfade. |
| `back`, `stripe`, `fin`, `haze` | Colors for back, flank stripe, fins, and distance haze in Three.js color format. |
| `turbidity`, `sun`, `lightPower`, `caustics` | Absorption per world unit, light direction, light power, and caustic pattern strength. |
| `wake` | Opacity from 0 to 1. At zero, no wakes are drawn. |
| `cacheRenderer` | Optional Three.js WebGL renderer for shared pose computation. |

The three mesh tiers use 5,636, 414, and 50 triangles per fish. The near tier includes two 3D eyes, lips, gill covers, pectoral and pelvic fins, and dorsal, anal, and caudal fins. The shader bends the spine with a wave that grows toward the tail tip and rotates normals accordingly. Scales emerge from overlapping, staggered ellipses. The optional wake adds 56 triangles per fish in the two higher tiers.

The direct path stores two normalized 4-component vectors of 16-bit values per fish. After initialization, this buffer does not change. Each group receives a conservative bounding volume covering reachable formation and impulse offsets. The CPU evaluates those bounds, iterating over groups each frame and over explicitly queried individual fish as needed. A tier switch uses two complementary pixel masks. Outside a transition, the opaque shader runs without discarding fragments.

### Optional GPU pose cache

For a large school, replace all lines between `const stage = …` and `stage.start()` in the first example with this block.

```js
stage.renderer.info.autoReset = false
const cloud = stage.own(new FishSchool({
  count: 15000, radius: 8, size: .114, speed: 1.55,
  sectors: 40, cacheRenderer: stage.renderer
}))
stage.scene.add(cloud.root)
stage.camera.position.set(0, 2.4, 17.65)
stage.camera.lookAt(0, 0, 0)
const stopUpdating = stage.use(({ camera, dimensions }, dt) => {
  cloud.update(dt, camera, dimensions.y)
})
console.log(cloud.stats.cached, cloud.stats.poseBytes)
```

With `cacheRenderer`, the application requires a WebGL 2 context with `EXT_color_buffer_float` and sufficient vertex texture units. If those capabilities are missing, the direct path stays active. Call `update` or `seek` before the first draw. When measuring performance, place the extra render work inside `stage.use` so the GPU timer includes it. With `autoReset = false`, `Stage` resets renderer counters once before the task group. In a custom render loop, call `renderer.info.reset()` before updating.

A small render pass computes all poses once whenever motion changes and at least one sector is visible. Each fish takes 16 bytes of seed data and 48 bytes across three RGBA32F targets, rounded up to full rows of 128 fish. When simulation time is paused, a second camera can reuse those poses. Visible groups are compacted through uniforms. The closed far silhouette uses backface culling, while thin fins remain double-sided. This path pays off especially at high counts; for small counts, weigh the extra pass separately.

`stats` is a reused object; copy it with `{ ...fish.stats }` when needed. `visible` counts all fish in selected groups, including potential edge cases outside the viewport. `near`, `middle`, and `far` count their target tiers. `submitted` includes duplicate instances during a detail crossfade. `padding` records unused tail slots clipped in the cached path. `draws` and `triangles` include wakes and the pose pass when executed. `seedBytes`, `shapeBytes`, and `poseBytes` measure their respective payloads. Browser process overhead, driver alignment, additional render targets, and JavaScript objects add to this total.

## Limitations

The trajectory is an analytical flow field with assigned slots and local reaction. Packing too many fish into a small volume can cause interpenetration; there are no pairwise spacing or collision guarantees. The visible vortices behind fins are delayed curves, and the class does not compute fluid pressure. Three.js's standard raycaster is unaware of shader-displaced instances; use a helper plane or individual positions from `pose` for input picking.

The motion test in `spec/flock.test.mjs` places one impulse at each of 273 points distributed across the viewport for the near-camera fish. At 60 Hz over 120 steps per hit, the largest per-frame rotation dropped from 112.90 degrees with the original radial pushback to 10.60 degrees with lateral evasion. This measurement applies to the tested camera, motion, and impulse size. Very large, overlapping impulses or short formation switches can still produce sharper turns.

The models, colors, and motion formulas were developed for this module and require no external animal models or image files. Gregg Tavares's [WebGPU Aquarium](https://github.com/greggman/webgpu-aquarium/blob/055da77885a571e85970b2bb3807b0b504ce1a1c/src/sim/fish.ts#L1075-L1156) examined in the project served as a reference for co-moving slots; no aquarium source code was copied. The compaction approach suggested by Gemini 4 Neon was tested with an integer texture, sector lists, and a WebGL 2 render pass. Salt uses its existing Three.js dependency and its own visibility testing. Notices for Three.js are in `NOTICE.txt`.

## Benchmark with 15,000 fish

The profiles in `checks/shoal-stress-far.json` and `checks/shoal-stress-mixed.json` were measured on December 13, 2026 in Chrome with ANGLE and Direct3D 11 on the Radeon reference device. Each used 40 sectors, three active impulses, a moving camera, and 1920 × 1080 pixels without antialiasing. This experiment isolates the fish against a solid background. In the far view, all 15,000 fish sit on the lowest tier. The second camera averages 748.75 near, 3,016.25 middle, and 11,235 far fish. The mix varies along the path; the three check frames show 0, 1,875, and 750 near-tier fish.

The comparison uses 60 warmup frames and 300 measured frames per path in rotating order, with shared timestamps and identical camera matrices. GPU time comes from `EXT_disjoint_timer_query_webgl2`, including the pose pass. Every variant yielded 300 valid timer readings. The CPU column reports mean time to submit the work. The reference runs the earlier crossfade test even outside transitions and multiplies matrices before the vector product. The direct path combines transforms in a cheaper order and compiles the mask test separately.

| View | Variant | GPU mean (ms) | GPU p95 | GPU p99 | CPU mean (ms) | Draws |
|---|---|---:|---:|---:|---:|---:|
| Far | Reference | 3.589 | 3.634 | 3.746 | 0.546 | 40 |
| Far | Direct | 2.664 | 2.736 | 2.789 | 0.479 | 40 |
| Far | Pose cache | 1.815 | 1.912 | 2.014 | 0.294 | 3 |
| Mixed | Reference | 14.058 | 23.264 | 24.489 | 0.581 | 40 |
| Mixed | Direct | 11.231 | 17.937 | 20.124 | 0.487 | 40 |
| Mixed | Pose cache | 7.186 | 11.551 | 12.590 | 0.334 | 4 to 5 |

The pose cache lowered mean GPU time relative to the reference by 49.4 percent in the far view and 48.9 percent in the mixed view. Staying under 2 ms was achieved only for the far view at the mean and 95th percentile. The cache required 241,664 bytes of seed data and 724,992 bytes of poses compared to 240,000 bytes of seed data directly, plus geometry. A subsequent probe after initial setup uploaded zero bytes of vertex, index, and texture data across all three paths. Uniform sector lists in the cached path accounted for an additional 1,280 or 2,560 bytes per query, plus other uniforms.

Luminance SSIM was checked across three comparison frames per view over the full image in 8 × 8-pixel windows. For the cached path, the minimum was 0.99913 and 0.99903 respectively, while individual color channels differed by up to 189 and 218 out of 255 levels, so the frames are not pixel-identical. Comparing 7,782 rendered poses against `pose` showed at most 0.0000063 length units of position error and 0.0000049 distance between normalized directions. Readback and image comparison ran outside the timed windows.

In a separate test with 400 fish, `WEBGL_lose_context` forced context loss during a pause. The cache was rebuilt on the first `Stage.onContext(false)` call. RGB values in that first frame matched the frame before loss identically, and the next call reused the cache immediately.

A trial with a heavily simplified silhouette and 495,000 body triangles lowered SSIM to 0.9701. The shipped far tier retains 750,000 triangles at 15,000 fish. Individual preliminary trials for silhouette, backface culling, matrices, and cache are stored in `checks/shoal-stress-trials.json`, `-geometry.json`, `-matrix.json`, and `-cache.json`; they use shorter sample runs than the table above.

In the development directory, repeat these tests with the following commands.

```sh
node --test spec/flock.test.mjs
node tools/check-shoal.mjs --stress --profile=both --warmup=60 --rounds=300
node tools/check-shoal.mjs
node tools/check-shoal.mjs --release
```

## Aquarium in the tech lab

In the tech lab, `/shoal/` opens four groups totaling 1,536 fish. One fish gets its own group for near-camera tracking. The example uses direct instancing and adds a lit water surface, seabed, reef, swaying seagrass, suspended particles, and depth of field. The main scene renders at the displayed buffer resolution, while the blur buffer uses half resolution per axis. Low-power mode disables the largest group, reef, and lens effects, caps the pixel count further, and reduces suspended particles. Seed data and geometry for all four groups stay in memory for instant switching.

- Choose **Close**, **Shoal**, or **Ride**. Drag to orbit the camera; use the scroll wheel or a two-finger pinch to adjust distance.
- Tap the water or select **Pulse**. The shoal view projects the hit onto a horizontal plane; the other views project onto the focus plane. While paused, a pulse advances playback by a single 0.23-second step.
- **Ring**, **Ribbon**, and **Vortex** switch formations. **Wakes** displays the delayed tail trails, **Slow motion** drops speed to one fifth, and **Pause** freezes the fish while keeping the camera free. With the system reduced-motion setting enabled, the view starts paused.
- With focus on the canvas, `1`, `2`, `3`, the arrow keys, and `+` or `-` control the camera. Space toggles pause, `I` triggers a pulse, and `R` resets the school. Clicking the FPS readout opens live metrics.
- `/shoal/?native` disables adaptive resolution. Normal quality permits up to 2,304,000 pixels. Frame pacing follows the browser without a configured cap in both cases.

### Full scene on the reference device

Measurements in `checks/shoal.json` ran locally in Headless Chrome 158 with ANGLE on AMD graphics under Direct3D 11. First GPU sync was confirmed after 1.52 s; the page processed the first click on the metrics readout after 1.65 s. A second independent counter tracked `requestAnimationFrame` and drawn frame counts. Resolution stayed constant throughout each row. The first four rows come from the `?native` run; the last two come from the default adaptive-resolution launch in `checks/shoal-adaptive.json`. All runs used `fpsCap = 0`.

| View | Window | Render buffer | Frames | FPS | Frame p95 (ms) | GPU mean (ms) | GPU p95 (ms) |
|---|---|---|---:|---:|---:|---:|---:|
| Close | 1920 × 1080 | 1920 × 1080 | 300 | 60.00 | 16.80 | 9.53 | 10.51 |
| Shoal with pulse, ribbon, and wakes | 1920 × 1080 | 1920 × 1080 | 120 | 60.00 | 16.90 | 4.70 | 5.09 |
| Close | 1920 × 1200 | 1920 × 1200 | 180 | 60.01 | 16.80 | 10.42 | 11.81 |
| Close, low-power mode, 384 fish | 1920 × 1200 | 996 × 622 | 90 | 60.01 | 16.80 | 2.15 | 3.28 |
| Close, adaptive | 1920 × 1080 | 1920 × 1080 | 180 | 60.00 | 16.80 | 9.20 | 9.41 |
| Ride, adaptive | 1920 × 1080 | 1920 × 1080 | 120 | 58.53 | 16.80 | 5.28 | 5.39 |

The native close view at 1080p averaged 1.09 ms of CPU time per frame. The longest of the 300 measured intervals took 17.0 ms. In the ride view, a single interval took 66.5 ms. The ride camera tracks the sixth fish of the second group with depth of field disabled; in the check capture, its center landed at −0.080 and −0.092 in normalized screen coordinates. Because the GPU timer reports asynchronously, sample counts can differ. Lens buffers occupied an estimated 21,178,264 bytes at 1080p. During the measurement run, the minified `engine/flock.js` entry including required internal helpers (with Three.js external) weighed 35,770 bytes, or 15,037 bytes gzipped.

The impulse test displaced 79 fish by more than 0.001 local units, with a peak offset of 0.191 units. Five resets preserved identical counts for programs, geometries, and textures. A forced context loss followed by restoration returned to 57 draw calls.

`checks/shoal-mobile.json` tests touch emulation in the same desktop browser at a device pixel ratio of 1.75. Across six landscape and portrait viewports between 320 × 675 and 844 × 390, all controls stayed inside the viewport. Dragging and two-finger pinch moved the paused camera. The system reduced-motion setting kept the simulation paused. `checks/shoal-fallback.json` verifies the simplified Canvas 2D view and a visible impulse when WebGL is disabled. These figures come from short windows on a laptop; performance on an actual mobile device remains untested.

A further run using the tech lab build options without the internal test hook is stored in `checks/shoal-release.json`. The combined runtime, camera, and scene averaged 59.34 FPS at native 1920 × 1080 over 180 independent browser intervals, with a 95th percentile of 16.80 ms and a longest interval of 50 ms. The on-screen readout reported 59 FPS, 0.99 ms CPU time, and 9.39 ms GPU time. While paused, switching to the ride view changed the center crop; after resetting again, its red-channel checksum over 256 × 256 pixels matched the original, and playback resumed cleanly.

The checksum for that run covers the JavaScript bundle at measurement time. Immediately afterward, optional object-motion capture in `LensPass` received an additional projection argument. The aquarium does not use that path. An in-memory control build using the previous call signature reproduced the recorded SHA-256 checksum exactly.
