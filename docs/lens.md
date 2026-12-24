# LensPass

Use one pass per perspective view. It owns the color, scene depth and optional post-processing targets. The caller owns the renderer, scene, camera, atmosphere, droplets, object tracker and optional output. The stage must use WebGL 2, conventional depth and finite near and far planes.

## Quick rules for Stage and standard Three.js

- **Works directly with standard Three.js scenes:** `MeshStandardMaterial`, `PCFShadowMap`, `renderer.localClippingEnabled`, custom GLSL sky domes, `CanvasTexture` and `GLB` models render cleanly into `LensPass` without modifying materials.
- **No double tonemapping:** Keep `Stage` on its default `linear: false` (`ACESFilmicToneMapping`). Three.js skips tonemapping when drawing the scene into `lens.main` (an offscreen linear HDR target) and applies ACES tonemapping exactly once in `LensPass`'s final screen shader. Do **not** set `linear: true` unless supplying a custom `output` shader.
- **Automatic lifecycle:** Assign `stage.pass = lens` and `stage.own(lens)`. `Stage` automatically calls `lens.render(stage)`, forwards `lens.resize(w, h)` on `autoResize` / adaptive scaling, and disposes `lens` on `stage.dispose()`. See recipe `performance-cinematic-lens` for a ready-to-paste `Stage + LensPass + LensGlare` setup.

## Walking camera

This example runs in a browser with the local package and its Three.js peer. Drag to turn and use WASD to move. The box has a matching collision shape.

```js
import { BoxGeometry, Mesh, MeshBasicMaterial } from 'three'
import { Input, LensPass, Stage, Walk, WalkWorld } from 'saltkit-webgl'

const canvas = document.body.appendChild(document.createElement('canvas'))
canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%'
const stage = new Stage({ canvas, fps: 30, measure: true })
const geometry = stage.own(new BoxGeometry(2, 2, 2))
const material = stage.own(new MeshBasicMaterial({ color: 0x55ad92 }))
const box = new Mesh(geometry, material)
box.position.set(0, 1, -4)
stage.scene.add(box)
const world = new WalkWorld()
world.block('box', { min: [-1, 0, -5], max: [1, 2, -3] })
const input = stage.own(new Input(canvas, { touch: 'split' }))
const walk = stage.own(new Walk(stage.camera, {
  world, feet: { x: 0, z: 0 }, bob: .026, lean: .015
}))
const lens = stage.own(new LensPass(stage.renderer, {
  bloom: null, temporal: true, autoExposure: { minEV: -2, maxEV: 2 },
  distortion: .08, sharpness: .28, shutter: .18,
  reducedMotion: walk.reducedMotion
}))
stage.pass = lens
stage.start(dt => walk.update(input.frame(), dt))

function resetView() {
  if (walk.teleport({ x: 0, z: 0 }, 0, 0)) lens.cut()
}
function closeView() {
  stage.dispose()
  world.clear()
  canvas.remove()
}
```

[Walk](walk.md) controls eye height, lateral sway and roll. Set both `walk.reducedMotion` and `lens.reducedMotion` when the preference changes. This suppresses body motion and shutter streaks while keeping the focus plane and antialiasing. [Input](input.md) also supports keyboard and gamepad look.

### Crossing a pool surface

This variation assumes the scene supplies the water and its reflections. The camera walks down a ramp under a flat surface at world Y = 0. In the example above, import `Droplets` from the package, replace the `WalkWorld` declaration with the following lines and include `droplets` in the `LensPass` options.

```js
const world = new WalkWorld({
  ground: x => -.4 * Math.min(6, Math.max(0, x - 2))
})
const droplets = stage.own(new Droplets({ low: true }))
```

Use the following frame callback in place of the earlier `stage.start` call. A small gap between the entry and exit heights prevents repeated splashes as the head moves. Crossing the surface clears the image history while the eye continues adapting to the new light. A teleport still needs `lens.cut()`.

```js
let immersed = false
stage.start(dt => {
  walk.update(input.frame(), dt)
  const y = stage.camera.position.y
  const next = immersed ? y < .04 : y < -.04
  if (next !== immersed) {
    immersed = next
    lens.temporal?.reset()
    if (immersed) droplets.clear()
    else if (!walk.reducedMotion) droplets.splash(.5, .28, .8)
  }
  const warmth = immersed ? -.33 : 0
  lens.grade.z += (warmth - lens.grade.z) * (1 - Math.exp(-8 * dt))
  droplets.update(dt, {
    width: stage.dimensions.x, height: stage.dimensions.y,
    roll: stage.camera.rotation.z
  })
})
```

