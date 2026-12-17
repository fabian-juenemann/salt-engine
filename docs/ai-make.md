# Create an asset through Salt MCP

`salt_make` takes JSON and can publish one model or one PBR texture set. The host chooses a private workspace with `--root` and an optional local shelf with `--catalog`. Model input never chooses a source file, executable or export directory. No browser is needed.

## Start with a working recipe

Call `salt_make` with `{}`. The response includes `model` and `texture`, each ready to reuse as tool arguments, plus `world`, a complete example scene for the World kit. Use a fresh project workspace for an experiment. This example starts a real MCP session from the repository root.

```js
import {connectSalt} from './tools/salt-client.mjs'

const salt = await connectSalt({root: './my-private-workspace', catalog: 'dist/lab-next'})
try {
  const {model, texture} = await salt.call('salt_make', {})
  const check = await salt.call('salt_make', model)
  console.log(check.report.triangles, check.report.textureBytes)

  const saved = await salt.call('salt_make', {...model, dryRun: false})
  console.log(saved.files.model.path, saved.files.credits.path)

  const maps = await salt.call('salt_make', {...texture, dryRun: false})
  console.log(maps.files.color.path, maps.files.normal.path, maps.files.arm.path)
} finally {
  await salt.close()
}
```

`dryRun` defaults to `true`. It validates input, geometry, budgets and referenced catalog bytes and reports expected map memory. It skips pixel decoding and encoding. `report.outputBytes` stays `null` until export. A decoder error or an encoded file size limit can therefore still stop publication. Fix the field indicated by the returned `path` and repeat the check.

## Design a new object

The following JSON is one tool argument object. Dimensions are metres with Y up. Rotation uses degrees. A named part material can bind a procedural surface directly.

```json
{
  "kind": "model",
  "recipe": {
    "name": "Pier marker",
    "surfaces": {
      "paint": {
        "kind": "paint",
        "color": "#1e625d",
        "size": 128,
        "seed": 12,
        "layers": [
          {"pattern": "stripes", "scale": 3, "amount": 0.1, "color": "#ffce62"}
        ]
      }
    },
    "parts": [
      {"shape": "box", "material": "paint", "size": [0.2, 1, 0.2], "bevel": 0.01}
    ]
  },
  "dryRun": true
}
```

Use `kind: "texture"` with just the `paint` object as `recipe` to export three PNGs. The color map uses sRGB. Normals use OpenGL tangent space. The linear ARM image packs ambient occlusion, roughness and metalness into red, green and blue. If `kind` is omitted, the presence of `parts` selects a model.

For a scanned finish, find an installed key with `salt_assets` and `{"kind":"material","query":"concrete"}`. Set a part's `material` to that exact key to embed the original image bytes. For an edited texture use a source recipe such as `{"source":"material/concrete_floor_02","size":256,"saturation":0.8}` when that key is installed. Editing a scanned texture uses the optional `sharp` peer. Keep `credits.txt` with the files.

## Reuse in World

When the World kit is installed, check the example with `salt_scene` using `{"action":"plan","scene":...}` and the returned `world` as the scene. To use the marker above, assign `recipe.surfaces` to the scene's `materials`, put the remaining model fields in `assets.marker`, and add `objects.post = {asset: 'marker', at: [0, 0.5, 0]}`. Use distinct keys when merging with existing materials or assets. World has its own scene limits. Check the whole scene before saving. An exported file path is private to the workspace and does not create a shared catalog key.

## Limits and publication

- Optional `maxPixels`, `maxTextureBytes` and `maxBytes` narrow the [authoring limits](./author-asset.md). Models also accept `detail` and `maxTriangles`. For more controls see [model parts](./asset-recipe.md) and [surface layers](./surface-recipe.md).
- Explicit `dryRun: false` publishes `model.glb` or `color.png`, `normal.png` and `arm.png`, plus `credits.txt`, in `made/<hash>/`. Each entry in `files` has a project-relative `path`, byte count and SHA-256. The folder hash covers the ordered filenames and file hashes, including credits.
- Identical exports verify the stored bytes and return `reused: true`. New bundles must fit above the host's disk reserve, including space for credits. Changed or incomplete destinations return an error. The tool stages new files in the same private directory, then renames the entire bundle. Keep the workspace under host control. Cancellation can race with the final rename. Check for an identical export before retrying.
- Run `node --test spec/ai-make.test.mjs` for CPU, filesystem and real MCP checks.
