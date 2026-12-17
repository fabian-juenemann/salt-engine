# Secondary view scheduling

Capture clocks, a priority queue and temporary draw substitutes reduce redundant mirror, glass and local reflection work.

## A train driver's display

An existing stage feeds an offscreen rear camera view. The mirror updates at the next rendered frame after a scheduled interval passes. The main canvas still follows the browser. Here `mirror` is an existing PlanarReflection and the camera matrices are current.

```js
import {CaptureClock, CaptureProxy} from 'saltkit-webgl/capture-cache'

const rate = new CaptureClock(18)
const lowDetail = new CaptureProxy().add(platform, {geometry:platformOutline})
function capture() {
  return mirror.capture(stage.renderer, stage.scene, stage.camera, rate.epoch + 1)
}
stage.use(() => {
  if (mirror.enabled && rate.due(stage.time, null, !mirror.ready)) {
    if (lowDetail.run(capture)) rate.mark(stage.time)
  }
})
```

`new CaptureClock(hz = 24, tolerance = 0)` accepts seconds. A time reversal or a true third argument to `due` bypasses the interval. Use `due(time, camera)` and `mark(time, camera)` to update immediately on a new eye, layer mask, pose or projection. A moving eye can then cause a capture every frame. For a strict secondary budget omit the eye in both calls. The optional tolerance advances eligibility slightly. `hz` is writable. `reset()` forgets the image and keeps the monotone epoch. Use separate clocks and targets for separately cached eyes. Each tracked clock lazily creates two matrices.

`CaptureProxy.add(mesh, {geometry, material})` borrows one or both replacements. `run(callback, value)` restores even after a thrown error. Keep it synchronous and avoid nested use. Match instance attributes, skinning, bounds and surface shaders. Use silhouettes smaller than a secondary texel for detail reduction.

## Light changes in a showroom

`BlendedProbe` accepts ReflectionProbe options. Assign each probe as a reflector and exclude its own receiver. The queue borrows probes and does not own the stage. Update once before the main draw, after lighting changes.

```js
import {BlendedProbe, ProbeQueue} from 'saltkit-webgl/capture-cache'

const left = stage.own(new BlendedProbe({position:[-2,1,0], size:64}))
const right = stage.own(new BlendedProbe({position:[2,1,0], size:64}))
const queue = new ProbeQueue([left,right])
stage.use(() => {
  queue.update(stage.time, {phase:skyPhase, rain, revision:displayRevision, animated:running})
  if (queue.next) queue.capture(stage.renderer,stage.scene)
})
```

Dirty probes win, then the greatest absolute phase and rain delta plus one for a changed revision. List order breaks ties. One slot draws all six faces and suppresses feedback between neighbours. Use `capture(renderer, scene, true)` for all due slots at startup or after `queue.reset()` on context restore. Use `queue.blending` and `queue.next` before capture to invalidate dependent views. While settling an on-demand stage, keep requesting frames until no enabled probe is dirty or holds `previous`.

Animation defaults to a 0.135 s interval and a 0.015 combined threshold. Set `animated:false` at rest for the final update. A 0.09 s fade needs a second cubemap and a second sample during the blend. Set `fade:0` for a single target. An optional positive `gain(phase,rain)` compensates radiance between updates, capped at double the configured power. The spare is released after 0.75 s of stable signal when sampled again, or immediately by `release()` or disabling the probe. `bytes` includes both targets when present. Dispose each probe once.

`scheduleGlass(stage, volume, {hz, active, changing, revision})` installs a stage task after prerequisite shadow and reflection tasks. The optional callbacks read booleans and a stable revision key. Bindings borrow the volume. Register the returned disposable with `stage.own` before registering the volume itself. At 24 Hz, changing backgrounds use absolute time bins and stop when `changing()` returns false. The underlying glass still responds to camera and mesh changes. A revision or context restore forces a refresh.

Check `node --test spec/capture-cache.test.mjs`, then compare probe counts, frame time, old reflections and the bytes after settling. Three documents [six-face capture](https://threejs.org/docs/pages/CubeCamera.html) and [renderer targets](https://threejs.org/docs/pages/WebGLRenderer.html).
