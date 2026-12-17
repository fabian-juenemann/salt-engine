# Preview a standalone Salt build

Use `captureBuild` to inspect a frame, a selected object and a kit's own measurements in one browser visit. The host supplies an absolute path to a private, verified build that stays unchanged during the visit. Keep scene data separate from executable code. A kit must come from a trusted source.

```js
import {captureBuild} from './engine/project-capture.mjs'
import {resolve} from 'node:path'

const {image, mimeType, report} = await captureBuild(resolve('dist/my-build'), {
  page: 'flight', at: 4.5, width: 800, height: 450, focus: [0.5, 0.6]
})
const block = {type: 'image', mimeType, data: Buffer.from(image).toString('base64')}
console.log(report.scene, report.hit, report.diagnostics)
```

The entry here is `dist/my-build/flight/index.html`. Load catalogs and assets from the same build, for example `../assets/catalog.json`. The image is returned in memory. An MCP handler can put `block` in `content` and `report` in `structuredContent`. Keep the base64 data out of the report.

## Preview an interaction

In the example World scene, `solar` is the tap target and `sun` is its event ID. Use the same scene revision for two captures. Seek to 1.5 seconds for the reference image. For the second image, activate the event at 1 second and simulate a further 0.5 seconds. Compare the images and object coordinates at the same final time.

```js
const dir = resolve('dist/my-build')
const options = {page: 'world', width: 480, height: 270}
const reference = await captureBuild(dir, {...options, at: 1.5})
const changed = await captureBuild(dir, {
  ...options, at: 1, trigger: 'solar', after: 0.5, focus: [0.5, 0.5]
})
console.log(reference.report.scene?.visible, changed.report.scene?.visible)
console.log(changed.report.interaction, changed.report.scene?.audio?.triggered)
```

With a [Salt client](salt-client.md) connected to a private project, read the current revision of your saved World scene. Replace `beacon` with its ID. The host resolves the page. Use `raw` to keep both image and report.

```js
const {id, token: base} = await salt.call('salt_scene', {action: 'read', id: 'beacon', limit: 0})
const result = await salt.raw('salt_capture', {
  id, base, at: 1, trigger: 'solar', after: 0.5, focus: {x: 0.5, y: 0.5}
})
if (result.isError) throw Error(JSON.stringify(result.structuredContent))
const preview = result.content.find(block => block.type === 'image')
console.log(preview.mimeType, result.structuredContent.scene?.activated)
```

Each capture opens a fresh page. The saved scene remains unchanged. The MCP host checks the action syntax before building. A custom host can call `checkCaptureAction(trigger, after)` for the same check. A kit validates the action ID when the page runs.

- `trigger` accepts 1 to 128 ASCII letters, digits, underscores or hyphens. World accepts a tap target ID or tap event ID. The kit handles the action directly. No pointer event or operating system input is sent.
- `after` requires `trigger`. It defaults to zero and accepts up to 10 seconds of simulated time. The kit advances its own clock in `trigger(id, after)`. Avoid real-time waits. The host calls `frame()` once afterward. A simultaneous `focus` inspects the resulting frame.
- `report.at` records the requested starting time. `report.interaction` contains the callback's compact JSON result (up to 2 KiB) or `null` for an empty return. In World, `interaction.time` records activation and `scene.time` records the resulting frame. Check `scene.activated`, `scene.message` and `scene.audio.triggered` for effects. World preview records scheduled sound actions that have fired, without playing audio.
- The trigger hook is required only when requesting an action. Throw, return `false` or return `{ok:false}` to reject it. A missing or rejected hook raises `CaptureError` with `code: 'trigger'` and `path: '/trigger'`. A kit can also return `{isError:true}` to reject an action.

## Implement a kit

Install `window.saltKit` before the load event, including while assets are loading. The preview sets `window.__saltCapture = true` before page scripts run. Suppress automatic playback in this mode. Keep interactive playback unchanged in normal visits.

```js
window.saltKit = {
  ready: loadAssets(),
  seek(seconds) {
    simulation.reset(seed)
    simulation.advanceTo(seconds)
  },
  trigger(id, after) {
    const time = simulation.time
    if (!simulation.activate(id)) return {ok: false}
    simulation.advanceTo(time + after)
    return {ok: true, target: id, time, after}
  },
  frame() {
    renderer.render(scene, camera)
  },
  report() {
    return {time: simulation.time, camera: camera.name, visible: visibleCount()}
  },
  hit(x, y) {
    const target = pickAt(2 * x - 1, 1 - 2 * y)
    return target ? {id: target.name} : null
  }
}
if (!window.__saltCapture) startPlayback()
```

These are application callbacks. All are optional and may be asynchronous. `ready` accepts a promise or a method. The client waits for readiness, seeks to the requested seconds (default 0), invokes any requested action, waits for fonts, calls `frame()` once, then reads `report()` and optionally `hit(x, y)`. Hold the resulting pose until the screenshot. Seed random choices, reset temporal effects and use deterministic simulation steps for reproducible comparisons.

`focus` accepts `[x,y]` or `{x,y}`, each coordinate in [0,1] measured from the viewport's top left. No click is sent. Return compact JSON up to 8 KiB for the scene and 2 KiB for the hit, with depth up to eight and 1024 values each. Put the actual simulation time in the scene report when clamping a request. `report.at` records the requested time. Check `report.hooks` for completed callbacks and `report.diagnostics` for repeated, missing or failed operations. A screenshot without a seek hook only describes the currently displayed state.

## Host requirements and limits

- Node loads the optional `playwright-core` peer on demand. Use Playwright 1.48 or later for [WebSocket routing](https://playwright.dev/docs/api/class-browsercontext#browser-context-route-web-socket). Install a compatible Chromium build or Google Chrome. The host may pass a trusted absolute `executablePath`. Keep that option and the build path out of editable scenes and MCP arguments.
- Default `renderer: 'software'` uses [Chromium SwiftShader](https://chromium.googlesource.com/chromium/src/%2B/main/docs/gpu/swiftshader.md). Chromium may report a software-rendering warning. Use `'cpu'` to test HTML or Canvas without WebGL. Reserve `'hardware'` for explicit host checks. The selected mode and network byte counts are diagnostic data. Use a separate device run for frame rate and GPU cost.
- Default output is an 800 × 450 JPEG at quality 85. Choose `mode: 'png'` for lossless checks. Each dimension accepts 1 to 2048 pixels, with at most 2073600 pixels overall. Time accepts 0 to 86400 seconds. The timeout defaults to 15000 ms, up to 90000 ms. Pass `signal` to cancel.
- The short-lived server binds to IPv4 loopback, checks a per-session header and serves supported regular files inside the build. Linked files, linked directories, external destinations, service workers and WebSockets are blocked. The server allows 2048 requests and 256 MiB of file bodies per capture. The browser uses a disposable profile. No files are created in the build.
- A failed WebGL shader compilation or program link in the page throws `CaptureError` with `code: 'shader'`. The host checks [shader compile status](https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/getShaderParameter) and [program link status](https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/getProgramParameter) before deletion or capture and listens for Three.js shader errors. A warning alone remains a diagnostic. Report worker-side failures to the page because workers have separate WebGL prototypes.
- Run `node --test --test-concurrency=1 spec/project-capture.test.mjs spec/project-build.test.mjs` for both local checks and a real MCP request to a World scene. The test fixtures run without hardware rendering.
