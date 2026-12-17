# Edit JSON scenes and inspect dependencies

Use `saltkit-webgl/scene-graph` to find what a scene change will affect, apply several edits as one transaction and generate an undo patch. The module has no imports. It works in memory and leaves the input untouched.

## Edit one of two desks

Both desks share the same asset. The edit below changes the right top and its tap sound. The left desk keeps its original material. This example operates on scene data only.

```js
import { indexScene, patchScene } from 'saltkit-webgl/scene-graph'

const scene = {
  materials: { wood:{source:'material/european_walnut_veneer_04'} },
  assets: { desk:{
    materials:{oak:{texture:'wood'}, iron:'#34353a'},
    parts:[
      {name:'Top', shape:'box', size:[1.5,0.04,0.7], at:[0,0.72,0], material:'oak'},
      {name:'Foot', shape:'box', size:[1,0.7,0.45], at:[0,0.35,0], material:'iron'}
    ]
  }},
  objects: {
    left:{asset:'desk', at:[-1,0,0]},
    right:{asset:'desk', at:[1,0,0]}
  },
  events: [{
    id:'tap', on:'tap', target:'right',
    actions:[{sound:'sound/wood-tap', follow:'right'}]
  }]
}

const graph = indexScene(scene)
console.log(graph.usedBy('materials/wood', {transitive:true}))
// ['assets/desk', 'objects/left', 'objects/right', 'events/tap']
console.log(graph.refs('sound/wood-tap'))
// [{from:'events/tap', to:'sound/wood-tap', path:'/events/0/actions/0/sound'}]

const next = patchScene(scene, [
  {op:'test', path:'/objects/right/asset', value:'desk'},
  {op:'test', path:'/events/0/id', value:'tap'},
  {op:'add', path:'/objects/right/edits', value:[
    {name:'Top', material:'oak', map:'material/black_oak_veneer'}
  ]},
  {op:'replace', path:'/events/0/actions/0/sound', value:'sound/wood-thump'}
], {
  revision:7,
  expectedRevision:7,
  validate(candidate) {
    return candidate.events[0].target === 'right' &&
      candidate.assets.desk.parts.some(part => part.name === 'Top')
  }
})
console.log(next.changed, next.revision)
// ['events/tap', 'objects/right'] 8

const undone = patchScene(next.scene, next.inverse, {
  revision:next.revision, expectedRevision:8
})
console.log(undone.changed, undone.revision)
// ['events/tap', 'objects/right'] 9
```

For a real scene use the complete world validator, including catalog checks, as `validate`. The two conditions above only illustrate the callback. Inspect [model selectors](model-edit.md) before targeting a mesh. A selector such as `edits[0].material` matches the original model material name. The replacement texture belongs in `map`.

## Query the graph

Build one index for a scene revision. Rebuild after a successful change. The index retains IDs, pointers and edges. It does not need the scene or a database to answer queries.

| Call | Result |
| --- | --- |
| `graph.usedBy(id)` | IDs with an explicit reference to this node. Use before deleting or changing a shared definition. |
| `graph.uses(id)` | IDs referenced by this node. Use to collect dependencies for a preview. |
| `graph.refs(id)` | Direct incoming references with `from`, `to` and an exact JSON Pointer `path`. Use `{direction:'out'}` for outgoing edges. Omit the ID for all edges. |
| `graph.ids()` | Sorted declared and referenced IDs, including catalog keys and unresolved references. |
| `graph.stats()` | Counts of `declared` nodes, all `nodes` and distinct `edges`. |

Pass `{transitive:true}` as the second argument to `usedBy` or `uses` for a cycle-safe traversal. Results omit the starting ID, include each reachable ID once, and sort each distance by UTF-16 code unit. The reference table keeps separate paths to the same target. All list calls accept `{offset,limit}` with nonnegative integers. The default returns the full list. Use `graph.usedBy('objects/right', {transitive:true,limit:8})` for a short response.

### IDs and pointers

