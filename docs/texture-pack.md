# Guarded texture packs

A repeating surface and a photograph need different import decisions.
Use `cookImage` for one ordinary color image. Use `cookNormalArmImages` only
for a matched pair of tangent-space normals and material data. For an
authored surface where you already have the ink and the repeating structure,
see [Two-map surfaces](#two-map-surfaces).

## Offline import

Install the local Salt archive and its Three peer as described in the package
README. Add the optional `sharp` peer in the Node build project. Keep the
cooker and Sharp out of browser entry points.

```js
// prepare.mjs, run once in Node
import { cookImage } from 'saltkit-webgl/cook'
import { textureBytes } from 'saltkit-webgl/cooker'

const pack = await cookImage('wall.jpg', 'wall-pack', {
  budgetBytes: textureBytes(620, 620),
  minFreeBytes: 512 * 1024 ** 2
})
console.log(pack.mode, pack.bytes, pack.withinBudget, pack.trials)
```

The optional reserve above is an example for an independent project. The
verification tools in this workspace enforce the stricter local disk reserve.
The command-line equivalents for a square or a larger rectangular allowance
are below. Each destination must be a **new directory** under an existing
parent. For a source checkout, replace `saltkit-cook` with `node engine/cook.mjs`.

```sh
saltkit-cook wall.jpg wall-pack
saltkit-cook wall.jpg wall-wide --budget=1102x620
saltkit-cook label.png label-simple --simple
saltkit-cook detail.png exact-pack --exact
saltkit-cook roughness.png data-pack --data
saltkit-cook normal.png material-pair --arm=arm.png
```

Use a single unrotated, 8-bit sRGB or sRGBA image in PNG, JPEG, WebP or
AVIF format. Data maps are interpreted as numeric channels. The browser
must support the original file format if the
cooker chooses the original. Source files are read only. The CLI writes
`material.json` last and records SHA-256 of each input file. Keep every file
in that output directory together. If a disk error interrupts a write, use
a fresh destination for the retry. A simple image pack uses PNG or a copy
of the source. Binary stamps and atlas packs use `tables.bin`. The two-map
compact format uses `xyar.bin`. The JSON on disk is compact. The CLI prints
the same metadata with indentation.

- `--exact` permits direct repetition only after comparing every RGBA texel,
  including alpha. Otherwise the source file is copied byte for byte. Filtering
  at wrap edges and the coarsest mip levels can still differ for a repeated tile.
- `--data` uses that same conservative choice for a single numeric map. It
  disables sRGB decoding on the GPU. Use `pack.map` in the intended material
  slot and respect `pack.map.repeat` when writing your own shader.
- `--simple` disables the three atlas modes and binary stamps. It corresponds
  to `tables: false`. It keeps the original distance-field PNG path for strokes.
  Check hard edges in motion before choosing it.
- `--full-trials` finishes all quality calculations for the candidates tested
  inside the byte budget. It corresponds to `fullTrials: true` for one image.
- `--raw` selects plain binary storage for stamp, table and pair packs if
  the target lacks [gzip streams](https://developer.mozilla.org/en-US/docs/Web/API/DecompressionStream).
  Serve these `.bin` files as ordinary binary files. The loader handles the
  embedded gzip stream itself.
- The budget refers to **nominal texture storage with mipmaps**. It limits
  candidate selection. An original fallback can exceed the budget. Inspect
  `withinBudget` before loading into a restricted cache. Keep a separate small
  preview if the full original cannot fit. A source chosen at build time as
  the fallback is distinct from a network or GPU failure during playback.
  Load errors reject the promise so the application can retain its current asset.

For PNG outputs of at least 8,192 bytes from maps of up to 4 MiB, the
importer samples neighbor differences. If enough neighbors are similar,
it tries adaptive PNG row filters and keeps the smaller file. This can
add encoding time. In the [PNG comparison](../checks/cooker-png.json),
filtering reduced a smooth 512² tile from 57,543 to 4,335 bytes and a
tile with variable alpha from 816,899 to 6,144. A grain tile grew from
125,858 to 244,133 bytes with the same filters, so the importer retained
the plain encoding. All four selected tiles, including a noise control,
matched the SHA-256 of their decoded RGBA inputs.

## Browser use

Serve the generated directory over HTTP alongside your WebGL2 application.
Keep the default high shader precision for 4K sampling and atlas addressing.
Limit parallel loads in your asset queue, especially for full-size pairs.
One 4096² pair can require a 64 MiB CPU buffer while loading.

```js
import { PlaneGeometry, Mesh } from 'three'
import { Lighting } from 'saltkit-webgl/lighting'
import { texturePack } from 'saltkit-webgl/texture-pack'

export async function makePanel(scene, signal) {
  const pack = await texturePack('./wall-pack/material.json', { signal })
  const light = new Lighting({ haze: 0 })
  const material = pack.surface(light, { roughness: .68, wet: false })
  const panel = new Mesh(new PlaneGeometry(2, 2), material)
  scene.add(panel)
  return () => {
    scene.remove(panel)
    panel.geometry.dispose()
    material.dispose()
    pack.dispose()
    light.dispose()
  }
}
```

Use one shared `Lighting` in a real scene. `pack.surface` binds all required
maps and shader code. A table pack's `map` alone is only one part of the image.
Keep the pack alive until you dispose its last material. Dispose it separately
from the material. If sharing a light, let its owner dispose it. An abort
signal cancels pending fetches. An image already in the native decoder may
finish before cancellation is observed. A disposed pack cannot create more
materials.

The verified sampling domain is the original 0 to 1 UV rectangle. Tables
use a top-origin binary layout and the loader handles the conversion to
Three UVs. Table shaders manage their own image filtering. The optional
`anisotropy` argument affects ordinary image maps, stamps and normal/ARM pairs.
Repeating color packs scale only their own lookup. Other maps
retain their original UVs. Do not silently repeat a complete atlas at
unrelated UV scales.

The [transparency check](../checks/cooker-audit.json) exercises alpha
values 0, 1, 2, 16, 63, 128, 254 and 255. In 24 comparisons of two PNGs
against the browser's original image path, the repeated pack and the
fallback agreed at every measured pixel. The test compares alpha and
compositing on dark and light backgrounds at four views each. Unfiltered
WebGL2 readback of the numeric maps also matched all four decoded channels
on the tested device, including RGB under zero alpha. Check the target
decoder and filtering when transferring this finding to other formats.

## How selection works

`cookTexture(rgba, width, height, options)` is the synchronous, file-free API.
Supply a top-to-bottom RGBA8 `Uint8Array`. The result includes a list of
trials and either a candidate or `mode: 'original'`. For in-memory candidates,
`checkTexture(rgba, width, height, candidate)` replays the native-scale RGB
test. It does not evaluate arbitrary filtered screen views.

The default gate checks **all original texel centers before accepting a
candidate**. Mean luminance SSIM
must reach 0.99 across nonoverlapping 8 × 8 windows, including partial edges.
Every window must score at least 0.94. Any RGB channel error above 12 display
levels, or aggregate RGB RMS above 2, also rejects the candidate. A single
bright pixel can fail a globally excellent score. The corresponding option
names are `minSSIM`, `minBlock`, `maxError` and `maxRMS`. An all-channel
repeat is proved separately. Partially transparent input bypasses approximate
modes. This is a conservative search over specific representations. A result
of `original` is possible even if a different codec could shrink the image.

For inputs with at least 2048² texels, a rejected trial may have `proof`
instead of a full `score`. An early block can fail the local gate, or the
accumulated squared error can exceed the allowed sum even if all remaining
pixels match. The smooth trial preserves the possibility of sparse repair
and photo fitting before taking this shortcut. Two samples at one repeating
phase can rule out every allowed gain. Three successive positions in a
single interpolation interval can rule out a monotone distance ramp.
If mandatory photo patches already exceed the atlas limit, the proof gives
lower bounds on required rows and bytes. Use `--full-trials` for complete
diagnostic scores and patch counts.

| Mode | Stored content and tradeoff |
| --- | --- |
| `repeat` | Smallest proven rectangular period on each axis. Works for non-power-of-two input and data channels. |
| `smooth` | Box-filtered linear-light color. `macroSize` defaults to 512 on the longest edge. |
| `sparse` | Smooth base, a two-byte index per 16 × 16 block and source RGB patches with a four-pixel border. Optional neighboring blocks reduce edge shimmer. |
| `stamp` | Two colors plus a repeating coverage map at native density or a smaller signed distance field. Inspect `stampMethod` on the trial. |
| `label` | A coverage mip chain and deduplicated neighborhoods with their original thin lines and curves. This uses one byte per coverage texel. |
| `layers` | Smooth base times a repeated linear gain. The phase estimate divides by the same bilinear sample used in verification. The candidate period `detailSize` defaults to 256. |
| `basis` | Local color palette, source-derived cosine patterns, a distant color mip chain and separately stored outlier blocks. Extra dependent reads cost GPU time. |
| `original` | The default recovery path if no smaller candidate satisfies the tests or the input is outside the search domain. |

The approximate search halves both dimensions together while they remain
even. Atlas modes require multiples of 16 up to 4096 per side. Sparse and photo
searches also require at least 2048² texels. The photo step is limited to
small residuals after smoothing, at most 5 byte levels RMS. It learns a
small dictionary of low-frequency luminance components over 8 × 8 source
blocks. Each atypical block that violates a local bound must fit as a literal
RGB tile with source-derived 8, 4, 2 and 1 pixel levels and surrounding texels.
Those patches and the palette occupy the RGB channels of a shared sRGB atlas.
The signed components use its linear alpha channel. Every chosen texel is
rechecked after encoding. No external model, guessed detail or reconstructed
text is involved. The ordinary dictionary can smooth fine contrast, and the
verification thresholds make no promise of perceptual equivalence for all
pictures, lighting or movement.

For a two-color marking the importer looks for a repeating silhouette.
It averages source-derived coverage at each phase and verifies the decoded
RGB colors, including tint variation. A `stamp` with `repeat` carries this
single-channel coverage at the original sample density. A stamp without
`repeat` stores a distance field. The binary forms use R8. The runtime
also reads older RGBA PNG stamps. For a deployed loader that accepts only
PNG stamps, keep using `--simple` until the loader is updated. The distinction
matters for magnified or moving high-contrast boundaries.

In the [edge comparison](../checks/cooker-stamp.json) a horizontal
4096² marking varied by one display level across the other axis. The
distance-field PNG passed at texel centers but reached an error of 117
levels across 20 views, with a frame-to-frame error peak of 68. Repacking
that field into R8 saved three quarters of its nominal storage and reproduced
the same errors. Repeating native coverage reduced both peaks to 1 in
that test. Its 1 × 4096 map occupied 8,191 bytes with mips. The PNG field
occupied 1,398,100 bytes. The two packs shipped 1,139 and 3,064 bytes
respectively, including their manifests. An irregular silhouette or a
stronger tint change can disqualify the compact result.


The default photo candidate uses one 4-byte index per 8 × 8 block, with
three independent pattern lookups and one palette index. For a larger
allowance of at least 3,642,600 bytes, the importer can test a second index
texture and seven pattern lookups on a busier source. It stores additional
filtered versions of the patterns. A decoder can tell this variant from
the `extra` table in the manifest. The extra reads, adjacent-block lookups
and interpolation are visible in GPU measurements. Use `--simple` to skip
these modes on a device with a tight shader budget.

A large positive and negative error close together can flicker even when
both stay within the peak limit. The photo encoder checks the signed error
range per channel within a block. At the default settings it stores the
block literally when the spread reaches 16. Both variants also test
midpoints across block boundaries. At corners where four blocks meet,
large estimated errors above 16 also require a literal block. The encoder
uses remaining space for the largest corner estimates from 12 to 16.
`optionalCorners` records how many of these additional candidates fit.
These checks reduce risk between texel centers. They cannot bound the
error for every possible UV, filter or camera path. Evaluate the target
lighting and motion before adopting a pack.

## Offline CPU and memory

The [paired CPU comparison](../checks/cooker-cpu-paired.json) uses generated
inputs. Each row has four fresh Node processes per implementation, with
interleaved order. Both implementations received identical input SHA-256
values. All twelve cases kept the selected mode, dimensions, nominal byte
count, selected score where present and output pixel hashes. The timing
excludes fixture preparation and file I/O. CPU time combines user and system
time. Peak resident memory includes Node and the input arrays. The table
gives medians. Small timing differences are uncertain under shared load.

| Generated case | CPU before, ms | CPU now, ms | Peak before, MiB | Peak now, MiB |
| --- | ---: | ---: | ---: | ---: |
| 4K unaligned RGBA, exact search | 31 | 15.5 | 197.73 | 133.75 |
| 4K noise, original retained | 6,108.5 | 188 | 141.83 | 137.83 |
| 4K noise, 1,024-byte limit | 633 | 31 | 137.37 | 134.32 |
| 4K repeated label neighborhoods | 5,734.5 | 1,765 | 161.43 | 155.89 |
| 4K sparse one-pixel marker | 2,406.5 | 1,507.5 | 137.29 | 137.73 |
| 4K gain tile | 4,899 | 3,703.5 | 141.85 | 141.81 |
| 2K cosine pattern and patches | 1,313 | 1,413.5 | 95.66 | 96.18 |
| 2K oversized photo atlas | 1,602 | 1,476.5 | 103.26 | 104.08 |
| 4K pair, repeated normals | 1,281 | 633 | 261.95 | 261.90 |
| 2K pair, varied normals | 343.5 | 304.5 | 118.83 | 118.42 |
| 4K mixed coverage distance mask | 2,023 | 1,992 | 230.01 | 167.19 |
| 1536² relief tile | 125.5 | 109.5 | 87.80 | 87.79 |

Two memory savings have direct causes. An unaligned view no longer needs a
64 MiB input copy. The distance transform reuses one 4K floating-point grid.
The label hash only narrows the search. All 576 bytes of a neighborhood
must agree, including its border. Where every contributing macro row is
horizontally constant, the verifier samples each distinct Y once per
window and still inspects every original texel.

The 2K cosine pattern took about 8 percent more CPU time in this run.
In the repeated-call test below, CPU time for that pattern fell from 1,235
to 984 ms. The two results give no general speed estimate for
photographs. For the oversized
atlas, 4,552 mandatory repairs among the first 8,480 blocks already needed
at least 3,649,876 bytes, above the 3,642,600-byte limit. The earlier full
pass needed 23,255,380 bytes. Both kept the input. The [initial run](../checks/cooker-cpu-before.json)
and [current replay](../checks/cooker-cpu.json) provide a second timing
method with three successive calls per process on the original nine cases.

## Automatic 4K comparisons

The [generated cases](../checks/cooker-generated.json) and the earlier
[photo run](../checks/cooker-4k.json) compare each 4096² source against
its automatic import and two ordinary Lanczos3 resizes with gamma
correction. The 1102 × 620 resize stretches the source into the requested
storage shape. All four use the same UVs on the same plane. Fixed views
cover 1:1, 2× magnification, 57 degrees of rotation and a 512 × 512 overview.
Beige Wall 002 is a 4096 × 1024 panorama. Its native and oblique readings
omit the blank rows, and its overview covers 512 × 128 pixels.
An additional 192 × 192 crop targets the relevant local feature. The motion
test combines 16 subpixel shifts with zoom and rotation. It evaluates both
structural similarity and the difference between successive frame changes.
Each linked sheet shows 2× magnification above and the oblique view below.

A square original occupies 89,478,484 nominal bytes and the panorama
occupies 22,369,628. A mipmapped 620 × 620 RGBA8
map occupies 2,049,444 bytes and 1102 × 620 occupies 3,642,600 bytes. The
storage figures exclude driver padding, CPU arrays, loading and temporary
working memory. The tables count real channel widths and mip levels. The
source, candidate and two ordinary resizes render in one unlit draw each.
Only shippable file bytes include the manifest. The tables use the latest
generated runs and the archived photo and material runs. The latter predate
compact JSON and early diagnostic exits. The selected files and transfer
sizes in those reports describe those runs.

| Input and crops | Choice | GPU bytes | Close SSIM | Oblique SSIM | Motion min SSIM | Temporal peak |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [Two-color edge](../checks/cooker-edge.png) | `stamp` | 8,191 | >0.99999 | >0.99999 | >0.99999 | 2 |
| [Serial and ticks](../checks/cooker-serial.png) | `label` | 726,331 | >0.99999 | >0.99999 | 0.99933 | 11 |
| [Isolated mark](../checks/cooker-mark.png) | `sparse` | 1,774,828 | 0.99987 | 0.99981 | 0.99953 | 11 |
| [Repeated grain](../checks/cooker-grain.png) | `layers` | 1,747,624 | 0.99897 | 0.99820 | 0.99662 | 3 |
| [Beige Wall 002](../checks/cooker-beige_wall_002.png) | `original` | 22,369,628 | 1.00000 | 1.00000 | 1.00000 | 0 |
| [Beige Wall 001](../checks/cooker-beige_wall_001.png) | `basis` | 1,891,668 | 0.99602 | 0.99446 | 0.99490 | 11 |
| [Concrete Wall 001](../checks/cooker-concrete_wall_001.png) | `original` | 89,478,484 | 1.00000 | 1.00000 | 1.00000 | 0 |
| [Concrete Wall 003](../checks/cooker-concrete_wall_003.png) | `original` | 89,478,484 | 1.00000 | 1.00000 | 1.00000 | 0 |
| [Concrete Wall 001, larger limit](../checks/cooker-concrete_wall_001-wide.png) | `basis` | 3,636,564 | 0.99495 | 0.99424 | 0.99199 | 15 |

For every compact result the native-scale feature crop retained higher
SSIM against the original than either resized baseline. The original copies
give a reference for how much structure the ordinary resizes omitted.

| Input | Automatic crop SSIM | 620 × 620 | 1102 × 620 |
| --- | ---: | ---: | ---: |
| Two-color edge | 1.00000 | 0.52306 | 0.52306 |
| Serial and ticks | >0.99999 | 0.69088 | 0.73215 |
| Isolated mark | 0.99993 | 0.87261 | 0.89542 |
| Repeated grain | 0.99955 | 0.48332 | 0.49201 |
| Beige Wall 002 | 1.00000 | 0.76713 | 0.84128 |
| Beige Wall 001 | 0.99636 | 0.95751 | 0.96129 |
| Concrete Wall 001 | 1.00000 | 0.87855 | 0.88712 |
| Concrete Wall 003 | 1.00000 | 0.25667 | 0.35274 |
| Concrete Wall 001, larger limit | 0.99553 | 0.87855 | 0.88712 |

The table below gives median warm GPU milliseconds at 1920 × 1080 across
48 rotating samples per method in Chrome on AMD Radeon Graphics. It also
gives local file bytes for the source and for the selected payload plus
its manifest. For GPU percentiles, CPU submissions, local HTTP load time
and first draw with upload and readback, see the report.

| Input | Source ms | Auto ms | 620² ms | 1102 × 620 ms | Source bytes | Pack bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Two-color edge | 0.876 | 0.832 | 0.843 | 0.835 | 344,677 | 1,139 |
| Serial and ticks | 0.860 | 1.167 | 0.822 | 0.826 | 360,204 | 14,443 |
| Isolated mark | 0.872 | 1.078 | 0.824 | 0.816 | 972,719 | 22,154 |
| Repeated grain | 0.913 | 0.849 | 0.829 | 0.838 | 17,833,887 | 195,791 |
| Beige Wall 002 | 0.839 | 0.862 | 0.817 | 0.858 | 712,689 | 713,908 |
| Beige Wall 001 | 0.894 | 1.475 | 0.826 | 0.834 | 1,103,790 | 1,032,397 |
| Concrete Wall 001 | 0.873 | 0.864 | 0.818 | 0.845 | 1,517,155 | 1,518,750 |
| Concrete Wall 003 | 0.877 | 0.869 | 0.831 | 0.837 | 4,314,531 | 4,315,741 |
| Concrete Wall 001, larger limit | 0.890 | 1.980 | 0.818 | 0.827 | 1,517,155 | 2,074,558 |

The edge test here rotates about the vertical axis at 1920 × 1080.
The [separate filtering control](../checks/cooker-stamp.json) rotates about
the horizontal axis at 512 × 512. They observed different temporal peaks,
2 and 1 respectively. The 95th percentile GPU times in the larger test
were 14.4 ms for the automatic edge and 15.0 ms for its source. The close
medians do not establish a general speed advantage.

On the repeated grain, the transfer fell from 397,115 bytes in the archived
run to 195,791. The smooth paint layer benefited from PNG row filters.
The 256² detail remained in the plain PNG encoding. The two maps still
occupy 1,747,624 nominal GPU bytes.

The small limit preserves the isolated marker, the printed counter shapes,
the repeating pattern and the tested low-contrast beige wall. For Concrete
Wall 001 the small limit returns the original because the required patches
would exceed the allowance. The larger, explicit budget fits this wall.
That pack saves roughly 96 percent of the original nominal GPU texture
storage, uses more than twice the GPU time of a plain resize in this
unlit test and sends more bytes than its source JPEG. The busier Concrete
Wall 003 and the panorama keep their source files. A copied original has
a small transfer overhead for its manifest.

Beige Wall 001 stores 578 literal blocks, including all seven optional corner
corrections. The larger concrete pack stores 2,050 blocks. After required
corrections it has room for 45 of 342 additional corner candidates, in
descending order of estimated error. Untested subpixel positions can exceed
the observed peaks. Use `--exact` for artwork that cannot tolerate these
approximations.

For each fixed frame, focused crop and all 16 motion samples, the runner
requires SSIM of at least 0.99, RGB RMS of at most 2 and a peak of at most
12 levels. The difference in frame-to-frame error must stay at or below
2 RMS and 16 peak. Copied inputs are checked by SHA-256 and must give
zero rendered differences in these views. The largest observed absolute
moving-frame error was 8 for Beige Wall 001 and 11 for the larger
Concrete Wall 001 pack.

The warm GPU timings also include spikes. The 95th percentiles for these
two compact shots were 16.388 and 16.159 ms, versus 14.905 and 14.277 ms
for the originals. This isolated test does not establish a scene frame rate.
Use the ordinary resize if speed dominates and its visible loss is acceptable.
Choose the original when detail must be kept and a compact result fails.

The archived comparison including photos used 43.0 MiB of temporary files. Its
Node process peaked at 426.7 MiB of resident memory and measured
170.3 MiB after the image worker exited. Those figures include the
test harness, generated sources and Sharp. They exclude browser and GPU
processes. Prepare large assets offline and avoid unbounded parallel imports.

### Shader timing check

The [shader comparison](../checks/cooker-tune.json) holds the larger
Concrete Wall 001 pack and camera positions constant. Four variants produced
identical pixels at six views. Replacing division and modulo with
power-of-two coordinates gave a median of 1.904 ms, versus 1.944 ms for
the starting shader. Its 95th percentile rose from 2.605 ms to 2.699 ms.
Deferring a palette lookup gave 1.974 ms. Skipping a second frequency
lookup at very small mip levels gave 1.946 ms. Combining all changes gave
1.914 ms. With only 90 samples per version and visible timing spikes this
does not establish a reliable gain. The engine retains the starting version.

## Normal and ARM pairs

When the source has **matched UVs and dimensions**, an OpenGL tangent-space
normal map and independent AO, roughness and metallic channels, opt into
the pair import explicitly.

```js
// Node
import { cookNormalArmImages } from 'saltkit-webgl/cook'
const pair = await cookNormalArmImages('normal.png', 'arm.png', 'surface-pack')
console.log(pair.mode, pair.score, pair.reason)
```

```js
// Browser, with existing Lighting and color pack instances
import { normalArmPack } from 'saltkit-webgl/texture-pack'
export async function paintedSurface(light, colorPack) {
  const pair = await normalArmPack('./surface-pack/material.json')
  const material = colorPack.surface(light, pair.options({ normalScale: 1 }))
  return {
    material,
    dispose() {
      material.dispose()
      pair.dispose()
    }
  }
}
```

Use `pair.surface(light, { color: 0xc3b197 })` for uniform paint. Roughness and
metalness are multipliers and default to one. The two maps must be opaque,
no larger than 4096 per side, and use the same sampling convention. A varying
metallic channel, even by one byte, disqualifies packing. The shader needs the
positive tangent hemisphere. It reconstructs Z after filtering the normalized
X and Y channels. The angular limits are 0.5 degrees for any original texel
and 0.1 degrees RMS, configurable via `maxAngle` and `maxAngleRMS`.
On larger inputs the cooker probes for repeated quantized normals. If
enough recur, an exact RGB match can reuse the projection and angular
error. AO and roughness still come from each individual texel.
The blue channel and alpha of the packed map carry AO and roughness. Metal
becomes a uniform. Fallback retains both source files and the same surface
API. In gzip mode, a payload larger than or equal to the combined input files
also triggers fallback. The pair is a separate 4K representation with a
50 percent nominal texture saving when accepted. Its output exceeds either
small single-image budget.

The [4K pair check](../checks/cooker-data.json) used Marble 01 PNGs. The
source pair occupied 178,956,968 bytes of nominal mipmapped texture storage.
The result occupied 89,478,484 bytes. Shipped file bytes fell from 19,483,805
to 15,530,357 including the manifest. The maximum source-normal error was
0.320 degrees and RMS was 0.042 degrees. An unfiltered GPU comparison of all
16,777,216 ARM texels found zero channel differences. Filtered display values
differed by at most one byte level. Four lit views scored 0.999835 to 0.999970
SSIM. Across 80 warm samples, median GPU time increased from 2.755 to 2.891
ms. Local load and interleaving took 428 ms versus 129 ms to load the two
source images. Initial draw with upload and readback took 299 ms versus
853 ms. These are individual warm-system observations. A JPEG pair for
Beige Wall 001 had a varying metallic channel and stayed unchanged.

## Two-map surfaces

An authored plate can separate a unique color and label from a repeated
microstructure before rasterization. Supply a linear RGBA paint texture with
the distance field in A, and a repeated linear micro texture with slope,
luma and roughness. Use UV-indexed geometry with tangents.

```js
import { PlaneGeometry, Mesh } from 'three'
import { withTangents, detailMaterial } from 'saltkit-webgl/detail'

export function makePlate(light, paintMap, micro) {
  const geometry = withTangents(new PlaneGeometry(2, 2))
  const material = detailMaterial(light, {
    paintMap, micro, repeat: 16, marks: 'sdf', radius: 1.5, ink: 0xf9dfaa
  })
  return new Mesh(geometry, material)
}
```

Use `stampMask(coverage, width, height, 8, 1.5)` during authoring. Its output
is a one-channel field for the smaller paint map. Use the same radius for
rendering. `distanceMask` works without oversampling and uses the separable
distance transform described by [Felzenszwalb and Huttenlocher](https://theoryofcomputing.org/articles/v008a019/).
`reliefMap(heights, size)` derives wrapped slope, brightness and roughness
offsets from a square height field. `dataMap` wraps a linear RGBA8 buffer.
The micro roughness correction has a lower bound of zero before the
lighting pass squares the roughness. The [GPU control](../checks/cooker-audit.json)
checks negative, neutral and positive offsets against direct reference
materials. The negative offset formerly became positive after squaring.
Use `marks: 'mask'` for ordinary coverage and `marks: 'none'` to ignore the
paint alpha. Geometry, material, paint and micro textures remain caller-owned.

The [original curved plate test](../checks/detail.json) compared two sampled
maps per surface. Its 512² paint and 256² detail occupied 1,747,624 bytes.
Two 4096² maps occupied 178,956,968 bytes. Two 620² maps occupied 4,098,888
bytes and two 1102 × 620 maps occupied 7,285,200 bytes. Across four fixed
views the authored surface scored 0.993907 to 0.996871 SSIM. GPU means over
240 samples were 3.345 ms for the layers, 3.835 ms for the full reference,
3.042 ms for the square resize and 3.053 ms for the rectangular resize.
The [stroke comparison](../checks/detail-tune.json) tests alternatives.
These figures describe that authored plate only.


An [independent repeat with neutral lighting](../checks/cooker-layers.json)
used a generated reflection gradient. The storage figures were the same.
Four full-frame SSIM scores ranged from 0.994436 to 0.997252. The weakest
center crop scored 0.988000 and one RGB channel differed by as much as 184
levels. Global scores alone can hide a strong edge error. This specifically
authored material has its own accuracy limits. The automatic photo and label
imports are tested separately against stricter channel limits.
The mean over 64 warm GPU samples was 3.137 ms for the layers, 3.489 ms for
the reference, 3.034 ms for the square resize and 3.080 ms for the rectangle.


### Filtering repeated microstructure

A 512² micro map repeated 24 times spans 12,288 samples per axis. The
unique detail still comes from 512² texels. Keep lettering, local wear
and other unique features in the appropriate nonrepeating map.

The [mip comparison](../checks/cooker-mips.json) measures a reflective
surface in eight configurations with four horizontal quarter-pixel
offsets each. One control uses standard hardware mipmaps. Two explicit
mip chains use the same local mean slopes. One leaves roughness alone.
The other adds a roughness offset derived from the slope variance in each
level, assuming a slope multiplier of 1 and base roughness of 0.15. All
three use 1,398,100 nominal GPU bytes for the micro map. The explicit
chains also need storage for the generated mip levels on the CPU.

The reference renders the same material at 24 × 24 samples per output
pixel in a 64-pixel crop at virtual 1080-row scale. A second reference
uses 16 × 16. The renderer's normal derivative term varies with sample
spacing, so this measures sensitivity to filtering and sample density.

The RGBA8 test applies a highlight curve before averaging. A
[linear HDR control](../checks/cooker-mips-hdr.json) averages RGBA32F
samples first and applies the same curve afterward. Each table entry is
the RGB RMS over all four offsets, in output byte levels.

| Material setting | RGBA8 hardware | RGBA8 fixed offset | HDR hardware | HDR fixed offset |
| --- | ---: | ---: | ---: | ---: |
| Front view | 107.85 | 136.38 | 62.74 | 89.37 |
| Tilted 57 degrees | 99.91 | 136.63 | 46.70 | 75.79 |
| Grazing 75 degrees | 38.24 | 98.76 | 61.57 | 33.29 |
| Slopes disabled | 0.03 | 32.87 | 0.03 | 32.86 |
| Rougher finish | 46.70 | 6.83 | 36.75 | 8.09 |

Across all eight settings the fixed offset lowered temporal RMS seven
times with either averaging order. It lowered overall image RMS once in
RGBA8 and four times in HDR compared with hardware mips. With slopes
disabled, the fixed offset remained active and changed a smooth surface.
The engine therefore keeps the hardware mip chain. Strong highlights
can still cause large errors with ordinary filtering. Even the two HDR
reference densities differed by up to 11.83 RMS. Treat these numbers as
an isolated stress test of the material, especially at grazing angles.

## Reproduction and sources

Run the following checks from the engine source checkout. The long browser
checks run one at a time through the shared GPU queue. Their build directories
are temporary. All commands without `--photos` work offline.
The three commands with `--photos` opt into network downloads for the tests.

```sh
node --test spec/cook.test.mjs spec/cooker.test.mjs spec/cooker-audit.test.mjs spec/cooker-data.test.mjs spec/cooker-worker.test.mjs spec/detail.test.mjs
node tools/check-cook-profile.mjs
node tools/check-cook-png.mjs
node tools/check-cook.mjs
node tools/check-cook-audit.mjs
node tools/check-cook-stamp.mjs
node tools/check-cook-layers.mjs
node tools/check-cook-mips.mjs
node tools/check-cook-mips.mjs --hdr
node tools/check-cook-4k.mjs
node tools/check-cook-4k.mjs --photos
node tools/check-cook-data.mjs --photos
node tools/check-cook-tune.mjs --photos
```

The HDR test needs WebGL2 floating-point color targets. The current CPU
replay checks pixel hashes and selected scores against the
recorded baseline. `node tools/check-cook-profile.mjs --quick --only=noise,label`
does a short local timing run without updating the report. The optional
[paired comparison](../tools/check-cook-paired.mjs) needs a separately
retained pre-change snapshot of `math.js`, `detail.js` and `cooker.js`
in a `build/test-cooker-reference-<number>` directory passed as its argument.
It validates each source hash against the initial report. Temporary source
copies from the comparison were removed after use.

For a quick diagnostic on one photo, append `--quick --only=beige_wall_001`
to the 4K command with `--photos`. Quick runs skip writing comparison files.
The [small browser suite](../checks/cooker.json) exercises exact repetition
with alpha, a two-color stroke, a repeated gain layer, smooth color and two
different original fallbacks. One includes a single high-contrast pixel.
The full runs archive the comparison statistics, device description,
nominal mip sizes, transfer sizes, native quality scores, timing distributions
and input checksums. Compare timing only on the same hardware under similar
load. No runtime network access to the asset provider is required.

The [source pins](../tools/check-cook-sources.mjs) cover these Poly Haven
texture files at 4096 × 4096, except for one 4096 × 1024 panorama.
The checks record the exact download URL,
author credits, file type, size, provider MD5 and SHA-256. A changed file
fails validation. The provider publishes these assets under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
See [Poly Haven's license](https://polyhaven.com/license) and
[API information](https://polyhaven.com/our-api) for the distinction
between downloadable assets, site content and API access.

| Asset | Files in the test | Credits |
| --- | --- | --- |
| [Beige Wall 001](https://polyhaven.com/a/beige_wall_001) | Diffuse, OpenGL normal and ARM JPEG | Dimitrios Savva, photography. Rico Cilliers, processing. |
| [Beige Wall 002](https://polyhaven.com/a/beige_wall_002) | 4096 × 1024 diffuse JPEG | Dimitrios Savva, photography. Rico Cilliers, processing. |
| [Concrete Wall 001](https://polyhaven.com/a/concrete_wall_001) | Diffuse JPEG | Dimitrios Savva, photography. Rico Cilliers, processing. |
| [Concrete Wall 003](https://polyhaven.com/a/concrete_wall_003) | Diffuse JPEG | Dimitrios Savva, photography. Rico Cilliers, processing. |
| [Marble 01](https://polyhaven.com/a/marble_01) | OpenGL normal and ARM PNG | Rob Tuytel |

These are technical fixtures. The test removes the downloaded full-resolution
files and the generated runtime packs. Retained comparison sheets contain
small crops from the image tests. No full-size Poly Haven asset is needed
in the engine package.
