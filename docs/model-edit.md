# Edit an existing model with JSON

Use `saltkit-webgl/model-edit` on an instance from [model loading](models.md). Inspect the actual parts, apply a short list of changes, then keep the handle until the preview or export finishes. No renderer or file access is required by the editor.

## Repaint a bicycle

This complete Node example uses the optional local model library. Run it from the workspace containing `dist/assets`. The bicycle is attributed to [Innerscene](https://www.innerscene.com/tools/library/3d-parts/city-bicycle-58a2a324) in the catalog. For a different model, consult its own license and inspect the available names first.

```js
import {readFile} from 'node:fs/promises'
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js'
import {parseModel} from 'saltkit-webgl/models'
import {describeModel, editModel, prepareModelExport} from 'saltkit-webgl/model-edit'
import {exportAsset} from 'saltkit-webgl/asset-export'

const source = await readFile('dist/assets/street/city-bicycle.glb')
const asset = await parseModel(source, {meshopt:MeshoptDecoder})
const actor = asset.instantiate()
let edit, view
try {
  const paint = describeModel(actor.root, {compact:true, search:'blue'})
  console.log(paint.parts.map(p => [p.id, p.name]))
  edit = editModel(actor.root, {
    material:'blue', all:true, color:'#ad3228', roughness:0.23
  })
  view = prepareModelExport(edit.root)
  const bytes = await exportAsset(view.root, {
    copyright:'Innerscene, City Bicycle, CC0. Recolored frame.'
  })
  console.log(JSON.stringify({bytes:bytes.length, ...edit.report(), ...view.report()}))
} finally {
  view?.dispose()
  edit?.dispose()
  actor.dispose()
  asset.dispose()
}
```

On the project bicycle, the red paint reaches ten parts through one private material. The edit reuses all geometry. Export temporarily expands 229,936 bytes of packed vertex channels. The final GLB size depends on the metadata and the exporter.

## Discover and edit only the frame

The catalog search `indexAssets({models:entries}).search('blaues Stadtrad', {kind:'model'})` finds `street/city-bicycle`. In its loaded actor, `search:'blue'` finds the blue frame and fork. `search:'blue fork'` returns just the two fork legs. The following alternatives work inside the example's `try` block in place of its original `edit = editModel(...)` call.

Keep the fork blue and recolor only the frame tubes and stays with a single shared material variant.

```js
const frame = paint.parts.filter(p => /_(tube|stay)\d*$/i.test(p.name))
edit = editModel(actor.root, frame.map(p => ({
  id:p.id, material:'blue', color:'#a83232'
})))
```

For one painted accent, target only the fork leg named `Fork`. Its companion `Fork001` at `0.20` keeps the original color. The additional name and material checks guard against a changed hierarchy.

```json
{"id":"0.19","name":"Fork","material":"blue","color":"#ddeeff"}
```

```js
const fork = describeModel(actor.root, {compact:true, search:'blue fork'})
const target = fork.parts.find(p => p.name === 'Fork')
edit = editModel(actor.root, {id:target.id, name:target.name, material:'blue', color:'#ddeeff'})
```

## Find a target

`describeModel(root, {offset:0, limit:64})` returns plain JSON with `total`, `offset`, `next`, `parts` and `capabilities`. Repeat with `offset:page.next` until `next` is `null`. A page contains up to 128 parts and 256 material slots. Every part reports its local transform and visibility. A mesh also lists UV channels, materials and any group-to-slot mapping. When available, `bounds` holds the precomputed mesh-local minimum and maximum. It excludes instance transforms and animated skin poses.

For quick discovery use `compact:true`. `parts` keeps the addresses and a `slots` array for each mesh. `page.materials[part.slots[0]]` describes its first material. Select it with `slot:0`. The material table is shared within a page and its indices can change between queries. Missing `type` means Mesh and missing `visible` means true. Request an exact part with `describeModel(root, {search:'0.19'})` for the full properties.

`search` matches an exact ID or up to eight case-insensitive word fragments in the part and material names. It ignores accents and uses literal text. Every fragment must match. Pagination applies to the filtered result and keeps the original addresses. A missing search result returns an empty page.

In the bundle's bicycle test, one full 99-part description at `limit:128` used 53,137 JSON bytes. Compact mode returned the same addresses in 5,361 bytes. The blue finish query used 595 bytes and the fork query 227. These figures measure serialized JSON, independent of the consuming model's tokenizer.

Use `id`, `name` or `material` on each command. Combine them to narrow the match. The editor uses exact names and resolves every command against the tree and slots that existed at the start of this call. Names in the description are limited to 128 characters. Use a path and slot for long or missing names.

| Selector | Meaning |
| --- | --- |
| `id:"0"` | The root supplied to the function |
| `id:"0.2.0"` | The first child of the third child. Stable across clones with the same child order |
| `name:"LeftDoor"` | One named node. A group transform or node visibility affects its subtree |
| `material:"Steel"` | Matching material on a mesh. Only the matching slots receive the change |
| `slot:2` | The third material slot. A single material has slot zero |
| `group:4` | The fifth [geometry group](https://threejs.org/docs/pages/BufferGeometry.html). The same slot may occur in multiple groups |
| `instance:6` | A single [InstancedMesh](https://threejs.org/docs/pages/InstancedMesh.html) row. Accepts only `at`, `rotate` and `scale` |
| `all:true` | Authorizes multiple matching nodes or distinct same-name materials. Still requires an address |

Use `id` or `name` on the mesh itself for appearance. A group such as a vehicle assembly can contain several named child meshes. To repaint those children together, target the shared material. Selecting one mesh without a slot, group or material applies paint to all its slots. No match or an ambiguous selection raises an error. Reinspect addresses after adding or reordering children or reloading a new export.

## Compose edits

The payload can be one object or an array of up to 128 objects. Later values replace earlier values on the same target. This illustrative payload assumes the names and indices exist in the inspected model.

```json
[
  {"name":"LeftDoor","rotate":[0,32,0]},
  {"id":"0.2","at":[0.6,0.2,-1.4],"scale":[1,1.1,1]},
  {"name":"Display","slot":1,"emissive":"#9de2ff","emissiveIntensity":2.4},
  {"material":"Brass","all":true,"color":"#b58b48","metalness":0.94,"roughness":0.29},
  {"id":"0.3","group":4,"visible":false},
  {"name":"SeatRow","instance":6,"at":[1.25,0,0]}
]
```

Transforms are absolute in parent space, or local to the instanced batch. `rotate` uses XYZ Euler degrees. `scale` accepts a positive scalar or three factors. A node-level `visible` hides its descendants as well. A material, slot or group selector changes only that surface's visibility. To move one surface independently it must already have its own node. Instance-specific transforms retain the batch, mark its matrix data dirty and invalidate its bounds.

For color choose `"#rgb"`, `"#rrggbb"` or a 24-bit sRGB integer. `capabilities[slot.profile]` lists supported appearance fields. A null profile indicates an unsupported material or custom shader hook.

| Profile | Fields |
| --- | --- |
| `basic` | `color`, `opacity`, `alphaMode`, `alphaTest`, `doubleSided`, `map` |
| `standard` | Basic fields plus `roughness`, `metalness`, `emissive`, `emissiveIntensity`, `normalScale`, `normalMap`, `orm`, `emissiveMap`, `aoMap`, `roughnessMap`, `metalnessMap` |
| `physical` | Standard fields plus `clearcoat`, `clearcoatRoughness`, `transmission` and `ior` |

Most factors range from 0 to 1. Intensity allows 0 to 10,000, normal strength 0 to 16 and IOR 1 to 3. Use `alphaMode:"OPAQUE"` for a solid object, `"MASK"` to cut holes or `"BLEND"` for translucent paint. Masking defaults to 0.5. A positive `alphaTest` implies masking and `opacity` below one implies blending unless masked. Blending disables depth writes. Supplying `"OPAQUE"` explicitly restores depth writes and clears the alpha test.

## Replace textures

Only caller-supplied textures are accepted. Use `null` to clear a channel. `map` and `emissiveMap` require `SRGBColorSpace`. Data maps use `NoColorSpace`. UV channel zero needs `uv`, channel one needs `uv1` and so on. `orm` binds the red occlusion, green roughness and blue metalness channels to one texture. Keep factors at 1 for an unmodified packed response. A colored base factor will tint its map. See [Three's material channel definitions](https://threejs.org/docs/pages/MeshStandardMaterial.html).

```js
// maps may come from a live MaterialLibrary lease or a generated surface.
const patch = editModel(actor.root, {
  name:'Countertop', color:'#ffffff',
  map:'color', normalMap:'normal', orm:'arm',
  roughness:1, metalness:1, normalScale:0.65
}, {textures:maps})
try {
  console.log(patch.report())
  // Present the scene here while the lease and patch are live.
} finally {
  patch.dispose()
}
```

`options.textures` accepts a record or a Map keyed by string. Its textures and their sampling settings stay intact. The patch borrows them. Keep them available until the patch is disposed. For a replacement normal map the Y sign accounts for texture flipping and derivative tangents.

## Lifetime, limits and recovery

- Pass an isolated actor. [SkeletonUtils](https://threejs.org/docs/pages/module-SkeletonUtils) associates the cloned skeleton with the actor while sharing immutable material and geometry resources. The edit keeps node identities, bones and animation bindings. An animation can subsequently overwrite a keyed transform. Pause that track or edit an unanimated parent when the change should persist.
- `edit.root === actor.root`. Only changed materials are cloned. Commands sharing the same material and the same edits reuse a variant. For a face whose group shares an index with a differently painted face, the editor may need a private geometry layout. `maxGeometryBytes:0` forbids that copy. The default and upper limit are 8 MiB. `report()` provides counts, copied attribute bytes and active state.
- One active edit per targeted node. Combine changes in one transaction. `revert()` and `dispose()` both restore the affected fields and [release private resources](https://threejs.org/manual/pages/how-to-dispose-of-objects.html). Call either before disposing the actor or releasing its catalog lease. Keep the source buffers and texture leases alive and avoid external writes to edited fields while the handle is active.
- Errors include a path such as `edits[2].roughness` in `error.path`. Correct that field and retry the whole array. Invalid input leaves the original tree untouched. The editor accepts up to 8,192 parts, nesting depth 96, 256 slots and 256 groups per mesh, 65,536 combined slots and groups, and 1,024 private materials. A transaction exceeding 65,536 target visits must be narrowed. A mesh appearance visit counts each slot and group.
- `prepareModelExport(root, {maxBytes})` creates a temporary read-only input for [exportAsset](asset-export.md). It omits hidden nodes and draw groups and expands packed vertex attributes within a separate 32 MiB default budget, capped at 128 MiB. Shared source buffers may contain unused vertices. Keep the view and actor alive and unchanged through the asynchronous export. Use the original actor for rendering. Call `view.dispose()` afterwards.
- The [static GLB exporter](asset-export.md) accepts compatible visible meshes, groups and instances. A skin, animation, morph or custom shader needs a separate bake. In Node supply encoded PNG, JPEG or WebP bytes through `options.images` for every map. Convert KTX2 maps or replace their channels explicitly before export. Runtime preview can keep compressed textures.
