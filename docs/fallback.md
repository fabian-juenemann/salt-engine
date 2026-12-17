# Rendering without WebGL 2

Use `createPortableStage` for one scene that can run with WebGL 2 or the CPU. The CPU path draws Three.js triangle meshes with a software depth buffer and presents them through Canvas 2D. It works best with compact geometry and ordinary materials.

The lab example targets ES2022 browsers with Canvas 2D and `requestAnimationFrame`. The interactive page runs on the main thread. A separate worker check covers browsers with module workers and transferable `OffscreenCanvas` support.

## Mount a viewer

Give the canvas a CSS size, for example `canvas { display: block; width: 100%; height: 65vh }`. Pass an unbound canvas to the following module. A pointer press rotates the part. Between changes the stage can sleep.

```js
import { createPortableStage } from 'saltkit-webgl/fallback'
import { AmbientLight, CylinderGeometry, DirectionalLight, Mesh, MeshLambertMaterial } from 'three'

export function mount(canvas) {
  const view = createPortableStage({ canvas, continuous: false })
  const { stage } = view
  stage.camera.position.z = 4
  const sides = view.backend === 'canvas' ? 16 : 48
  const part = new Mesh(
    stage.own(new CylinderGeometry(0.55, 0.9, 1.6, sides)),
    stage.own(new MeshLambertMaterial({ color: 0xe84a22 }))
  )
  const key = new DirectionalLight(0xfff1de, 2.4)
  key.position.set(1, 2, 3)
  stage.scene.add(part, key, new AmbientLight(0xffffff, 0.35))
  function turn() {
    part.rotation.x += 0.25
    stage.request()
  }
  canvas.addEventListener('pointerdown', turn)
  stage.start()
  return () => {
    canvas.removeEventListener('pointerdown', turn)
    stage.dispose()
  }
}
```

For continuous motion omit `continuous: false` and use `stage.start(dt => { part.rotation.x += dt })`. The stage owns the renderer created by the factory. Register disposable scene resources separately with `stage.own`. Keep shared assets owned by the application.

## Select the path

- The factory returns `{ stage, backend, caps, profile }`. The backend is `'webgl2'` or `'canvas'`. A failed or blocked WebGL 2 request on a fresh canvas selects the CPU path. If Canvas 2D also fails, display an accessible text alternative.
- **The scheduler is uncapped by default.** Omitting `fps` or passing `fps: 0` allows each available browser animation frame. A positive rate sets an explicit cap. The stage uses `minFps` to choose a resolution target, defaulting to 30. An explicit lower cap also lowers the quality target. The CPU budget follows the resulting interval in `stage.budget.ms`. Sustained performance depends on workload and hardware. The example's 20 FPS power saver only runs after a user selection.
- `mode: 'canvas'` skips the WebGL probe. A successful context request permanently binds the canvas to that context type. When switching types, create a fresh canvas. A running WebGL stage handles context loss through its own restore lifecycle. The factory selects a backend at startup only.
- Import `features`, `chooseProfile` and `fitViewport` from `saltkit-webgl/capabilities`. Use `features(canvas, { context: null })` for device hints without any graphics request. Supply the existing WebGL 2 context to inspect its available extensions. Calling `features(canvas)` alone attempts to bind WebGL 2.
- Automatic selection uses a smaller budget when the browser reports data saving, up to 2 GiB of device memory, up to three hardware threads, or touch with up to 4 GiB or an absent memory hint. With WebGL 2, a maximum texture size of 4,096 or less also selects `low`. Other WebGL 2 devices start at `balanced`. Explicit `high` and `ultra` are opt-in. The policy does not look up GPU vendor names.
- With no WebGL 2, the default cap is 384,000 pixels or 153,600 under the smaller budget. A quality bias multiplies it by 0.4 to 1.5. The factory applies the selected frame rate, pixel cap and scale limits. The host chooses how to use asset, audio and effect recommendations.
- For a reproducible fixed buffer, pass `adaptive: false` at creation. Otherwise the CPU path uses a separate `CanvasBudget`. Three consecutive render times above 95% of the target interval trigger an early reduction. Otherwise five samples above 75% in a 16-frame window lower the dimension multiplier by 20%. Four consecutive windows with at least 15 samples under 38% raise it by 10%. The factory defaults to 0.66 through 1 for Canvas. The standalone budget defaults to 0.5 through 1. The Canvas profile reports `adaptive: false` for the GPU controller. GPU timer queries stay disabled on Canvas.

## Static geometry and moving parts

