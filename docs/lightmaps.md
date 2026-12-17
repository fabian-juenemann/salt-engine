# Detailed light on static surfaces

Use a lightmap for close-up contact shadows and diffuse color on a floor, wall, ceiling or countertop. The CPU baker traces the static geometry once. The browser reads the atlas through ordinary filtered WebGL 2 textures. A moving actor can keep using a coarse SLT1 probe field. A `SunCache` still handles direct shadows.

## Bake a floor in Node

Use the [local installation](./install.md) and add `three-mesh-bvh@0.10.1` to the asset build project. Run this ESM file in a directory with no existing `floor.bin`. The output is a self-contained SLM1 lightmap. Only the build project imports `lightmap-bake`.

```js
import { writeFile } from 'node:fs/promises'
import { BoxGeometry, Mesh, MeshBasicMaterial } from 'three'
import { bakeLightmap } from 'saltkit-webgl/lightmap-bake'
import { encodeLightmap } from 'saltkit-webgl/lightmap'

const block = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ color: 0xad6447 }))
block.position.y = .5
const charts = [{
  id: 'floor', origin: [-3, 0, 3], u: [6, 0, 0], v: [0, 0, -6],
  width: 192, height: 192
}]
const atlas = await bakeLightmap(block, charts, {
  format: 'r8', radius: 1.2, samples: 32, seed: 42, maxMip: 2
})
await writeFile('floor.bin', encodeLightmap(atlas), { flag: 'wx' })
block.geometry.dispose()
block.material.dispose()
console.log(atlas.bytes, atlas.stats)
```

The chart defines a receiving plane even if it is absent from the proxy. For multi-bounce baking, also include the floor in the proxy so secondary rays can hit it. Set `format: 'rgba8'`, `bounces: 2` and supply the scene's linear `energy`, `sky` and direction toward the `sun`.

## Draw with probes and a cached sun shadow

Serve `floor.bin` next to the page. The following module draws once into an existing Three renderer. Pass an SLT1 URL for the same room as the second argument. Omitting it uses Salt's ambient sky. R8 adds local contact to either source. Use the same world coordinates in both steps.

```js
import { BoxGeometry, Mesh, PerspectiveCamera, PlaneGeometry, Scene, Vector3 } from 'three'
import { Lighting, SunCache, createLightmap, fetchField } from 'saltkit-webgl'

export async function showFloor(renderer, fieldUrl = null) {
  const response = await fetch('./floor.bin')
  if (!response.ok) throw Error('Missing floor lightmap')
  const lm = createLightmap(await response.arrayBuffer(), {
    maxBytes: 1024 * 1024, maxSize: 1024
  })
  const probes = fieldUrl ? await fetchField(fieldUrl) : null
  const shadow = new SunCache({ size: 512, span: 8, depth: 20, interval: Infinity })
  const rig = new Lighting({ probes, shadow })
  const scene = new Scene()
  const camera = new PerspectiveCamera(50, renderer.domElement.width / renderer.domElement.height, .05, 40)
  camera.position.set(3, 2.2, 4)
  camera.lookAt(0, .35, 0)
  const floor = new Mesh(
    new PlaneGeometry(6, 6, 12, 12),
    rig.surface(lm.surface({ color: 0xe9e0ca, roughness: .7 }))
  )
  floor.rotation.x = -Math.PI / 2
  const block = new Mesh(new BoxGeometry(1, 1, 1), rig.surface({ color: 0xad6447 }))
  block.position.y = .5
  scene.add(floor, block)
  lm.assign(floor, 'floor')
  shadow.cast(block)
  shadow.update(renderer, scene, rig.uniforms.saltSun.value, new Vector3())
  renderer.render(scene, camera)
  return () => {
    floor.geometry.dispose()
    block.geometry.dispose()
    rig.dispose()
    shadow.dispose()
    probes?.dispose()
    lm.dispose()
  }
}
```

Call the returned function on teardown. Geometry, maps and probe fields belong to the caller. The rig releases its own materials. Reuse an atlas across receivers, then dispose it once after the last receiver is gone. Keep its CPU bytes resident for context restoration. If a caster moves, invalidate and update the sun cache. Changes to static geometry require a new bake.

## Choose a format

| `format` | Storage per texel at each resolution | Texture reads | Appropriate use |
| --- | --- | --- | --- |
| `r8` | 1 byte | 1 | Detail on top of current ambient lighting, including a live `ProbeTrack`. |
| `rgba8` | 4 bytes | 1 | Default. Static colored diffuse light and an independent sky term. |
| `split` | 1 byte at full resolution and 5 bytes at each lower level | 2 | Precise contact detail with slowly varying color. Requires `maxMip >= 1`. |
| `rgba4` | 2 bytes | 1 | A single compact color sample when visible quantization is acceptable. |

