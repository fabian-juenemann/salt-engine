# Install and run Salt

Salt Engine (`saltkit-webgl`) is an ESM WebGL2 package for browser projects. The local archive includes the module sources, declarations, two runnable examples and [third-party notices](../NOTICE.txt). Use a single Three.js r187 installation in the host app. The examples need Node and esbuild to build. The built pages only need a browser and a static file server.

Original Salt Engine code is licensed under **Apache-2.0** (see [LICENSE](../LICENSE)). The [provenance guide](./provenance.md) covers upstream materials and their conditions.

## Building the local archive

This release is distributed as a Git checkout. Use Node 24 for the development checks. From the repository root, `npm pack --ignore-scripts` creates the local archive described below. Keep the matching commit and archive digest together. The [archive check](../PACKAGE-CHECK.md) in the source repository records the tool versions, scope and digest of the local test. A different npm version can produce a different archive.

## First run

Put `saltkit-webgl-2.3.0.tgz` in a fresh project directory. The following commands use the local Salt archive. npm may fetch the two specified third-party packages if they are missing.

```sh
npm init -y
npm install ./saltkit-webgl-2.3.0.tgz three@0.187.0
npm install --save-dev esbuild@0.28.2
node node_modules/saltkit-webgl/examples/quickstart-run.mjs
```

Open either loopback address printed by the last command. The starter serves only the two pages, their bundled JavaScript and NOTICE.txt. Stop it with Ctrl+C. From a prepared source workspace the equivalent command is `node examples/quickstart-run.mjs`.

- [Scene switch](../examples/quickstart.js) uses one renderer, one camera and a [new scene for each shape](../examples/quickstart-shapes.js). Choose **Switch shape** with a click, tap or the keyboard. **Pause** keeps scene changes available. When WebGL 2 is unavailable the example draws the same geometry with the [Canvas renderer](./fallback.md).
- [Two clocks](../examples/quickstart-clock.js) uses only the time module. **Freeze world** stops one clock over 0.2 seconds while the camera clock advances. **Pause both** and **Reset** control the pair. Both examples start paused if the system requests reduced motion.

The examples release their controls when the browser discards the page. A page kept in the back-forward cache stays usable. If an app removes the view itself, call `stage.dispose()` for the automatic starter or the module's `dispose()` for the Canvas-only and clock entries.

For static files run the following command once from a directory without a `salt-example` folder. Serve the resulting folder over HTTP. The starter refuses to replace an existing folder.

```sh
node node_modules/saltkit-webgl/examples/quickstart-run.mjs --build
```

### A smaller build for Canvas 2D

For applications that always render simple opaque geometry on the CPU, the [Canvas-only entry](../examples/quickstart-cpu.js) uses the same shapes, lights, camera framing and controls. It opens a 2D context directly and manages resizing, visibility and animation in the app. It has no WebGL path. Keep the default starter for automatic backend selection and Stage features.

```sh
node node_modules/saltkit-webgl/examples/quickstart-run.mjs --canvas
```

Add `--build` to write the two pages to a new `salt-example-canvas/` folder. Both the local server and the static build use the [same esbuild setup](../examples/quickstart-run.mjs). In the Canvas build every bare `three` import resolves to the installed peer's `three/src/Three.js` entry. With r187 this lets esbuild omit the WebGL renderer and shader chunks. Apply that choice consistently across an app to keep one instance of Three.js.

### Offline inputs

For offline installation use `npm install --offline` with pre-cached dependencies or local files. The toolkit archive deliberately excludes Three.js, native binaries, media assets, development dependencies and test data. With an existing local Three installation you can install the browser package into a new app using local inputs only.

```sh
npm install --offline --install-links --ignore-scripts ./saltkit-webgl-2.3.0.tgz ../existing-app/node_modules/three
```

Use a bundler already available in the app, or provide esbuild and its platform binary separately. The optional CLI and native baker are independent of browser startup.

## Updating a local installation

The version alone cannot identify a development build. Different local archives can all report `2.3.0`. Compare the digest supplied by the builder with the file you received. This command prints the digest without unpacking the file.

```sh
node --input-type=module -e "import {readFileSync} from 'node:fs'; import {createHash} from 'node:crypto'; console.log(createHash('sha256').update(readFileSync('saltkit-webgl-2.3.0.tgz')).digest('hex'))"
```

Keep the archive alongside the consuming project's `package.json` and `package-lock.json`. To distinguish snapshots, append the first 12 digest characters to each archive filename before installing it. Run `npm install ./actual-filename.tgz` with that file to update the dependency and integrity hash, then verify the lock with `npm ci` in a fresh copy. Replacing the bytes behind a locked filename can produce `EINTEGRITY` on a clean machine. The same explicit install command refreshes a reused filename.