Use the optional color and depth copy when the camera often stays still. A moving object can pass behind cached geometry. Configure the cache once, outside the animation loop.

```js
if (view.backend === 'canvas') {
  const renderer = view.stage.renderer
  renderer.partial = true
  renderer.cacheStatic([housing, support], 4 * 1024 * 1024)
  // After a light, material, texture, transform or visibility change in the fixed scene
  renderer.invalidate()
  view.stage.request()
  // To release the copy later, call renderer.cacheStatic(null)
}
```

Supply roots whose opaque, depth-tested, depth-writing descendants stay fixed. Leave moving parts outside those roots. Cached objects draw before moving objects. Keep coplanar surfaces in the same group when their order matters. Transparent meshes always render separately. Changing the camera, viewport or background color invalidates reuse automatically. **Call `invalidate()` after editing static content or its lighting.** A cache entry holds source root references until disabled or disposed.

The first steady view establishes a reference, the next stores it, and subsequent unchanged views can reuse it. A moving camera bypasses reuse. The layer costs eight extra bytes per pixel and is skipped above its own byte limit. The `partial` option restores the previous moving bounds and sends their union with the current bounds to Canvas. It also works without a cache. External Canvas drawing needs an explicit invalidation.

## Renderer contract and limits

For a CPU-only page import `CanvasRenderer` directly. Call `setSize(width, height, false)` on viewport changes, update the camera projection, then call `render(scene, camera)`. The renderer accepts an HTML canvas or an OffscreenCanvas with Canvas 2D support. Direct users call `dispose()` on shutdown. The canvas remains caller-owned. A manually supplied renderer in `new Stage({ renderer })` also remains caller-owned unless registered with `stage.own(renderer)`.

| Direct renderer option | Default | Allowed range | Scope |
| --- | ---: | --- | --- |
| `maxPixels` | 384,000 | 4 to 4,194,304 | Even extents, at most 4,096 per side |
| `maxNodes` | 4,096 | 1 to 65,536 | Scene nodes visited per render |
| `maxDraws` | 1,024 | 1 to 65,536 | Candidate material groups and instances |
| `maxTriangles` | 24,000 | 1 to 1,000,000 | Input triangles before clipping |
| `maxSamples` | 16 × pixel cap | 1 to 268,435,456 | Pixel attempts plus four units per scanline |
| `maxTextureSize` | 256 | 1 to 2,048 | Maximum copied map side |
| `maxTextureBytes` | 2 MiB | 0 to 64 MiB | RGBA8 copies, up to 32 entries and eight upload attempts per render |
| `partial` | false | boolean | Optional partial clear and presentation |

Supply integer counts and byte limits. Zero texture bytes disables map copies. To request a native 1,920 × 1,080 buffer, set `maxPixels: 1920 * 1080`, use a pixel ratio of 1 and call `setSize(1920, 1080, false)`. A static copy this large also needs `cacheStatic(roots, 8 * 1920 * 1080)`. Check actual dimensions and retained bytes after rendering.

Pass CPU-specific options in `createPortableStage({ canvas, cpu: { maxTriangles: 8000 } })`. The stage's `maxPixels` is a top-level option. Use `renderer.report()` for the actual drawing buffer, current render duration, work, texture uploads and retained typed array bytes. These byte counts exclude browser canvas storage, temporary decoding, JavaScript objects and the host scene. A non-null `limit` signals incomplete geometry. Supply a simpler model or raise the relevant budget. `missingMaps` counts fallbacks to base color. `reusedTriangles` and `reusedCalls` count work represented by the static copy.

Supported input includes indexed and non-indexed triangle meshes, material groups, layer masks, mirrored transforms, vertex color, instanced transforms and tints, and up to 32 ordinary position morphs. Precompute geometry bounding spheres for frustum rejection. The renderer clips against all six WebGL projection planes, interpolates UVs and colors with perspective correction and tests depth per pixel.

Basic materials are unlit. Lambert and standard materials use vertex lighting with ambient light and up to four directional, hemisphere or point lights. With no supported lights, ordinary materials keep their base color. Standard material gloss and Salt `Lighting.surface` uniforms receive approximations. The CPU path does not execute shaders. It omits shadow maps, skinning, lines, points, sprites, normal maps, most physical material features and post-processing. It uses nearest texture sampling and no multisample antialiasing. Transparent blending is sorted per object and uses display-space RGB. Intersecting transparent faces can sort incorrectly.

