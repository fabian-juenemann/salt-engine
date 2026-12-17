# Build an asset from JSON

Create a reusable Three.js object from a short JSON recipe, inspect its cost, then place it in a scene or export a self-contained GLB.

A single cube is `{"parts":[{"shape":"box"}]}`. For each part choose a [shape](asset-geometry.md) or a group of `parts`. Use metres, Y up, XYZ order and degrees. There are no expressions, URLs to fetch or scripts in a recipe.

## A desk in two draws

Save the following as `desk.json`. The top sits on four legs. Each leg starts in one corner. A repeat across X creates a pair and a repeat across Z creates the back pair.

```json
{
  "name": "Desk",
  "materials": {
    "ash": {"roughness": 0.5, "color": "#ebba72"},
    "iron": "#34353a"
  },
  "parts": [
    {"name":"Top", "shape":"box", "size":[1.5,0.04,0.7], "at":[0,0.72,0], "bevel":0.005, "material":"ash"},
    {
      "material":"iron", "repeat":{"count":2, "step":[0,0,0.6]},
      "parts":[
        {"name":"Leg", "shape":"box", "size":[0.06,0.7,0.06], "at":[-0.6,0.35,-0.3],
         "repeat":{"count":2, "step":[1.2,0,0]}}
      ]
    }
  ]
}
```

With the package and Three installed, save this as `make.mjs` next to that file and run `node make.mjs`. The output is a new `desk.glb`. The example refuses to overwrite a file.

```js
import { readFile, writeFile } from 'node:fs/promises'
import { makeAsset } from 'saltkit-webgl/asset-recipe'
import { exportAsset } from 'saltkit-webgl/asset-export'

const recipe = JSON.parse(await readFile('desk.json', 'utf8'))
const desk = makeAsset(recipe)
try {
  console.log(JSON.stringify(desk.report()))
  await writeFile('desk.glb', await exportAsset(desk.root), { flag: 'wx' })
} finally {
  desk.dispose()
}
```

At the default detail the desk uses 348 triangles, two geometries and 9,808 bytes of geometry and instance buffers. In a scene, call `scene.add(desk.root)`, move the root as a unit and dispose it after the last render. Keep the handle. `dispose()` detaches the root and releases its owned materials, geometries and instance buffers once. Borrowed objects remain with the caller.

## A glowing lamp with curved ribs

The brass arm follows a path. A repeated group spins a single offset rib around the shade. The emissive material makes the shade bright. Add a light in the scene to illuminate nearby objects.

```json
{
  "name": "Light",
  "materials": {
    "brass":{"metalness":0.88, "color":"#b48745", "roughness":0.27, "clearcoat":0.22},
    "milk":{"color":"#ffefc3", "emissive":"#ffbc71", "emissiveIntensity":2, "roughness":0.72, "doubleSided":true}
  },
  "parts": [
    {"shape":"lathe", "material":"brass", "profile":[[0,0],[0.105,0],[0.105,0.013],[0.098,0.023],[0.012,0.03],[0,0.03]]},
    {"shape":"tube", "material":"brass", "radius":0.008, "path":[[0,0.026,0],[0,0.4,0],[0.045,0.47,0],[0.14,0.47,0],[0.18,0.428,0],[0.18,0.38,0]]},
    {"at":[0.18,0.33,0], "parts":[
      {"shape":"lathe", "profile":[[0.112,-0.055],[0.089,0.046],[0.055,0.06],[0.01,0.066]], "material":"milk"},
      {"material":"brass", "repeat":{"count":12,"turn":[0,30,0]}, "parts":[
        {"name":"Rib", "shape":"beam", "a":[0,-0.055,0.111], "b":[0,0.046,0.09], "radius":0.0018}
      ]},
      {"shape":"torus", "radius":0.112, "tube":0.0025, "rotate":[90,0,0], "at":[0,-0.055,0], "material":"brass"}
    ]}
  ]
}
```

The example expands to 16 pieces and five draws. Place the lamp on the desk with `lamp.root.position.set(-0.45, 0.74, 0)`.

## Recipe fields

| Field | Rule |
| --- | --- |
| Root | Required nonempty `parts` array. Optional `name` and `materials` palette. |
| Part | One `shape` with its [geometry fields](asset-geometry.md), or a nonempty `parts` array. Both accept the common fields below. |
| `name` | Optional label. Give editable parts unique names. |
| `at` | Local position `[x,y,z]`, default `[0,0,0]`. |
| `rotate` | XYZ Euler degrees, default `[0,0,0]`. |
| `scale` | Positive scalar or three positive axis factors, default 1. Scale precedes rotation and translation. |
| `repeat` | `{count,step?,turn?}`. Copy index i starts at zero. Its position is `at + i * step`, rotation is `rotate + i * turn`. Each increment defaults to three zeros. Multiple copies need a nonzero increment. |
| `material` | Palette name, inline hex color or exact `material/catalog_id` from [asset search](asset-search.md). Inherited from parent groups. Default white. |