R8 stores cosine-weighted local accessibility. A hit at distance `d` inside `radius` removes `(1 - d / radius)²` of that ray's contribution. Unblocked rays contribute one. The shader multiplies the current indirect diffuse term by this factor. If the coarse field already contains a sharp contact, avoid attenuating it twice by reducing `radius` or `lm.uniforms.saltLightWeight.value` in the range 0 to 1.

Color modes store indirect irradiance divided by pi and the fraction of unfiltered paths escaping directly to sky. RGB is linear after decoding. The shader uses the live sky through that fraction and scales the static bounce with the surface's `bounce` and Salt's day factor. Direct sun, specular reflection, emission and fog continue through the usual surface path. The static bake keeps its original lighting directions, pane colors and emissive intensities when the world changes.

RGBA8 stores the square root of each channel divided by the square root of `range`. RGBA4 uses the same encoding and four bits per channel. Larger ranges preserve brighter sources at lower precision. Inspect `atlas.stats.clippedTexels`. The split format normalizes RGB by `range`, takes the maximum of those components and sky accessibility, and stores its square root as R8. A half-width, half-height RGBA8 texture stores the component ratios. Each level is filtered in linear space before encoding. Abrupt color boundaries can soften while the intensity stays detailed. The second sample uses another texture unit.

To prepare several deployment choices in one solve, set `format: 'rgba8', extraFormats: ['split', 'rgba4']`. The additional atlases are `atlas.variants.split` and `atlas.variants.rgba4`. Encode each separately. Their total payload including the primary must fit `maxBytes`. R8 has its own distance-based visibility estimator and needs a separate solve.

## Geometry, filtering and limits

- Each chart needs a unique string `id`, a world-space corner `origin`, two full side vectors `u` and `v`, and integer inner dimensions. The receiving normal is `normalize(cross(u,v))`. Reverse one axis and move the origin to flip it. Non-orthogonal sides work. A chart covers a full parallelogram, including any unused area.
- `planLightmap(charts, options)` computes the layout and payload bytes before tracing. Charts are sorted by padded height. Look them up by id. Packing tries several shelf widths. It can fail on a set that would fit with a different packing. Split large jobs by room or change texel dimensions.
- Set `maxMip` from 0 to 6. The default 2 stores three levels including the base. Each chart reserves a border of `2 ** maxMip` base texels on all sides and aligns its padded bounds to this grid. Every level repeats its own edge values. The texture stops at that level, keeping at least one border texel. Keep the supplied filtering and anisotropy of 1. Extra generated mips or wide anisotropic footprints can cross into adjacent charts.
- `lm.assign(mesh, id)` updates parent matrices and projects world positions into a normalized Uint16 `uv1` attribute at 4 bytes per vertex. Existing `uv` stays untouched. The mesh needs a static CPU-side position attribute. Give each receiver its own geometry or pass `{ clone: true }`. The clone belongs to you. Set `replace: true` explicitly to overwrite existing `uv1`. Perform assignment before GPU upload.
- The default plane and bounds tolerance is `1e-5 * max(1, length(u), length(v))` in world units. Override `tolerance` for quantized coordinates. `{ project: true }` projects off-plane vertices and clamps them into the chart. The sides of a thick slab inherit top-edge lighting. Use separate meshes for individually lit sides.
- `lm.surface(options)` composes the Salt shader headers, uniforms, world and shade hooks. Its diffuse adjustment executes before the caller's `shade` code. Color modes disable vertex probes for that material to avoid accumulating two baked fields. R8 honors the original probe setting. For custom materials, use `lm.vertexHeader`, `lm.world`, `lm.fragmentHeader` and `lm.uniforms`. Call `vec4 saltLightmap()` in the fragment stage. R8 returns zero RGB and accessibility in alpha. The `lm.shade` snippet expects Salt surface locals.
- SLM1 contains a four-byte magic, a little-endian 32-bit UTF-8 JSON length, the chart metadata and tightly packed mip payloads. RGBA4 words are little endian with red in the high nibble. Split levels after the base hold R8 followed by RGBA8. `decodeLightmap(bytes)` validates dimensions, ids, padded bounds, overlap and byte length, then borrows the input. `createLightmap` accepts bytes or a decoded atlas. Misaligned RGBA4 views and big-endian hosts require a copy for upload. Apply network size limits separately before buffering large responses.
- The default payload budget is `maxBytes: 64 * 1024 ** 2`, the default side limit is `maxSize: 4096`, and the absolute side limit is 8192. Check the renderer's maximum texture size. At most 1024 charts fit one job. Pass the same custom limits to the planner, baker, encoder and loader. Payload excludes headers, geometry, driver allocation and JavaScript overhead.

