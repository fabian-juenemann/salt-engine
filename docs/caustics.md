# Projected underwater light

`WaterWaves` supplies the same height and normal field to water and lighting shaders. `Caustics` projects sunlight through that moving field onto submerged surfaces. A tiled basin, a sloping beach or a moving object can receive the light. The projector needs WebGL 2 and a Salt `Lighting` rig. It works independently of the visible water mesh.

## Draw a sloping floor

The following ES module works with the [local package](./install.md) and a Three renderer. Set the canvas size first and create `const pool = makePool(renderer)`. Call `pool.draw(seconds, deltaSeconds)` each frame and `pool.drop(x, z)` to inject a ripple. The camera looks down from inside the water. A narrow bar above it casts a refracted shadow.

```js
import { BoxGeometry, Mesh, PerspectiveCamera, PlaneGeometry, Scene, Vector3 } from 'three'
import { Caustics, Lighting, RippleField, SunCache, WaterWaves } from 'saltkit-webgl'

export function makePool(renderer) {
  const scene = new Scene()
  const camera = new PerspectiveCamera(55, renderer.domElement.width / renderer.domElement.height, .025, 30)
  camera.position.set(0, -.3, 1.35)
  camera.lookAt(0, -1.7, -.45)

  const shadow = new SunCache({ size: 512, span: 11, depth: 24, interval: Infinity })
  const light = new Lighting({ direction: [.5, .9, .4], shadow })
  const ripples = new RippleField({ span: 8, displacement: true })
  const waves = new WaterWaves({ ripples })
  const focus = new Caustics(light, { waves, bounds: [-4, -3, 4, 3], depth: 2.3, samples: 4 })
  const floor = new Mesh(
    new PlaneGeometry(8, 6).rotateX(-Math.PI / 2),
    light.surface(focus.surface({ color: 0x97c3bc, roughness: .48 }))
  )
  floor.position.y = -1.85
  floor.rotation.z = -.1
  const bar = new Mesh(new BoxGeometry(.2, .25, 3), light.surface({ color: 0x516568 }))
  bar.position.set(0, .75, .2)
  scene.add(floor, bar)
  shadow.cast(bar)
  const center = new Vector3(0, -.7, 0)
  return {
    drop(x, z) { return ripples.impact(x, z, .32, .04) },
    draw(seconds, deltaSeconds) {
      ripples.update(deltaSeconds)
      light.setTime(seconds)
      shadow.update(renderer, scene, light.uniforms.saltSun.value, center, seconds)
      focus.update(renderer, seconds)
      renderer.render(scene, camera)
    },
    dispose() {
      floor.geometry.dispose()
      bar.geometry.dispose()
      focus.dispose()
      light.dispose()
      shadow.dispose()
      ripples.dispose()
    }
  }
}
```

For a dry material pass the usual options directly to `light.surface`. To combine static contact lighting with wet direct light, use `light.surface(focus.surface(lm.surface(options)))`. Assign the [lightmap chart](./lightmaps.md) to the mesh separately.