Use RGBA8 data textures or readable browser images with UVs. Image policies can block pixel reads. Mark a changed source with `map.needsUpdate = true`. Release copies with `map.dispose()` or `renderer.dispose()`. For a cached static surface invalidate its layer as well.

If a model disappears, check `report().limit`, `unsupported` and `culled` first. For solid-colored surfaces with missing detail, inspect `missingMaps`, map dimensions, UV attributes and origin permissions. If a valid static layer never reaches `hit`, check the byte allowance and whether the camera matrix changes on every draw. Moving the camera each frame bypasses reuse even when the movement is subpixel.

## Local verification

In the development workspace, run `node --test spec/capabilities.test.mjs spec/fallback.test.mjs` and `node tools/check-fallback.mjs`. Pass `--all` to include the native comparisons under the same test lock. The browser check needs local Chrome. It reserves temporary disk space, serializes browser measurements and removes its own build directory. See `checks/fallback.json` and the three `checks/fallback*.jpg` captures.

The source laboratory route is `/fallback/` after the lab build. Drag to rotate, use the wheel or pinch to zoom, and try **Zerlegen**, **Rotation**, **Streiflicht** and **Sparmodus**. With focus on the canvas, use the arrows, plus, minus, Space, Enter and Home.

## Measurements in this workspace

The 2026-12-13 local run used headless Chrome 158 on Windows with both `--disable-webgl` and `--disable-gpu`. An independent canvas returned no WebGL 2 context. The first completed frame took 177.1 ms from the local page navigation. The default scheduler accepted every browser animation frame. Only the saver row requested a frame cap. These short CPU samples cover the input update, animation and rendering through the Canvas call, before overlay updates. GPU queries were disabled.

| Viewport and case | Canvas CSS size | Final buffer | Frames | FPS | Lowest 1 s | p95 ms | Max ms | Late frames | CPU mean ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,920 × 1,080, fixed camera | 1920 × 938 | 886 × 432 | 120 | 60.00 | 59 | 16.8 | 16.8 | 0 / 0 | 1.87 |
| 1,920 × 1,080, moving | 1920 × 938 | 886 × 432 | 120 | 60.00 | 59 | 16.7 | 16.8 | 0 / 0 | 9.96 |
| 1,920 × 1,200, fixed camera | 1920 × 1058 | 834 × 460 | 120 | 60.00 | 59 | 16.7 | 16.8 | 0 / 0 | 1.85 |
| 1,920 × 1,200, moving | 1920 × 1058 | 834 × 460 | 120 | 60.01 | 59 | 16.7 | 16.8 | 0 / 0 | 10.58 |
| 1,920 × 1,200, saver at 20 FPS | 1920 × 1058 | 526 × 290 | 48 | 20.00 | 19 | 50.1 | 50.1 | 48 / 48 | 1.38 |
| 390 × 844 simulation, fixed camera | 390 × 623 | 310 × 494 | 96 | 60.00 | 59 | 16.7 | 16.8 | 0 / 0 | 5.17 |
| 390 × 844 simulation, moving, compact | 390 × 623 | 216 × 344 | 96 | 50.97 | 47 | 33.3 | 33.5 | 2 / 0 | 17.16 |
| 390 × 844 simulation, moving, full | 390 × 623 | 154 × 246 | 96 | 37.65 | 33 | 33.4 | 50.0 | 16 / 1 | 24.11 |

The lowest count considers all complete one-second windows during a run. At the display limit, small timing variations can put 59 callbacks in a window even when the average rounds to 60 FPS. The two late counts use frame intervals strictly above 33⅓ ms and above 34 ms. The second count allows small timestamp variations near 30 FPS. The raw traces and the p50, p95, p99 and maximum intervals are in `checks/fallback.json`. A window can meet the 30-frame target and still contain a slow individual frame. Browser callbacks do not measure display scanout.

In this interactive run the lowest one-second count in every uncapped row was at least 30. The fixed native comparisons below use a separate full-viewport test.

The desktop movement tests rotated the camera every frame and toggled disassembly and side lighting after frames 8 and 65. The 1080p test used 886 × 432. The 1200p test used 834 × 460.

With the camera fixed, the two desktop views retained 5.98 and 5.99 MiB of renderer arrays, including their static copies. The fixed camera in the phone simulation used 2.47 MiB. Both pause and simulated document hiding produced zero additional frames over ten browser callbacks. When the phone simulation paused after movement, the buffer returned to 310 × 494 and produced zero more frames over ten callbacks.