## Offline settings

Use `bakeLightmap(root, charts, options)` in Node or a dedicated worker. It returns a promise and performs CPU work on its calling thread. Set `signal` for cancellation or `onProgress({ id, done, texels })` for row progress. Both enable cooperative yielding after at most 8,192 requested initial paths during tracing. The hierarchy build and mip encoding are synchronous. An aborted job throws and releases its temporary geometry.

| Setting | Default | Effect |
| --- | --- | --- |
| `samples`, `seed` | 32, 42 | Fixed 1 to 8192 initial paths per texel. A rotated disk gives cosine-weighted directions. Later bounces use randomly shifted Halton coordinates. |
| `bounces` | 2 for color, 0 for R8 or a field | 0 to 8. Zero uses local contact only. A supplied decoded SLT1 `field` adds precomputed indirect RGB and sky visibility in color modes. |
| `radius`, `epsilon`, `offset` | 1.5, 0.002, 0.04 | Local contact distance for zero bounces, normal offset for ray origins and normal offset when sampling a field. Scale with scene units. |
| `sun`, `energy`, `sky` | `[-.56,.78,.48]`, `[4.1,3.8,3.45]`, `[.27,.39,.61]` | Direction toward the light, directional irradiance and sky radiance in linear RGB. Used in the diffuse solver. |
| `range`, `dither` | 2, 0 | Maximum encoded linear channel and optional ordered RGBA4 dithering from 0 to 1. |
| `denoise` | 2 for diffuse, 0 for contact | 0 to 4 chart-local smoothing passes weighted by visibility differences. Check fine contacts before increasing. |
| `guided` | false | For diffuse bounces only. Reuses first-hit distances to control smoothing. Defaults to four passes when enabled. |
| `contactCull` | true | Conservatively skip 4 × 4 blocks where no static triangle can intersect the contact hemisphere. Only applies to zero bounces. |
| `traversal` | `flat` | Uses public MeshBVH traversal to build a compact CPU query table. `library` calls the peer's raycast routine directly. |
| `maxTriangles`, `maxPaths`, `maxWorkBytes` | 250000, 134217728, 128 MiB | Caps proxy geometry, requested initial paths and scratch tile, sequence and contact-mask buffers. Secondary rays, the hierarchy itself, packed output and JS objects are separate. |

The proxy includes visible static triangle meshes and their placements, including instances. Mark subtrees with `userData.noBake = true` or use `include(mesh)`. Skinning, batched meshes and morphing positions are skipped. Use static stand-ins for procedural displacement and other animated geometry. Geometry is double-sided. Diffuse reflectance uses `mesh.userData.albedo`, material color or Salt base color. RGB arrays represent linear values. Instance tint, metalness and constant emission are supported. Texture detail, normal maps and alpha masks are absent from this solver.

Transparent materials normally pass through. Set `pane.userData.lightTransmission = [.86, .32, .12]` on a thin sheet to filter sky, bounce and secondary sun rays in color mode with positive bounces. This is a linear RGB multiplier per triangle crossing. Two faces of a solid apply it twice. The ninth sheet on one ray terminates transmission. Inspect `stats.capped` and `stats.transmissions`. Contact rays ignore these filters. Moving direct colored shadows, refraction and focusing require a separate renderer pass.

If only a coarse field is available, pass `field: decodeField(bytes)` to the color baker. It samples the field on the receiving side and multiplies both components by local accessibility. For moving probe blends, use a runtime `ProbeTrack` with R8. Keep the track out of the offline baker.

The contact prepass projects proxy triangles onto the plane, rejects geometry outside the forward distance interval and expands the projected bounds by the contact radius. A rectangular difference table marks potentially affected blocks. Each skipped block has full local accessibility. Field lookup and the deterministic random sequence continue unchanged. If the optional table would exceed the scratch budget or the chart has too few requested paths relative to the triangle count, the solver uses dense sampling. `stats.paths` counts requested initial paths. `stats.rays` counts actual query attempts, including secondary rays and tests toward the sun. `stats.skippedTexels` counts the saved contact estimates.

Try `{ samples: 18, guided: true }` for a faster preview of diffuse light. The guide stores each first opaque hit's proximity, averaged over the texel's rays. The half-weight distance is three times the square root of the world area of one texel. The four passes sample neighbors one, one, two and four texels away. Proximity, visibility and color edges reduce the filter weight. The guide costs four extra bytes per texel of the largest working chart, with no additional rays or browser resources. Thin details may soften. `denoise: 0` bypasses the guide.

