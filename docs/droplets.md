# Water Droplets on the Lens

`Droplets` simulates water on the camera glass. Small droplets stick while larger ones run under gravity. When droplets merge, their size and velocity update together. Running water leaves a trail that fades over time. The optical pass locally offsets image sampling and adds edge specular highlights to each droplet.

## With a Body-Mounted Camera

```js
import { Droplets, LensPass } from 'saltkit-webgl'

const drops = new Droplets({ seed: 319, low: false })
const lens = new LensPass(renderer, { droplets: drops })

function renderFrame(stage, dt, bodyCamera, rain, roll, acceleration) {
  const width = stage.dimensions.x
  const height = stage.dimensions.y
  if (bodyCamera) {
    drops.update(dt, {
      width, height, rain, roll, acceleration,
      light: { x: -.55, y: .84 }
    })
  } else {
    drops.clear()
  }
  lens.render(stage)
}
```

Manage `LensPass` sizing as usual via `lens.resize(width, height)`. The droplet field takes the pixel dimensions of the image behind the lens. Add a single splash with `drops.splash(.27, .73, 1)` before the next `update`, or place an individual drop with `drops.deposit(.16, .85, .012)`. Coordinates start at the bottom-left, so in DOM coordinates the vertical axis is `1 - (clientY - top) / height`.

`LensPass` manages the shader and uniforms automatically. Refraction runs in the final stage after geometric lens mapping, and transmittance and glints apply before color grading. The pass adds no extra draw calls to the chain. When dry, the shader returns the unmodified sample without reading the field texture. The application keeps ownership of both objects and calls `lens.dispose()` and `drops.dispose()` on teardown.

With `rain: 0`, existing water still dries out naturally. Call `clear()` to wipe the lens immediately - for instance on a camera cut or when leaving the body camera. A smooth transition across times of day can reuse the same droplets.

## Inputs and Units

| Value | Meaning |
|---|---|
| `dt` | Seconds. Up to 0.2 s per call in steps of up to 1/60 s. Skipped time is recorded in `report().droppedTime`. |
| `rain` | Rain intensity from 0 to 1 (default `0`). Arrival rate is higher near the edges. |
| `roll` | Camera roll in radians about the local +Z axis. At `0`, water flows downward; at `pi/2`, to the left. |
| `acceleration` | `{x, y}` camera acceleration in multiples of standard gravity, positive right and up. Gravity itself is handled by the module. |
| `light` | Screen-space direction toward the light source as `{x, y}` (positive right and up). Automatically normalized. |
| `width`, `height` | Image width and height in pixels. Alternatively, call `resize(width, height)` before `update`. Resizing the field discards old trails while keeping droplets at their UV positions. |
| `centerProtection` | Constructor attenuation for the center of the frame. `0` gives full effect; `1` keeps the center clear. Default `0.96`. |
| `strength`, `glint` | Optical refraction strength (`0` to `1`) and highlight intensity (`0` to `4`). Both default to `1`. |
| `capacity`, `seed` | 1 to 384 droplets (default `144`, or `72` when `low: true`). Integer RNG seed defaults to `43`. |

Gravity acts in screen space. For steep camera pitches, pass an adjusted effective acceleration. Center protection attenuates the optical signal; UI overlays that must remain completely dry can be rendered after optical post-processing.

`deposit(u, v, radius, velocity)` accepts radii from 0.001 to 0.04 as a fraction of frame height, with an optional initial velocity `{x, y}` in frame heights per second, returning whether a slot was free. `splash(u, v, amount)` accepts `amount` from 0 to 2 and returns the number of droplets spawned. Automatic rain reserves up to 27 slots for explicit splashes. Calling `update(0)` immediately rasterizes newly added droplets into the data field even when time is paused. `sample(index)` returns a snapshot of a droplet; merging and runoff can change slot order.

## Without LensPass

```js
import { Droplets } from 'saltkit-webgl/droplets'

const drops = new Droplets({ low: true })

function draw(dt, rain) {
  drops.update(dt, {
    rain, width: renderer.domElement.width, height: renderer.domElement.height
  })
  if (!drops.active) {
    renderer.setRenderTarget(null)
    renderer.render(scene, camera)
    return
  }
  renderer.setRenderTarget(sceneTarget)
  renderer.render(scene, camera)
  drops.render(renderer, sceneTarget.texture, null)
  renderer.setRenderTarget(null)
}
```

This example expects an application-owned linear `WebGLRenderTarget`. `render(renderer, sourceTexture, target)` renders into a separate target or to the canvas when `target` is `null`, preserving the previously bound render target and `autoClear`. When the glass is dry, it immediately returns `false` and draws nothing; when wet, this standalone path costs one fullscreen draw call. If you already have a post-processing output pass, you can inline these two steps in your own fragment shader instead:

