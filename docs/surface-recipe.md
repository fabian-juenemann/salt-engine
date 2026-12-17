# Make or edit a surface from JSON

Import `makeSurface` from `saltkit-webgl/surface-recipe`. Pass the result's `.material` to a Three mesh or [an asset recipe](./asset-recipe.md). For CPU pixels only, call `composeSurface`. Both run once on the caller's thread. No WebGL context, editor or network access is required.

## Try a brass inlay on painted wood

```js
import { makeSurface } from 'saltkit-webgl/surface-recipe'
import { makeAsset } from 'saltkit-webgl/asset-recipe'
import { exportAsset } from 'saltkit-webgl/asset-export'

const panel = makeSurface({
  kind: 'wood', color: '#315b59', accent: '#142f37', seed: 11,
  layers: [{
    pattern: 'stamp', color: '#efc671', size: 0.53, height: 0.05,
    metalness: 1, roughness: 0.29,
    rows: [
      '...3#3...',
      '..3###3..',
      '.3##.##3.',
      '3##...##3',
      '##.....##',
      '3##...##3',
      '.3##.##3.',
      '..3###3..',
      '...3#3...'
    ]
  }]
})

const asset = makeAsset({
  parts: [{ shape: 'box', size: [0.4, 0.4, 0.04], material: 'inlaid' }]
}, { materials: { inlaid: panel.material } })

try {
  const glb = await exportAsset(asset.root, { images: await panel.images() })
  console.log(glb.byteLength, panel.report())
} finally {
  asset.dispose()
  panel.dispose()
}
```

This puts the pattern on each mapped face of the box. Use a separate plane or a UV island for a single face. Positive height changes the local normal. Use geometry for relief that needs a silhouette or a cast shadow.

## Short recipes

Use one object per surface. Unknown keys fail with a path. Colors are sRGB `#RGB` or `#RRGGBB`.

| Goal | Recipe |
| --- | --- |
| Oak grain with a satin finish | `{"kind":"wood","color":"#b98b60","roughness":0.44,"seed":5}` |
| Worn enamel exposing steel | `{"kind":"paint","color":"#813521","layers":[{"pattern":"wear","color":"#afb2b4","metalness":1,"roughness":0.31,"amount":0.34,"height":-0.045}]}` |
| Linen with tiny recurring diamonds | `{"kind":"fabric","layers":[{"pattern":"stamp","rows":[".#.","#.#",".#."],"repeat":[8,6],"size":0.55,"opacity":0.55,"color":"#ebb984"}]}` |
| Recessed mortar | `{"kind":"stone","color":"#b3684b","layers":[{"pattern":"bricks","scale":[3,3],"color":"#a69882","height":-0.13}]}` |
| Brushed metal with scratches | `{"kind":"metal","layers":[{"pattern":"scratches","height":-0.025,"roughness":0.51}]}` |
| Polished marble | `{"kind":"marble","color":"#e6e1d7","accent":"#424955","roughness":0.2}` |
| Warm up an existing scan | `{"source":"oak","tint":"#ffdcc1","exposure":0.1,"roughnessScale":0.78}` |

## Use an existing material

`source` is a key in the caller's `sources` dictionary or `Map`. Only referenced keys are read. Keep attribution and any required license notices with the project when using other people's input files.

In a browser, start with an open [MaterialLibrary](./material-library.md). Its decoded maps own a separate lifetime. `surfacePixels` copies them to top-left byte arrays. Release the lease immediately after copying.

```js
import { makeSurface, surfacePixels } from 'saltkit-webgl/surface-recipe'

const lease = library.acquire('rusty_metal_04', 512)
let scan
try {
  scan = surfacePixels((await lease.ready).maps)
} finally {
  lease.release()
}

const aged = makeSurface({
  source: 'rail', saturation: 0.8, roughnessScale: 0.75,
  layers: [{ pattern: 'stripes', scale: 4, amount: 0.1, color: '#f5ae45',
    roughness: 0.48, metalness: 0, opacity: 0.75 }]
}, { sources: { rail: scan }, maxBytes: 4 * 1048576 })
```

