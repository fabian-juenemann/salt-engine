# Author a portable model or PBR texture in Node

Use `saltkit-webgl/author-asset` from Node. Give the helper a JSON object and take the returned bytes into the caller's own file or message handling. The helper has no output path or network client. Only the host can select a local catalog root. A generated object needs Three and the [asset exporter](./asset-export.md). It works without a browser, a graphics device or an image decoder.

## Smallest useful example

```js
import { authorAsset, authorSurface } from 'saltkit-webgl/author-asset'

const plate = {
  kind: 'metal', color: '#b67a38', roughness: 0.33, size: 128,
  layers: [{
    pattern: 'stamp', color: '#182c36', height: -0.035,
    metalness: 0, roughness: 0.54, size: 0.6,
    rows: ['..#..', '.###.', '##.##', '.###.', '..#..']
  }]
}
const model = {
  name: 'Dial plate',
  surfaces: { brass: plate },
  parts: [{
    shape: 'box', name: 'Plate', material: 'brass',
    size: [0.12, 0.12, 0.009], bevel: 0.002, segments: 3
  }]
}

const check = await authorAsset(model, { emit: false })
console.log(check.report.triangles, check.report.textureBytes)
const ready = await authorAsset(model)
console.log(ready.glb.length, ready.sha256)
const preview = await authorSurface(plate)
console.log(preview.images.color.length, preview.sha256.color)
```

For an LLM, provide the JSON inside `model` as the entire request body for the authoring function. Use metres, Y up, degrees and a short name per part. To revise one finish, change just `surfaces.brass`. To swap geometry, retain the surface dictionary and edit `parts`. For a library shared by multiple recipes, pass `{surfaces: {brass: plate}}` as the second argument and omit the inline `surfaces` field. Defining the same key twice is an error.

## Bind surfaces

The model accepts an [AssetRecipe](./asset-recipe.md) with one optional dictionary of [SurfaceRecipe](./surface-recipe.md) values. Three ways to bind a surface are shown below.

| In the part | Additional data | Effect |
| --- | --- | --- |
| `"material":"brass"` | `"surfaces":{"brass":{"kind":"metal"}}` | The local name binds a surface directly. |
| `"material":"coat"` | `"materials":{"coat":{"texture":"brass","clearcoat":0.4}}` and the same surfaces | The explicit palette sets additional PBR properties. |
| `"material":"material/concrete_floor_02"` | Host argument `{catalogRoot}` | The exact installed shelf entry provides its three maps. |

An explicit palette entry takes precedence over a direct local surface name. Use `texture` there to bind a local surface or an exact shelf identifier. `material/` is reserved for catalog ids. Repeated uses of the same key share the texture set. A positive emissive color and intensity use the color map for emission as in the Entwurf workshop. A cutout threshold on a surface cannot be combined with blended opacity. A positive layer height changes shading. Build geometry for physical depth.

## Start with a scan

```js
import { authorSurface } from 'saltkit-webgl/author-asset'

// catalogRoot comes from the host application.
const scan = {
  source: 'material/concrete_floor_02',
  size: [256, 256], saturation: 0.75, roughnessScale: 0.9,
  layers: [{ pattern: 'stripes', scale: 4, amount: 0.05, color: '#ebc442' }]
}
const { images, credits } = await authorSurface(scan, { catalogRoot })
```

The host supplies a trusted local folder containing `materials/catalog.json`. Use an exact key found with the local asset search. Shelf sources also work on `pattern: 'image'` layers. The helper never resolves a filename or URL from a recipe. A credit can contain a source URL as text.

The v1 catalog needs a unique id and local `color`, `normal` and `arm` entries under `maps`. Each map declares `file`, `width`, `height`, `bytes` and `sha256`. Files must be ordinary images sharing the same dimensions, with a basename and a PNG, JPEG or WebP extension. The helper checks names, byte counts, SHA-256 and raster header dimensions for referenced entries. It rejects symbolic links at the chosen folder, its materials subfolder and the files. Use a host-controlled shelf that stays stable throughout a request. A checksum supplied by a catalog verifies consistency with that catalog. Select a trusted catalog separately.

Direct bindings keep the verified encoded originals, including [WebP](https://developers.google.com/speed/webp/docs/riff_container). They require a consumer that understands the formats in use. Editing or converting a catalog scan to PNG loads the optional [sharp decoder](https://sharp.pixelplumbing.com/api-constructor/) on demand. Use single upright 8-bit RGB or RGBA inputs. The helper decodes one channel set at a time and shares scans until their last consumer. Checks do not decode compressed pixel data, so a failed decoder can still prevent emission.

## Results and limits

- `authorAsset` returns `{report, credits, glb, sha256}`. The report extends the ordinary asset report. `bytes` covers geometry buffers. `textureBytes` covers all bound RGBA8 maps with mipmaps. `surfaces` lists key, dimensions, costs, input ids, layer count and whether the original compressed files were used. `catalog` lists distinct shelf identifiers.
- `authorSurface` returns `{report, credits, images, sha256}`. `images` and `sha256` each have keys `color`, `normal` and `arm`. The PNGs contain top-left RGBA8 rows with sRGB color, OpenGL tangent-space normals and linear occlusion, roughness and metalness packed into RGB. Surface `repeat` controls sampling in a model. It does not duplicate pixels in standalone files.
- `emit: false` returns `{report, credits}` with `report.outputBytes === null`. This checks recipes, geometry, budgets and referenced local files. It skips pixel generation, decoding and encoding. In emitted results `outputBytes` is the actual GLB byte length or the sum of the three PNG lengths. SHA-256 is lowercase hexadecimal.
- Credits describe referenced shelf entries. Preserve them with distributed work and check the source terms. The default GLB copyright field includes these lines when available. An explicit `copyright` string replaces that field while the separate `credits` return value stays available.
- Validation errors include `path` and `code`. For example, `$.surfaces.brass.layers[0].rows[2]` identifies an invalid glyph row. An `AbortSignal` is checked at stage boundaries and around file operations. A synchronous geometry or surface calculation runs to completion before another cancellation point.

| Option | Default and ceiling |
| --- | --- |
| `maxBytes` | 64 MiB encoded output. The exact length is known only after encoding. |
| `maxTextureBytes` | 64 MiB summed output maps including mips. |
| `maxPixels` | 4,194,304 output pixels per surface and at most 2048 per axis. |
| `maxGeometryBytes` | 12 MiB, model only. |
| `maxInstances`, `maxDraws`, `maxTriangles` | 4,096 instances, 4,096 draws and 1,000,000 triangles, model only. |
| `detail` | Defaults to 1. Accepts 0.125 to 4, model only. |

Use lower values to restrict a request. A request can define up to 64 local surfaces and use 32 distinct bindings. All generated maps together allow 16,777,216 layer samples and 33,554,432 resampling work units. Referenced shelf files together allow 32 MiB compressed, with up to 8 MiB per file. Scans for editing allow 4,194,304 source pixels in total. Budget separately for source buffers, encoder state, output bytes and runtime overhead. CPU work still scales with dimensions and layer count. Use small previews while iterating and increase the resolution once the finish works.

Run `node --test spec/author-asset.test.mjs` in the development workspace. The tests exercise model loading, pixel round trips, material sharing, missing and corrupt files, redirected paths, cancellation and strict budgets.
