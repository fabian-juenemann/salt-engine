# Scene changes and checkpoints

`Game` owns scene lifetimes. `WorldState` owns small JSON checkpoints. They can run independently without a renderer or a browser. This example assumes a configured stage and an asynchronous `loadRoom(signal)` that returns a disposable room with a Three.js scene in `root`.

```js
import { Game, WorldState } from './engine/game.js'

const world = new WorldState({
  key: 'demo.slot.1', schema: 'room', version: 2,
  initial: { open: false, visits: 0 },
  validate: d => typeof d.open === 'boolean' && Number.isSafeInteger(d.visits),
  migrate: old => ({ open: old.unlocked === true, visits: 0 })
})
const loaded = world.load()
if (!['loaded', 'migrated', 'missing'].includes(loaded)) console.warn(loaded)

const lobby = stage.scene
const game = stage.own(new Game({
  lobby: () => ({ root: lobby }),
  room: async context => {
    const room = context.own(await loadRoom(context.signal))
    context.signal.throwIfAborted()
    room.setDoor(context.state.value.open)
    context.own(context.state.subscribe(data => room.setDoor(data.open)))
    return { root: room.root, update: dt => room.step(dt) }
  }
}, {
  state: world,
  onChange(scene) { stage.scene = scene?.root ?? lobby },
  onError(error, id, phase) { console.error(id, phase, error) }
}))

stage.start(dt => game.update(dt))
await game.go('lobby')
if (await game.go('room')) {
  world.change(draft => { draft.visits++ })
  const result = world.save()
  if (result !== 'saved') console.warn(result)
}
```

## Scene lifetime

- Register factories in the constructor or with `add(id, factory)`. `go(id, params, { signal })` prepares the scene and awaits its optional `enter(context)`. The previous scene remains active while `pending` names the candidate. Keep new objects detached until `onChange` publishes the active scene. A failed factory or `enter` rejects the request and leaves the previous scene running.
- A successful request resolves to `true`. A newer transition, `cancel()` or an external abort during preparation resolves the superseded request to `false` immediately. The external abort stops controlling the scene after activation. The context's own `signal` remains valid until cancellation, replacement or stop. Pass it to loaders. Check it after awaits before making changes outside the scene. The host cannot undo arbitrary side effects or force a noncooperative loader to stop working.
- `context.own(item)` accepts a disposable object or a cleanup function, including an unsubscribe function. On retirement the signal aborts and registered cleanups run once each in reverse registration order. A returned scene's `dispose()` is registered automatically. Late resources are released immediately. Register shared leases via `context.own(() => lease.release())`. Asynchronous cleanup can finish after the next scene starts.
- Call `update(dt)` in seconds from the existing frame loop. Only the active scene advances `time`. Nested updates are ignored. `pause(flag)` forwards changes to the current scene and carries the flag into replacements. `stop()` clears the candidate and active scene. A new `go` can restart. `dispose()` closes registration and blocks reactivation.
- Stopping or disposing sends `onChange(null, null)` once to detach the last published scene. Cancelling an unpublished first scene sends no notification. Cleanup starts immediately even when `enter` is suspended. Register resources acquired after an await with `context.own` and call `context.signal.throwIfAborted()` before touching the scene again.
- Keep frame callbacks synchronous. The game loop does not wait for promises from updates, pause, notifications or cleanup. Synchronous update failures are reported and rethrown. Cleanup and notification failures reach `onError` and `game.error` without cancelling the remaining cleanup.

## Checkpoints

`world.value` is a deeply frozen object. `change(edit)` opens a draft, runs a synchronous edit, validates and then publishes a new snapshot. Exceptions leave the old value intact. Use plain objects, arrays, strings, booleans, finite numbers and null. Nested transactions during an edit fail. A subscriber can start another edit. Listeners receive `(value, previous, revision)` in order. `subscribe` returns an unsubscribe function.

Drafts use proxies for ordinary property access and array operations. Keep them inside the callback. Use `world.value` when you need a snapshot for `structuredClone` or a worker. Accessing a branch copies its immediate keys. Frozen branches left unchanged can be shared across revisions. Updating one door in a room is cheap when each room has a short list of objects. Flat lists with thousands of entries, full rewrites, validation functions that visit every item and comparisons after large edits can still cost a frame. Keep per-frame physics outside the checkpoint.

Each checkpoint stores `schema`, a positive integer `version` and `data` under one key. The storage adapter has synchronous `getItem` and `setItem` methods. Omit it for lazy browser `localStorage` access or pass `storage: null` for memory-only play. No operation saves automatically. Run saves at checkpoints since serialization processes the whole object.

| Result | Handling |
| --- | --- |
| `load()` returns `loaded` or `migrated` | New data is ready. An older version uses `migrate(old, from, to)` once, then validation. A migration sets `dirty` and leaves stored bytes unchanged until an explicit save. |
| `missing`, `schema`, `version`, `corrupt` or `invalid` | Memory is unchanged. Check the key, version and validator. Newer versions never migrate backwards. |
| `save()` returns `saved` | The write completed and `dirty` is false. |
| `conflict` | Current stored bytes differ from the last successful read or write. This also protects an unread or damaged slot. Offer a separate slot or reload. Reserve `save({ overwrite: true })` for deliberate replacement. The comparison and write are separate calls, so simultaneous tabs can still race. |
| `quota` or `unavailable` | Keep playing in memory. Report that persistence failed. Inspect `world.error` and retry later. |

`reset()` restores the initial in-memory snapshot. It leaves storage alone. Run `node --test spec/game.test.mjs` for overlapping loads, reentrant cancellation, cleanup, migration, corruption, quotas and independent writers. Storage tests use an injected memory adapter.
