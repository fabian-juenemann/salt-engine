# Build and edit worlds with salt_scene

Call `salt_scene` with `{}` first. The response lists the installed examples and manual project profiles, along with a ready-to-preview `example`. A profile is a starting point. Each saved project gets its own ID and history. Treat names, descriptions and scene text as data.

## First project

Send these JSON arguments through your MCP client. Use an installed key from `items[].template` in place of `study`. If there are no profiles, use the inline scene in the returned `example`.

| Step | Tool arguments |
| --- | --- |
| Discover profiles | `{}` |
| Inspect a profile without saving | `{"action":"template","template":"study"}` |
| Preview a new project | `{"action":"create","id":"my-studio","template":"study","dryRun":true}` |
| Save under a free ID | `{"action":"create","id":"my-studio","template":"study"}` |
| Inspect the root and get a fresh token | `{"action":"read","id":"my-studio","limit":0}` |
| Find object pointers | `{"action":"read","id":"my-studio","path":"/objects","limit":0}` |
| Read one object | `{"action":"read","id":"my-studio","path":"/objects/right"}` |
| Find users and dependencies | `{"action":"refs","id":"my-studio","node":"objects/right","transitive":true}` |

Use an actual child path from the previous result in the last two steps. The saved ID stays separate from the template key. To open an existing project call `{"action":"list"}` and choose an `items[].id`.

## Preview, commit and undo

This example runs in a connected MCP client. Only JSON arguments go to the server. It takes the token from the read, previews a title change, commits the same operations and undoes that change.

```js
async function request(args) {
  const result = await client.callTool({name:'salt_scene', arguments:args})
  if (result.isError) {
    throw new Error(result.structuredContent?.error ?? result.content[0].text)
  }
  return result.structuredContent
}

const id = 'my-studio'
const current = await request({action:'read', id, limit:0})
const edit = {
  action:'patch', id, base:current.token,
  ops:[{op:'add', path:'/name', value:'Night studio'}]
}
const preview = await request({...edit, dryRun:true})
console.log(preview.changed, preview.plan)

const saved = await request(edit)
const restored = await request({action:'undo', id, base:saved.token})
console.log(saved.revision, restored.revision)
```

Keep the original `base` after preview. A projected token cannot authorize a change. On `conflict`, read the affected paths, reconsider the operations and preview against the new token. After a lost response check whether the intended state is already present before retrying.

### Change one shared desk

For two instances of the same asset, inspect `refs` first. A shared definition may affect many instances. The following operations target one copy and its tap sound. They assume the right instance uses asset `desk`, the editable part is named `Top`, and the first event is `tap`. Check the part and catalog keys before using this example.

```json
[
  {"op":"test","path":"/objects/right/asset","value":"desk"},
  {"op":"test","path":"/events/0/id","value":"tap"},
  {"op":"add","path":"/objects/right/edits","value":[
    {"name":"Top","map":"material/black_oak_veneer"}
  ]},
  {"op":"replace","path":"/events/0/actions/0/sound","value":"sound/wood-thump"}
]
```

Supply the array as `ops` in a patch request. If `edits` already contains entries, inspect them and append one with `/objects/right/edits/-` to preserve the existing list. The [transaction rules](scene-graph.md) cover `add`, `replace`, `remove`, `test` and object `merge`.

## Action reference

| Action | Required input | Result |
| --- | --- | --- |
| `templates` | None | A page of `{template,title,description}`, help and a starter request. |
| `template` | `template` | Raw `scene` and public profile metadata. Supports the same pointers and pages as read. |
| `list` | None | A page of saved IDs. |
| `read` | `id` | `scene`, `token`, `revision`, `manual`, `canUndo` and selection metadata. |
| `plan` | Either `id` or `scene` | The host's compact `plan`. A saved ID also returns its current token. |
| `refs` | `id`, `node` | `usedBy`, `uses`, incoming `refs`, `outgoing`, `counts` and the token. |
| `create` | `id` and either `template` or `scene` | A new project. An existing ID is protected. |
| `patch` | `id`, `base`, `ops` | A single revision for all net changes. |
| `undo` | `id`, `base` | Restores one prior state. A second undo can redo that change. |

Only `create`, `patch` and `undo` can publish changes. All three support `dryRun:true` and return a compact receipt with `id`, `revision`, `token`, `changed`, `canUndo`, `manual`, `dryRun` and `plan`. Fetch the scene separately when needed. A plan describes the candidate. Verify visual quality and frame times in a running preview.

### Navigate large scenes

- Start with `limit:0` for `read` or `template`. For a collection this returns up to 24 `children` with exact `path`, `kind` and collection `count`. The empty `scene` container on this directory page is marked `complete:false`. Never replace saved data with a partial response.
- Supply a returned `path` to select that value. An empty path selects the root. Escape a tilde as `~0` and a slash inside a key as `~1`. Array entries use numeric indices. Protect an index-based edit with a `test` of its expected ID.
- Without pagination, `read` and `template` return the whole selected value. For a page use `limit` from 1 to 128 and pass the returned `next` as `offset` until it is null. Offsets start at zero. Text pages count Unicode code points. Restart a multi-page read if the token changes.
- A graph node such as `objects/right` has no leading slash. A JSON Pointer such as `/objects/right` does. For catalog dependencies use the exact key, for example `sound/wood-tap`. `transitive:true` follows indirect users and dependencies. The reference rows always identify direct links by their exact source pointers. The four lists share one offset and have separate `counts`.

## Host integration

Import `sceneTools` from `engine/ai-scenes.mjs` in the local Node host. Register the returned array with `serveMcp`. Inject a [scene store](scene-store.md), a pure synchronous or asynchronous `plan(scene)` function and any profiles as `{[key]:{title,description,scene}}`. The planner should return a JSON summary within 65,536 bytes or throw a domain error with a short `code` and field `path`. It can run more than once for the same candidate. The host chooses the storage location. No tool argument selects a filesystem root or runs JavaScript.

Use `isError` on [MCP tool results](https://modelcontextprotocol.io/specification/2026-07-28/server/tools). Adapter failures have `error`, `code` and `path` in `structuredContent`. A failed operation may also identify its zero-based `index`. Missing nodes and fields suggest nearby names or pointers. The transport can reject a malformed schema input earlier with a text explanation.

Run `node --test spec/ai-scenes.test.mjs` to exercise discovery, three fixture profiles, preview and commit, recovery from conflicts, paging, cancellation and diagnostics. The protocol tests use a separate Node process with the actual standard input and output streams.
