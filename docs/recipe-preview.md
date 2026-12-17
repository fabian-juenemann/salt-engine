# Recipe preview

Build editable local props with shared procedural textures, stable part selection and a clean, self-contained GLB export.

Import `saltkit-webgl/recipe-preview`. The module needs no DOM to build a recipe or export its baked maps. A `RecipePreview` owns a strict surface pool and the models built through that instance.

## Replace one slat on a garden gate

```js
import { RecipePreview, isolatePart } from 'saltkit-webgl/recipe-preview'

const workshop = new RecipePreview({ bytes: 8 * 1024 * 1024, idleBytes: 0 })
const gate = await workshop.build({
  materials: { oak: { texture: 'grain' } },
  surfaces: { grain: { kind: 'wood', size: 128, seed: 7 } },
  parts: [{
    shape: 'box', name: 'slat', size: [0.09, 1.3, 0.045],
    repeat: { count: 8, step: [0.11, 0, 0] }, material: 'oak'
  }]
})
const draft = isolatePart(gate.recipe, gate.meshRefs[3])
draft.part.material = '#49655c'
const revised = await workshop.build(draft.recipe)
gate.dispose()
try {
  const glb = await revised.glb()
  console.log(revised.stats.draws, workshop.report().used, glb.byteLength)
} finally {
  workshop.dispose()
}
```

Keep the old handle until a new build succeeds. Attached roots detach on disposal. The editor can move meshes to show an exploded view. `glb()` rebuilds the authored transforms, encodes the distinct maps and exports that clean model. Keep the handle alive until encoding finishes. The export path imports the GLB encoder on demand and briefly needs a second geometry set.

## Inputs and selection

- `build(textOrRecipe)` accepts an [asset recipe](asset-recipe.md) with an optional `surfaces` dictionary containing [procedural surface recipes](surface-recipe.md). Material texture names must resolve locally. It validates every surface before baking only the referenced ones. Transparent parts do not cast shadows. Emissive labels with a color map reuse that map for emission.
- Give untrusted input as JSON text. `readPreviewRecipe(text)` checks a plain object, finite numbers, reserved keys, at most 48 nesting levels and `maxRecipeText` of 262144 UTF-16 code units. It accepts partial part or surface drafts. `build` performs the full schema and cost checks. `printPreviewRecipe` formats a local draft, keeping short coordinate arrays compact.
- `meshRefs` contains one row per rendered occurrence in authored order. Use `model.row(hit)` with a Three raycast result. `previewPart(recipe,row)` resolves inherited material names and the referenced surface. Treat those references as borrowed.
- `partRecipe(recipe,row)` makes an editable local copy of one leaf including its step and turn. `isolatePart(recipe,row)` clones the draft and splits just the repeats on the path through that occurrence. The returned `part` is inside `recipe` at the new `path`. Its remaining index list is empty. Other copies stay eligible for instancing. Rebuild before selecting another row.
- `model.stats` reports geometry, instance and draw estimates. `model.bytes` estimates maps by referenced name. `workshop.report()` measures pooled map payloads and reservations. Equal serialized surface descriptions share one lease-backed set of maps. Keep object key order stable for cache hits.

## History and shader reuse

A live editor can detach the old root and call `old.retire(stage)` instead of disposing its materials immediately. The next frame can then reuse compatible Three shader programs. A microtask releases the old handle after the draw. If the tab is hidden, the next build or workshop disposal also releases any retired handles. The old maps count against the pool until then.

`new RecipeHistory(14)` stores bounded JSON snapshots with part paths and copy indices. It keeps no meshes, textures or scene references. After a successful replacement call `history.commit(previous.recipe,row)`. To undo, fetch `history.peek('undo')`, build its `input`, restore its `selection`, then call `history.commit(previous.recipe,row,'undo')`. Use the same sequence with `'redo'` to go forward. A failed build never moves the history cursor. The numeric `undo` and `redo` properties count available actions. A fresh edit clears the redo branch. Call `clear()` when closing the document.

## Budgets and checks

Defaults limit one build to 160 draws, 1,200 occurrences, 170,000 triangles and 5 MiB of geometry. Override those through `limits` with `maxDraws`, `maxInstances`, `maxTriangles` and `maxBytes`. The longest dimension must be between 0.00001 and 10000 world units.

The pool defaults to 30 MiB with 2 MiB idle. Adjust `bytes` and `idleBytes` separately. There can be 32 declared surfaces. The default per-map limit is 524288 pixels and the default total is 14 MiB of mipmapped maps. `maxWork` counts width times height times one plus layer count, up to 4,000,000 by default. Configure `maxPixels`, `maxMapBytes`, `maxWork` and `anisotropy` before building a batch. These limits exclude driver overhead and transient CPU arrays.

Run `node --test spec/recipe-preview.test.mjs spec/craft.test.mjs`. Check the gate still has eight rows after editing. Force an invalid draft and verify the prior mesh and its textures stay usable. Dispose individual results when replacing them and close the workshop when the last editor closes.