## Frame order and ownership

Before calling `stage.start`, assign `stage.pass = lens` and optionally run `await Promise.all([stage.warmup(), lens.warmup(stage)])`. The stage prepares scene programs for the linear target. The lens prepares all configured fullscreen programs, including dormant effects, and the final transform for the current destination. Both calls restore the render target before waiting. Neither advances the camera history, exposure or frame count.

For a display that supports extended output, awaiting the presenter's `ready` promise first lets the lens prepare both screen variants. A normal SDR display only needs the SDR variant. Shader preparation does not upload all geometry and textures, initialize every target, compile optional actor markers or draw a hidden frame. Changes to uniforms such as a light's color and intensity use the same programs. A different light count, material definition or output space can require new programs.

1. Update the world, camera, reflection targets and shadows. `stage.pass = lens` lets the stage call `lens.render(stage)` once per view.
2. The lens draws the scene into a linear color target with shared depth. An optional object mask uses the same projection. The lens restores both camera matrices even on failure. Optional temporal antialiasing (TAA) resolves ungraded color.
3. Optional atmospheric scattering, exposure metering and highlight extraction use separate small targets. The final pass applies optics, grading and the output transform. An existing render target, cube face, mip level, auto-clear setting and XR flag are restored.
4. Call `lens.cut()` before drawing a teleport, seek or hard cut, even when the new shot reuses the same camera pose. The first sample is centered, the shutter closes and the meter starts at the new scene's target. The selected aperture still applies. Camera or scene replacement, a rewind, a time gap over 135 ms, a translation over two world units or a turn of roughly 30 degrees between consecutive draws also resets history. A single 180° turn triggers this reset. A smooth pan of 180 steps at 1° each preserves history. A resize restarts spatial history and preserves the adapted EV. Context restoration clears both.
5. On a continuous stage, normal motion needs no extra calls. For an on-demand stage use `stage.request(17)` after a change to collect two whole jitter cycles after the centered sample. If calling `render` manually, pass `time` in elapsed seconds to advance exposure adaptation. Call `stage.dispose()` to release a pass registered with `stage.own`. Otherwise call `lens.dispose()` yourself.

## Options and controls