In Node, supply top-left decoded maps directly. For example, with the optional `sharp` package and your own image bytes, `await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })` gives `{data, info}` for an RGB input. Pass `{ width: info.width, height: info.height, albedo: data }`. Add `normal`, `orm` and `heightMap` if available. Use `heightFromColor` sparingly on flat photographs. Shadows and printed details can otherwise become unintended bumps.

| Input | Convention |
| --- | --- |
| `width`, `height` | Whole numbers 1 to 4096. Specify an output `size` for larger inputs than 2048 per axis. |
| `albedo` | RGBA8 sRGB, unassociated alpha. Source alpha stays intact during edits. Use `alphaTest` for cutouts. |
| `normal` | Optional linear RGBA8 OpenGL normal in tangent space. Green points up the image. Defaults to flat. |
| `orm` | Optional linear RGBA8. Red occlusion, green roughness, blue metalness. Defaults to 1, 0.56, 0. |
| `heightMap` | Optional linear grayscale, one byte per pixel. Larger values are higher. |

Use `Uint8Array` or `Uint8ClampedArray` for each channel set at the same dimensions. Node Buffers work. The original arrays remain unchanged. `composeSurface` returns fresh `{width, height, albedo, normal, orm}` bytes. It can supply another recipe's source directly. `surfacePixels` supports the library's browser bitmaps and matching RGBA8 DataTextures. It converts the library's preflipped rows back to file order. Imported glTFs can have other UV conventions.

## Recipe fields

Choose either a generated base (`kind`, `color`, `accent`, `scale`) or a `source` key. `kind` defaults to `solid`. Other presets are `wood`, `stone`, `marble`, `metal`, `paint` and `fabric`. A colored preset uses a darker shade of the main color unless you supply an accent. These are procedural approximations. Start from a scanned material for exact grain or a specific surface.

| Setting | Meaning |
| --- | --- |
| `size` | Square edge or `[width,height]`. Defaults to 256, to 1 for an unlayered solid, or to the source dimensions. |
| `seed` | Whole number 0 to 4294967295. Default 17. |
| `scale` | Whole repeats of the generated base inside a tile, 1 to 16. Default 1. |
| `repeat` | UV repeats of the finished material, a positive number or pair from 1/4096 to 4096. Default 1. |
| `roughness`, `metalness` | Base values in [0,1]. Generated roughness still includes grain. Each explicit setting replaces that channel on a source. |
| `tint`, `exposure` | Color multiplier and stops from -8 to 8. Defaults to white and zero. |
| `contrast`, `saturation` | 0 to 4, default 1. Contrast pivots around 18% linear light. Saturation 0 is grayscale. |
| `heightFromColor` | -1 to 1. Adds height from the original base luminance. Default 0. |
| `roughnessScale`, `ao` | Final roughness multiplier and occlusion strength, 0 to 4. Defaults to 1. Both apply after painting, including on picture layers. |
| `relief` | Combined normal slope strength, 0 to 8. Zero flattens relief. Default 1. |
| `alphaTest` | Cutout threshold from 0 to 1. Default 0 keeps the standard material opaque. |

### Layers in painting order

Set at least one of `color`, `height`, `roughness` or `metalness` on a procedural or stamp layer. Omitted values leave their channels alone. `opacity` defaults to 1. `height` adds -1 to 1 relative units. Start around 0.02 to 0.08. Base color grading happens before the layers. Color blending and picture resizing use linear light.

- For a **procedural layer**, choose `pattern` from `wear`, `flecks`, `noise`, `scratches`, `grid`, `stripes`, `checker`, `bricks` or `dots`. `scale` is 1 to 2048 whole repeats per axis, scalar or pair. A period of bricks spans two staggered courses. `amount` from 0 to 1 adjusts coverage, line width, dot diameter or the noise threshold. `offset` is a pair in tile units. `seed` overrides the derived layer seed.
- For an **inline mark**, set `pattern: 'stamp'` and `rows`, an array of 1 to 128 equal-width strings, each 1 to 128 characters. Use periods or spaces for clear pixels, `#` or `X` for full ink and digits for coverage in ninths. An exact area integral filters the stamp across cell boundaries. A thin line keeps partial coverage even below one output texel.
- For a **picture**, set `pattern: 'image'` and `source`. By default the picture's alpha covers its own color, normal and ORM channels where present. `mask: 'luma'` multiplies this coverage by linear luminance. Set `color` to replace the picture's color with ink. A supplied layer `height` overrides its height map.
- For **stamp and picture placement**, `repeat` is a whole number or pair from 1 to 256. Within each repeat, `at: [u,v]` gives the center measured from the top left, default `[0.5,0.5]`. `size` gives fractions of cell dimensions, scalar or pair from 1/4096 to 1. Placement wraps across edges. For a single icon leave `repeat` at 1.