## Static glass and a moving sun

The browser proof shares one `SunWindow` between `Lighting.filter` and `Atmosphere`. Set the filter on the rig before creating its materials. The same window drives colored direct light and shafts in the shadowed fog. Supply a linear RGBA map with transmission in RGB and glass coverage in alpha. The pane origin is its UV zero corner and both side vectors have full world length. Projection follows the current sun. Only the baked indirect part remains fixed.

The fixture uses five adjacent panes and a 5 × 1 nearest-filtered texture. Its `SunWindow` has `origin: [-4, .36, -4]`, `u: [0, 0, 8]` and `v: [0, 3.28, 0]`. The static proxy assigns the same RGB coefficients to the five corresponding sheets. Exclude the transparent sheets from opaque sun-depth rendering and keep their frames in the caster set. Dispose the transmission texture separately. The source fixture in `spec/browser/lightmap-integration.js` also shows how to share the shadow cache with the shaft pass.

## Reproduce the checks

Run these commands from the full source workspace. Tests and measurements are excluded from the installable library.

```sh
node --test spec/lightmap.test.mjs
node tools/lightmap-study.mjs
node tools/lightmap-denoise.mjs
node tools/lightmap.mjs
```

The browser fixture compares the same cameras, materials, cached sun and reflection capture. It builds an SLT1 field for the room from six single-texel charts at each grid point. A separate R8 variant uses that live field on the planar receivers. The renderer holds all comparison variants concurrently. The comparison records individual payload sizes and the shared renderer counts separately. The hardware query measures a submitted render, excluding offline preprocessing and warmup. The `--quick` flag runs a smaller smoke test without replacing the full report. The browser check also runs both code blocks above, with and without a field for the drawing step.

### Browser measurements

`checks/lightmap.json` records a 1920 × 1080 run in headless Chrome 158 on the laptop's integrated AMD Radeon through ANGLE and D3D11. The direct comparison used native resolution, three cameras and 72 warmed samples per variant. All eight variants drew 32,210 triangles in 71 calls. The sun shadow and local reflection each updated once. The figures below cover a whole scene render. Submission time is CPU wall time. GPU timers exclude presentation. Variation under shared machine load precludes a frame-rate guarantee.

| Receiver lighting | Texture bytes | SLM1 gzip bytes | CPU submit mean (ms) | GPU mean (ms) | GPU p50 / p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ambient baseline | 0 | 0 | 1.53 | 7.71 | 6.55 / 15.72 |
| R8 contact | 125,580 | 51,804 | 1.62 | 8.09 | 6.68 / 16.21 |
| Same contact in RGBA8 alpha | 502,320 | 64,263 | 1.48 | 8.11 | 6.81 / 17.08 |
| RGBA8 two-bounce color | 502,320 | 245,249 | 1.54 | 7.96 | 6.83 / 15.96 |
| RGBA4 with 0.5 dither | 251,160 | 39,171 | 1.44 | 8.24 | 6.90 / 16.01 |
| Split color | 245,180 | 128,265 | 1.60 | 8.79 | 6.92 / 16.34 |
| Split color at 18 paths | 245,180 | 140,915 | 1.48 | 8.37 | 6.84 / 16.16 |
| R8 with live probes | 125,580 | 51,804 | 1.44 | 7.61 | 6.93 / 9.21 |

Five charts hold 72,762 inner texels. Texture bytes include the 184 × 520 atlas and two lower levels. These are payload sizes. Driver storage may differ. The receiver UVs add 1,068 bytes. The separate 4 × 3 × 5 probe grid has 1,440 bytes of samples. Each lightmap texture uploaded once. A forced minification check sampled the last level of two adjacent charts correctly in all four formats. WebGL reported no errors. Three's geometry and texture counters returned to zero after disposal. The minified ESM import of `createLightmap` alone was 7,273 bytes, 3,217 bytes gzipped, excluding Three.

R8 saved 75% of the contact payload with byte-identical rendered RGB. A zero lightmap weight also matched the ambient baseline exactly. For static color, split saved 51.19% of the RGBA8 payload and used a second texture read. Its mean GPU time was higher in this run. Compare raw framebuffer results before JPEG encoding. SSIM uses non-overlapping 8 × 8 luminance windows. The affected-pixel error includes only pixels where RGBA8 changes any baseline channel by more than one byte.

