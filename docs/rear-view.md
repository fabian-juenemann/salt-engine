# Rear-view mirrors and live displays

Use `RearView` from `saltkit-webgl/rear-view` for a car mirror, a security screen or several displays showing parts of the same view. Each instance renders one secondary camera to one reusable color texture with depth. A panel samples a rectangle of that texture. Three visible panels need one secondary scene draw per update. Each rectangular panel still has a draw in the main view.

All crops share a viewpoint. A near object will have the same parallax in each crop. For a mirror that changes perspective with the viewer, see [planar reflections](lighting.md). For cameras at different locations, use separate feeds.

## Mount three mirrors on a car

Assume a WebGL `Stage` named `stage`, a vehicle group named `car` already in the scene, and a driver looking along local +Z with +Y up and +X to the driver's left. The coordinates below are in metres relative to the centre of the car at road level. Adjust them to your model. The built-in rear camera looks along local -Z. It follows the vehicle, independent of the driver's head.

```js
import {RearView} from 'saltkit-webgl/rear-view'

const rear = stage.own(new RearView({hz: 20, exclude: [car]}))
car.add(rear.camera)
rear.camera.position.set(0, 1.21, -2.2)

function mount(crop, x, y, z, width, height, yaw) {
  const panel = rear.add({parent: car, crop, size: [width, height]})
  panel.object.position.set(x, y, z)
  panel.object.rotation.y = Math.PI + yaw
  return panel
}

const left = mount('left', 1.03, 1.07, 0.53, 0.16, 0.081, 0.7)
const center = mount('center', 0, 1.37, 0.54, 0.26, 0.077, 0)
const right = mount('right', -1.03, 1.07, 0.53, 0.16, 0.081, -0.92)

const stopMirrors = stage.use(frame => rear.capture(frame))
```

Run the task after the vehicle and eye transforms are current and before the main draw. `capture` returns `true` only for a new image. A skipped refresh can still have `panel.ready === true`. The main render loop keeps its own cadence. For a Stage, `fps: 0` follows browser presentation and `hz` only schedules this feed.

Hide the whole feed outside the cockpit with `rear.enable(false)`. For a folding mirror, animate the parent hinge and call `left.enable(false)` when it closes. Use `left.enable()` to reopen it. The panel still draws its fallback paint when disabled. To hide its geometry too, set `left.object.visible = false`. For a camera cut, teleport or change of source layer contents, call `rear.invalidate()` before the next capture.

## Give the feed a budget

| Option | Default | Effect |
| --- | --- | --- |
| `width`, `height` | 416, 84 | Requested target dimensions, integers from 1 to 8192 |
| `maxBytes` | 524288 | Upper bound on logical color and depth storage |
| `hdr` | `false` | Request half-float color when available |
| `hz` | 20 | Refreshes per simulation second while visible, from 0 to 1000 |
| `minPixels` | 16 | Minimum clipped area of one aperture in physical square pixels |
| `layers` | Source camera mask | Capture bit mask, such as `1 << 2` for layer 2 |
| `exclude` | Empty | Objects and descendants to hide only during the feed draw |
| `scene` | Frame scene | Optional separate source scene |
| `camera` | 15.2° vertical perspective | Optional borrowed WebGL perspective or orthographic camera |

The target has no multisampling or mip chain. Allow four bytes per pixel for depth plus four for ordinary color or eight for half-float. The default 416 × 84 costs 273 KiB. `rear.setSize(240, 48, 96 * 1024)` requests a 90 KiB buffer in ordinary color. The feed fits both dimensions within the byte limit and the renderer texture limit, rounding down to whole pixels with a minimum of one. A limit must fit at least one pixel. `rear.width` and `rear.height` hold the request. `rear.report()` gives actual dimensions and logical bytes. Driver overhead, shadow maps, materials and scene assets are separate. On a driver without a supported half-float color buffer, the feed falls back to ordinary color. Inspect `rear.hdr` after binding the renderer.