The supported Three.js peer range is `>=0.187.0 <0.188.0`. Check the consuming project's version before adopting Salt. Use one compatible peer for both libraries. The toolkit expects classes such as `Texture` and `Vector3` to come from that shared installation.

## Use the public API

Use named imports or extensionless package subpaths. `saltkit-webgl/three` re-exports the host Three.js peer. A normal project can import from `three` directly. Use an ESM bundler with tree shaking. Loading an unbundled root index evaluates its imports even when you only select one symbol. Narrow imports such as `saltkit-webgl/time` and `saltkit-webgl/game` also reduce the number of files a bundler has to inspect. Use `saltkit-webgl/time` exactly, without a `.js` suffix.

```js
import { Game, createPortableStage } from 'saltkit-webgl'
import { Scene, Mesh, BoxGeometry, MeshBasicMaterial } from 'three'

const canvas = document.querySelector('canvas')
if (!canvas) throw new Error('Add a canvas to the page')
const { stage } = createPortableStage({ canvas })
stage.camera.position.z = 4
const game = stage.own(new Game({
  box({ own }) {
    const root = new Scene()
    const cube = new Mesh(own(new BoxGeometry()), own(new MeshBasicMaterial({ color: 0x32776b })))
    root.add(cube)
    return { root, update(dt) { cube.rotation.y += dt } }
  }
}, {
  onChange(scene) { if (scene?.root instanceof Scene) stage.scene = scene.root }
}))
await game.go('box')
stage.start(dt => game.update(dt))
// On component unmount, call stage.dispose()
```

Give the canvas a CSS size, for example `canvas { display: block; width: 100%; height: 60vh }`. Pass seconds to `game.update`. By default the running stage draws on every available browser animation frame. Keep `fps` unset or use `fps: 0` for this behavior. A positive `fps` requests an explicit cap. With adaptive WebGL resolution enabled, `minFps` sets the performance target for resizing, 30 FPS by default. Check the actual scene on the target hardware.

Register renderer-independent scene resources once with the factory's `own`. Switching scenes closes the old scope and releases its resources. Keep shared assets outside that scope. `stage.own(game)` ensures the game and its active scene close during `stage.dispose()`. See [scene ownership and cancellation](./game.md) for asynchronous changes.

## Types and optional modules

For strict TypeScript install `@types/three@0.187.0` and TypeScript as development dependencies. Use the DOM library, a modern target such as ES2022 and module resolution `Bundler` with `ESNext`, or `NodeNext` with an ESM project. Import from the same package path as the JavaScript value. Every package subpath maps to its own declaration file.

Some names in the upstream declaration package have no matching export in the Three.js r187 ESM build. Salt exposes these through `saltkit-webgl/three` as types only. For example, annotate a shadow with `import type { DirectionalLightShadow } from 'saltkit-webgl/three'` and obtain its runtime instance from a directional light.

```ts
import { TimeDomains } from 'saltkit-webgl/time'
import type { SceneFactory } from 'saltkit-webgl/game'

const clock = new TimeDomains()
const world: SceneFactory = () => ({
  update(dt) { clock.advance(dt) }
})
```

| Feature | Import | Additional installation |
| --- | --- | --- |
| Models and animation | `saltkit-webgl/models`, `saltkit-webgl/animation-lod`, `saltkit-webgl/ik`, `saltkit-webgl/retarget` | None for plain glTF or GLB |
| Static mesh detail | `saltkit-webgl/mesh-lod` | None, the simplifier comes from Three |
| Rigid bodies and structures | `saltkit-webgl/physics`, `saltkit-webgl/structure` | `cannon-es@0.20.0` for physics |
| Local gravity, replay and impact sounds | `saltkit-webgl/gravity`, `saltkit-webgl/replay`, `saltkit-webgl/impacts` | `cannon-es@0.20.0` for the physics types |
| Acoustic occlusion and lightmap baking | `saltkit-webgl/acoustics`, `saltkit-webgl/lightmap-bake` | `three-mesh-bvh@0.10.1` |
| Precomputed lightmaps | `saltkit-webgl/lightmap` | None |
| Offline image preparation | `saltkit-webgl/cook` | `sharp@0.34.5` for file I/O |

For example, after installing sharp, run `node node_modules/saltkit-webgl/engine/cook.mjs texture.png new-output --exact`. Use a new destination directory. The same CLI is exposed as `saltkit-cook` when npm bin links are enabled. The pure data transform `saltkit-webgl/cooker` needs no sharp. Keep the Node CLI out of browser bundles.

## Shipping textures