The simulation used touch emulation, device scale factor 2, two reported threads, a 2 GiB hint and 4× CPU throttling during timing. A synthetic arrow key event turned the camera once per rendered frame in the moving tests. The compact test used 310 × 494 → 216 × 344. The full model used 310 × 494 → 216 × 344 → 172 × 276 → 154 × 246. The simulation does not establish performance on an actual phone, a physically memory-constrained computer, other browsers or projectors.

The automatic compact model uses 4,672 triangles. The full model uses 8,692. Set `?detail=small` or `?detail=full` to inspect a particular geometry tier. The model stays at that tier during interaction. A separate unthrottled, interleaved comparison at 310 × 494 without static reuse took 5.45 ms for full geometry and 4.10 ms for compact geometry. Across 12 matched views the mean absolute RGB channel difference was 0.53 out of 255, or 1.81 when excluding pixels that matched the studio background in both images. 0.46% of all pixels differed by more than 24 in at least one channel. Thin edges and round profiles can change visibly.

A separate Node trial compared three coarser tessellations. At 310 × 494, reducing the model to 3,434 triangles saved about 9% versus compact while more than doubling the foreground RGB error. The automatic tier keeps the 4,672-triangle model. See `checks/fallback-geometry.json` for the CPU measurements with a mock canvas and the initial 72-frame browser comparison.

### Handling camera input on the smaller profile

An earlier run averaged 33.30 FPS during the compact mobile orbit but fell to 28 frames in the slowest second. The lowest window began 16.6 ms into camera movement, before the ordinary resolution controller had responded.

The example now checks the previous render time when a camera input arrives after an uncached frame. While the rotor is running on the smaller device profile, an elapsed time above 75% of the target interval can move a higher dimension multiplier directly to 0.7. The normal controller handles any further reductions. Once the scene settles, the viewer can refresh once at the full profile resolution before going to sleep. These decisions belong to the example. A portable stage uses the general `CanvasBudget` described above.

Before the depth correction described below, two experiments each used three pairs of fresh page loads in Chrome with 4× CPU throttling, 60 warmup frames and 96 camera steps per run. Each pair kept the same geometry, camera motion and lighting. The table shows the lowest rolling one-second count in each run, the combined frame rate and the mean internal pixel count during motion.

| Experiment | Path | Lowest counts | FPS | Mean pixels |
| --- | --- | --- | ---: | ---: |
| Repeated reductions | Reference | 35, 37, 33 | 41.14 | 79,882 |
| Repeated reductions | Trial | 48, 44, 50 | 50.67 | 43,066 |
| Single step | Reference | 29, 30, 38 | 40.00 | 76,226 |
| Single step | Adopted | 34, 37, 40 | 41.14 | 61,989 |

The repeated reductions used 46.1% fewer pixels on average, reducing the detail available during motion. The adopted path used 18.7% fewer pixels. In the second experiment frames above 34 ms fell from ten to two out of 288. The longest interval was still 50 ms in both paths. Host load varied between experiments. See `checks/fallback-motion.json` for the individual traces, scale changes and source hashes.

### Fixed native comparisons

Run `node tools/check-fallback.mjs --native` for `checks/fallback-native.json`. A separate visible canvas covers the complete browser viewport, including the space normally used by controls. These tests fix the drawing buffer for the entire sequence. Each uses the full model and one browser animation callback per frame. The orbit also varies lighting. Each row covers 96 frames after 16 warmup frames. The memory column counts retained arrays in the test renderer at the end of the sequence.

| Viewport | Load | Internal buffer | MiB | FPS | Lowest 1 s | p95 ms | Max ms | CPU mean ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1920 × 1080 | Rotor only | 1920 × 1080 | 31.78 | 60.00 | 59 | 16.7 | 16.8 | 7.25 |
| 1920 × 1080 | Rotor only | 826 × 464 | 5.99 | 60.00 | 60 | 16.7 | 16.8 | 2.47 |
| 1920 × 1080 | Orbit and disassembly | 1920 × 1080 | 15.96 | 24.72 | 20 | 50.1 | 66.7 | 39.36 |
| 1920 × 1080 | Orbit and disassembly | 826 × 464 | 3.06 | 60.00 | 59 | 16.8 | 16.8 | 10.71 |
| 1920 × 1200 | Rotor only | 1920 × 1200 | 35.29 | 60.00 | 59 | 16.7 | 16.8 | 7.95 |
| 1920 × 1200 | Rotor only | 782 × 488 | 5.96 | 60.00 | 60 | 16.8 | 16.8 | 2.27 |
| 1920 × 1200 | Orbit and disassembly | 1920 × 1200 | 17.72 | 21.82 | 16 | 66.7 | 66.7 | 44.64 |
| 1920 × 1200 | Orbit and disassembly | 782 × 488 | 3.05 | 60.00 | 60 | 16.7 | 16.8 | 13.38 |