A small target reduces pixel work. Geometry, lights and scene traversal still matter. Limit the source through layers, `rear.exclude(extraObject)` or a dedicated scene, following the selective rendering principle in [Babylon.js mirror textures](https://doc.babylonjs.com/features/featuresDeepDive/materials/using/reflectionTexture). When switching vehicles, use `rear.include(oldCar).exclude(newCar)` and reparent the camera. Registered display objects stay excluded to avoid feedback. Captures reuse existing shadows and leave shadow refresh to the main pass. Provide suitable lighting when using a separate scene.

`rear.setRate(0)` holds one image until reveal, rewind or invalidation. Returning to a visible feed after every panel disappeared causes a fresh capture. A skipped time interval never causes a burst of catch-up renders. The feed reads the frame's `time` in seconds and never creates a timer or requests a main frame. In an on-demand stage, request a draw when the feed should change.

## Fold a monitor or use another scene

Assume `roomB` is a populated Three.js scene and `lid` a mount in the visible main scene. Place the source camera and match its projection to the desired full image as in [Three.js render targets](https://threejs.org/manual/pages/rendertargets.html). The feed leaves a borrowed projection alone, including after a resize.

```js
import {PerspectiveCamera} from 'three'
import {RearView} from 'saltkit-webgl/rear-view'

const cameraB = new PerspectiveCamera(50, 16 / 9, 0.1, 45)
cameraB.position.set(2, 2.4, 3)
cameraB.lookAt(0, 1.2, 0)
const cctv = stage.own(new RearView({
  scene: roomB, camera: cameraB, width: 256, height: 144,
  maxBytes: 294912, hz: 8
}))
const screen = cctv.add({parent: lid, size: [0.32, 0.18], fallback: 0x070b0f})
stage.use(frame => cctv.capture(frame))

function setOpen(fraction) {
  lid.rotation.x = (1 - fraction) * Math.PI / 2
  screen.enable(fraction > 0.01)
}
```

A generated panel is an XY plane facing local +Z. Attach it through `parent` or add `panel.object` to the scene yourself. Its size defaults to the crop aspect by one unit. That size stays fixed as you change crops. `doubleSided: true` permits viewing the back. `tint` multiplies the sampled linear color. `fallback` is used while the panel has no live texture.

| Crop | Bottom-left UV | UV size | Horizontal flip by default |
| --- | --- | --- | --- |
| `'full'` | 0, 0 | 1, 1 | No |
| `'left'` | 0.606, 0.012 | 0.39, 0.976 | Yes |
| `'center'` | 0.224, 0.094 | 0.552, 0.812 | Yes |
| `'right'` | 0.004, 0.012 | 0.39, 0.976 | Yes |

Custom crops are `[u, v, width, height]` in the unit square. Use `flipX` or `flipY` in `add` or call `screen.setCrop([0, 0.5, 0.5, 0.5], false, true)`. This changes only the sampling transform. `screen.mapUV(u, v, out)` computes the same source point on the CPU.

### Existing display meshes

For an existing `Mesh` named `glass` with a custom `ShaderMaterial`, give the dimensions of its centred XY opening in local units before scale. Register its uniforms before the first compile.

```js
const display = rear.add({object: glass, size: [0.26, 0.077], crop: 'center'})
Object.assign(glass.material.uniforms, {
  rearSource: display.source,
  rearLive: display.live,
  rearRect: {value: display.transform}
})
```

`rearSource` is a `sampler2D`, `rearLive` a float and `rearRect` a `vec4`. Only sample if `rearLive > 0.5`. The UV expression is `rearRect.xy + uv * rearRect.zw`. The sampler becomes null on loss, while hidden or during the feed draw. Keep the uniform slots intact. This allows fingerprints, a rounded cutout or a Fresnel border in your own shader. The borrowed mesh and material remain yours.

### Displays baked into a larger mesh

A control panel or dashboard can share one mesh and material with its surrounding frame. When its display has no separate mesh, `bindPanel` mounts a geometry-free aperture for visibility. For example, an industrial console can show the left crop of a dedicated security camera feed.

```js
import {RearView} from 'saltkit-webgl/rear-view'
const feed = new RearView({exclude:[consoleRoot], hz:12})
const monitor = feed.bindPanel(consoleRoot, receiver, {crop:'left', flipX:false})
function beforeDraw(frame) { feed.capture(frame) }
```

Provide a borrowed `receiver` with local `center`, `normal` and `up` vectors, positive `width` and `height`, plus two lightweight setters. `setViewport(u,v,width,height)` receives a UV rectangle. Height becomes negative for vertical reversal. `setTexture(texture,flipX)` receives the horizontal reversal flag and a shared texture or null. Use null to activate a fallback. The setters should only write uniforms, without scene edits, rendering or throwing. The feed clears live references during the capture to prevent feedback. Skipped captures with unchanged visibility and crop produce no setter calls. Changing the crop or toggling visibility can still rebind the texture.

The aperture inherits parent transforms. Its initial axes and dimensions are copied. Move `monitor.object` to animate a rigid mount or rebind after changing size. `feed.remove(monitor)` or `feed.dispose()` detaches only the generated aperture. The display, its material and parent remain yours. Check the five skipped updates and visibility transitions in `node --test spec/rear-view.test.mjs`.

## Visibility and instance selection

The feed checks attachment to the current display scene, the main camera's layer mask, visible ancestors, material visibility and facing. It clips each opening against all six planes before projecting to the current viewport. Edge-on, fully clipped, too small and disabled panels contribute no draws to the feed. A wall, depth occlusion and custom fragment discards are outside this test. Use `panel.enable(false)` for known obstructions.

When the main view culls instances, keep vehicles behind the driver in the secondary view. Replace the one-call task with the following split step. Assume `rearBatch` is a dedicated `InstancedMesh` in the source scene and `traffic` contains world-space `worldSphere` bounds plus a local `matrix` for each batch entry.

```js
stage.use(frame => {
  if (!rear.prepare(frame)) return
  let n = 0
  for (const car of traffic) {
    if (rear.frustum.intersectsSphere(car.worldSphere)) {
      rearBatch.setMatrixAt(n++, car.matrix)
    }
  }
  rearBatch.count = n
  rearBatch.instanceMatrix.needsUpdate = true
  rearBatch.computeBoundingSphere()
  rear.render()
})
```

`prepare` returns the capture-camera snapshot only if a draw is due. Its [Three.js frustum](https://threejs.org/docs/pages/Frustum.html) is in world coordinates. Give the batch enough capacity and put it on a layer visible only to the rear camera. If reusing a main batch, restore its selection before the main draw. Consume `render()` in the same frame and avoid recursive rendering from scene callbacks. A custom loop may pass `{renderer, scene, camera, time, frame}` in place of Stage. Put capture before per-display scissor overrides. Standard WebGL depth and one main camera are supported. Array cameras and reversed depth are unsupported.

## Warm, restore and release

Once the source geometry, lights and materials are ready, warm it during loading. This is the one explicit operation that draws even with hidden panels. The main scene has its own output transform and warm-up.

```js
import {settled} from 'saltkit-webgl/runtime'

const loading = new AbortController()
const signal = loading.signal
if (await rear.warmup(stage, {signal})) {
  await stage.warmup()
  await settled(stage.renderer, {signal, timeout: 2000})
}
```

The feed selects the real target while [Three.js compiles](https://threejs.org/docs/pages/WebGLRenderer.html) and releases the binding before awaiting links. [Parallel compilation](https://developer.mozilla.org/en-US/docs/Web/API/KHR_parallel_shader_compile) can avoid blocking while checking readiness. The feed then submits an actual offscreen draw to exercise first-use paths such as ANGLE with D3D11. `settled` optionally checks a [WebGL fence](https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/fenceSync) outside the frame loop. Warm-up does not guarantee that future material variants will be ready.

Warm-up counts separately in `warmups`. It never publishes an image. An abort rejects the promise. Context loss, disposal or invalidation cancel a pending warm-up with `false`. [Restored WebGL contexts](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/webglcontextrestored_event) require fresh GPU resources. The feed drops stale images and its next visible capture repopulates the target. For a large scene, hold playback and repeat warm-up after restoration.

Call `rear.trim()` to shrink a long-hidden feed to one pixel. The next visible capture restores its budget. The texture object stays stable. `rear.remove(left)` releases just one registration. When replacing a feed, call `stopMirrors()` and `rear.dispose()`. `stage.own` also disposes the feed when the Stage ends. Auto-created panels and the internal camera detach from their parents. Borrowed objects remain attached. Use a separate feed for each renderer.

To verify a scene, watch `rear.report()`. Three visible mounts should increment `count` together. Fold all mounts and advance main time to verify the count stays fixed. Look at a vehicle moving past the driver's left side and verify it appears first in the correct mirror. After a restore, check that `ready` returns only after a new capture.
