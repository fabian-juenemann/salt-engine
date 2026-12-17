# Still photography

Use `capturePhoto` to take an antialiased PNG or JPEG with a fixed scene clock. Use `writePhoto` for a large PNG stream or for a custom consumer of small pixel tiles. The camera, accumulation and encoders are optional. Importing the rest of Salt does not start a capture or allocate photo buffers.

## First shot

This example assumes a browser bundle with a canvas, a button and an empty link. The user can save the last shot from the link.

```html
<canvas style="width: 640px; height: 360px"></canvas>
<button>Take a photo</button>
<a></a>
```

```js
import { Stage, Lighting, capturePhoto } from 'saltkit-webgl'
import { Mesh, SphereGeometry, Color } from 'three'

const canvas = document.querySelector('canvas')
const button = document.querySelector('button')
const link = document.querySelector('a')
const stage = new Stage({ canvas })
const light = stage.own(new Lighting())
const sphere = stage.own(new SphereGeometry(0.52, 48, 32))
stage.scene.background = new Color(0x606666)
for (const [x, z, color] of [[-0.65, -3, 0xbc3020], [1.1, -6, 0x178189]]) {
  const mesh = new Mesh(sphere, light.surface({ color, roughness: 0.21 }))
  mesh.position.set(x, 0, z)
  stage.scene.add(mesh)
}
stage.start((dt, time) => light.setTime(time))

let url
button.onclick = async () => {
  button.disabled = true
  try {
    const photo = await capturePhoto(stage, {
      width: 1920, height: 1080, samples: 32, focus: 2.6, aperture: 0.012
    })
    if (url) URL.revokeObjectURL(url)
    url = URL.createObjectURL(photo.blob)
    link.href = url
    link.download = 'still.png'
    link.textContent = 'Save PNG'
  } finally {
    button.disabled = false
  }
}

// Call after the last capture has settled.
function shutdown() {
  button.onclick = null
  if (url) URL.revokeObjectURL(url)
  stage.dispose()
}
```

Set `type: 'image/jpeg', quality: 0.94` to produce a JPEG and change the extension accordingly. The photo functions are also available from `saltkit-webgl/photo`.

## Camera and color

Each sample renders real geometry from an off-axis camera. A subpixel offset integrates pixel coverage. A second offset moves the eye across a circular pupil while keeping the focus plane sharp. A nearer object can consequently reveal part of the background in some samples. The same deterministic sequence repeats in every tile.

- `focus` is a positive distance along the camera's forward axis, in world units. It defaults to `camera.focus` or 10. For an off-center target use its depth in view space. A distance measured diagonally to the eye can focus too far back.
- `aperture` is the pupil **radius** in world units. Zero gives a pinhole. This differs from the pixel-based blur in `LensPass`. Finite aperture requires a perspective camera. Orthographic cameras support coverage sampling and tiles.
- `samples` is the number of views per tile, from 1 to 1024. One uses the central ray. Two use opposite points on a single diameter. From three views onward the pupil samples have zero mean, equal horizontal and vertical variance, and zero cross-covariance. The default 16 is useful for edges. Large out-of-focus highlights can reveal individual samples. Try 64 or more and inspect the result at output size.
- `width` and `height` are integer output pixels from 1 to 32768 per side. Capture uses the stage dimensions by default. Supplying only one derives the other from the stage aspect. A change of aspect retains vertical framing and the optical center. Parent transforms, layer masks, zoom and projection offsets are respected.

The scene target is linear RGBA16F. For two views the first image is saved in its original half-float format and the shader averages the pair. For longer sequences `precision: 'auto'` prefers a weighted float32 sum when float blending is available. Explicit `'float'` requires `EXT_color_buffer_float` and `EXT_float_blend`. The half-float path uses a running mean for all four channels. It needs half as much accumulator memory. Rounding can still affect changing colors in long sequences, so prefer float32 when capturing hundreds of views. The scene target sets the upper limit on finite input radiance at 65504 per channel.

Exposure, the selected Three tone curve and sRGB encoding are applied once after accumulation. `toneMapping` defaults to the renderer setting. Linear, Reinhard, Cineon, ACES, AgX and Neutral inherit `renderer.toneMappingExposure`. With `NoToneMapping` the default multiplier is 1, matching Three's untonemapped display path. An explicit `exposure` overrides either default and works with every supported curve. Custom tone curves need a separate pipeline.

**All exported pixels are 8-bit SDR sRGB.** Internal floating-point rendering preserves highlights above 1 before the final curve. These files contain no HDR metadata or floating-point pixels. The output path does not control HDR displays. For PNG use a transparent clear with black RGB and no scene background if you need alpha. The target should contain premultiplied linear radiance. PNG and tile output convert to straight alpha, JPEG flattens over black.

