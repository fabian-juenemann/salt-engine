# Offline character motions

An agent can select a motion using English terms, jump to an exact timestamp, and load a matching clip locally. The library contains 22 motions for the two Salt characters `adult` and `person`. Each motion has its own compact file per skeleton containing joint rotations and hip positions. The character mesh comes from a separate [model](./models.md).

## Selecting motions via CLI and MCP

Run the following commands from the project folder. In an installed project, replace `node engine/ai.mjs` with `npx --no-install salt`.

```sh
node engine/ai.mjs motion
node engine/ai.mjs motion walk --rig person --loop --limit 3
node engine/ai.mjs motion walk --rig adult --maxBytes 12000 --maxDuration 2
node engine/ai.mjs motion --key motion/walk --rig person
node engine/ai.mjs motion --key motion/walk --rig adult
```

The `salt_motion` MCP tool accepts the same filters as JSON. Passing `{}` returns the first page and the number of available entries per rig. Search combines English query terms with optional filters.

```json
{"query":"walk","category":"locomotion","rig":"person","loop":true,"maxBytes":9000,"limit":3}
```

The default rig is `adult` for the detailed adult character; `person` selects the smaller skeleton. Set `loop` to `false` for one-shot motions. `maxDuration` is in seconds, and `maxBytes` caps file size per match for the chosen rig. Search returns eight matches per page, up to 32 with `limit`. Pass `next` as `offset` with identical filters until `next` is `null`.

For detailed metadata, combine `key` only with the optional `rig`. Calling `{"key":"motion/walk","rig":"person"}` returns `file`, `sha256`, `rootDelta`, foot contacts, and sources, among other fields. In the bundled catalog, `walk.person.motion` is 8,611 bytes and the matching adult variant `walk.motion` is 10,561 bytes. Queries read catalog metadata only; the browser verifies the actual file on load.

With `--catalog DIR`, `DIR/motions/catalog.json` takes precedence. If the catalog is missing, Salt falls back to `dist/motions/catalog.json` in the package. `location` reports the source as `shelf` or `package`, and `catalog` gives the path relative to that root. A malformed catalog returns an error. Restart the MCP session after editing metadata.

In a custom player, `indexScene` can record the dependency from `objects/walker` to `motion/walk` for `{objects:{walker:{motion:'motion/walk'}}}`. The world kit does not automatically play MOT1 clips because of this; use the browser API in the next section and bind the clip to the matching model. A GLB model's `clip` field keeps its existing behavior.

## Getting started in the browser

Serve the required `.motion` files alongside `catalog.json` and `CREDITS.md` under `./motions/`. This example loads the character from `./actors/adult.glb`. If a game uses only the smaller character, only the `.person.motion` files are required.

```js
import {loadModel} from 'saltkit-webgl/models'
import {indexMotions, loadMotion, bindMotion} from 'saltkit-webgl/motion-library'

const url = new URL('./motions/catalog.json', document.baseURI)
const response = await fetch(url)
if (!response.ok) throw Error('Motion catalog missing')
const {entries} = await response.json()
const motions = indexMotions(entries)
const entry = motions.get('motion/walk', 'adult')
const asset = await loadModel('./actors/adult.glb')
const actor = asset.instantiate()
const clip = await loadMotion(url, entry)
const walk = bindMotion(actor, clip, entry)
walk.sample(0.35)
```

Add `actor.root` to the scene. Call `walk.sample(elapsedSeconds)` once per frame with the absolute time since the start of the motion; a single call suffices for a still pose. On teardown, dispose in order: `walk.dispose()`, `actor.dispose()`, `asset.dispose()`. Binding and disposing modify neither the shared clip data nor the GLB asset.

## Selection and data cost

`indexMotions(entries)` processes metadata only. `get` accepts short IDs like `walk` and full keys like `motion/walk`. `search` combines query terms with AND and matches word prefixes after lowercasing and stripping accents, returning an empty array on no match. Default page size is 12; `limit`, `category`, `loop`, and `rig` narrow results. The index caches an unsuccessful query up to 128 characters when neither `category` nor `loop` restricts the search space, returning a fresh empty array on repeat requests without scanning entries again. Build a new index after catalog updates.

```js
const choices = motions.search('walk', {category:'locomotion', rig:'person', loop:true, limit:4})
const budget = choices.reduce((sum, item) => sum + item.bytes, 0)
```

| Category | IDs |
|---|---|
| Walking and running | `walk`, `walk-formal`, `carry`, `crouch-walk`, `jog`, `sprint` |
| Waiting and crouching | `idle`, `wait`, `crouch` |
| Gestures and dance | `talk`, `interact`, `pick-up`, `dance` |
| Chair | `sit-down`, `sit`, `stand-up` |
| Climbing a step | `climb` |
| Jumping and falling | `take-off`, `airborne`, `land`, `fall`, `jump` |

