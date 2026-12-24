# Salt Engine 2.3.0

Use the local archive for a separate browser project, a local language model or a trusted MCP client. Start with [LLMS.md](../LLMS.md) to create and edit the tide bell scene with synthesized sound and no external media. Original Salt Engine code is licensed under Apache-2.0 (see LICENSE). Keep NOTICE.txt and original media credits when redistributing. See [Install and run Salt](install.md) for the general installation and verification guide.

## Direct a shot

Use [Light Studio](light-studio.md) for intent, light cues, image calibration and a frame budget. Run `npx --no-install salt docs light-rig` or ask MCP for `salt://guide/light-studio`. The guide includes a complete WebGL2 scene.

## Discover and adapt scenes

Read [the example search guide](experience-search.md), [public asset discovery](catalog-search.md) and [measured object creation](sculta.md). Use `salt examples --key flight` to inspect a live kit and `salt get camera-print-contrast` to apply the final camera treatment. Art sources and optional third-party tools are separate from the SDK archive.

The [weather and water guide](weather-and-water.md) covers the sea, cloud volume, interactive snow, driving surfaces, material layers and procedural audio. Try `salt examples --key gale` or `salt get sea-rotate-surge`. The sample sources are included. The local lab hosts the separate media files.

## Install

The preview targets Node.js 22.12 or newer. The installation tests ran on Windows with Node.js 24 and npm. Put the archive in a fresh project folder and run the following commands. npm may download missing peers.

```sh
npm init -y
npm install ./saltkit-webgl-2.3.0.tgz three@0.187.0
npm install --save-dev esbuild@0.28.2 typescript @types/three@0.187.0
npx --no-install salt guide
npx --no-install salt get first-frame
npx --no-install salt guide "GPU memory"
npx --no-install salt types runtime
node node_modules/saltkit-webgl/examples/quickstart-run.mjs
```

For optional physics install `cannon-es`. Mesh acceleration uses `three-mesh-bvh`. Image cooking uses `sharp`. Browser capture needs `playwright-core` and a supported browser. Install only the peers required by your project. The installed `dist/ai-reference.json` lists runtime peers and TypeScript peers per module.

Use this module with a browser bundler and a page containing a canvas. The stage owns the resources. Call `stage.dispose()` when removing the view.

```js
import {BoxGeometry, Mesh, MeshNormalMaterial} from 'three'
import {Stage} from 'saltkit-webgl/runtime'
import {DeviceBudget} from 'saltkit-webgl/device-budget'
import {features} from 'saltkit-webgl/capabilities'

const canvas = document.querySelector('canvas')
if (!canvas) throw Error('A canvas is required')
const stage = new Stage({canvas, adaptive: true, minFps: 30, fps: 0, measure: true, offscreen: true})
const budget = stage.own(new DeviceBudget(features(canvas)))
const gl = stage.renderer.getContext()
stage.afterDraw = s => budget.frame(s, gl)
stage.onActivity = active => budget.setActive(active)
const cube = new Mesh(stage.own(new BoxGeometry()), stage.own(new MeshNormalMaterial()))
stage.scene.add(cube)
stage.camera.position.z = 3
stage.start((dt, time) => cube.rotation.set(time * 0.3, time * 0.5, 0))
```

The default WebGL example needs WebGL2. To try the CPU path, pass `--canvas` to `quickstart-run.mjs`. The frame target provides feedback. Hardware and scene cost determine the achieved rate. See `docs/device-budget.md` for memory accounting and actual capability detection. The [performance cheat sheet](first-frame.md) links symptoms to individual recipes.

## Local tools and editable examples

Launch the installed stdio server with `node node_modules/saltkit-webgl/engine/ai.mjs mcp`. In an MCP client use `node` as the executable and pass the absolute path to the installed `engine/ai.mjs` followed by `mcp`. The guide works locally without a catalog. Start with `salt_guide` and an empty object. Read `salt://guide/first-frame` in the same session for performance tips and measurement commands.

To enable scene edits, create a private directory separate from the package. Host-selected renderer code is executable, so use trusted kits only.

```sh
mkdir my-world
npx --no-install salt scene --root my-world --project node_modules/saltkit-webgl/examples
npx --no-install salt mcp --root my-world --project node_modules/saltkit-webgl/examples --meter
```

Use the included command-line client for a one-shot request. It starts and closes its own stdio server. The following command works in PowerShell.

```powershell
'[{"name":"salt_scene"},{"name":"salt_guide","arguments":{"id":"device-first-use"}}]' | node node_modules/saltkit-webgl/tools/salt-client.mjs --project node_modules/saltkit-webgl/examples --root my-world
```

The optional Flight, Formula, Rally and World kits use JSON templates and editable sources. Inspect `manifest.json` for public `subpaths` and SHA-256 digests of the package files. A template can refer to assets from a separate catalog. Add `--catalog DIR` pointing at a local shelf whose subdirectories are `assets`, `materials` and `sounds`. Confirm the keys through `salt_assets` before planning or building the scene. The full catalog stays outside the package. The optional `--meter` flag on the server adds the lab display to supported renderer builds.

With a private root, call `salt_make` with `{}` to get reusable model and surface recipes. The [asset authoring guide](ai-make.md) explains how to check budgets, export a GLB or a set of PNG maps with `sharp`, and use the recipes in World. Generated files stay in the selected project.

The package includes 22 animations for two skeletons in `dist/motions`. The 44 MOT1 files use the `.motion` extension. For browser deployment keep `catalog.json`, the chosen clips and `CREDITS.md` together. See `docs/motion-library.md` for loading and playback. The motion credits in `dist/motions/CREDITS.md` identify Quaternius and KinemIQ and specify [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). The license covers these motion data only. Character models require separate rights.

Use local HTTP for the exported websites and keep their generated credits alongside the files.

## Rebuild in the source workspace

With development dependencies installed (`npm install --ignore-scripts`), run `npm test` to run the Node test suite under `tests/`, the TypeScript declaration examples (`npm run test:types`) and the package checks (`npm run check:package`). `npm run check:package` runs `node tools/package.mjs --check`, `node tools/update-ai-reference.mjs --check` and `node tools/check-package.mjs --check` to verify the generated entry points, `dist/ai-reference.json`, `manifest.json` and public exports.

After a deliberate package change, refresh the generated files and re-run the checks:

```sh
node tools/package.mjs --index
node tools/update-ai-reference.mjs --write
node tools/package.mjs --manifest
npm run check:package
```

To build a local tarball in the repository root, run `npm pack --ignore-scripts`. That writes `saltkit-webgl-2.3.0.tgz`. The installed `manifest.json` lists SHA-256 digests of all payload files except itself. See [Install and run Salt](install.md) for local archive verification.