## Freezing the scene and live exposure

The default path takes a private camera snapshot and calls `renderer.render(scene, camera)` for each view. It skips `stage.step`, tasks, `stage.pass` and `stage.afterDraw`. It reuses ordinary Three shadow maps after the first view. If triggered in a scheduled Stage frame, capture waits for that draw to finish.

Salt uses `stage.hold()` to suspend the frame loop. Time and frame number stay fixed while the user can still change their pause setting. Closing a menu during the shot releases only the menu's hold. Finishing the photo releases only the photo's hold. A stopped stage stays stopped. Custom stages without `hold()` can provide `pause(flag)` instead. On that path, wait for the capture to finish before changing the pause setting.

Pause any separate animation loops, video textures or controllers that mutate the scene. The engine cannot freeze application code running independently of the Stage. Avoid drawing manually, changing renderer size or switching scenes until capture settles. Three still runs scene and mesh render callbacks, and its internal render counter advances.

Read a live meter once while the frame loop is held. A separate lens pass can apply a fixed grade or atmosphere to each sample without disturbing live temporal history. The following assumes an existing Stage, a live `LensPass` which has already rendered and a `Lighting` rig. Use the same lighting clock as the live frame.

```js
import { LensPass, capturePhoto } from 'saltkit-webgl'
import { NoToneMapping } from 'three'

async function meteredStill(stage, live, light, signal) {
  const lens = new LensPass(stage.renderer, {
    atmosphere: live.air, packed: live.packed, bloom: null, exposure: 1,
    temporal: false, autoExposure: false, shutter: 0, aperture: 0
  })
  const release = stage.hold()
  try {
    const r = stage.renderer
    const gain = live.autoExposure?.enabled ? (await live.readExposure(r)).gain : live.exposure
    const multiplier = r.toneMapping === NoToneMapping ? 1 : r.toneMappingExposure
    return await capturePhoto(stage, {
      width: 1280, height: 720, samples: 32, focus: 3, aperture: 0.01,
      exposure: gain * multiplier, signal,
      render(view) {
        light.setTime(view.time)
        lens.render({
          ...view, dimensions: { x: view.target.width, y: view.target.height }
        })
      }
    })
  } finally {
    lens.dispose()
    release()
  }
}
```

The optional `render({ renderer, scene, camera, target, tile, sample, time, signal })` replaces the default draw. Salt binds the linear target before calling the hook. Write the entire view, including the padding. Keep the supplied projection, use the fixed time and avoid applying display encoding or exposure twice. The borrowed camera and target belong to Salt. A custom pass owns its own shadow updates, state, cleanup and buffer budget. Use a single tile for full-frame effects such as vignette or a screen-wide reflection. Independent tiles cannot see distant screen-space neighbors.

For a single-tile JPEG with light shafts, a 1280 × 720 frame with eight views, `precision: 'half'` and no padding plans 24.61 MiB of GPU buffers and 14.16 MiB of CPU storage. Add the separate lens buffers reported by `lens.bytes` after the first render, the live scene and browser overhead. Check `photoPlan({width, height, samples, type: 'image/jpeg', precision: 'half', bytes}).tiles` before using full-frame effects with a tight budget. Reduce the dimensions if the plan requires multiple tiles.

## Large files and memory

```js
import { photoPlan, writePhoto } from 'saltkit-webgl/photo'

async function saveLarge(stage, writable, signal) {
  const options = {
    width: 3840, height: 2160, samples: 4, bytes: 12 * 1024 ** 2,
    signal, onProgress({ completed, total }) { console.log(completed, total) }
  }
  const estimate = photoPlan({ ...options, mode: 'stream' })
  console.log(estimate.tiles, estimate.bytes)
  return await writePhoto(stage, writable, options)
}
```