| Against RGBA8 at 72 paths | SSIM across three views | Affected-pixel RGB MAE (out of 255) | Worst channel error |
| --- | ---: | ---: | ---: |
| Split, 72 paths | 0.99872 to 0.99915 | 0.27 to 0.30 | 4 |
| RGBA4, 72 paths | 0.97835 to 0.98477 | 2.18 to 2.37 | 25 |
| Split, 18 paths | 0.99209 to 0.99385 | 1.91 to 2.16 | 19 |

The shared two-bounce solve for three formats took 56.62 s and traced 20,051,554 queries. It recorded 1,474,186 glass crossings with zero capped paths or clipped texels. The single 18-path split solve took 13.51 s and traced 5,014,032 queries. Initial paths fell exactly 75% from 5,238,864 to 1,309,716. The cheaper bake leaves visible mottling on broad walls. Compare `checks/lightmap.jpg`, `checks/lightmap-split.jpg`, `checks/lightmap-compact.jpg` and `checks/lightmap-economy.jpg`.

The combined check used 36 warmed samples per mode. The lens ran at 1920 × 1080, the fog and shafts at 640 × 360 with 18 light steps. The tinted split scene averaged 7.02 ms GPU. Adding fog and shafts gave 8.58 ms mean, 7.56 ms median and 16.82 ms p95. Substituting R8 and probes on the receivers gave 8.59 ms mean. The sun moved twice and returned to the starting direction. The three shadow refreshes restored the original frame exactly. See `checks/lightmap-glass.jpg` and `checks/lightmap-rays.jpg`.

### Offline measurements

`checks/lightmap-study.json` records Node timings, hashes and error samples on the development laptop. Five warmed runs alternate execution order for the traversal and contact comparisons. The shared-format comparison uses three runs. All matching hashes cover the complete encoded bytes. CPU load varies during development. Treat timings as local measurements.

| CPU comparison | Earlier median | Alternative median | Image result |
| --- | ---: | ---: | --- |
| Direct MeshBVH queries and the reusable traversal stack, R8 | 190.97 ms | 97.54 ms | Same SHA-256 |
| The same traversal comparison for two diffuse bounces | 965.98 ms | 495.18 ms | Same SHA-256 |
| Three separate color solves and one shared solve | 774.65 ms | 260.67 ms | All three hashes match |
| 24 × 24 open floor with three blocks, dense and culled contact | 46.46 ms | 6.10 ms | Same SHA-256 |
| Furnished room, dense and culled contact | 163.94 ms | 164.96 ms | Same SHA-256 |

On the sparse floor the mask reduced 524,288 rays to 35,840 and used 4,096 bytes. The room reduced 307,584 rays to 289,664 with a slight elapsed-time increase. The reduction depends on empty space. The shared solve performed 294,427 queries for the three output encodings together. Independent solves required 883,281.

Three 12 × 10 patches sample the floor, back wall and tabletop. A 4,096-path reference per texel tests the suggested quarter ray budget. For a white receiver and a fixed 0.4 grey sky, linear RGB RMSE was 0.01257 at 64 raw samples, 0.00835 at 64 samples with two smoothing passes and 0.01021 at 16 samples with the same passes. For R8, 64 unsmoothed samples gave accessibility RMSE 0.00791. Two smoothing passes raised it to 0.02168. Keeping fine contacts is the reason for the different smoothing defaults.

`checks/lightmap-denoise.json` evaluates the optional guide on eight other 24 × 16 patches with an independently seeded 1,024-path reference. It uses the same white receiver and 0.4 sky. At 18 paths the RGB RMSE fell from 0.00934 to 0.00563 with the guide, a 40% improvement at the same 213,668 queries. Four ordinary smoothing passes achieved 0.00787. At 72 paths the ordinary two passes achieved 0.00514 and the guide achieved 0.00417. The aggregate gain varies by surface. Both sphere contacts were more accurate with 72 ordinary samples than with 18 guided samples. These are CPU comparisons on encoded RGBA8. The browser comparison above retains the ordinary filter in all variants.

The Neon performance review proposed sparse 3D bricks and a quarter ray budget. This planar implementation skips empty contact blocks and retains a regular coarse SLT1 grid for movable objects. It uses fixed counts on occupied blocks. The tests cover this implementation only. No sparse 3D field or glass-portal importance sampler was measured.

### Dependencies

The packer, thin-filter transport, scratch traversal, split encoding and Salt shader glue were written for this project. The CPU module uses [three-mesh-bvh 0.10.1](https://www.npmjs.com/package/three-mesh-bvh/v/0.10.1) for SAH construction and the reference traversal. The renderer and triangle math use [Three.js r187](https://github.com/mrdoob/three.js/tree/r187). Both carry MIT licenses in [NOTICE.txt](../NOTICE.txt). The proof geometry is procedural. No Afterlight code, scene or texture is included.