For smoother brightness between grid edges, import `SmoothCaustics` from the same package and use it in place of `Caustics`. It accepts the same options. Keep the 128-cell grid for detailed patterns, or try `grid: 112` with `size: 384` for the basin above. Use `samples: 4` if available. The [curvature comparison](#curvature-comparison) measures both settings.

## Share the waves

Use `waves.header` in the shader stages that evaluate waves and merge `waves.uniforms` by reference. In the vertex stage of a Salt surface the `world` hook can sample by world XZ before applying displacement. Use a horizontal mesh with enough subdivisions and its base height at the water level.

```glsl
vec4 wave = saltWave(worldPos.xz);
worldPos.y += wave.z;
worldNormal = saltWaveNormal(wave);
```

`wave.xy` contains negative height gradients in X and Z. The normal points up. `wave.z` is the height relative to still water in world units. `wave.w` is a crest indicator from the ripple texture. `waves.sample(x, z, out)` evaluates the same coefficients on the CPU and uses bilinear interpolation of the packed ripple field. Pass a reusable Three `Vector4` for repeated queries.

Eight plane waves travel at gravity-dependent frequencies. `wind` is a nonzero horizontal direction, default `[1, .35]`. Change it with `setWind(x, z)`. The reference `wavelength` is 0.75 m. The sum of the harmonic amplitudes is bounded by `amplitude`, default 0.034 m. `speed` scales phase speed and defaults to 1. Zero freezes the harmonics. Use `amplitude: 0` for a still sheet that responds only to disturbances.

The default `spectrum: 'pool'` distributes the harmonics by the golden angle and gives each component similar curvature. `spectrum: 'wind'` uses a more directional spread and a longer leading wave.

The optional `ripples` is a borrowed `RippleField`. Both its RG and RGBA modes supply slopes. Enable `displacement` for height and curvature channels. Advance this simulation once per frame before updating the caustics. `focus.update` sets the wave clock even when it skips the texture render. If using the waves alone, call `waves.setTime(seconds)` yourself.

## Coordinate the lighting passes

1. Set the sun direction toward the source. Update the ordinary above-water `SunCache` with dry casters. The projector samples this depth map at the wave entry point. Set `shadow: false` on the projector if the rig has a cache that should be ignored here.
2. Call `focus.update(renderer, seconds)` outside other draw calls. The return value reports whether it drew a new map. A third argument of `true` forces an update while enabled in daylight. A static cache can use `interval: Infinity`. Call `focus.invalidate()` when external scene data changes. A new light direction, a fresh dry shadow capture, a wind change or rewinding time also invalidates the cache.
3. For submerged casters, supply a second `SunCache` as `underwaterShadow`, on a distinct layer. Capture it after the projector update using `focus.direction` as the light vector. This is the refracted direction toward the source. Include only underwater blockers on that layer. Invalidate the affected caches when moving geometry. A mesh spanning the surface needs separate caster proxies if it should cast accurate shadows on both sides.
4. Render the scene. The receiver hook updates the direct BRDF and preserves indirect light, reflection, emission and local lights. For a material using a `SunWindow`, the glass filter samples the mean water entry point. On wholly submerged meshes `shadow: false` in the surface options skips the ordinary dry shadow lookup. The projected map still carries the overhead shadows.
5. After a WebGL context restore, invalidate the shadow caches and projector before drawing again, including static maps. Dispose the projector when done. It owns the light texture and grid. The caller retains the rig, shadow caches, ripples, materials outside the rig and scene geometry.

## Projection controls

| Option | Default | Effect |
| --- | --- | --- |
| `level`, `bounds` | 0, `[-4,-4,4,4]` | Water Y and the surface opening in min X, min Z, max X, max Z order. |
| `depth` | 2 | Vertical distance to the deepest focus slice. Deeper fragments reuse its pattern while absorption continues. |
| `ior` | 1.333 | Water-to-air index ratio, 1.01 to 3. |
| `absorption` | `[.32,.095,.045]` | Linear RGB attenuation coefficients per world unit. `focus.absorption` is a mutable Three vector. |
| `strength` | 1 | Multiplier of submerged direct irradiance. Set `focus.enabled = false` to return to the ordinary surface path. |
| `waterline` | false | Match the wet boundary to moving waves. Useful on steps and walls. Only a narrow band around the mean level evaluates wave height per fragment. |
| `size`, `grid` | 384, 128 | Longest texture side and longest grid dimension. A single number preserves the opening aspect ratio. Pairs give exact X and Z sizes. Texture sides support 8 to 4096 texels, the grid supports 4 to 512 cells per axis. |
| `layers` | 2 | One to four reference depths. R8 holds one, RG8 holds two, RGBA8 holds three or four. |
| `range` | 16 | Approximate concentration at saturation. Choose 4, 8, 16 or 32. High values preserve peaks with fewer levels for dim light. |
| `samples` | 0 | Request 4 for multisampled grid coverage. The first draw checks format support. Read `focus.target.samples` for the effective count. |
| `mipmaps` | true | Automatic filtered levels for distant receivers. |
| `interval` | 0 | Minimum seconds between ordinary refreshing draws. Cached lighting can lag the visible water. |
| `maxBytes` | 16 MiB | Limit on the index and texture payload plus any requested multisample buffer. |

`focus.indexBytes`, `focus.textureBytes` and `focus.sampleBytes` describe the payloads. `focus.bytes` is their sum, including the requested multisample storage even after a fallback. These values exclude driver padding, CPU objects, ripples and shadow maps. To omit the effect on a low-end profile, instantiate only `WaterWaves` and use unwrapped surface options. The disabled flag suspends draws on an existing projector and retains its resources.

## Model and boundaries

Each vertex refracts the incoming sun by Snell's law. The shader traces to a horizontal plane, subtracts the flat-water displacement and projects the result into normalized opening coordinates. For multiple slices the relative depth is `(i + 0.25) / (layers - 0.75)` for zero-based index `i`. Each slice uses one grid instance and one color channel. The fragment shader estimates contraction from the determinant of two source-coordinate derivatives. Overlapping triangles add their energy. A single filtered texture read interpolates the channel weights at the receiver depth.

`SmoothCaustics` computes a second estimate of the projected area at each grid vertex. It differentiates the harmonic height gradients, the normalized wave normal and the refracted ray advance. When ripples are attached, four neighboring texels supply slope changes by central differences. The shader interpolates the signed area determinant. It limits the resulting concentration to between half and twice the ordinary triangle value because the determinant can cross zero inside a fold. The extra calculation and one varying affect only the optional projection pass. The receiver and payload sizes remain unchanged for a given grid and resolution.

The flat refracted ray determines the receiver's incidence angle, entry point and path length. Daylight includes the cosine ratio across the surface and Schlick transmission. Absorption multiplies each linear channel by `exp(-coefficient * pathLength)`. This models the incoming segment. Apply any eye-to-surface absorption separately. Pool walls block rays whose flat entry lies outside the opening.

Custom fragment shaders can merge `focus.header` and `focus.uniforms`. `saltCausticWet(P)` checks the water level and rectangular footprint. `saltCausticCoverage(P)` gives fractional coverage along a moving waterline. `saltCausticEntry(P)` returns the flat entry in world coordinates. `saltCaustic(P, geometricNormal)` returns the direct RGB factor or one for dry points. Its single-argument form uses the refracted light direction for slope bias. On the CPU, `focus.project(point, out)` writes entry UV and path length to a Three `Vector3`, returning null outside the opening.

Call the fragment helper before diverging on a per-pixel condition. It differentiates the interpolated world position and projects those gradients into texture coordinates before skipping a dry fragment. This avoids reading an excessively blurred mip level in a partially submerged group of pixels. Keep the effect near a local scene origin so small height changes remain representable at GPU precision.

This approximation uses a horizontal mean surface, a directional source and a finite number of depth samples. It can miss small folds and clip very bright rays. Narrow beams may shimmer under fast motion. The default boundary is the mean water level. With `waterline: true`, wet coverage follows the surface displacement and softens over about one pixel on walls. The light path and the CPU projector still use the mean plane. Glass dispersion, curved containers, interreflection and a fully refracted volume shadow are outside this model.

## Reproduce the checks

Run these commands from the source workspace.

```sh
node --test spec/caustics.test.mjs
node tools/caustics.mjs --study
node tools/caustics.mjs --curve
node tools/caustics.mjs
```

The browser check uses a procedural 8 × 6 m basin. Its floor slopes from 1.2 to 2.4 m depth. The fixture shares a packed displacement field, a contact lightmap, a local emitter and two independent sun caches. An additional wall view combines a colored glass filter with the moving waterline. It isolates the receiver shading, so a separate visible water mesh does not cover the floor.

`checks/caustics.json` contains the frame measurements, optical checks, bundle sizes, example execution and video verification. `checks/caustics-study.json` isolates the projected map. For each tested spectrum the CPU independently traces 442,368 equal-area samples using vector Snell refraction, without a caster shadow. It accumulates flux at 0.48 m and 2.4 m depth into 64 × 48 bins. Each bin is compared with the mean of 6 × 6 GPU texels. Both implementations share the initial wave coefficients. The CPU reference uses a different accumulation method from the rasterizer.

The proof clip `checks/caustics.webm` follows the same three camera poses and interpolation as the timed camera path. Its 90 rendered frames at 960 × 540 and 30 Hz are encoded separately from the native measurements. The tool uses browser [WebCodecs frames](https://developer.mozilla.org/en-US/docs/Web/API/VideoFrame/VideoFrame), a single [WebM video track](https://www.webmproject.org/docs/container/) and the [Matroska element definitions](https://www.matroska.org/technical/elements.html). It checks the byte limit, decoded duration, dimensions and three distinct playback samples.

### Rendering costs

[Native measurements](../checks/caustics.json) use headless Chrome 158 at 1920 × 1080 on the development laptop's integrated AMD Radeon through ANGLE and D3D11. Each path gets 12 warmup frames and 54 timed frames, alternating submission order on the same route. CPU numbers measure submission. GPU queries cover the scene draw including any map update, excluding presentation. The isolated map median comes from a second sequence of forced updates. These are measurements on one machine under shared load.

| Variant | Projection size, layers, samples | Payload bytes | CPU mean (ms) | GPU mean (ms) | GPU p50 / p95 (ms) | Map p50 (ms) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Dry | None | 0 | 0.44 | 6.08 | 6.08 / 6.58 | |
| Still, cached | 384 × 288, 2, 0 | 323,126 | 0.48 | 7.39 | 7.37 / 8.01 | |
| Lite | 256 × 192, 1, 0 | 123,135 | 0.56 | 7.37 | 7.36 / 7.98 | 0.161 |
| Default | 384 × 288, 2, 0 | 442,358 | 0.54 | 7.80 | 7.79 / 8.44 | 0.539 |
| Balanced | 384 × 288, 2, 4 | 1,327,094 | 0.57 | 8.11 | 8.09 / 8.81 | 0.870 |
| Fine | 640 × 480, 4, 4 | 6,885,328 | 0.58 | 9.13 | 9.08 / 9.74 | 1.781 |

The dry frame draws 9,584 triangles in 22 calls. Each moving variant adds one grid draw. The default adds 49,152 triangles. Its 128 × 96 grid uses 147,456 index bytes and its mipmapped RG8 texture uses 294,902 bytes. Multisampling adds 884,736 bytes at that size. The fixtures share one 121,212-byte contact lightmap and a single capture per sun cache. All variants coexist during the check. Three reported zero textures and geometries after disposal.

The minified ESM import of `WaterWaves` alone from `saltkit-webgl/caustics` used 3,482 bytes and 1,842 bytes gzipped, excluding Three. Adding `Caustics` brought the total to 14,802 bytes and 6,370 bytes gzipped. Choosing `SmoothCaustics` gave 16,508 bytes and 6,977 bytes gzipped. The bundle check verifies that the extra curvature shader appears only when the smooth class is imported.

Compare the [still floor](../checks/caustics-still.jpg), [lite](../checks/caustics-lite.jpg), [default](../checks/caustics-standard.jpg), [balanced](../checks/caustics.jpg) and [fine](../checks/caustics-fine.jpg) images. The [steps](../checks/caustics-steps.jpg) and [close view](../checks/caustics-detail.jpg) show the same balanced settings at other depths. Across the three views, luminance SSIM against the fine frame measured 0.837 to 0.865 for lite, 0.903 to 0.933 for default and 0.919 to 0.945 for balanced. The calculation uses non-overlapping 8 × 8 windows of the raw framebuffer. The fine frame is a visual comparator. Use the independent flux comparison below to assess projection accuracy.

### Light concentration and motion

The [projection study](../checks/caustics-study.json) compares identical 128 × 96 grids and two 384 × 288 channels at 2.4 m depth. A unit gain corresponds to flat-water illumination. Large changes measure the fraction of RGB channels changing by more than 64 of 255 across eight adjacent frame pairs at 60 Hz with the camera fixed. They include real motion and temporal aliasing. Map times use 48 warmed GPU samples each.

| Range | Samples | Mean gain | Gain RMSE | Correlation | Large changes | Map p50 (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 8 | 0 | 0.875 | 0.405 | 0.938 | 0.153% | 0.541 |
| 16 | 0 | 0.923 | 0.289 | 0.963 | 0.192% | 0.540 |
| 32 | 0 | 0.952 | 0.241 | 0.965 | 0.219% | 0.538 |
| 8 | 4 | 0.873 | 0.398 | 0.946 | 0.112% | 0.859 |
| 16 | 4 | 0.920 | 0.267 | 0.976 | 0.136% | 0.862 |
| 32 | 4 | 0.944 | 0.188 | 0.986 | 0.150% | 0.866 |

The independent mean was 0.987. At 0.48 m depth, the default mean was 0.997 with an RMSE of 0.030. The deeper slice shows the main tradeoff. Stronger focusing clips bright folds in the additive buffer. Raising the range preserves more flux and makes dim gradients coarser. Four samples reduced the fraction of large changes at range 16 by 29% in this scene. The directional wind preset at the same range and sample count measured 0.254 RMSE against its own ray reference and 0.103% large changes.

The [animation](../checks/caustics.webm) occupies 670,603 bytes. The fixed camera check advanced 24 steps at 60 Hz and then rewound. Every moving variant restored the initial central crop exactly. A separate local ripple changed the balanced image by up to 93 channel levels. Resetting the field restored it exactly.

### Curvature comparison

The [curvature study](../checks/caustics-curve.json) compares both projector classes. The coarse gain error uses the same 6 × 6 texel bins as above. The finer comparison traces 995,328 rays and tests 192 × 144 bins, each covering 2 × 2 texels. All rows use range 16, four samples and two 384 × 288 channels at the same simulated time. Map medians use 48 warmed GPU samples each.

| Projector and grid | Payload bytes | Coarse RMSE | Fine RMSE | Fine correlation | Large changes | Map p50 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Ordinary 128 × 96 | 1,327,094 | 0.267 | 0.575 | 0.935 | 0.136% | 0.866 |
| [Smooth 128 × 96](../checks/caustics-curve-bounded.jpg) | 1,327,094 | 0.234 | 0.536 | 0.934 | 0.131% | 0.866 |
| [Smooth 112 × 84](../checks/caustics-curve-smooth112.jpg) | 1,292,534 | 0.230 | 0.547 | 0.930 | 0.120% | 0.775 |
| [Smooth 96 × 72](../checks/caustics-curve-smooth96.jpg) | 1,262,582 | 0.231 | 0.569 | 0.920 | 0.115% | 0.691 |

The 112-cell setting reduces index bytes by 23.4% and smooths the triangle interiors. Narrow bright folds can still step between texels, especially on the coarser grids. The 128-cell grid retains finer shape detail. A separate comparison at range 32 lowered fine RMSE from 0.451 to 0.414 with curvature on that grid.

Six additional cases vary phase, incident angle, amplitude, spectrum and the two ripple formats. At 2.4 m depth, aggregate coarse RMSE across these cases fell from 0.219 for ordinary projection to 0.191 for smooth projection on the same 128-cell grid. Smooth projection with 112 cells gave 0.203 and lost some accuracy in the oblique case. At 0.48 m depth, the same three errors were 0.0325, 0.0312 and 0.0330.

An independent gradient check evaluates the shader expression at 3,072 points. It compares each signed determinant with central differences of CPU ray endpoints spaced 0.00001 m either side of the point. The largest absolute difference was 0.000135, including the 16-bit readback error. The reference had 387 negative determinants. The sign check found no reversals among points with absolute determinant above 0.001.

### Optical and precision checks

* A flat sheet stored 16 in every active channel at range 16. The attenuated RGB result matched the analytic expectation within one byte for one to four layers. The CPU and GPU wave samples also agreed within one encoded level with either ripple format.
* The overhead bar's projected center moved from the unrefracted prediction of −2.063 m to −1.633 m. Snell refraction predicted −1.632 m. The largest error after moving the bar and returning it was 4.3 mm. A second submerged blocker gave edge errors of at most 10.2 mm in contact and 4.4 mm when lifted by 20 cm. Its four shadow captures reused one static focus map.
* The [wall](../checks/caustics-deck.jpg) and [dark wall](../checks/caustics-dark.jpg) checks kept the upper dry strip identical when switching to moving wet coverage. The vertically integrated boundary stayed within 0.115 mm of the CPU height across the sampled columns and times. Pairs straddling a shared wall by 2 micrometres on either side gave 4,608 identical results under a vertical beam.
* The waterline test also renders that wall twice with coverage forced to zero and one. Of 1,771 partially wet pixels in the ordinary shadow, none exceeded the brighter endpoint in any channel. All 1,062 pixels in both shadows received zero direct light in the byte readback. This guards against a thin bright seam observed during development when differentiating clamped entry coordinates.
* With one to four layers, the dim ramp produced channel levels 10 to 38. Both the largest error and the largest step at a layer boundary were one byte. The check repeated with coordinates rounded to binary16. The hardware advertises 23 precision bits for medium floats. This simulates a limited input while the shader can still use higher precision internally.
* This device reports a maximum of eight samples. The test simulated a device limit of two and, separately, a format supporting only two. Both paths selected zero samples and produced the exact non-multisampled texture for every layer count. These tests cover fallback logic on this GPU. Mobile hardware has yet to be measured.

## Source credits

The projected refracted grid and derivative-based concentration adapt [Evan Wallace's WebGL Water renderer](https://github.com/evanw/webgl-water/blob/73eda8be832b649367b25ea5690c1f0181bb56ad/renderer.js#L225-L268), copyright 2011 Evan Wallace, MIT. Salt uses an indexed grid with implicit coordinates, an area determinant, additive depth channels, moving shadow caches and a shared CPU and GPU wave model. The MIT notice appears in [NOTICE.txt](../NOTICE.txt). The proof basin and materials are procedural.

The design comparison also examined [Martin Renou's ThreeJS caustics](https://github.com/martinRenou/threejs-caustics/blob/e24fa186406d0dccaa98e2055ebbede80f0350bb/shaders/caustics/water_vertex.glsl#L34-L66) and the [CAUSTIC//LITE wave model](https://github.com/JesusGalindez/caustic-volume-threejs-water/blob/d87351bff19831aa9d11c0679605fad6797b133f/README.md#L44-L47). The former explores environment-map ray marching. The latter motivated the spectrum comparison. No source or assets from these two projects are distributed.