- A `WritableStream<Uint8Array>` receives a PNG, including its signature and terminal chunk. Salt awaits writes, closes on success and aborts an acquired writer on failure. A file handle's writable stream is suitable. A sink that collects all chunks still retains an entire file.
- An async tile callback instead receives `{ x, y, width, height, data, ... }`. The borrowed `Uint8ClampedArray` holds tightly packed top-down RGBA. Consume it before returning or copy it to retain pixels. A failed operation can leave already delivered tiles in the caller's storage.
- PNG uses `CompressionStream('deflate')`. On browsers without it choose a tile callback or JPEG. JPEG uses a full browser canvas with browser-specific size limits. Use `capturePhoto` for JPEG.
- `photoPlan(options)` performs no GPU work. Its standalone defaults are 1920 × 1080, ACES, a 16384 device limit and conservative float32 storage. Set `mode` to `'blob'` (default), `'stream'` or `'tiles'` to match the intended sink. The returned capture plan accounts for actual WebGL limits. Set `maxTextureSize` to a stricter cap when needed.
- `bytes` defaults to 96 MiB. The planner minimizes the number of tiles under the budget, with at most 65536 tiles. `tileSize` limits the longer render-target side to 2048 by default. `padding` adds overlap on every side within this limit. Start at the radius of a local filter. Output coordinates use the top-left origin. `tile.renderX` and `renderY` can be negative, and the last render rectangle can extend past the output. Salt trims the border and the excess before delivery.
- `plan.bytes = plan.gpuBytes + plan.cpuBytes` describes planned payloads. It includes the color and depth targets, accumulation, one pixel pack buffer, one CPU tile, sample pattern, PNG band and staging allowance where needed. Blob mode also reserves encoded storage. JPEG additionally budgets an RGBA canvas and snapshot. Browser codecs, driver alignment and copies, JavaScript object overhead, scene assets, Three transmission targets, custom render passes and caller-owned copies add memory outside this estimate. A budget is not a process memory cap.

## Progress, errors and return values

`onProgress` receives `{ completed, total, progress, tile, sample, time }` after each view submission. The sample and tile indices start at zero. Completion of GPU work and encoding can follow the last progress event. `batch` defaults to eight submissions between GPU fences. The implementation uses asynchronous fence checks and pixel pack buffers. It never waits synchronously for every submitted draw.

Pass an `AbortSignal` to cancel. An asynchronous hook or sink must settle before cleanup can finish. Make long-running hooks honor the signal. A second capture on the same renderer rejects. WebGL 2 with floating-point render targets is required. Handle context loss by waiting for the application to restore its resources and then starting a new capture.

On success the result includes `width`, `height`, `plan`, frozen `time`, `elapsedMs`, `draws` and `triangles`. The timing includes waits and sink work. Counts use Three renderer statistics, including the photo passes. File results include `encodedBytes`, and `capturePhoto` adds `blob`. Success, cancellation and hook errors all release temporary targets and restore renderer bindings, viewport, scissor, color, clearing, shadow settings and WebGL pixel pack state. Restore application-specific mutations in the hook's own `finally` block.

## Reproducing the checks

From the source project root, run `node tools/check.mjs --unit photo` for the planner and `node tools/check.mjs --hardware photo` for the Chrome tests. The browser check updates `checks/photo.json` and the four `checks/photo-*.jpg` files. It measures the positions of the cameras passed to the render hook. It also checks decoded PNG pixels, cancellation, a throwing render hook, stream failure, context restoration and frame timing before and after the shutter.

The following figures come from the supplied test scenes in Chrome 158 on AMD Radeon Graphics with ANGLE D3D11. Results depend on the scene, hardware and driver.

- On a 288 × 162 stripe chart, SSIM against a 256-view reference was 0.529 at one view, 0.827 at four and 0.980 at sixteen.
- On a 320 × 180 chart with two edges at depths 3 and 9, a radius of 0.24 and 48 views, near focus gave transition widths of 1 and 16 pixels. Far focus gave 15 and 1. The pinhole gave 1 and 1. This test counts red levels from 6 through 251 along each scanline.
- For the tested counts from 3 to 64, the normalized camera centroid and the difference between the two principal pupil variances were both below 2 × 10⁻¹⁶.
- The half-float test holds red constant and alternates green and blue between the two halves of the exposure. With input levels 0.0005 and 65504, the 234-view result kept alpha at 255. Green and blue were 134 and 136 instead of the ideal 137, illustrating the remaining sensitivity to sample order.
- A 3841 × 2161 padded gradient test found zero jumps in 91,473 boundary comparisons and zero clock drift. The separate 317 × 193 perspective stripe test had SSIM above 0.99999 between tiled and untiled output. Across the complete 8 × 8 comparison blocks, 4 of 179,712 channel values differed by more than four levels. The peak difference was 31. Floating-point rasterization can change coverage at very fine edges.

The PNG streaming check inflates the file as it arrives, counts scanlines and verifies color variation in the middle row. Its planned buffers for the optical test scene were as follows.

| Output pixels | Views per tile | Tiles | Planned bytes | Scanlines decoded |
| --- | ---: | ---: | ---: | ---: |
| 3840 × 2160 | 4 | 34 | 12,058,880 | 2160 |
| 3840 × 2160 | 16 | 34 | 12,059,264 | 2160 |
| 7680 × 4320 | 2 | 200 | 8,280,215 | 4320 |

The 4K checks use a 12 MiB planning budget and the 8K check uses 8 MiB. See `large.jsMemory` in the report for separate samples of V8 heap usage plus backing storage during encoding and verification. Those samples exclude native browser and driver memory.