## Preflight, reuse and limits

The named export `surfaceSchema` provides JSON Schema draft 7 for generating recipes. Run `validateSurface(recipe, options)` for rectangular stamp rows, source buffers and budgets. It returns `{width,height,bytes,cpuBytes,sources,layers}` without allocating output maps. Omit `options.sources` to discover required keys first. Dimensions and bytes are `null` when the base image determines an unknown size. Supply the decoded sources on the next call. A `SurfaceRecipeError` includes `path`, `code` and `message`. Repair the indicated field, for example `$.layers[0].rows[2]`.

- Output dimensions are at most 2048 per axis. `options.maxPixels` and `options.maxBytes` can tighten the limits. The latter covers the three RGBA8 GPU maps with mip levels. A square 256 set uses 1,048,572 GPU bytes and 786,432 CPU bytes of backing arrays. The CPU arrays are shared with the three textures.
- Scratch space, source arrays, encoders and renderer resources are extra. Wrapped height processing keeps at most five rows of floats. At 2048 pixels wide this needs 40 KiB. If a scan also supplies occlusion, up to three extra rows of double precision values preserve coverage until the final rounding step. Each stamp has a summed-area table up to 129 × 129 unsigned words. `options.anisotropy` defaults to 1 and accepts 1 to 16.
- Up to 16 layers, with `pixels * (1 + layers) <= 16777216`. The sum of `max(width, sourceWidth * repeatU) * max(height, sourceHeight * repeatV)` across base and image layers is capped at 33,554,432. This bounds filtering for strongly unequal axes.
- Generate during loading or on a worker for large maps. For repeated meshes share one handle per variant. [AssetPool](./streaming.md) supports explicit byte reservations. Include the input revision in a cache key whenever source pixels change.

```js
import { AssetPool } from 'saltkit-webgl/lifetime'
import { makeSurface, validateSurface } from 'saltkit-webgl/surface-recipe'

const pool = new AssetPool({ bytes: 8 * 1048576, strict: true, maxIdleBytes: 0 })
const recipe = { kind: 'stone', size: 256, seed: 9 }
const { bytes } = validateSurface(recipe)
const lease = pool.acquire(JSON.stringify(recipe), () => makeSurface(recipe), bytes)
const surface = await lease.ready
// Attach surface.material to meshes. Once every one has detached, release it.
lease.release()
pool.dispose()
```

## Rendering, export and checks

`makeSurface` returns `{material, maps, pixels, bytes, report, surface, images, dispose}`. `maps.color` uses sRGB. `maps.normal` and the shared `maps.arm` are linear data. All three maps use `flipY=true`, mipmaps and repeat wrapping. `handle.surface(light, options)` creates a separate [Salt lighting](./lighting.md) shader borrowing the same textures. Dispose that shader first. The handle owns its standard material and its three maps. Dispose the handle after detaching all users and drop references to release CPU storage.

For [GLB export](./asset-export.md) use the standard material. `await handle.images()` encodes the maps sequentially as lossless PNG files in memory. It uses [CompressionStream](https://developer.mozilla.org/en-US/docs/Web/API/CompressionStream) and [PNG scanline filters](https://www.w3.org/TR/png-3/). Alternatively pass a function `(rgba, width, height, name) => encodedBytes` returning a Uint8Array or a promise, keyed by `color`, `normal` or `arm`. With several handles, merge the returned maps into one `Map` keyed by texture.

The conventions follow [glTF material channels](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#materials) and [Three DataTexture](https://threejs.org/docs/pages/DataTexture.html). The layer approach draws on [Material Maker](https://github.com/RodZill4/material-maker), periodic fields on [tiling noise](https://www.ronja-tutorials.com/post/029-tiling-noise/). Run `node --test spec/surface-recipe.test.mjs` in the development workspace to check recipes, seams, cutouts, mip budgets, extraction, sharing and GLB image round trips.