Palette entries can be a hex sRGB color, a 24-bit sRGB integer or a material object. Use `#rgb` or `#rrggbb`. The basic fields are `color`, `roughness`, `metalness`, `emissive`, `emissiveIntensity`, `opacity`, `doubleSided` and `texture`. Colors default to white base and black emission. Roughness starts at 0.65, metalness at 0. A packed ARM map changes both defaults to 1 because the factors multiply sampled values. Use `clearcoat`, `clearcoatRoughness`, `transmission`, `ior` or `thickness` for Three physical materials. Factors are in [0,1] except intensity [0,10000], thickness [0,100000] metres and IOR [1,2.333].

## Use only the requested textures

`validateAsset(recipe)` checks real geometry, paths, references, transforms and budgets. It returns the same authoring report as a successful build, including just the required texture keys. Use it before fetching maps or accepting generated input. A direct `makeAsset` call already validates the recipe.

```js
import { validateAsset, makeAsset } from 'saltkit-webgl/asset-recipe'
import { MaterialLibrary } from 'saltkit-webgl/material-library'

const key = 'material/european_walnut_veneer_04'
const recipe = { parts: [{ shape:'box', size:[0.5,0.03,0.25], material:key }] }
const report = validateAsset(recipe)
const library = await MaterialLibrary.open('../materials/catalog.json')
const lease = library.acquire(report.textures[0].slice('material/'.length), 512)
try {
  const panel = makeAsset(recipe, { textures:{ [key]:await lease.ready } })
  try {
    scene.add(panel.root)
    renderer.render(scene, camera)
  } finally {
    panel.dispose()
  }
} finally {
  lease.release()
  library.dispose()
}
```

This one-frame browser example assumes an existing scene, renderer, camera and the named material pack. Keep each lease for the full lifetime of the meshes that use its maps. A `textures` value can be a base color Texture, `{color,normal?,arm?}` or a library sample with `.maps`. Use sRGB color and linear data maps. ARM stores occlusion, roughness and metalness in RGB. To tint or adjust a map declare `materials:{ oak:{texture:key, color:'#eec9ab', roughness:0.8} }` and use `material:'oak'`. Supply a Three material directly via `makeAsset(recipe,{materials:{oak:borrowedMaterial}})` to override a named entry. Both tables accept a record or Map.

[GLB export](asset-export.md) in Node requires original encoded image bytes keyed by each actual Texture. Use fresh textures with `flipY=true` for raw OpenGL-oriented source images. The browser library already flips its decoded pixels and sets `flipY=false`. When exporting those maps in the browser, let Three read the decoded pixels. A custom shader on a borrowed material must be baked into supported PBR channels for export.

## Tools and guardrails

- Pass `assetRecipeSchema` from `saltkit-webgl/asset-recipe-schema` to an editor or agent supporting JSON Schema draft 2020-12. This standalone module has no imports. The schema describes the JSON structure. Use runtime validation for geometric relationships and expanded work limits.
- Both functions throw `AssetRecipeError` on bad recipe fields. `JSON.stringify(error)` includes `code`, `path`, `message` and `name`. Correct the exact field, for example `$.parts[1].parts[0].size[2]`, then retry. An invalid shape can fail validation even with valid JSON.
- Both accept options `detail` in [0.125,4], `maxInstances` and `maxDraws` up to 4,096 each, `maxTriangles` up to 1,000,000 and `maxBytes` up to 12 MiB. The maxima are the default budgets. Start with `{detail:0.5,maxTriangles:50000,maxDraws:16}` for a coarse preview. A recipe permits up to 512 declared nodes, 12 levels, 16,384 expanded nodes including groups, 128 palette entries and 128 active materials.
- The report counts authored leaves in `parts`, expanded copies in `instances`, repeated geometry costs in `triangles` and unique buffer vertices in `vertices`. `bytes` counts geometry, indices and instance matrices. Budget textures, JavaScript objects and driver memory separately. `bounds.min` and `bounds.max` are conservative local limits before moving the root. `draws` counts mesh batches before culling, shadows, additional passes or refraction.
- Matching shape parameters share geometry. Opaque copies sharing a material use [Three InstancedMesh](https://threejs.org/docs/pages/InstancedMesh.html). Blended and transmissive pieces remain individually sortable. Nonuniform group scales retain a node boundary to preserve rotated children in GLB. Use `{instance:false}` for an editable hierarchy or a reader without GPU instancing. `castShadow` and `receiveShadow` default to true.
- To edit a picked part, pass a Three raycast hit to `asset.source(hit)`. The result includes its `name`, original JSON `path` and zero-based `indices` for each repeat from outer to inner. The desk leg in the last row and column has indices `[1,1]`. Editing its recipe changes all copies. A miss returns `null`.
- Tests run with `node --test spec/asset-recipe.test.mjs`. The approach follows [A-Frame's geometry reuse](https://aframe.io/docs/1.7.0/components/geometry.html) and the [glTF-Transform instance pass](https://gltf-transform.dev/modules/functions/functions/instance). Geometry and batching state belong to one asset, so separate builds can be disposed independently.
