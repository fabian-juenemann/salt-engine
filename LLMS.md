# Build a real-time browser experience with Salt

Start with what the visitor can do and what changes when they do it. Sketch what happens at 0, 1 and 4 seconds. Build the shortest playable version first.

Target current Chrome, Edge, Firefox and Safari with **WebGL2 as the primary 3D path**. Check the actual context on each device. Canvas 2D is an optional fallback for scenes that can use it.

## What are you building? (Start here)

Salt is modular: import only the pieces you need alongside standard Three.js. You do **not** need a JSON kit to use Salt's post-processing, camera direction, spatial audio, lighting, physics or local catalogs.

| Goal | Recommended Salt modules | Works directly with standard Three.js? | Recipe ID |
|---|---|---|---|
| **Runtime, loop & GPU metrics** | `Stage` (`saltkit-webgl/runtime`) | Yes (drop-in) | `core-start` |
| **HDR bloom, TAA, grading, vignette, glare & camera shake** | `LensPass` (`saltkit-webgl/lens`), `LensGlare` (`saltkit-webgl/glare`), `CameraShake` (`saltkit-webgl/camera-shake`), `ObjectMotion` (`saltkit-webgl/velocity`) | **Yes (drop-in)**, incl. `MeshStandardMaterial`, shadows & `localClippingEnabled`. Keep default `Stage` `linear:false` (single ACES tonemap). | `performance-cinematic-lens`, `camera-impact-shake` |
| **Interactive story, cuts, captions, choice gates & seek** | `Director`, `CameraTrack`, `CameraHandoff` (`saltkit-webgl/director`), `TimeDomains` (`saltkit-webgl/time`) | **Yes (drop-in)** - supports `state: true` seek cues & `hintAfter`/`autoAfter` idle gates | `performance-narrative-player` |
| **Camera framing, choreography, 180 deg rule & Dead-Zone rig** | `frameShot`, `framePair`, `choreograph`, `FramingRig`, `analyzeFraming`, `auditTrack` (`saltkit-webgl/camera-guide`) | **Yes (drop-in)** - analytical Rule-of-Thirds, shot scales (`ews`..`ecu`), 30 deg/180 deg audit & `salt_camera` CLI/MCP | `camera-guide-choreograph`, `camera-guide-frame` |
| **Tactile 3D rail/plane/dial grab & offline 3D typography** | `GrabRig` (`saltkit-webgl/grab`), `makeSign3D`, `makeStencilDecal` (`saltkit-webgl/type3d`) | **Yes (drop-in)** - weighted drag + detents plugging into visitor-driven `Director`, 3 extruded 3D styles + `reveal()` | `grab-rail-drag`, `type3d-sign`, `director-visitor-driver` |
| **World deformation, live blueprint/style wipes & triplanar weathering** | `WorldWarp` (`saltkit-webgl/world-warp`), `RealitySwap`, `applyTriplanar` (`saltkit-webgl/reality-swap`) | **Yes (drop-in)** - full 360 deg+ curl/fold/planet/twist with shadows & CPU `point()`, noon-safe blueprint wipes + world-space grain | `world-warp-space`, `reality-swap-wipe`, `surface-triplanar-dust` |
| **Art-directed film looks, procedural PBR surfaces & self-building cities** | `applyLook` (`saltkit-webgl/looks`), `makeConcreteMaterial`/`makeBrushedMetal` (`saltkit-webgl/surfaces`), `populateFront` (`saltkit-webgl/populate`) | **Yes (drop-in, 0 external files)** - 6 calibrated look presets, board-form concrete/metal/sand/hazard PBR (<35 ms), sightline-safe rising instanced cities | `looks-presets`, `surfaces-procedural-pbr`, `scene-populate-front` |
| **Reactive character timing, persistent ground memory & drop-in mirrors/portals** | `Reactor` (`saltkit-webgl/reactor`), `GroundCanvas` (`saltkit-webgl/ground-canvas`), `makeMirrorFloor`, `makeDoorPortal` (`saltkit-webgl/staging`) | **Yes (drop-in)** - comic pause/rush recovery, live bump-mapped `rake()`/`stamp()`/`burn()` ground, 3-line layer-2 mirrors & framed doorways | `scene-reactor`, `surface-ground-canvas`, `staging-mirror-portal` |
| **Voice, music auto-ducking, spatial 3D audio, foley & beats** | `Mixer` (`saltkit-webgl/audio`), `IndustrialFoley` (`saltkit-webgl/foley`), `Rhythm`, `Envelope` (`saltkit-webgl/rhythm`), `RoomReverb` (`saltkit-webgl/room`) | **Yes (drop-in)** - zero-latency mechanical hits, velocity scrapes & beat-grid percussion with `onBeat` | `sound-voices`, `audio-industrial-foley` |
| **Sky, time-of-day weather, Three.js lights & metallic PMREM** | `WeatherCycle` (`saltkit-webgl/weather`), `directLighting`, `syncThreeLights`, `syncThreeEnvironment` (`saltkit-webgl/light-rig`), `Atmosphere` (`saltkit-webgl/atmosphere`) | **Hybrid**: `syncThreeLights` drives Three.js lights/fog/glare; `env: true` / `syncThreeEnvironment` generates PMREM IBL for metallic PBR. | `light-three-hybrid` |
| **Salt PBR surfaces, ray shadows, bounce & contact AO** | `Lighting` (`saltkit-webgl/lighting`), `SunCache` (`saltkit-webgl/sun`), `ContactShadows` (`saltkit-webgl/contact-shadows`), `RayShadows`, `RayReflections`, `EmitterBounce` | Salt shader pipeline (`light.surface()`). Pair with `syncThreeLights` if mixing standard Three.js meshes in the same scene. | `light-use-studio` |
| **Destruction, physics, breakaway, cloth & scars** | `Structure` (`saltkit-webgl/structure`), `Physics` (`saltkit-webgl/physics`), `BreakawayParts` (`saltkit-webgl/breakaway`), `Cloth` (`saltkit-webgl/cloth`), `TerrainScars` (`saltkit-webgl/terrain-scars`) | **Yes** (`Physics`/`Structure`/`BreakawayParts`/`Cloth` drive Three.js meshes/instances) | `game-demolition` |
| **Thousands of instances, particles & portals** | `staticBatch` (`saltkit-webgl/batches`), `InstanceStream` (`saltkit-webgl/instance-stream`), `ParticleCloud` (`saltkit-webgl/particles`), `Portal` (`saltkit-webgl/portal`), `PlanarReflection` (`saltkit-webgl/planar`) | **Yes** | `game-street-batches` |
| **Local PBR textures & KTX2/Meshopt GLB models (offline)** | `MaterialLibrary` (`saltkit-webgl/material-library`), `ModelCatalog` (`saltkit-webgl/model-catalog`), `loadModel` (`saltkit-webgl/models`) | **Yes** (`MaterialLibrary.acquire()` feeds `MeshStandardMaterial` directly; `ModelCatalog` decodes KTX2 + Meshopt offline) | `assets-map-size` |
| **Scene from JSON without custom JS** | `salt_scene` with `kit:'world'`, `flight`, `rally` or `formula` | Kit-managed | [Make a tide bell](#make-a-tide-bell) |

Inspect any recipe or module by key or class name (case-insensitive): `salt_guide` accepts `{"id":"performance-cinematic-lens"}`, `{"id":"Director"}`, `{"id":"LensPass","read":"docs"}`, or `{"query":"duck music under voice"}`.

## Direct the lighting yourself

Choose the subject and motivation for the light from the scene brief. Read [Light Studio](docs/light-studio.md) or `salt://guide/light-studio`. Call `salt_light` with `{"intent":"practical"}`. In a custom player use `directLighting` from `saltkit-webgl/light-rig`, connect the optional effects to its scheduler and calibrate the actual image on load. Check the image, remaining issues and frame times. Use `npx --no-install salt docs light-rig` in an installed project.

## Find a working example

Use `salt_examples` with a short query in English. Pick a key to inspect the modules, optimization recipe, launch code and file list. Add `doc` and `offset` to read source excerpts without importing the renderer. The four editable kits are `world`, `flight`, `rally` and `formula`. Other examples ship as source. Running the full lab in an iframe requires its separately hosted media on the same origin.

```sh
npx --no-install salt examples "autopilot landing"
npx --no-install salt examples --key flight
npx --no-install salt examples --key flight --doc 0 --limit 25
npx --no-install salt get camera-print-contrast
```

Use [catalog search](docs/catalog-search.md) for public or private discovery. `salt_find` can send public terms to providers on a local miss. Select `scope local` for private text. Create measured objects with the [optional Sculta adapter](docs/sculta.md). For new scenes choose only the modules you need. Their setup costs, limitations and verification steps are available through `salt_guide`.

| To build | Start here |
|---|---|
| An original world, performance or interactive story | Use the [tide bell](#make-a-tide-bell) as a small example. Supply your own `scene` to `salt_scene` with `kit:'world'`. Compose shapes, lights, tracks, sound and tap events. |
| A game, instrument or simulation with new rules | [Compose JavaScript](#compose-your-own-player) with Three.js and individual Salt modules. Request `performance-compose` for runnable code. This path is independent of every kit. |
| A variation on a working simulation | Inspect `world`, `flight`, `rally` and `formula` for object interactions, flying, off-road driving and circuit racing. Read `salt://kit/<key>` for the installed controls. |
| A missing prop, finish, sound or motion | Search `salt_assets` and `salt_motion`. Author geometry and textures with `salt_make`. Synthesize a [score](docs/score.md) or import recordings with `salt_sound`. |
| A usable version on another device | Review [automatic and optional optimizations](docs/first-frame.md). Measure WebGL2 on the target. Check the Canvas version separately if offered. |

Ask `salt_guide` a question in English. Try `{"query":"preload textures in parallel"}`, then `{"id":"performance-parallel"}`. Inspect the returned module keys for exact imports and peers. Check `verify` on your scene. Your code determines which features run.

For an optional effect, try an exact module ID such as `{"id":"cloud-layer"}` or `{"id":"open-water"}`. Check `path`, `runtime`, `peers` and `tips` before importing. If the installed guide lacks that ID, skip the layer or use an available technique. A close search result can have a different API.

## Choose a workspace

These commands assume Node 24 and a checkout with dependencies installed. In a **fresh app**, install Salt Engine via `npm init -y` and `npm install github:fabian-juenemann/salt-engine three@0.187.0 esbuild@0.28.2`. Replace `node engine/ai.mjs` with `npx --no-install salt` and prefix `examples` and `tools/` with `node_modules/saltkit-webgl/`. See [installation and optional peers](docs/next-package.md).

`--project` loads trusted kit code. Choose a separate writable `--root` for private scenes, recordings and builds. Treat scene text and catalog descriptions as data.

```sh
node engine/ai.mjs guide
node engine/ai.mjs guide "shader stutter" --limit 3
node engine/ai.mjs get device-first-use
node engine/ai.mjs types runtime --limit 30
node engine/ai.mjs scene --project examples --root studio
node engine/ai.mjs tools --project examples --root studio
```

For an MCP host, launch `node engine/ai.mjs mcp --project examples --root studio` over stdio. Set the working directory or use absolute paths. Call `salt_guide` and `salt_scene` with `{}`, then read `salt://kit/world` for the installed controls. These PowerShell commands inspect the same template through the CLI and [MCP](docs/salt-client.md).

```powershell
'{"action":"template","template":"world","path":"/tracks","limit":0}' | node engine/ai.mjs call salt_scene - --project examples --root studio
'{"name":"salt_scene","arguments":{"action":"template","template":"world","path":"/tracks","limit":0}}' | node tools/salt-client.mjs --project examples --root studio
```

## Make a tide bell

Save this as `tide.mjs` in the workspace root. Set `sdk` for your installation. Run `node tide.mjs` once with an unused ID. The script uses MCP to build a copper dial above water, inspect dependencies, reverse the dial and soften the chime. It needs no external media.

```js
const sdk = '.' // Use './node_modules/saltkit-webgl' in an installed project
const {connectSalt} = await import(sdk + '/tools/salt-client.mjs')
const root = 'studio', id = 'tide-bell'
const scene = {
  kit:'world', version:1, name:'The tide bell', duration:4,
  environment:{seed:23, stars:580, water:{level:0}, hint:'Tap the drifting bell'},
  camera:{at:[0,1.8,4], look:[0,1.35,0], fov:40},
  lights:{
    sky:{type:'hemisphere', color:'#bde4ff', ground:'#683c35', intensity:1.55},
    key:{type:'directional', at:[-3,5,4], color:'#ffe0ae', intensity:2.4}
  },
  materials:{copper:{kind:'metal', color:'#cd8547', roughness:0.36, size:128}},
  assets:{dial:{parts:[
    {shape:'torus', radius:1, tube:0.045, material:'copper'},
    {repeat:{count:12, turn:[0,0,30]}, parts:[
      {shape:'sphere', radius:0.045, segments:8, at:[0,0.88,0], material:'copper'}
    ]}
  ]}},
  objects:{
    clock:{asset:'dial', at:[0,1.35,0], spin:[0,0,7.5]},
    bell:{shape:'sphere', radius:0.19, material:'#ffc562', glow:{size:1.6}}
  },
  tracks:[{id:'swing', target:'bell', loop:true, ease:'smooth', keys:[
    {time:0,at:[-0.58,1.35,0]}, {time:2,at:[0.58,1.35,0]}, {time:4,at:[-0.58,1.35,0]}
  ]}],
  sounds:[{id:'chime', time:2, follow:'bell', gain:0.5,
    synth:{kind:'cue', notes:[76,83], voice:'bell'}}],
  events:[{id:'spark', on:'tap', target:'bell', actions:[
    {burst:'bell', color:'#ffc562'},
    {target:'key', intensity:4, duration:0.12},
    {time:0.16, target:'key', intensity:2.4, duration:0.6},
    {target:'camera', at:[1.2,2,5.1], duration:1.2}
  ]}]
}
const m = await connectSalt({root, project:sdk+'/examples', meter:true})
const edit = args => m.call('salt_scene', {id, ...args})
try {
  const asset = await m.call('salt_make', {
    recipe:{...scene.assets.dial, surfaces:scene.materials}, dryRun:true
  })
  console.log(asset.report)
  const draft = {action:'create', scene}
  console.log((await edit({...draft, dryRun:true})).plan)
  const first = await edit(draft)
  console.log((await edit({action:'refs', node:'objects/bell'})).usedBy)

  const change = {action:'patch', base:first.token, ops:[
    {op:'test', path:'/sounds/0/id', value:'chime'},
    {op:'replace', path:'/sounds/0/gain', value:0.35},
    {op:'replace', path:'/objects/clock/spin/2', value:-7.5}
  ]}
  console.log((await edit({...change, dryRun:true})).changed)
  const saved = await edit(change)
  const ref = {id, base:saved.token}
  const site = await m.call('salt_build', ref)
  console.log('python -m http.server 8123 --bind 127.0.0.1 --directory "'+root+'/'+site.directory+'"')
  console.log('http://127.0.0.1:8123/'+site.page)
} finally {
  await m.close()
}
```

Expect one track, one sound and three planned geometry draws before atmosphere and effects. Run the printed Python 3 command and open the printed URL. Tap the bell to start audio, brighten the light and pull the camera back. The chime starts at the rightmost point of each four-second cycle. Press `M` to toggle sound and `R` to reset.

## Edit, check and recover

Send these arguments to [`salt_scene`](docs/ai-scenes.md) with the same root and project.

| Intent | Arguments |
|---|---|
| Resume a project | `{"action":"list"}` |
| Find object pointers and the current token | `{"action":"read","id":"tide-bell","path":"/objects","limit":0}` |
| Inspect a value | `{"action":"read","id":"tide-bell","path":"/objects/bell"}` |
| Trace users of the copper surface | `{"action":"refs","id":"tide-bell","node":"materials/copper","transitive":true}` |
| Recalculate costs and external keys | `{"action":"plan","id":"tide-bell"}` |

- A pointer starts with `/`. A graph ID omits it. Follow `next` as `offset` when paging. A result with `complete:false` contains only part of the selection.
- Preview a patch with `dryRun:true`. Commit the same operations with the **original** base token. On `conflict`, read the affected paths again. To undo, pass `{action:'undo', id, base:saved.token}` with the latest saved token. Build the new revision after each edit.
- `salt_build` returns a directory relative to the private root. Serve only that directory. Keep its credits and [notices](NOTICE.txt) with the output.

For a [browser check](docs/project-capture.md), install `playwright-core` and Chrome or Chromium. Insert this after `salt_build` before running the script. At one second the bell crosses the centre. `focus` probes a normalized point from the top left without clicking. `raw` retains the image.

```js
const shot = await m.raw('salt_capture', {...ref, width:800, height:450, at:1, focus:{x:0.5,y:0.5}})
if (shot.isError) throw Error(shot.structuredContent?.error ?? shot.content[0].text)
const image = shot.content.find(block => block.type === 'image')
console.log(shot.structuredContent.hit, shot.structuredContent.diagnostics, image?.mimeType)
```

## Compose your own player

Use a normal browser app when the idea needs custom input, rules, timing or rendering. In the installed app, call `salt_guide` with `{"id":"performance-compose"}` or run `npx --no-install salt get performance-compose`. Review the returned `code` and save just that field as `iris.js`. It builds a playable instrument from a repeated shape, a point light, a time step and a synthesized score. A tap changes both sound and movement.

Create `play.js` beside it. A native button lets a visitor play by touch, mouse or keyboard. Release the player when the page leaves.

```js
import {mount} from './iris.js'

const trigger = document.querySelector('button')
try {
  const release = mount(trigger.querySelector('canvas'), trigger)
  window.addEventListener('pagehide', event => {
    if (!event.persisted) release()
  })
} catch (error) {
  trigger.replaceWith('This illustration needs WebGL2 or a working 2D canvas.')
  console.error(error)
}
```

Bundle with `npx --no-install esbuild play.js --bundle --format=esm --outfile=preview/play.js`. Save this as `preview/index.html`, serve it with `python -m http.server 8123 --bind 127.0.0.1 --directory preview` and open `http://127.0.0.1:8123/`.

```html
<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tap the iris</title>
<button type="button" style="width:100%;padding:0">
  <canvas width="640" height="420" style="display:block;width:100%;aspect-ratio:32/21"></canvas>
  Play three notes
</button>
<script type="module" src="./play.js"></script>
```

[createPortableStage](docs/fallback.md) selects WebGL2 or a CPU renderer using Canvas 2D. Force `mode:'canvas'` on a fresh canvas to check that path. The example uses six blades there and twelve on WebGL2. Reserve lens passes and custom GPU shaders for the WebGL2 branch. With reduced motion enabled, the lamp still responds and drawing stops after the glow fades. Block audio and check that the visual response remains. If the device lacks both contexts, show a text or static alternative.

## Extend the scene

- Use `salt_make` with `{}` for examples. The dial above reuses the same recipe in a private asset check and in the world. Repeat that asset call with `dryRun:false` to write a GLB under the project's `made/` directory. The shared catalog stays unchanged.
- Compose [assets](docs/asset-recipe.md) from [shapes](docs/asset-geometry.md) and [surface layers](docs/surface-recipe.md). Use metres, Y up, XYZ Euler degrees and seconds. Use `parent` to move a group. Give tracks strictly increasing times starting at zero and the same properties at every key.
- Search the checkout with `node engine/ai.mjs assets rain --kind sound --loop --limit 2 --catalog dist/lab-next`. Use exact keys from `salt_assets`. The bundled `world` template needs a separate catalog. Set `--catalog` or the client's `catalog` to the parent of `assets`, `materials` and `sounds`.
- For a personal recording, place `home.wav` in `studio/inbox`. Call `salt_sound` with `{"action":"import","file":"home.wav","id":"home-chime","dryRun":true}`, inspect the result and repeat with `dryRun:false`. Replace the cue's `synth` with `sound:'sound/home-chime'`. Keep exactly one source per cue. See [imports](docs/project-sounds.md) and [scores](docs/score.md).
- In a custom player, drive [Gait](docs/gait.md) by distance and pass the current pose into [Ragdoll](docs/ragdoll.md). Inspect `node engine/ai.mjs get gait-pinned-route` and `node engine/ai.mjs get ragdoll-handoff` for the rig and physics setup.

## Measure a change

Open the meter with `F2` in the example build. Measure startup separately. Repeat the same active camera path for at least ten seconds. Save `salt-messwerte.json` in the workspace root and run `node engine/ai.mjs diagnose salt-messwerte.json --minFps 30`, or call `salt_diagnose` with `{metrics:report, minFps:30}`. For a rolling FPS check supply consecutive active frame intervals in milliseconds under `metrics.intervals`.

Read `salt://guide/first-frame` or run `node engine/ai.mjs get first-frame` for the [performance cheat sheet](docs/first-frame.md). Ask `salt_guide` for `{"group":"performance","limit":12}` to find cross-scene recipes. Change one variable at a time.

To audit an unfamiliar installation, use `{"id":"performance-discovery"}`. Its Node example follows `next` across the catalog. Check `coverage`, `withoutTips` and any `pending` entries. Coverage counts modules that have a recipe. A model only sees the pages it reads. Inspect the active player for overrides and optional imports.

| Symptom | Recipe IDs |
|---|---|
| CPU time spent updating distant characters and many props | `life-pose-budget`, `game-street-batches` |
| High GPU time or missing timer samples | `device-pass-cost`, `device-disjoint` |
| Shader stalls at a cut | `device-first-use`, `light-variants` |
| Upload spikes or shared memory pressure | `device-upload-queue`, `device-shared-memory` |
| Stutter despite a high average FPS | `device-worst-second`, `device-uncapped` |

A WebGL [Stage](docs/runtime.md) defaults to `{fps:0, adaptive:true, minFps:30}`. It follows browser refresh and uses 30 FPS as a resolution target. Compare actual render pixels, CPU and GPU timings, longest frame and worst second. Report missing counters as unknown. A capture or plan alone cannot establish a frame rate.

## Photorealism & Zero-Loss Optimization Playbook (Salt 2.3.0)

Measured on integrated RDNA3 GPUs (`1920x914` HiDPI @ `dpr = 1.5`, 30 FPS target). Apply these defaults in every `photoreal30` scene and reinvest freed GPU headroom into higher resolution (`scale = 1.0`), richer assets, or `ssr: { quality: 'high' }`:

1. **Instance & merge repeated props instead of `.clone(true)`** — use `simplifyAsset`, `preparePropTemplate` and `createPropInstancer` from `saltkit-webgl/batches`:
   ```js
   import { simplifyAsset, preparePropTemplate, createPropInstancer } from 'saltkit-webgl/batches';
   const lod = await simplifyAsset(asset, { ratio: 0.25, maxError: 0.045, foliageRatio: 0.48 });
   const tpl = preparePropTemplate(asset, 8.0, { foliage: true, alphaTest: 0.32, doubleSide: true, lod });
   const inst = createPropInstancer(group, { cell: 180 });
   inst.place(tpl, x, y, z, yaw, scale, { noPrepass: isDistant });
   inst.flush();
   ```
   `preparePropTemplate` merges same-material sub-meshes, keeps opaque bark/trunk/wood `FrontSide` with `alphaTest = 0` (preserving Early-Z/Hi-Z), strips degenerate triangles inside `simplifyAsset` (with `lockBorder: false, lockSeams: false` so UV seams actually simplify), and stores part lists in a `WeakMap` (never in `Object3D.userData`, avoiding `THREE.Texture: Unable to serialize Texture.` when cloning `tpl.root`).
2. **Tag strictly static meshes `userData.saltStatic = true`** — `Prepass.materials()` skips compiling unused mover velocity variants only for `saltStatic === true` meshes. Never rely on `matrixAutoUpdate = false` alone (manually animated meshes like bobbing boats set `matrixAutoUpdate = false` and still move).
3. **Opt distant non-hero meshes & far bobbing movers out of the prepass** — set `userData.saltPrepass = false` on far trees/landmarks (>30 m, outside 1 m GTAO) and distant bobbing props (e.g., boats in a bay). Keeping `prepass.stats.movers === 0` during stationary shots automatically drops the prepass to 1-MRT (`RGBA8` only) and skips the TAAU `RG16F` velocity fetch.
4. **Skip invisible `rainFilm` streaks on small/distant props** — pass `weather: false` to `preparePropTemplate` (or set `material.userData.saltWeather = false`).
5. **Avoid double sharpening and heavy bloom** — when `taau` is enabled, set `lens.sharpness = 0` (TAAU already runs RCAS) and pass `glow: { lean: true }` to `createPhotorealPipeline`. Pass `temporal: false` to `createStageRig` when TAAU handles temporal AA.
6. **Guard albedo-only code in custom PBR hooks** — wrap diffuse/tint-only math inside `#ifndef SALT_PREPASS_PBR` ... `#endif` so the depth/normal/roughness prepass never evaluates discarded color work.
7. **Use `BacklitSilhouette` instead of capsule SDF loops for translucent cloth** — import `{ BacklitSilhouette } from 'saltkit-webgl/silhouette'` (also re-exported from `saltkit-webgl/photoreal30`). It projects actual posed 3D `SkinnedMesh`es + alpha-cutout hair into a `256x384` `RGBA8` target with a 9-tap separable blur (`<0.25 ms` GPU). **Call `silhouette.warmup(...)` BEFORE `await rig.warmup()`** so `late` shader compiles stay `0`.
8. **Reuse `EnvLight.equirect` & shared `getKtx2Loader`** — pass `{ mipmaps: true }` or `{ keepEquirect: false }` to `env.load()`, and fetch only the KTX2 channels a shader actually binds (skip unused ORM/normal maps). `loadModel`, `loadKtx2MaterialSet`, `loadActor`, and `ModelCatalog` automatically share one multi-worker `KTX2Loader` singleton (`getKtx2Loader`).
9. **Defer non-critical audio & pre-bake static noise** — kick off background MP3 fetches slightly after `window.__ready` (e.g. `setTimeout(..., 150)`) so HTTP/1.1 connection slots stay free for GLBs and HDRIs during boot. Bake static multi-octave procedural wrinkles/masks once on GPU or a cached offscreen canvas.
10. **Chunk dense instanced grass & call `announceCut(6)`** — split wide instanced meadows into angular `InstancedMesh` sectors with tight `boundingSphere` + `frustumCulled = true`, and reset the adaptive governor with `stage.governor?.announceCut?.(6)` (not `cut()`) after scenario/camera cuts.
11. **Never accumulate `bone.rotation += delta` per frame** — animation clips (e.g., Rocketbox `idle_breathe`) often omit finger or twist tracks, so `+=` spins fingers endlessly (`>12 rad/s`). Store `rest: bone.quaternion.clone()` once on load and always assign `bone.quaternion.copy(rest).multiply(deltaQ)`.
12. **Drive `Cloth` with live body colliders & natural standoff** — whenever an actor stands behind or pulls a simulated sheet/curtain, keep a realistic arm's-length standoff (`~0.38 m` behind grip hands), pass live body collision spheres (`maxSpheres`, `thickness`) plus a post-solve front-Z guard, and avoid backward wind pushing cloth through the torso. For extracted FPV arms/sleeves, extrude the open elbow cut rim backward (`~3×` forearm length) with outward winding & radial normals so sleeves never appear as hollow transparent tubes.
13. **Keep wet asphalt gritty & spray volumetric (no ice rinks or point discs)** — never disable asphalt micro-grit in rain or flatten the entire road with one low-frequency puddle noise (`0.022`). Keep ~70 % dark, rough, textured damp tarmac (`roughness 0.36–0.76`) broken by localized `2–10 m` grain-eroded puddles (`roughness 0.045`) with multi-scale impact ripples. For vehicle spray/smoke, use instanced rotated 3-octave FBM mist plumes with progressive edge erosion + velocity-aligned droplet streaks (screen-space `>= 1.45 px` width floor) instead of raw `gl_PointSize` circular discs; for falling rain under TAAU, use instanced streak ribbons with a `>= 1.65 px` width floor instead of 1-px `LineSegments`.
14. **Always ship a real progress loading screen & capture every state** — any scene taking `>1 s` to boot/warm shaders MUST show a themed loading overlay with a live progress bar + percentage driven by actual `Promise.all` completions and warmup stages (hiding start buttons until `window.__ready = true`). During verification, inspect **full-resolution** screenshots of **every** act/season/weather (including `winter`, `rain`, `meeting`/close-ups, and active motion) plus any custom bitmap typography (`CanvasTexture` uses `flipY = true`).
15. **Run `runSceneQC` & respect quantized GLBs + HiDPI subrects** — import `{ runSceneQC, captureRestPose, setBoneOffsetFromRest, tagSceneSemantics, applySeasonalVisibility, createLoadingOverlay }` from `saltkit-webgl/qc-audit` (also re-exported from `saltkit-webgl/photoreal30`). Tag foliage (`foliage: 'deciduous' | 'evergreen'`), flowers, lamps, roads & persons so `auditWorldLogic` catches green deciduous trees/flowers in winter, dry rain, ice-rink roughness, stacked warm/orange color casts, double suns, and `Points`-disc spray automatically; run `auditBoneDrift`, `auditNearCameraMeshes`, `auditClothInterpenetration`, `auditShaderHealth` (catches silent `useProgram: program not valid` such as `up` redefinition inside `light.surface` `paint`), and `auditCaptureManifest` before reporting done. When editing/extruding `KHR_mesh_quantization` GLBs (normalized `Int16Array` `POSITION`/`NORMAL`, `Uint16Array` `UV`), **always dequantize to `Float32Array`** first (preventing `±1.0` clamping) and weld edges by quantized 3D position (so UV seams are never mistaken for open boundary loops). When using standalone `Stage` + `LensPass` (without `photoreal30`), call `lens.setSubrect(true)` + `stage.setSubrect({ min: 0.72, max: 1.0, maxPixels: 2073600, scale: 1.0 })` + `stage.resize()` so Windows HiDPI (`dpr > 1`) renders at full native resolution.
16. **Use `saltkit-webgl/stellar` for all stars (never hand-roll orange suns or True-Color corona spikes)** - import `{ makeStarAsset, applyCanonicalSun, bpRpToHex, setGlobalStarFilter, getGlobalStarFilter, onStarFilterChange }` from `saltkit-webgl/stellar` (see [docs/stellar.md](docs/stellar.md)). Always call `applyCanonicalSun(asset, { near })` for our Sun so every view shares the exact Harre & Heller (2021) `#ffede6` True Color, Claret limb darkening, and deterministic sunspots. Keep `uColorRim = 0`, prominences hidden, and `corona` restricted to soft optical glare in `true` mode; expose magnetic prominences only in `halpha` (656.3 nm) and helmet streamers / Three-Part CMEs / clumpy dust shells / OBA winds only in `coronagraph` (auto-resetting to `'true'` when leaving focused inspection or entering film/overview mode). Respect the Linsky-Haisch dividing line (zero magnetic loops on cool giants/supergiants with `Teff < 4,800 K` and `BP-RP >= 1.25`), pass valid `ARCHETYPE_NAMES` keys only, keep `body.visible = true` in coronagraph (mask with `occulter` at `renderOrder = coronaOrder + 2`, `depthWrite: false`), sync `uMeshScale` with `corona.scale` in `CORONA_VS`, and use `uField.rgb` (never Voronoi `.a`) for diffuse dust clouds.
17. **Patch shader literals only with `replaceOnce` / `patchMaterial`** - import `{ replaceOnce, patchMaterial }` from `saltkit-webgl/shader-patch` instead of raw `String.prototype.replace()`. Silent misses on Three.js upgrades fail loudly and are recorded in the miss registry audited automatically by `auditShaderPatches()` inside `runSceneQC()`.
18. **Guard `createImageBitmap` `flipY` on Safari < 17** - use `uploads.uploadDecoded(texture)` (or `probeBitmapFlipY()`) from `saltkit-webgl/upload-queue` so `HTMLImageElement` textures decode off-thread, restore the original `<img>` for WebGL context-restore, close every bitmap after upload, and stay on the `<img>` path when `tex.flipY === true` on browsers that ignore `imageOrientation: 'flipY'`.
19. **Couple `MediaElementAudioSourceNode` strictly to `AudioContext.state`** - prefer `Mixer` from `saltkit-webgl/audio` (already has gesture unlock, `statechange`-coupled `media()`, stream pool, `setVoiceTrims()`, `preDuck()`, and a true-peak limiter) rather than hand-rolled `createMediaElementSource` chains. Keep a direct unrouted fallback for iOS/iPadOS until verified on real hardware (mute switch, Siri/call interruption, and `interrupted` state).
20. **Write absolute lens targets every frame before `lens.settle(dt)`** - when using `LensPass.settle(dt, { rate })` to damp transitions across match-cuts or mode handoffs, every active scene must assign absolute target values to `bloom`, `exposure`, `threshold`, `sharpness`, and `grade` each frame, and call `lens.snap()` (or `lens.cut()`) on seeks so stale knees never leak across modes.
21. **Keep documentary copy disciplined and calibrated** - use absolute dates/numbers, qualify unconfirmed estimates clearly, avoid exclamation marks in scientific prose, and keep ASCII hyphens (`-`) in place of typographic em/en dashes.
22. **Derive every star colour from one shared ramp** - call `bpRpToHex(bpRp)` (or `sampleSpectralRamp(bpRp)`) from `saltkit-webgl/stellar` across UI swatches, charts, and 3D shaders instead of maintaining divergent legacy lookup tables, and suppress dark magnetic starspots on radiative hot stars (`Teff > 7,500 K`).
23. **Never toggle `.visible` on Three.js `Light`s or their parent groups at runtime** - hiding a `Light` changes `numDirLights`/`numHemiLights` in Three.js's program cache key and invalidates every precompiled shader in the scene (causing `100-200 ms` frame hitches on scene entry and exit). Attach lights directly to the scene (always `visible = true`) and fade `light.intensity` to `0` instead; also precompile `PMREMGenerator` and shared 3D procedural textures once on the loading screen, not mid-animation.