All 22 adult files total 184,204 bytes, and all 22 person files total 130,720 bytes. The catalog, character mesh, decoded Three.js tracks, and playback memory are additional. Load each clip once per rig variant; multiple characters can share the same immutable `AnimationClip` with independent clocks.

## Exact single-clip playback and cost

A single `bindMotion` on a matching skeleton links the hip and joints directly to their tracks once. Playback uses [Three.js interpolants](https://threejs.org/docs/pages/Interpolant.html) with the same Float64 result type as [PropertyMixer in r187](https://github.com/mrdoob/three.js/blob/r187/src/animation/PropertyMixer.js), preserving [spherical linear interpolation for joint rotations](https://github.com/mrdoob/three.js/blob/r187/src/math/interpolants/QuaternionLinearInterpolant.js). A track with a single keyframe returns its value directly. Each character keeps its own rest state and last evaluated value per channel.

As with the mixer, only a changed channel triggers a write, so manual post-adjustments persist while playback time stays fixed. Changes to keyframe values still take effect even when time is paused. Dispose and rebind the clip if you replace tracks, reorder them, or change their interpolation mode.

This fast path applies to standard MOT1 track ordering with default linear tracks. Additive, discrete, or differently ordered clips continue to run through [AnimationMixer](https://threejs.org/docs/pages/AnimationMixer.html). Blending multiple clips uses the character's mixer. This optimization requires neither extra bone textures nor a coarser time grid.

Run `node tools/kinetic-profile.mjs --long` to repeat the extended CPU benchmark, or omit `--long` for a shorter functional check. It binds all 44 installed variants to two separate skeletons. To benchmark against the generic mixer, it swaps the order of two independent joint tracks while keeping all keyframe values and timestamps identical, then measures both paths in alternating order.

| Three local runs with Node 24.19 and Three.js r187 | Generic mixer | Single-clip playback |
| --- | ---: | ---: |
| Moving pose, CPU time per call | 4.832 µs | 4.365 µs |
| Held pose, CPU time per call | 3.162 µs | 2.204 µs |
| Float64 buffers when binding all variants | 1,606 | 132 |
| Payload of those buffers | 305,184 B | 104,192 B |

Each of the three runs executed 202,752 calls per path and timing pattern. Mean CPU time dropped by roughly 9.7 percent during motion and 30.3 percent when re-evaluating a held pose, with individual run savings ranging from 6.9 to 14.2 percent and 25.4 to 37.4 percent. Shorter samples showed wider variance.

Buffer counting runs separately in the tool process after timing completes. These numbers cover only the specified buffers and pose sampling; character meshes, other runtime objects, world-matrix updates, GPU work, and frame rate are separate measurements. The specialized path and search optimization add roughly 0.9 KiB to the isolated module compressed with gzip level 9.

The cross-check in `spec/motion-library.test.mjs` uses both real GLB actors and an independent Three.js mixer in original track order. It compared 2,044 poses plus return to rest pose across all 74,124 joint transforms and 1,653,696 skeleton-matrix components generated for skinning. Every single number matched via `Object.is`. That verifies exact playback of the shipped MOT1 files; the earlier conversion of source animations into MOT1 carries a separate angular tolerance.

## Usage in Node and MCP

For a local tool, the host can verify files itself. The verified catalog lives at `dist/motions/catalog.json`; the folder contains all 44 MOT1 files, the catalog, `README.md`, and `CREDITS.md`, totaling 47 files and 367,449 bytes. New offline bakes are written separately under `build/test-kinetic/`. Pin the package path in the host; the agent only needs to supply the key and rig.

```js
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {indexMotions, decodeMotion} from 'saltkit-webgl/motion-library'

const folder = 'dist/motions'
const catalog = JSON.parse(await readFile(join(folder, 'catalog.json'), 'utf8'))
const motionIndex = indexMotions(catalog.entries)
const item = motionIndex.get('motion/pick-up', 'person')
const bytes = await readFile(join(folder, item.file))
if (createHash('sha256').update(bytes).digest('hex') !== item.sha256) throw Error('Invalid clip')
const selected = decodeMotion(bytes, item)
```

An MCP tool can call `search` and return `key`, `name`, `rig`, `duration`, `bytes`, `loop`, `rootDelta`, `contacts`, and optionally `reach` or `seatHeight` per match. The client needs no raw byte arrays in the model context; the public runtime accepts a decoded `AnimationClip`. The exact tool name depends on the host.

## Travel paths, stance phases, and time jumps

Characters use meters with +Y up and +Z forward. `entry.inPlace` marks the stored tracks: linear root travel was removed on export. `rootDelta` is the recommended root displacement per cycle, and `hipDelta` is the remaining hip motion inside the skeleton.

By default, `bindMotion` reapplies travel onto `actor.root.position`, capturing initial position, orientation, and scale at bind time. Looping clips track completed cycles in `cycles`, and `time` reports local time within the clip. One-shot motions hold their end pose; `{loop:false}` also holds a looping clip at its end. Disposing returns the character to its starting position; to keep the final position, copy it before `dispose()` and restore it afterward.

When steering along a path curve or via physics, pass `{inPlace:true}` so the scene keeps control of root placement. For a full-scale character, gait phase can follow actual traveled distance.

```js
const stride = Math.hypot(entry.rootDelta[0], entry.rootDelta[2])
if (!stride) throw Error('Choose a walking motion with forward travel')
const gait = bindMotion(actor, clip, entry, {inPlace:true})
const seekDistance = metres => gait.sample(metres * entry.duration / stride)
```

Use that snippet with an unscaled character; if resized, scale the distance accordingly. `left` and `right` report current support phases. Each contact window contains `foot`, `start`, `end`, and `height`, with inclusive timestamps in seconds within one cycle and height relative to the reference floor. Entries where `start` equals `end` mark an instantaneous contact point. On slow frames, inspect all windows crossed between consecutive timestamps, and reset the event clock after timeline jumps. For uneven terrain, pair with [foot IK](./ik.md).

## Chairs, objects, and airborne phases

- Chain `sit-down`, an integer number of `sit` cycles, and `stand-up` at the same origin. The final seated pose and both transitions match at measured joints to within less than 0.001 mm. `seatHeight` in `sit` estimates the underside of the seated mesh: 0.413723 m for `adult` and 0.400553 m for `person`, measured on the reference pose and default clothing.
- `interact` and `pick-up` include `reach` with joint name, timestamp, and position, marking peak forward wrist extension in the character's local frame. To align a hand with a handle, offset each object relative to that marker. `person` lacks individually animatable fingers.
- `jump` includes the full jump and landing. Games driving their own ballistic trajectory can use `take-off`, `airborne`, and `land`, adding a short transition between phases. `fall` covers a one-meter drop to the first landing pose; adopt the reached position before starting `land`. `climb` assumes a one-meter rise and performs no ledge or obstacle detection.
- An absolute sampler controls the skeleton exclusively. For custom crossfades, feed clips into [AnimationMixer.clipAction](https://threejs.org/docs/pages/AnimationMixer.html), start them on the same mixer, and advance it once per frame with `actor.mixer.update(dt)`. `actor.update(dt)` drives the actor's internal transport and can be skipped when no internal action is active; manage root travel separately.

## Integrity, provenance, and reproduction

`loadMotion(catalogUrl, entry, {signal})` loads a single file beside the catalog and verifies filename, byte length, and SHA-256 against the trusted catalog. [SubtleCrypto.digest](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/digest) requires HTTPS or localhost. `decodeMotion` operates synchronously on local bytes and validates structure, key, rig, time grid, and numeric values, leaving SHA verification to the caller.

The MOT1 file format defines a fixed joint directory for 52 `adult` or 19 `person` joints, writing only hip translation and local rotations. The hip track stores Float32 values; rotation tracks store signed 16-bit components. A keyframe may be omitted if spherical interpolation reconstructs intermediate values within the chosen angular tolerance. Peak measured deviation against the already retargeted poses is 0.401 degrees. A different rig requires a fresh retarget; [PoseRetargeter](./retarget.md) can transfer motion from a loaded character to a second character.

The data originates from Quaternius's [Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html). [KinemIQ](https://github.com/Kinemiq/free-game-animations) credits that source and publishes the revised GLBs as [Release v1.0](https://github.com/Kinemiq/free-game-animations/releases/tag/v1.0) under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). This package uses 20 everyday clips from that release, plus two motions combining jump phases with adjusted height curves. Each catalog entry records its source members, byte counts, and checksums.

```sh
node tools/kinetic.mjs KinemIQ_Free_Animations_CC0_GLB.zip
node --test --test-concurrency=1 spec/motion-library.test.mjs
node tools/kinetic-review.mjs
```

The offline tool accepts the locally supplied original archive matching the SHA-256 in `CREDITS.md`, processing selected GLBs and the reference skeleton's [inverse bind matrices](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#skins) in memory. Fast stance phases are evaluated at up to 240 Hz before compression. The runtime loads the baked tracks, and the visual check renders the actual deformed mesh with simplified colors on the CPU.

`build/test-kinetic/checks.json` stores hashes, samples, angles, transition checks, and motion data. At 120 Hz across both rigs, 8,188 poses, 8,617,870 shoe-mesh vertex positions, and 10,626 active foot samples were verified. Peak measured horizontal slip on a chosen sole vertex was 0.674 mm, and minimum measured sole clearance above the reference plane was 0.661 mm. These figures apply to the marked time windows and reference planes at the tested sampling rate; full self-collision, arbitrary furniture fit, and runtime performance on target hardware require separate tests.