The [texture cooker](./texture-pack.md) writes a directory containing `material.json` and its images or binary payload. Keep the whole directory together. A URL passed to `texturePack` is resolved at runtime. Bundling JavaScript with esbuild alone leaves these files behind.

For a color texture cooked into `new-output`, copy that freshly generated directory beside the built HTML as `wall-pack`. The following command assumes the web build goes into `web/` and refuses file collisions.

```sh
node --input-type=module -e "import {cp} from 'node:fs/promises'; await cp('new-output','web/wall-pack',{recursive:true,force:false,errorOnExist:true})"
```

```ts
import type { Lighting } from 'saltkit-webgl/lighting'
import { texturePack } from 'saltkit-webgl/texture-pack'

async function openWall(light: Lighting) {
  const pack = await texturePack(new URL('./wall-pack/material.json', document.baseURI))
  try {
    const material = pack.surface(light)
    return { material, dispose() { material.dispose(); pack.dispose() } }
  } catch (error) {
    pack.dispose()
    throw error
  }
}
```

Release the returned handle once the material has left the scene. The optional [material catalog](./material-library.md) has its own files and credits. It ships separately from the npm archive.

The installed [dist/ai-reference.json](../dist/ai-reference.json) maps public modules to their runtime exports and declaration files. Module documents also describe tests, models and laboratory assets available only in the full development workspace. Check the [notices](../NOTICE.txt) when distributing a project. Original Salt Engine code is licensed under Apache-2.0 (see [LICENSE](../LICENSE)).

## Verify a source checkout

The documentation and package checks use Node, Three.js and TypeScript. Install the matching Three.js declarations to check types. The following commands read the current files without building an archive, invoking npm or starting a browser.

```sh
node tools/package.mjs --check
node tools/update-ai-reference.mjs --check
node tools/check-package.mjs --check
```

After a deliberate change to the package, regenerate the entry points first, then the reference, then the file inventory. Run the read-only checks again. The reference covers each typed module path. The file inventory also includes documentation and other public assets.

```sh
node tools/package.mjs --index
node tools/update-ai-reference.mjs --write
node tools/package.mjs --manifest
```

The [astronomical rendering guide](astronomical-scenes.md) covers the optional relative eye helper, the volume pass and diagnostics. Browser measurements and offline installation trials are separate from these local package checks.

## Interpreting earlier browser reports

The size comparison uses the same source, target and dependencies. The unoptimized case disables tree shaking and ignores side-effect annotations. The minified-only case retains those settings. The optimized case enables both tree shaking and minification. The checker verifies that a standard minified esbuild bundle produces identical files. These measurements compare build settings on one revision. Gzip measures transfer size. Installed bytes sum file contents and exclude filesystem allocation overhead.

Figures excluding peers assume the app already supplies those libraries. Optional module bundles can share dependencies, so adding their figures together would double-count some code. The browser check compares both shapes at a fixed camera pose by hashing every pixel and repeats the minified comparison in reverse order.

`sizes.timeEntryResolution` and `sizes.utilityEntries` build individual exports through both the root and their own module paths. They count inputs parsed by esbuild and inputs contributing code to the final bundle. These utility probes must contribute no Three.js code. The package still declares Three.js as a required peer. Retained copyright notices can affect total bytes even when no executable code from a module remains.

The checker counts rendered frames over 120 browser animation intervals after warmup. On high refresh displays it extends the sample to a full second where possible. `browser.desktop.defaultWarm` uses the ordinary optimized page. The build comparisons request GPU timing via `?measure`. All runs leave the frame rate uncapped. The simulated touch test measures the Canvas renderer after resuming from reduced motion.

`audit.minFps1s` is the fewest completed frames in any full second of the sample. It is `null` for a shorter trace. `minimumMet` checks that value against 30 FPS. The report also includes the raw intervals, mean FPS, frame time percentiles and the number of frames over 40 ms. A short run on one machine cannot establish a general speedup or a minimum across devices.

`sizes.canvasOnly` compares the same CPU program with the standard and source entries of Three.js. Both bundles already use minification and tree shaking. The checker verifies that each requests only a 2D context and that both fixed poses match the automatic Canvas fallback pixel for pixel. `browser.simulatedTouchNoWebGL.canvasOnly` holds the forward and reverse runs. The `renderMs` samples and `canvasRenderMs` summaries cover CPU rendering alone. The `stageCpuMs` samples also include the game update and any tasks.

`install.starter.bundleSha256` identifies the optimized JavaScript files used in these trials. The paths under `after/` correspond to the standard starter, `canvas/` to the Canvas starter and `canvas-base/` to the comparison build with the standard Three.js entry.
