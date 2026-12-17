# Material library

`MaterialLibrary` loads a local catalog of physically based materials. Opening a catalog reads its JSON only. A selection borrows three textures. Salt can switch several meshes together by changing the samplers on one shared shader.

## Try the studio

Serve the repository over a local HTTP server (for example `npx http-server -p 4179`) and open `examples/library.html`. Use [the low profile](http://127.0.0.1:4179/library/?low) to cap the map pool at 8 MiB. The normal studio reserves up to 32 MiB. The HTML, CSS and JavaScript live under `examples/library.*`.

- Pick a category and a swatch. In the grid, move focus with the arrow keys and press Enter to select.
- Choose **Kugel** for the sphere or **Fläche** for a flat sample with a rounded edge. Move the pointer or tap to place the light. Drag to slide the pattern. **Lichtfahrt** moves the light until paused. Fullscreen isolates the sample.
- With the canvas focused, use the arrows for light, Shift plus arrows for the pattern, Space for the light sweep and Home to reset. **Maßstab** and the wheel change the pattern scale. **Relief** changes normal strength. **ARM-Karte** blends the packed data in or out.
- Open the memory indicator to see active, cached and reserved bytes. **Cache leeren** discards unused samples. Without WebGL 2 the browser shows the chosen color image, its author and its source.

The sphere uses an equal-area projection of the visible hemisphere. The plate shows roughly one repeat at the initial scale. Source dimensions in metres describe a texture repeat. The preview has no calibrated real-world size. Reflections and floor shadows use analytic studio lights. Normals affect shading while the silhouette stays fixed.

The studio draws at the browser's animation rate while the light moves. It has no application FPS limit. Once the controls and light settle, drawing stops until another input, resize or visibility change. The memory panel shows **Ruhe** at rest.

## Use the maps in another project

[Install Salt and Three.js](./install.md) and bundle the ES module below. Serve the optional `dist/materials/` directory as `./materials/` beside the page, including its catalog and credits. The npm archive contains the loader and declarations. The sample data travels separately.

```html
<canvas width="640" height="480"></canvas>
<button>Switch surface</button>
<output></output>
<script type="module" src="./app.js"></script>
```

```js
import { Mesh, SphereGeometry } from 'three'
import { Stage } from 'saltkit-webgl/runtime'
import { Lighting } from 'saltkit-webgl/lighting'
import { MaterialLibrary } from 'saltkit-webgl/material-library'

const canvas = document.querySelector('canvas')
const status = document.querySelector('output')
const stage = new Stage({ canvas, continuous: false, adaptive: false })
const library = stage.own(await MaterialLibrary.open('./materials/catalog.json', {
  bytes: 8 * 1048576, idleBytes: 0, parallel: 2
}))
const light = stage.own(new Lighting({ haze: 0 }))
const slot = library.slot(light, { renderer: stage.renderer, tile: [2, 1], settleMs: 90 })
await slot.select('rusty_metal_04', 512)
const geometry = stage.own(new SphereGeometry(1, 96, 64))
stage.scene.add(new Mesh(geometry, slot.material))
stage.camera.position.z = 3.6
stage.start()

document.querySelector('button').onclick = async () => {
  const next = slot.active.entry.id === 'mossy_rock' ? 'rusty_metal_04' : 'mossy_rock'
  try {
    const sample = await slot.select(next, 512)
    if (sample) {
      status.textContent = sample.entry.title
      stage.request()
    }
  } catch (error) {
    status.textContent = error.message
  }
}
window.addEventListener('pagehide', e => { if (!e.persisted) stage.dispose() })
```

A slot owns its material. After the first successful selection the material keeps its identity. If `renderer` is supplied, the slot calls `initTexture` for all three maps before switching. This submits the uploads, without waiting for a GPU fence. The previous material remains usable during loading and on error. A superseded or canceled selection resolves to `null`. A failed current selection rejects. The caller can display an error, retry or request a smaller size. Call `slot.cancel()` to stop a pending switch or `slot.dispose()` to free that slot.

### Direct access and ownership

Use `acquire` for shared textures, preloading, a custom shader or a stock Three.js material. The following example assumes a live `library`. Keep the lease until every user has detached its mesh and disposed its own material.

```js
import { MeshStandardMaterial } from 'three'

const lease = library.acquire('red_brick_03', 512)
const sample = await lease.ready
const { color, normal, arm } = sample.maps
const material = new MeshStandardMaterial({
  map: color, normalMap: normal,
  aoMap: arm, roughnessMap: arm, metalnessMap: arm,
  roughness: 1, metalness: 1
})
// After removing the mesh from its scene
material.dispose()
lease.release()
```

- Concurrent leases for the same ID and effective size share one request. Release is idempotent. Releasing the last pending lease aborts outstanding fetches and closes any images already decoded for the canceled set. Native decoders may finish late. Each late image closes as it arrives, and the reservation stays charged until all jobs settle.
- `sample.surface(light, options)` creates a caller-owned Salt shader. `sample.options(options)` returns the input for `light.surface`. The library owns the three textures in both cases. Avoid disposing borrowed textures through a scene traversal. Use `disposeTree(root, { maps: false })` for caller-owned meshes where appropriate.
- `library.dispose()` cancels pending requests, disposes slots and evicts every map, including pinned maps. Call it only after independent users have finished. Registering the library via `stage.own` ties it to stage disposal.

## Catalog and map conventions

Catalog version 1 has an `entries` array. Each entry needs a unique string `id` and three objects at `maps.color`, `maps.normal` and `maps.arm`. Each object provides a local `file` name and integer `width` and `height` in the range 1 to 16384. Names allow letters, digits, underscores and hyphens with a PNG, JPEG, JPG, WebP or AVIF extension. Maps resolve beside the catalog. Redirects on map requests are rejected. The loader trusts the supplied dimensions. Validate a new catalog and its source images before using it.

`MaterialLibrary.open(url, options)` accepts a relative path on a web page. For an in-memory catalog, pass the absolute catalog URL to `new MaterialLibrary(catalog, url, options)` so that the loader can resolve filenames.

| Input | Meaning | Salt controls |
|---|---|---|
| `color` | Diffuse RGB, sRGB decoded into linear light | `color`, `tile`, `offset` |
| `normal` | OpenGL tangent-space normal, data texture | `normalScale` |
| `arm` | Linear red occlusion, green roughness, blue metallic | `occlusion`, `roughness`, `metalness` |
| `arm` option | Mix from the base material to mapped values, 0 to 1 | `ormBlend` uniform |

Occlusion strength and the two channel multipliers default to 1. The studio changes `ormBlend` and `saltNormalScale` without creating another shader. Both the bitmap decoder and Canvas fallback flip the source vertically once. Textures then use `flipY = false` and repeat wrapping. Check UV orientation when assigning the maps to an imported model.

The optional local pack contains 18 [Poly Haven](https://polyhaven.com/license) materials identified as [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) in the supplied metadata. `dist/materials/CREDITS.txt` lists individual artists and source pages. The 144 px WebP swatches are small offline renders of the three maps on a curved sample. Fine fabrics are shown up close. The Jersey and Jacquard swatches amplify the normal slope by 1.87 to keep their weave readable. This does not change the imported files or the viewer settings. Rebuild them offline with `node tools/swatches.mjs` in the source workspace. Each source JPEG is checked against the catalog first. The catalog records source URLs, map sizes and SHA-256 digests. The studio only requests local assets. The source link opens the original asset page on user action.

## Budgets

`materialSize(entry, limit)` caps the longest edge per map, preserves aspect ratio to the nearest pixel and never upscales. The byte estimate sums all RGBA8 levels down to 1 × 1. For example, the Jacquard map measures 1011 × 1024 with a 1024 limit. The JPEG sources stay at their original size on disk and over HTTP.

| Longest edge | One square set, three maps | All 18 sets, hypothetical |
|---|---:|---:|
| 256 | 1,048,572 B | 18,860,496 B |
| 512 | 4,194,300 B | 75,446,736 B |
| 1024 | 16,777,212 B | 301,745,640 B |

- **Rule of thumb:** ~16.8 MiB per 1024px material set (color + normal + ARM + mipmaps), ~4.2 MiB per 512px set, ~1.0 MiB per 256px set.
- The library defaults to `bytes: 96 * 1048576` (enough for 5 simultaneous 1024px materials), `strict: true`, `parallel: 3`, `anisotropy: 2` and an idle cap equal to the full budget. Set `idleBytes: 0` for immediate eviction after the last release. Strict reservations cover the previous and incoming sets during a switch. With `strict: false`, pinned or pending work can exceed the limit.
- If a reservation fails, `acquire` throws a descriptive `BudgetError` synchronously before any map requests, naming the material ID, required MiB and free MiB. A slot first waits for its own canceled decoders to release outstanding reservations. If the set still exceeds the budget, `slot.select` rejects and leaves the active sample in place.
- `library.report()` separates `pinned`, `idleBytes`, `reserved` and `peakCommitted`. `used` is pinned plus idle. `busy` counts active map jobs, `queued` counts jobs waiting for a permit. `library.pool.trim(0)` evicts idle sets.
- The budget covers estimated texture payload. Decoded source images, browser caches, previews, shader programs, framebuffers and driver padding add other costs. For context restoration the library retains each source until eviction. Three square 1K sources can represent another 12 MiB of raw RGBA data. These figures do not measure process RAM or physical VRAM.
- The studio allows 16 MiB idle in the normal profile. Its low profile limits the pool to 8 MiB, disables 1K, evicts idle samples and runs at most two map jobs.
- The library's optional `settleMs` defaults to 0. A third argument to `slot.select(id, size, delay)` overrides the delay. The first sample and cache hits skip it. The studio starts an isolated choice immediately. When choices arrive less than 250 ms apart, it waits 90 ms before starting an uncached load. Another choice within that window cancels the timer.

## Local verification

From the source workspace run `node --test spec/library.test.mjs` and `node tools/check-library.mjs`. The latter builds in an isolated scratch folder using hard links to the optional materials. It checks the SHA-256 digests of all 54 JPEGs (35,938,773 bytes), renders all 18 selections and saves the measured results in `checks/library.json`. The 18 WebP previews total 59,690 bytes in `checks/swatches.json`. The browser test requests just three JPEGs at startup.

The primary build measured 6,564 bytes of minified loader code, 2,945 bytes with gzip, when Three.js and Salt's shared lifetime and math modules were external. The complete studio JavaScript bundle measured 590,006 bytes, 155,840 with gzip. Both counts exclude image files.

- Use `--repeat` for a second complete report in `checks/library-repeat.json`.
- Use `--cancel` to check late decoders, rapid changes, missing maps, context restoration and release in `checks/library-cancel.json`.
- Use `--low` for the touch profile alone, including its 1K budget explanation and `checks/library-low.json`.
- Use `--minute` for a separate minute of native 1080p motion and six 1K material switches with upload timers in `checks/library-minute.json`. The probe collects every browser animation timestamp, including those outside the stage's rolling statistics window. It counts gaps above 1.5 times the median and above 33.5 ms separately.
- Use `--no-gpu` to check just the assets and the color fallback. The full test also includes this pass.
- Use `--wait-storage` to retry temporary disk guard failures while other tests are running. Each retry waits outside the GPU lock and checks available space again.

### Moving light

The primary run on 13 December 2026 used headless Chrome 158 on Windows, AMD Radeon graphics through ANGLE Direct3D 11 and WebGL 2 timer queries. Desktop submitted its first draw 1.39 seconds after navigation. Each view warmed up for 18 frames with dynamic resolution disabled. Two draw calls produced each frame. The studio rendered on all 600 browser animation callbacks across the four windows. An earlier 30 FPS reference is archived separately in `checks/library-capped.json`.

| View | Drawing buffer | Frames | FPS | Frame p95 | Longest frame | CPU mean | GPU mean |
|---|---|---:|---:|---:|---:|---:|---:|
| 1920 × 1080 with library | 1424 × 910 | 120 | 60.01 | 16.8 ms | 17.1 ms | 0.30 ms | 1.57 ms |
| Fullscreen | 1920 × 1080 | 240 | 60.00 | 16.8 ms | 17.1 ms | 0.25 ms | 2.27 ms |
| Fullscreen | 1920 × 1200 | 120 | 60.00 | 16.8 ms | 16.9 ms | 0.20 ms | 2.57 ms |
| Simulated 390 × 844 touch, low | 586 × 654 | 120 | 60.01 | 16.8 ms | 17.1 ms | 0.27 ms | 0.52 ms |

The mobile run used the same desktop GPU, an emulated 2× display and a 1.5× rendering scale. CPU time covers updating and submitting a frame. GPU queries cover drawing. File reads, decoding and first uploads run separately. No frames were submitted in a 240 ms idle check. The live memory panel shows medians.

With the light moving in the embedded view, six successive 1K changes took 141.9 to 161.9 ms from selection through submission of the first frame with the new maps. The three `initTexture` calls per change took 4.3 to 6.2 ms on the CPU. All 54 browser callbacks produced frames. The longest interval was 17.1 ms.

The separate minute at native 1920 × 1080 produced 3,601 draws in 60.013 seconds. Mean throughput was 60.00 FPS. Frame intervals reached 16.8 ms at p95 and 18.1 ms at worst. All 3,601 browser callbacks submitted a frame. The draw queries returned 3,600 samples averaging 2.26 ms.

In the six fullscreen switches that followed, separate GPU queries around the three map initializations measured 25.11 ms for the first switch and 11.87 to 14.71 ms for the others, including mip generation. Submitting the three maps took 5.5 to 8.0 ms on the CPU. The browser issued 73 animation callbacks and all 73 submitted a frame. GPU work can remain queued across frames. These callbacks alone cannot establish when each image reached a physical display.

### Selection latency and repeated work

A suggestion from Gemini 4 Neon prompted a comparison of immediate loading against waiting 90 ms for a stable selection. The studio uses the delay only for rapid choices. Each test below selected 36 entries in the same order with 1K maps. The final drawing buffers had identical SHA-256 digests in all six runs.

| Requested interval | Actual mean interval | Delay | Fetch calls | Bitmap decodes | WebGL uploads | Time after last choice |
|---|---:|---:|---:|---:|---:|---:|
| 1 ms | 5.12 ms | 0 ms | 102 | 3 | 3 | 65.0 ms |
| 1 ms | 4.62 ms | 90 ms | 3 | 3 | 3 | 149.4 ms |
| 1 ms | 4.70 ms | Studio | 6 | 3 | 3 | 147.4 ms |
| 40 ms | 47.43 ms | 0 ms | 105 | 56 | 12 | 69.4 ms |
| 40 ms | 47.37 ms | 90 ms | 3 | 3 | 3 | 150.0 ms |
| 40 ms | 48.18 ms | Studio | 6 | 6 | 6 | 142.2 ms |

At the 40 ms setting the studio submitted 24 MiB of RGBA pixels, compared with 48 MiB for immediate loading and 12 MiB for a fixed delay. These are counts of source pixels passed to WebGL. Mip generation, driver copies and actual bus traffic are outside this count. The studio took 72.8 ms longer than immediate loading after the last choice. Peak committed texture payload stayed at 33,554,424 bytes on desktop and reached 8,388,600 bytes in the low profile.

For isolated choices the test switched from iron oxide to the same uncached concrete surface after 320 ms of inactivity. Across three pairs the median time to the first fetch fell from 102.6 ms with a fixed delay to 0.5 ms in the studio. The median time to first draw fell from 141.2 ms to 45.3 ms. All six results matched pixel for pixel.

The repeat run used a fresh build with the low-profile hint. It submitted its first frame in 1.15 seconds, drew all 600 callbacks across the four views and reached 60.01 FPS at native 1080p. Isolated choices took 140.6 ms with a fixed delay and 44.1 ms in the studio by median. At the requested 40 ms cadence, immediate loading issued 99 decodes and 57 uploads in the repeat, compared with 56 and 12 in the primary run. The studio issued six decodes and six uploads in both. The amount of avoided work depends on how quickly the browser would have completed the obsolete requests.

### Release and recovery

The cancellation test delayed delivery of the third browser bitmap. Canceling closed the first two immediately. The 16,777,212-byte reservation stayed in place until the last bitmap returned and closed. After 100 superseded choices the original surface still matched the initial pixels. Only the final choice loaded. The test also simulated a missing ARM map, retried it, forced WebGL context loss and compared the restored frame pixel for pixel.

Cache trimming reduced the renderer's texture count from nine to three while preserving the drawn image. A separate Three.js entry exercised the Canvas decoding fallback. Releasing its three maps returned the renderer to the single lookup texture present before loading. The Salt studio released all textures, geometry, materials and reservations. The no-WebGL test fetched only color images. These are local results for this browser, scene and device.