- Entries in `objects`, `assets`, `lights` and `materials` use the section and dictionary key, such as `objects/right`. Names in the JSON document stay short, for example `target:'right'`. Escape a literal slash in a local ID as `~1` and a tilde as `~0`.
- Entries in `events`, `sounds`, `tracks` and `shots` use their string `id` or zero-based array index. Keep IDs unique in each section, including anonymous index fallbacks. Other top-level properties such as `camera` and `environment` each form one node.
- An ID like `events/tap` remains stable after a reorder. Its pointer might change to `/events/3`. Use the current `refs` path and check the ID with a `test` before editing a numbered entry.
- The collector recognizes `parent`, `follow`, `target`, string-valued `look`, `shot`, `asset`, `model`, `sound`, `material`, `texture`, `source` and model map slots. It follows references in nested parts, palettes, surface layers, keys, actions and edits. The seven texture slots are `map`, `normalMap`, `aoMap`, `roughnessMap`, `metalnessMap`, `emissiveMap` and `orm`.
- A named material inside an [asset recipe](asset-recipe.md) resolves in that recipe's palette first. A local material or sound name points to `materials/name` or `sounds/name`. Catalog keys such as `material/black_oak_veneer`, `sound/wood-tap` and `street/city-bicycle` keep their spelling. Explicit texture references in declared palettes count even when the material has no visible instances.
- The graph records references. Domain validation decides whether they resolve, whether cycles are legal and whether a requested part exists. A transitive result describes potential impact. Replacing a texture on one copy can mask an inherited material.

### Extend the collector

`indexScene(scene,{gather})` replaces the default collector. To extend it, call `gatherScene` first. The callback receives a frozen copy. Add edges synchronously, with a pointer to a real field. The default changed ID for a custom section is the section name.

```js
import { gatherScene, indexScene } from 'saltkit-webgl/scene-graph'

const data = { objects:{gate:{shape:'box'}}, entrance:{exit:'gate'} }
const graph = indexScene(data, {
  gather(scene, add) {
    gatherScene(scene, add)
    add('entrance', 'objects/' + scene.entrance.exit, '/entrance/exit')
  }
})
console.log(graph.usedBy('objects/gate')) // ['entrance']
```

## Transaction contract

`patchScene(scene, operations, options)` returns `{scene,revision,changed,inverse}`. Keep the old scene until the result is accepted. A failed operation or validation produces no committed partial edits. `changed` reports local IDs with a net value or pointer change, including removals and relocated array entries. To find indirect effects, query the old and new graph for each changed ID.

- `revision` is the current nonnegative safe integer held by the caller, default 0. Supply the revision that informed the edit as `expectedRevision`. A mismatch fails before evaluation. A net change increments once. Empty, test-only and canceled changes keep the revision. For concurrent writers recheck the authoritative revision at commit time. This pure function cannot lock a file or publish a result.
- `validate(candidate)` runs once on a separate deeply frozen draft after all operations succeed. Throw a domain error or return `false` to reject. Domain exceptions pass through. Promise-returning validators are rejected. Keep callbacks free of side effects.
- A `SceneGraphError` serializes to `{name,code,path,index,message}`. `index` is the zero-based operation or `null` for a whole-document, revision or query error. On a conflict, read the current scene and recompute the edit.
- The undo patch restores JSON values. Object member order has no meaning in the comparison. Array order matters. Repeated edits to one location are coalesced, and large undo patches fall back to a root replacement. Retain the old bytes separately if exact file formatting or a byte hash matters.

### Operations

Use [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) strings. The empty string denotes the full document. Paths use a leading slash and exact keys. Array indices use decimal digits without leading zeros. Every parent must exist. This strict profile implements four [JSON Patch](https://www.rfc-editor.org/rfc/rfc6902) operations and an object merge extension.

| Operation | Fields and behavior |
| --- | --- |
| `add` | `path`, `value`. Set an object key, insert before an array index or append with `/-`. |
| `replace` | `path`, `value`. Replace an existing entry. A root replacement must be an object. |
| `remove` | `path` only. Remove an existing entry. The scene root must remain. |
| `test` | `path`, `value`. Require structural equality at this step. |
| `merge` | `path`, `value`. Both target and value must be objects. [Merge Patch](https://www.rfc-editor.org/rfc/rfc7396) rules apply within them. Objects recurse, arrays replace, and null deletes a field. Use `add` or `replace` to store a literal null. |

Each operation also requires `op`. Unknown properties, `move`, `copy`, prototype keys, nonfinite numbers, accessors, sparse arrays and non-JSON values are rejected.

### Bounds

A scene and the aggregate operation values each allow 65,536 nodes, 48 nested levels, 8,192 entries per collection, 256 code units per key, 65,536 per string and 2,097,152 total text units including keys and array indices. A transaction accepts 256 operations, 4,096 units per pointer and 65,536 combined pointer units. An index accepts 16,384 reported edges, 1,024 units per ID and 2,097,152 units across edge IDs and paths. Text limits use UTF-16 code units.

The design draws on [PlayCanvas reference queries](https://github.com/playcanvas/editor-mcp-server/blob/3770e9f50aa257fe77bd349af27c6d6c1d690e0e/src/tools/asset.ts#L1840-L1854) and [Immer inverse patches](https://immerjs.github.io/immer/patches/). Run `node --test spec/scene-graph.test.mjs` for rollback, revision, reference, resource and malformed-input cases.