Native resolution fell below 30 frames in a one-second window during camera motion at 1920 × 1080 and 1920 × 1200. The interactive CPU example starts with a smaller buffer and can lower it further.

Only the fixed camera reused the static layer. For each viewport the full and reduced buffers used the same frame-indexed camera path, geometry and lighting. These short sequences ran separately, so browser scheduling and system load could vary.

### Color and depth reuse

At 896 × 428, each path ran 120 timed frames after 16 warmup frames per sequence. The four rendering paths rotated order. The CPU timer covers `render()` including `putImageData()`, outside the interactive frame scheduler. The measurements below are averages in milliseconds.

| Sequence | Regular build | Source alias | Alias and partial | Alias, partial and static layer |
| --- | ---: | ---: | ---: | ---: |
| Rotor only | 7.48 | 7.48 | 7.53 | 1.48 |
| Orbit and disassembly | 8.80 | 8.67 | 8.81 | 9.03 |

With a fixed camera, the static layer reused 7,002 triangles and reduced mean render time by 80.3% relative to the source build with full redraws. It retained 3,067,904 additional bytes. The mean RGBA region passed to Canvas fell from 1,533,952 to 165,092 bytes. Actual browser transfer traffic was not measured. During the orbit there were zero cache hits and the measured mean changed by +4.2%. All four paths gave identical readback bytes in twelve checked poses. Their SHA-256 values are in `checks/fallback.json`. This result is specific to the rotor scene.

### Depth ties

The rasterizer rounds the incoming depth with `Math.fround` before comparing it with the stored Float32 value. This keeps the default less-or-equal test consistent for exactly overlapping surfaces. In an orthographic sweep of 230 depths, the former double-precision comparison with a small epsilon rejected 47 equal-depth samples. The new comparison accepted all 230. Moving the second panel 0.00001 units toward or away from the camera produced the expected result in every case.

An interleaved comparison in Node used four rotor sequences with a mock canvas. 41 of 103,032,576 pixels changed after the correction. Each sequence covered 96 frames. Their combined mean CPU time changed from 6.15 to 5.99 ms. The full model with a fixed camera took 2.38 and 2.42 ms respectively. See `checks/fallback-depth.json` for the timings, source hashes and depth sweep. The interactive and native tables use the corrected depth test.

### Build size and checks

For this CPU-only page the esbuild setting `alias: { three: "three/src/Three.js" }` let the bundler remove unused rendering modules. Keep this alias local to an entry importing bare `three`. A broad prefix alias can intercept addon subpaths. Use one Three installation and keep its license notice.

| JavaScript entry | Normal raw B | Source raw B | Raw reduction | Normal gzip B | Source gzip B |
| --- | ---: | ---: | ---: | ---: | ---: |
| Interactive page | 384,462 | 201,675 | 47.5% | 97,192 | 60,695 |
| `CanvasRenderer` and `CanvasBudget` | 285,277 | 73,353 | 74.3% | 68,457 | 23,982 |

Both bundles were minified. Gzip used level 9 and measures a possible transfer encoding. The check verified drag, wheel, keys, touch, pinch, reduced motion, explicit pause, automatic profile selection, resume, cleanup, switching into and out of fullscreen and simulated document hiding. A separate module worker rendered two verified colors on a transferred 160 × 96 OffscreenCanvas. The interactive example runs on the main thread.

Neon suggested partial presentation, idle suppression and additional clipping and ordering checks. Partial presentation alone reduced the region sent to Canvas but did not consistently improve render time. A separate experiment delayed vertex lighting until after face rejection. All 103,032,576 compared pixels matched. Mean savings during motion were below 1.5% and the fixed camera regressed by up to 2%. The renderer keeps eager vertex lighting. See `checks/fallback-vertex.json`.

The clipping test compares six 64 × 64 images with Three ray intersections, allowing one mismatched pixel per image. Reusing the ray vectors and reading the red byte directly reduced the median test time from 56.52 to 16.26 ms in ten paired Node runs. These are historical 14-test and 16-test suites in `checks/fallback-tests.json`. The current 24 tests include both capabilities and rendering. Additional cases exercise lost presentation state, a 32-entry texture cache, exact sRGB texels, uncapped 165 Hz clock ticks and the minimum quality target.