```glsl
vec4 film = saltDroplets(screenUV);
vec2 sampleUV = clamp(sourceUV + film.xy, vec2(0.), vec2(1.));
vec3 rgb = textureLod(sceneTexture, sampleUV, 0.).rgb * film.z + vec3(film.w);
```

In a custom WebGL2 shader, insert `drops.glsl` before `main()` and bind `drops.uniforms` using the same uniform objects (`saltDropField`, `saltDropGrid`, `saltDropAxes`, and `saltDropView`).

## Model and Cost

The simulation uses radius cubed as its volume measure, weighting both centroid and velocity by volume during merges. Very large drops are capped at 4 percent of frame height. An adhesion threshold holds small drops in place, while motion lowers that threshold. Water remaining on the glass loses opacity over time; within at most 8.75 s after the last inflow, even a drop with zero effective gravity fades out completely.

Each cell of the CPU field stores either a spherical cap's relative offset, radius, and opacity, or a trail's distance and direction. The fragment shader reconstructs the silhouette at output resolution. Because one feature dominates per cell, tightly packed micro-droplets and trails can occasionally occlude each other. Local refraction samples only pixels already visible in the source image.

At 16:9, the field is 256 x 144 RGBA8 texels by default, or 185 x 104 with `low: true` - 147,456 or 76,960 bytes per active upload. Typed CPU field buffers including trails and scratch lists occupy 299,008 or 158,016 bytes. `report()` exposes droplet count, merges, trail cells, buffer memory, and last flagged upload size, excluding JS objects, the small spatial hash, driver overhead, and any scene render target. When the glass dries completely, the class frees the field texture and its associated buffers.

## Benchmarks and Measurements

```powershell
node --test spec/droplets.test.mjs
node tools/check-droplets.mjs
```

The local benchmark on December 13, 2026 used Headless Chrome 158, ANGLE over Direct3D 11, and AMD Radeon Graphics (device ID `0x15BF`). `checks/droplets-dry.jpg`, `checks/droplets-wet.jpg`, `checks/droplets-roll.jpg`, and `checks/droplets-standalone.jpg` show a fixed test pattern of tiles and window frames, and `checks/droplets.json` stores the timing series and pixel diffs. Passing `--preview` skips timing measurements.

GPU time was measured via WebGL2 timer queries into an RGBA8 target in blocks of three consecutive frames, with 10 warm-up blocks and 48 measured blocks per case (reported per frame). The source image was rendered once upfront. The integrated path copies the source image and runs lens correction; the direct path reads the finished texture immediately. The CPU column measures `update`, while the GPU columns include uploading the droplet field whenever it changed.

| Case | Internal | Calls | GPU median | GPU p95 | CPU simulation median |
|---|---|---:|---:|---:|---:|
| Copy and lens without droplets module | 1920 x 1080 | 2 | 0.931 ms | 1.431 ms |  |
| Copy and dry lens | 1920 x 1080 | 2 | 1.062 ms | 1.188 ms |  |
| Copy and rain | 1920 x 1080 | 2 | 1.310 ms | 1.555 ms | 0.167 ms |
| Copy and rain with `low` | 1920 x 1080 | 2 | 1.338 ms | 2.204 ms | 0.067 ms |
| Direct path, dry | 1920 x 1080 | 0 | no draw | no draw |  |
| Direct path, rain | 1920 x 1080 | 1 | 0.589 ms | 0.603 ms | 0.167 ms |
| Copy and lens without droplets module | 1280 x 720 | 2 | 0.713 ms | 0.771 ms |  |
| Copy and rain | 1280 x 720 | 2 | 0.886 ms | 1.062 ms | 0.167 ms |

In a 960 x 540 pixel comparison, the dry lens matched the lens without the droplets module identically, and zero pixels differed after drying back out. Under neutral color configuration, the wet direct path matched the integrated path. Across four wet-to-dry cycles, the allocated texture count remained constant.

Two identically sized test droplets deflected sampling differently at the edge versus the center: stretched 8-bit measurements showed 52 levels at the edge and 2 at the center, with monotonic profiles across cell boundaries in both directions. Testing a single stationary droplet triggered only 12 uploads over 120 steps, whereas continuous rain can dirty the field every frame.

Even on dry glass, one check remains active inside the integrated shader, whereas the direct path skips the draw call entirely. The `low` profile lowers droplet capacity, CPU work, and field texture dimensions while leaving output pixel count unchanged. These timings are single-machine measurements of this specific test harness and cannot be extrapolated directly to a full game or other hardware.
