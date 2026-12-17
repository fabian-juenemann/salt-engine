# Save, preview and undo local scenes

Use `openSceneStore` in the Node host when CLI and MCP tools work on the same personal project. Both processes open the same private directory. The host chooses the directory. Prompts supply a short ID, a revision token and JSON operations. The browser only needs the `scene` field.

## Change one of two desks

Run this example once from the source project root with an empty `sample-scenes` directory. Opening the store creates missing directories. Subsequent sessions can start with `await store.read('study')`.

```js
import { openSceneStore } from './engine/scene-store.mjs'

const store = await openSceneStore('./sample-scenes', {
  validate(scene) {
    return scene.objects.left.asset === 'desk' &&
      scene.objects.right.asset === 'desk' &&
      scene.assets.desk.parts.some(part => part.name === 'Top')
  }
})
const start = await store.create('study', {
  assets:{desk:{parts:[{
    name:'Top', shape:'box', size:[1.5,0.04,0.7], material:'#c29b70'
  }]}},
  objects:{left:{asset:'desk',at:[-1,0,0]},right:{asset:'desk',at:[1,0,0]}},
  events:[{id:'tap',on:'tap',target:'right',actions:[{sound:'sound/wood-tap'}]}]
})
const operations = [
  {op:'test',path:'/objects/right/asset',value:'desk'},
  {op:'test',path:'/events/0/id',value:'tap'},
  {op:'add',path:'/objects/right/edits',value:[
    {name:'Top',map:'material/black_oak_veneer'}
  ]},
  {op:'replace',path:'/events/0/actions/0/sound',value:'sound/wood-thump'}
]

const base = start.token
const preview = await store.patch('study', operations, {base,dryRun:true})
console.log(preview.changed) // ['events/tap', 'objects/right']

const saved = await store.patch('study', operations, {base})
const restored = await store.undo('study', {base:saved.token})
console.log(start.revision, saved.revision, restored.revision) // 1 2 3
console.log(restored.scene.events[0].actions[0].sound) // sound/wood-tap
```

The example validator checks three assumptions. For production, validate the entire world, its catalog IDs and its model selectors. A validator receives a deeply frozen scene on read and before a proposed write, including a preview. It may return a promise. Throw, reject or return `false` to refuse. Keep validators free of side effects.

## Host API

| Method | Behavior |
| --- | --- |
| `await openSceneStore(root,{validate,signal})` | Opens a local directory on a filesystem with hard links and atomic rename. The options are optional. A supplied signal covers the store lifetime. |
| `await store.list({offset,limit})` | Returns `{offset,limit,total,items:[{id}]}` sorted by ID. Defaults to the first 50 entries. The maximum page size is 256. Discovery checks filenames. Read an entry to validate its contents. |
| `await store.read(id)` | Reads the current frozen snapshot. Use its token for the next edit. |
| `await store.create(id,scene,{dryRun})` | Starts revision 1. An existing file is preserved and the request fails. |
| `await store.patch(id,operations,{base,dryRun})` | Applies the entire [scene graph transaction](scene-graph.md) or leaves the previous file intact. |
| `await store.undo(id,{base,dryRun})` | Restores one prior scene. The next undo can redo that change. |
| `await store.recover(id)` | Checks for abandoned work for this ID. Returns `{id,recovered}` and discards confirmed abandoned drafts. The committed file stays authoritative. |

All methods accept an optional `signal` in their options. Cancel before the publication step to discard a draft. After publication the change is visible. If a response is lost, read the scene and check whether the intended change is present before sending another write.

### Tokens and responses

The result contains `{id,scene,revision,token,changed,manual,canUndo,dryRun}`. Write responses also contain `inverse`. Returned data is deeply frozen.

- `base` is the exact 64-character lowercase SHA-256 token previously read for this ID. The digest covers the store directory identity, ID and entire file, including its random generation. Two writers starting from the same token can commit at most one net change.
- `revision` counts store commits. Every net change, including undo, advances it once. Testing or canceling out a change preserves both token and revision. An unchanged write returns an empty inverse and preserves prior undo availability.
- `dryRun:true` checks the candidate without publishing it. Use the original base for the real transaction. A changed preview has a projected token that cannot authorize a commit.
- `changed` reports local scene IDs for this transaction. Reads return an empty array. Query `indexScene(snapshot.scene).usedBy(id,{transitive:true})` to explore indirect impact.
- `SceneStoreError` serializes to `{name,code,id,path,message}`. On `conflict`, read the new snapshot and recompute the operations. On `busy`, let the current writer finish. On `corrupt` preserve the file and repair the document manually. [Graph errors](scene-graph.md) retain their operation index. Validator exceptions pass through.

## Human editing and recovery

Each scene uses one UTF-8 file named `<id>.json`. Its envelope has `id`, `revision`, `generation`, `scene`, `inverse` and `seal`. Edit the `scene` object between transactions. The checksum binds a single undo patch to that scene and its generation. Changing scene values by hand normally leaves the numeric revision unchanged, changes the token, sets `manual:true` and disables stale undo. A subsequent successful edit records the hand-edited state as the new rollback point. Even a whitespace change invalidates a prior file token. Undo restores JSON values. Keep a separate backup for byte-exact history.

The host stages a complete document under a private temporary name and syncs its file handle. It acquires a per-ID lock by renaming a prepared nonempty directory, then rechecks the base. Creation uses an exclusive [hard link](https://nodejs.org/api/fs.html#fspromiseslinkexistingpath-newpath). Updates use same-filesystem [rename](https://nodejs.org/api/fs.html#fspromisesrenameoldpath-newpath). A retry checks the owner's [process ID with signal zero](https://nodejs.org/api/process.html#processkillpid-signal). A lock held by a slow live writer stays intact. A missing process permits cleanup. Explicit recovery also checks staged work left by process death before lock acquisition.

Use a trusted private directory on one host. Concurrent CLI and MCP writers must follow this protocol. Ordinary text editors can change a file in the small interval between the final check and rename. Finish editing before resuming the tools. Checksums detect changes but provide no authentication. Protection against a malicious local user racing filesystem calls, network filesystem semantics and power-loss durability are outside this contract.

## Bounds

- IDs have 1 to 64 lowercase ASCII letters, digits, underscores or hyphens, beginning with a letter or digit. Windows device names, `constructor` and `prototype` are reserved. Symlinks, junctions and externally hard-linked scene files fail closed.
- The [scene graph bounds](scene-graph.md) apply. The two-space JSON scene is limited to 1 MiB and the complete file with rollback to 3 MiB. Listing and explicit recovery inspect at most 16,384 directory entries.
- Use catalog keys such as `tevy/city-bicycle`, `material/black_oak_veneer` and `sound/wood-tap`. Store media separately. The host rejects paths, URLs, common inline binary encodings and raw file fields. It never opens a resource named in scene data. Use a domain validator for the allowed fields and catalog membership.

The implementation draws on the staging approach of [write-file-atomic](https://github.com/npm/write-file-atomic) and the directory locking approach of [proper-lockfile](https://github.com/moxystudio/node-proper-lockfile). It uses only Node built-ins and the local scene graph module. Run `node --test spec/scene-store.test.mjs` to exercise real process contention, cancellation, rollback, unsafe links, interrupted writes and manual editing.