| Constructor option | Default | Operation |
| --- | --- | --- |
| `hdr`, `packed` | `true`, `true` | With float render targets, use R11G11B10F or set `packed: false` for RGBA16F. An unsupported or disabled HDR path uses RGBA8 and clips values above one. |
| `temporal` | `false` | `true` or `{ history: .94, jitter: 1, compact: true }`. Compact defaults to the active packed setting. |
| `temporal.motion` | `null` | Borrow an [ObjectMotion](#moving-objects) tracker to correct motion on selected opaque surfaces. |
| `autoExposure` | `false` | `true` or `{ key: .18, minEV: -3, maxEV: 3, speedUp: 2, speedDown: 5 }`. |
| `exposure` | 1 | Linear multiplier on top of adaptation. A value of 2 adds one stop. |
| `sharpness` | 0 | Local contrast gain from 0 to 1, limited by neighboring colors. Applied after history accumulation. |
| `distortion` | 0 | Inverse radial coefficient from -0.3 to 0.5. Positive bends straight lines outward. |
| `focus`, `aperture` | 6, 0 | Focus distance along the optical axis in world units. Aperture is the blur radius in render pixels at infinity. |
| `shutter`, `reducedMotion` | 0, `false` | Fraction of the preceding camera displacement, limited to 0 through 2. Reduced motion closes the shutter. |
| `maxBlur`, `maxMotion`, `taps` | 15, 34, 10 | Maximum defocus radius and shutter displacement in pixels. The spiral kernel uses 1 through 40 samples. |
| `blurScale`, `blurPrefilter` | 1, `false` | Set scale to 0.5 for quarter-pixel-count integration. Optional prefilter stores combined light and inverse depth before wide sampling. Both require internal HDR. |
| `nativeShutter` | `false` | With half-size blur, keep full-size shutter sampling while the aperture is closed. Opening the aperture combines both effects at the selected scale. |
| `atmosphere`, `scale` | `null`, 1/3 | Borrow an Atmosphere. Scale multiplies each dimension of the scattering target. |
| `droplets` | `null` | Borrow a screen-space lens layer. Update it before drawing. The layer runs in both final shaders, without an extra fullscreen draw. |
| `bloom`, `threshold` | .16, .86 | Set bloom to `null` to omit the target or 0 to skip extraction until needed. |
| `contrast`, `saturation`, `warmth`, `vignette` | 1, 1, 0, 0 | Update `lens.grade.set(contrast, saturation, warmth, vignette)` at runtime. |
| `output` | `null` | Optional [display output](hdr.md). Normal rendering uses the renderer's tone mapping and color space. |

Change `focus`, `aperture`, `shutter`, `sharpness`, `distortion`, `exposure`, `reducedMotion` or `bloom` directly. `lens.focusAt(camera, worldPoint)` selects the plane through a target. Focus uses axial distance even off center. With the optional half-size path, footprints up to 1.75 pixels retain full sampling. A smooth transition ends at 3.25 pixels. Depth-aware reconstruction protects edges. Very fine patterns and rapid movement can still differ visibly from full resolution.

Set `lens.trimFinal = true` to save time in the final pass on integrated GPUs. The full program holds every feature behind a branch, so switching one on needs no compile, but such a GPU pays for the size of the program even while the branches are closed. With this option the pass draws with a program that holds only the features in use. The formulas and texture reads of the features in use stay the same. A set of features has to last for 12 frames before its program compiles in the background. The full program draws until then, and in the frame a feature is switched on. Photos and browsers without `KHR_parallel_shader_compile` keep the full program, and so does a program that fails to link. `lens.trimmed` tells whether the last frame used a trimmed one. In one view of a galaxy survey at 1920 x 1080, a trimmed pass with sharpening took 2.32 ms on a Radeon 740M at 800 MHz, 2.49 ms at the 95th percentile.

Only shader code of the engine is trimmed: the final pass as `LensPass` writes it, also with the edits of `LensGlare`, `SoftGlow` and `ShadowToe`. A material that replaces `lens.final` is trimmed as well if it takes over this code, its defines, its uniforms, its blending and all other settings. Everything else keeps the full program: droplets, a custom output, a changed shader, an `onBeforeCompile`, a stencil test, a uniform with `needsUpdate = false` (it stays at the value it has at that moment), or a renderer that draws canvas passes into a buffer of its own.

### A still image at rest

`StillImage` lets a view that stands still settle into the mean of 13 frames, each shifted by a fraction of a pixel. Edges, thin lines and small lights then get the light of the whole pixel. The Stage draws one of these frames per display frame and stops after the last one.

```js
import { StillImage } from 'saltkit-webgl/still-image';

const still = stage.own(new StillImage(stage));
await still.prepare(); // while the application loads
stage.start(dt => {
  if (!still.count) time += dt; // all frames of one picture show one moment
  placeCamera();
  stage.continuous = moving;
  still.update(!moving);
});
```

Pass `true` only while nothing moves, loads or fades. Every `stage.request()`, a cut, another size and a changed camera show the live picture in the same frame, and the next rest starts again. The first frame of a picture has no shift and looks like the live one, so nothing jumps on the way in. Only [steady and even points and lines](steady-marks.md#with-a-still-image) change there, because the mean smooths them.

The mean is taken after glow and tone mapping, in the linear light of the display. It is the mean of the live pictures, so a view does not get brighter or darker while it settles. A mean of the scene light before the glow or before the tone curve makes small stars fainter. A slight sharpening grows with the mean and gives detail on surfaces the strength it has in a live frame. The dither comes last.

One half-float buffer of the size of the canvas exists while the picture settles (`still.bytes`). It is free again after the last frame. Without `EXT_color_buffer_float` or `EXT_color_buffer_half_float` the picture stays live. It also stays live with grain, a curtain, a custom output, temporal antialiasing, or a final material with its own `onBeforeCompile`. Without `KHR_parallel_shader_compile` only `prepare()` compiles, so that a rest never blocks the first input. Pass a material to `prepare(material)` if the application swaps `lens.final`.

`still.take()` draws the finished picture at once for a saved image. It leaves out the Stage step and the tasks of `stage.use()`, so draw one frame before it. Effects of your own that read the depth can use `lens.jitter`, the shift of the frame in render pixels.

The radial map uses squared radius relative to the sensor's half diagonal. It crops positive distortion to keep all samples in range. For picking, pass the displayed normalized device coordinates through `lens.sourceNDC(ndc, reusableVector)` before `raycaster.setFromCamera`. This is a one-coefficient radial approximation. It does not model a specific body camera. Pointer mapping deliberately ignores transient droplets.

The optional droplet layer supplies `glsl` and `uniforms`. Its GLSL function `vec4 saltDroplets(vec2 screenUV)` returns a two-component displacement in UV units, a light multiplier and an additive light value. The dry value is `vec4(0., 0., 1., 0.)`. The gain and additive light apply before grading. The scene meter and history stay clean.

## History and exposure

The eight-point jitter sequence sums to zero. Both resolved images lie on unshifted pixel centers. The shader maps current depth through the current inverse and previous view-projection matrices, compares logarithmic depth, checks both sides of silhouettes and bounds history by the new color neighborhood. Five taps reconstruct moving samples. The default motion estimate follows the camera. Independently animated surfaces can still leave trails. Track important objects or try a shorter history such as .7 for rapid animation. Scattering and grading stay outside the feedback loop.

The jitter pattern and history weight advance per rendered frame. At a fixed weight of .94, a contribution halves in about 11.2 frames before any motion or color rejection. That takes 187 ms at 60 fps, 124 ms at 90, 93 ms at 120 and 78 ms at 144. The shutter uses the displacement since the preceding draw. Walking speed, turn rate and exposure adaptation use elapsed seconds.

Set `lens.temporal.enabled = false` to release both history targets when temporal processing was configured. Re-enabling starts centered. If the option was omitted, `lens.temporal` is null. Likewise `lens.autoExposure.enabled = false` returns to the manual gain. Use `lens.autoExposure.reset()` to start the next metered frame at its own target. Valid history is in [0, 1), jitter in [0, 1], and EV bounds in [-15, 15].

The GPU meter evaluates 96 fixed, center-weighted samples of linear luminance including atmospheric light. It limits each sample to the range from 1/4096 to 256, takes the weighted mean in log2 space, subtracts that from the key's log2 value and clamps the result in stops. `speedUp` raises gain in the dark and `speedDown` lowers gain in bright light. Rates are positive inverse seconds. Adaptation follows `1 - exp(-rate * dt)`. Very small highlights can fall between samples. Two RGBA8 pixels hold the current and target EV in alternating buffers at 1/2048 stop resolution.

For a [still photo](photo.md), capture exposure explicitly when matching the view. Rendering never reads the meter back to the CPU. The opt-in snapshot is asynchronous.

```js
import { capturePhoto } from 'saltkit-webgl'
const { gain } = await lens.readExposure(stage.renderer)
const photo = await capturePhoto(stage, {
  width: 1920, height: 1080, samples: 8,
  exposure: gain * stage.renderer.toneMappingExposure
})
```

The photo pass has its own sampling and output. This example transfers exposure only. The optional LensPass output contract supplies GLSL `vec4 saltOutput(vec3 linear)` and optional uniforms. Its input is exposed linear sRGB before the renderer's output transform. `present(renderer, draw, hdr, stage)` is called only for a screen render. With `usesSDRShader: true`, `draw(true)` uses the custom transform and `draw(false)` uses the standard one. Offscreen draws then use the standard transform. The internal `lens.hdr` flag describes render-target precision. Display capability is determined separately.

## Moving objects

When an object moves in front of a detailed background, camera motion and a depth comparison can accidentally reuse old colors. `ObjectMotion` adds an optional label mask and a previous pose for each selected rigid mesh. It uses no pixel readback. A lens with ordinary `temporal: true` has no object targets, extra draws or object shader code.

To try it with the walking example, add these lines before constructing the lens. Change the lens option to `temporal: { motion }`. The floating box is a visual marker with no collision shape.

```js
import { ObjectMotion } from 'saltkit-webgl/velocity'

const motion = stage.own(new ObjectMotion({ capacity: 16 }))
const marker = new Mesh(geometry, material)
marker.scale.setScalar(.3)
marker.position.set(0, 1.4, -2.45)
stage.scene.add(marker)
motion.track(marker)
stage.use(({ time }) => {
  marker.position.x = 1.2 * Math.sin(time)
  marker.rotation.y = .8 * time
})
```

Choose the registration that matches the animation.

| Registration | Use | Work on an active frame |
| --- | --- | --- |
| `motion.track(mesh)` | A rigid opaque mesh, including one attached to a moving parent | One marker draw. The shader maps visible points to the previous pose. |
| `motion.track(mesh, { reactive: true })` | An animated surface, such as a scrolling texture | One marker draw. The shader uses the centered current sample and rejects older color. |
| `motion.track(skinnedMesh)` | A skinned mesh, morph target or entire InstancedMesh | Reactive automatically. The draw follows the current skin, morph weights or instance buffer. Instances can be reordered. |
| `motion.cover(root, localBox)` | An articulated rig or compact crowd under one Object3D | One reactive box draw. The visible scene depth must lie inside the supplied local Box3. |

Use one tracker per lens. Capacity counts meshes and boxes together, defaults to 12 and accepts integers from 1 to 32. A full tracker throws on registration. An InstancedMesh uses a single slot. The tracker copies a box's coordinates when registered. Fit the box around the full animated extent, including attachments. Every opaque surface inside the volume loses temporal accumulation. A nearby wall inside an oversized box can shimmer. Transparent particles and effects that do not write scene depth need separate handling. A custom vertex shader that changes positions can use a box if the ordinary geometry would not match its outline.

Apply motion and skeleton updates before rendering. Keep the same object identity while an actor moves. Use `motion.remove(source)` before replacing or disposing of an actor. A newly assigned slot ignores its predecessor's color. `motion.clear()` removes every registration. The following resolve can still reject the old silhouettes, then frees the masks. `motion.reset()` clears pose and temporal color history. Use `lens.cut()` for a new shot. Disabling the temporal pass releases both color and mask targets. If you manage lifetimes manually, dispose the lens and then the tracker. Borrowed meshes, skeletons, materials and instance buffers stay with the caller.

### How the correction works

The current and previous labels occupy separate channels of one RG8 target, one byte each. A marker draw enables writes to one channel and compares its depth with the visible scene. A hidden marker preserves the label already present at that point. All channels are writable again before the resolve. When the camera and every rigid registration remain still, the last mask can be reused. A reactive object can deform with a stationary root and still needs a fresh mask.

For a moving rigid object, the previous clip point is `P_old × MV_old × inverse(MV_now) × inverse(P_now) × clip_now`. The two projection matrices exclude the sample offset. The model-view matrices include the full parent hierarchy and are computed in JavaScript before uploading the combined transform. This avoids inverting a view-projection matrix with a very large translation. The previous pose advances only after the resolve succeeds.

The shader checks both labels and depth. At a steep viewing angle a continuous local depth slope can explain a larger difference. At a thin silhouette a neighboring foreground label can supply motion when the subpixel offset points away from the contour. For a sideways or inward offset, the projected center must also carry the correct label in the previous frame. A different actor at the projected position rejects the match. The current neighborhood limits the returned color. Repeated fractional resampling favors a centered estimate from the current pixels. The shutter continues to follow the camera only.

## Image storage

The following target budgets use 1920 × 1080 render pixels, no bloom and no atmospheric target. Choose a smaller render size or leave temporal processing off when memory is tight.

| Configuration | MiB |
| --- | ---: |
| Packed HDR scene and depth | 15.82 |
| RGBA8 scene and depth, with RGBA8 history | 31.64 |
| Packed HDR scene and depth, with compact history | 39.55 |
| Packed HDR scene and depth, with RGBA16F history | 47.46 |
| Full RGBA16F scene and history, plus depth | 55.37 |
| Additional target for `blurScale: .5` | 3.96 |
| Additional target for `blurPrefilter: true` | 3.96 |
| Additional RG8 target with object tracking | 3.96 |

Metering adds eight bytes of image storage. The optional blur targets are included in the estimate even when inactive. A stationary camera with a closed aperture skips the blur draws. The packed history uses separate radiance and depth attachments. To save more memory, set a lower pixel ceiling on the stage. At 1280 × 720, the compact temporal configuration requires 17.58 MiB.

## Test protocol

Run `node --test tests/lens-pose.test.mjs tests/still-image.test.mjs` for camera pose reuse and still-image settling checks. The measurements below were recorded from a native 1920 × 1080 browser test chart with analytic sinusoidal bars, a tilted occluder, moving edges and high-frequency patterns, reading diagnostic pixels outside the timed loops, plus an independent paced walk with two planes, camera roll, a cut and reduced motion. GPU times cover all draws in each test image. `lens.bytes` estimates target storage, excluding driver alignment, the display, scene assets and process memory.

### Reading the results

- A CPU test simulates 60, 90, 120 and 144 Hz, each unrestricted and paced at 30 and 60 fps. Two seconds of diagonal walking cover 3.135 m at the default acceleration. A one-second turn then adds .5375 radians. The test checks projected points, each full jitter cycle and the meter coefficients. It does not measure a high-refresh display.
- The bars use horizontal and vertical frequencies of 0.21 and 0.04 cycles per pixel for the detail test, then 0.65 and 0.26 for the aliasing test. The reference integrates each sinusoid over a pixel. Error is root mean square (RMS) on a 0 to 255 linear scale. A modulation of 1 matches the integrated reference. Eight-phase ranges include the less favorable samples.
- For the edge test a tilted plane occludes a black wall. The reference integrates 64 horizontal strips per pixel. The separate disocclusion test moves either the camera or a red post covering alternating red and green bars. It counts a ghost when a newly visible green pixel differs by more than four code values.
- Optical comparisons include the preceding Salt shutter kernel, the current full-size implementation and two optional half-size paths. A 40-tap full-size calculation is an additional comparison with finer sampling. It is still an approximation. The test stresses motion through the previous camera plane and compares the high-frequency chart separately.
- The timed comparison rotates render order, discards ten warmup rounds and measures 80 rounds per configuration. GPU times use `EXT_disjoint_timer_query_webgl2` when available. `submit` measures JavaScript submission. The test keeps several passes live at once to alternate between them. Each separate walk has one pass. One uses a 30 Hz target like the example above. The other follows the browser's animation cadence, the default for Stage. Neither test represents an entire application or a physical HDR display.

### Results on the development laptop

The 13 December 2026 run used headless Chrome 158, ANGLE on Direct3D 11 and the integrated Radeon 740M. The browser reported AMD device 0x15BF. The drawing buffer and viewport were both 1920 × 1080 with a pixel ratio of 1. Adaptive resolution was off.

Both walks used five draws, two surfaces, compact TAA, automatic exposure, .08 distortion, .28 sharpening and .18 shutter. Lens targets occupied an estimated 39.55 MiB. In the paced walk, peak vertical displacement was 25.6 mm and peak roll was 0.016 radians. Both fell to zero in reduced motion mode.

| Walk | Frame intervals | Mean fps | Minimum frames in one second | Frame p95 / max ms | GPU median / p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Unrestricted | 192 | 60.00 | 59 | 16.8 / 17.1 | 5.36 / 9.01 |
| Paced at 30 Hz | 96 | 30.00 | 29 | 33.5 / 33.7 | 5.51 / 8.82 |

The report includes the consecutive intervals between rendered animation frames. The 30 fps budget is 33.333 ms with a separate tolerance of .667 ms. The unrestricted walk had 0 intervals over the strict budget and 0 over 34 ms. The paced walk had 36 and 0 respectively. A one-second window can contain 29 frames at this cadence. The GPU returned 191 and 95 timings respectively.

| Test chart configuration | Draws | Median GPU ms | 95th percentile GPU ms |
| --- | ---: | ---: | ---: |
| Packed scene and standard output | 3 | 1.09 | 5.67 |
| Automatic exposure | 4 | 1.29 | 13.28 |
| Compact TAA | 4 | 3.99 | 17.35 |
| RGBA16F history | 4 | 4.24 | 15.23 |
| Compact TAA, exposure, distortion and sharpening | 5 | 4.63 | 16.17 |
| Previous full-size blur | 3 | 7.43 | 14.92 |
| Full-size blur | 3 | 7.50 | 9.85 |
| Half-size blur | 4 | 4.13 | 5.58 |
| Half-size blur with prefilter | 5 | 3.25 | 12.07 |

Each row includes scene rendering and final output. Each configuration returned at least 80 valid GPU timings. Half-size integration saved 45% of total median GPU time in the blur comparison. With the optional prefilter, the median saving reached 57% in this run. Higher percentiles varied across runs. With combined defocus and motion, half-size versus full-size structural similarity (SSIM) was .975 for wide patterns and .614 for the finest patterns. Use full resolution for critical line work. With `nativeShutter: true`, every tested pixel matched full-size sampling for a pan with a closed aperture and half-size sampling for combined motion and defocus. This held with and without the prefilter.

#### Shader preparation

The warmup check counts actual WebGL program links in 16 frames. It turns on bloom, scattering and a half-size aperture after two frames, changes the intensity and color of a directional light twice and cuts the camera. The last column gives the higher of the two JavaScript submission times for the light changes. Readback follows each draw outside its submission timer.

| Path | Links during preparation | Links during draws | Preparation ms | First submission ms | Effects enabled ms | Light change ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Prepared SDR | 8 | 0 | 109.5 | 6.2 | 3.5 | 0.4 |
| Direct SDR | 0 | 7 | 0.0 | 9.7 | 6.9 | 0.3 |
| Prepared with both transforms | 8 | 0 | 109.3 | 3.7 | 2.7 | 0.4 |

The runs share a browser and driver cache. The first run includes preparation of the scene material, which the next two reuse. The timings are diagnostics for this sequence. The direct and prepared SDR paths produced identical 64 × 64 center crops on all 16 frames. The third path switched to a test output shader for four frames. Its other 12 crops matched SDR. The test also verified the render target, viewport, scissor and scissor enable flag after preparing an offscreen transform.

#### Image quality

| Camera pan in pixels per frame | Single sample alias RMS | Compact TAA alias RMS | TAA range over eight phases | Detail modulation with TAA |
| ---: | ---: | ---: | ---: | ---: |
| 0 | 46.38 | 4.62 | 2.40 to 7.09 | .990 |
| .25 | 46.35 | 30.78 | 11.21 to 45.71 | .961 |
| 1.5 | 46.36 | 28.18 | 22.07 to 37.48 | .955 |
| -6 | 46.38 | 20.43 | 3.40 to 30.37 | .991 |

The stationary silhouette error fell from 32.92 to 6.21 RMS. The ten pan trials ranged from 8.71 to 22.11 RMS, averaged over eight phases for each speed. None of the 11,520 newly uncovered samples in the three red and green tests exceeded the ghost threshold. Fine patterns still varied across phases, particularly under slow motion.

On six ordinary optical comparisons, the current full-size blur differed from the previous kernel by at most one code value. When a point passed through the previous camera plane, the old shutter switched off abruptly. Across that boundary, the frame difference fell from 67.30 to .005 RMS. A hard cut immediately restored focused detail contrast from .045 to .422 in the panning test.

A separate light step from .045 to .72 moved the target from +2.002 to -1.998 EV. With adaptation, the meter reached -1.971 EV after one second. A cut reached -1.998 EV on the first frame and held that value on the second. Restoring a lost WebGL context started a fresh centered sample with the shutter closed. After disposal the test renderer reported zero textures and zero geometries.

### Moving object tests

The measurements below used the same laptop and WebGL path as the lens measurements, comparing reference images, camera-only TAA and tracked results at 1920 × 1080 (except for a 1600 × 900 contour test and a 640 × 360 context restoration test).

The figure wears a high-frequency grid in front of a striped wall. One sleeve follows two bones, the visor changes shape and two instanced panels switch buffer positions every frame. The reference averages a 4 × 4 grid of samples at the final pose. Lower RMS is better. The tracked column uses three rigid registrations and three reactive ones. The box column uses a single reactive volume. The single-sample column has no TAA.

| Region | Single sample | Camera only | Tracked | Box |
| --- | ---: | ---: | ---: | ---: |
| All visible actor samples | 20.71 | 76.80 | 14.89 | 31.00 |
| Torso | 9.96 | 85.49 | 4.45 | 37.99 |
| Turning shoulder | 27.46 | 68.12 | 16.95 | 19.81 |
| Skinned sleeve | 27.80 | 65.26 | 23.41 | 23.41 |
| Morphing visor | 16.35 | 38.48 | 14.65 | 13.08 |
| Reordered instances | 35.79 | 82.69 | 26.91 | 26.91 |
| Inner silhouette pixels | 20.01 | 48.13 | 18.90 | 17.38 |

For a foreground figure with a detailed rigid body, use individual registrations. The box reduced trails compared with camera-only motion, yet gave more error on the torso than a single sample without TAA. On the sleeve and moving instances the two tracking methods gave the same RMS.

With jitter disabled, the mask for each part agreed with independently drawn flat labels on all 126,694 visible actor pixels. A separate diagnostic moves one-pixel black and white stripes exactly one pixel per frame for 80 steps. With camera motion alone, Michelson contrast fell to 5.88%. The measured red levels of 120 and 135 match the independent prediction. For each of 80 steps, the prediction applies the weight `min(.94, i / (i + 1))`, rounds each result to six fractional bits of the R11F significand, then converts the final levels to bytes. Tracking retained 100%. The two depth layers in the wall test differ by just .008 world units at a distance of 8. After one, two and four frames, the uncovered area had mean absolute errors of 115.75, 105.92, 90.83 with camera-only motion. Each tracked result matched the reference. Crossing two actors and reusing a slot in the same frame also matched the reference.

The independent sinusoid test integrates a moving and rotating pattern over each square pixel while the eye pans. Eight phases gave 58.39 RMS with camera-only TAA and 2.08 with object motion. Varying the depth, zoom, near and far planes gave 2.03 with compact HDR history, 1.95 with RGBA16F history and 1.75 in the RGBA8 fallback.

At a world offset of 100,000 units, the first contour test moves the foreground by (+3.3, -0.7) pixels and the eye by 1.5 pixels horizontally per frame. The red channel measures coverage independently of the green and blue checker pattern. Exact area integration gives the reference. One-pixel strands improved from 84.77 to 44.68 RMS. A wider outline improved from 94.46 to 27.47. Across four directions and speeds, 128,047 samples were more than half covered in the previous frame, fully uncovered in the current one and at least 1.5 pixels from the current edge or strand center. Their maximum remaining red value was 0.

The oblique test alternates a white prior with black and white rows on a moving plane. A brighter result in a black row, above the maximum expected from spatial filtering alone, indicates use of the white history. At 0°, 75°, 82° and 88°, 343,728 of 343,728 interior samples used that history. The test compares the mask with the unfiltered scene color and depth. Across 706,272 covered samples, there were 0 missed labels and 0 extra labels at the edges.

The overlap test places a tilted card in front of a wall. It moves a reactive box and an unregistered occluder across both. The scene color stores the expected label. Across 1,880,064 samples with both orders of the two rigid draws, the test counted 0 disagreements.

The early two-target R8 implementation occasionally left extra labels at grazing angles on this laptop. The shared RG8 design uses the same nominal storage. The test tears down and recreates the targets for 4 additional runs. Including the first pass, it checked 3,531,360 covered plane samples and 9,400,320 overlap samples. No labels were missing, incorrect or outside the visible surfaces.

#### Cost on the integrated GPU

The figure comparison alternates 64 measured rounds per setup. The group comparison uses 48. GPU times include the complete scene, selected markers, resolve and final output. No readbacks occur inside a timed interval. The group contains 16 independently animated, seven-bone figures.

| Setup | Draws | CPU submission median ms | GPU median ms | GPU p95 ms |
| --- | ---: | ---: | ---: | ---: |
| Figure, camera only | 10 | 0.40 | 4.69 | 5.50 |
| Figure, six parts | 16 | 0.50 | 5.92 | 7.61 |
| Figure, one box | 11 | 0.50 | 6.80 | 7.95 |
| Group, camera only | 19 | 0.40 | 4.09 | 4.66 |
| Group, individual masks | 35 | 0.60 | 5.93 | 6.82 |
| Group, one box | 20 | 0.50 | 6.13 | 6.79 |

An isolated timing of the group mask stage uses the same fresh depth for both approaches. Individual masks required 16 draws and 121,856 triangles. A fitted box needed one draw and 12 triangles. Median GPU time for this step changed from 0.859 to 0.743 ms. The box lowered submission work. Its whole-frame median was 0.20 ms higher in this run. Full-frame costs also depend on how much screen area the box covers. In the comparison image the two methods differed by 0.059 RMS, with a peak difference of 77 on the 255-point scale.

The 32-slot test used one mask shader program for 32 rigid meshes. The next 16 stationary frames submitted no additional mask draws. After a three-pixel displacement, the unchanged channel retained all 1,920 values on the sampled row while the new channel changed at 192 positions. Removing every entry released the shared target after the next resolve. Three forced WebGL losses and restores each produced a centered first frame identical to the reference, with stable texture and geometry counts. The Node suite checks that selecting only `LensPass` from the package or its lens subpath excludes the optional object shaders from an esbuild bundle.
