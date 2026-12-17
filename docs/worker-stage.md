# Render in a dedicated worker

Use this optional path when a profile shows main-thread work delaying frames. A worker can render while the page prepares terrain or processes UI. It shares the GPU and memory bandwidth with the page. A static viewer can often use [BrowserLink](./browser-link.md) alone and start faster.

Build the page and the worker as separate ES modules. Pass the built [worker URL](https://developer.mozilla.org/en-US/docs/Web/API/Worker/Worker) from the same origin. Ensure its imports resolve within the worker bundle. The page's [import map](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script/type/importmap) only applies to document modules. The bridge needs neither shared memory nor cross-origin isolation.

## Page

This example uses a CSS-sized `main` element, an existing fallback canvas inside it, a range input outside it and a button with the ID `close`. Give the container a definite width and height. The bridge [transfers a fresh canvas](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/transferControlToOffscreen) and appends it after successful setup. The fallback stays available if worker startup fails.

```js
import { IcosahedronGeometry, Mesh, MeshNormalMaterial } from 'three'
import { Stage } from 'saltkit-webgl/runtime'
import { BrowserLink } from 'saltkit-webgl/browser-link'
import { openWorkerStage } from 'saltkit-webgl/worker-stage'

const host = document.querySelector('main')
const canvas = document.querySelector('canvas')
const angle = document.querySelector('input[type="range"]')
if (!host || !canvas || !(angle instanceof HTMLInputElement)) throw Error('Missing controls')
const close = new AbortController()
const read = () => angle.valueAsNumber * 0.01
let local = false
const startLocal = () => {
  if (local || close.signal.aborted) return
  local = true
  canvas.style.display = 'block'
  const stage = new Stage({ canvas, continuous: false, offscreen: true })
  stage.camera.position.z = 4
  const mesh = new Mesh(stage.own(new IcosahedronGeometry()), stage.own(new MeshNormalMaterial()))
  stage.scene.add(mesh)
  stage.own(new BrowserLink(stage, { controls: [angle], hover: false }))
  stage.start(() => { mesh.rotation.y = read() })
  close.signal.addEventListener('abort', () => stage.dispose(), { once: true })
}

const worker = await openWorkerStage(host, new URL('./viewer.worker.js', import.meta.url), {
  initial: read(), sample: read, controls: [angle], hover: false,
  offscreen: true, signal: close.signal,
  onError(error) {
    console.warn(error.message)
    startLocal()
  }
})
if (worker) canvas.style.display = 'none'
else startLocal()
document.querySelector('#close')?.addEventListener('click', () => close.abort(), { once: true })
```

## Worker module

`viewer.worker.js` installs one listener in a dedicated worker. Return a Stage using the supplied canvas and CSS dimensions. The bridge starts it once. Use `stage.step` for simulation, `update` for synchronous input changes and `emit(value, transfers)` to return events to the page's `onMessage`.

```js
import { IcosahedronGeometry, Mesh, MeshNormalMaterial } from 'three'
import { Stage } from 'saltkit-webgl/runtime'
import { installWorkerStage } from 'saltkit-webgl/worker-stage'

installWorkerStage(({ canvas, width, height, initial }) => {
  const stage = new Stage({ canvas, width, height, continuous: false })
  stage.camera.position.z = 4
  const mesh = new Mesh(stage.own(new IcosahedronGeometry()), stage.own(new MeshNormalMaterial()))
  stage.scene.add(mesh)
  if (typeof initial === 'number') mesh.rotation.y = initial
  return {
    stage,
    update(value) {
      if (typeof value === 'number') mesh.rotation.y = value
    }
  }
})
```

## Message and lifetime rules

- The page owns DOM input. Read the latest state in `sample(canvas)`. With Salt Input, attach it to `worker.canvas`, call `input.frame()` inside the sampler and dispose Input separately. A [message task](https://developer.mozilla.org/en-US/docs/Web/API/MessageChannel) lets the event finish dispatching before sampling. The browser can run [microtasks between native listeners](https://html.spec.whatwg.org/multipage/webappapis.html#clean-up-after-running-script).
- Provide `sample` for automatic input wakes. Call `worker.request()` after other state changes. Changes share one outstanding snapshot. A one-shot Stage task acknowledges consumption after the game step, before rendering. If further changes arrived, the page sends the latest snapshot. Aggregate deltas or transitions that must survive coalescing. A stalled worker can draw one older state on resume before receiving the latest.
- For ordered commands, use `worker.send(value, transfers)`. It sends immediately even when drawing is held. Use it for resume commands if game code paused Stage. Keep commands bounded. The bridge does no buffering for this path. Snapshot and initial payloads use structured cloning. To hand off a large array, call `worker.send(bytes, [bytes.buffer])` with a transferable buffer. [Ownership moves](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects) and the sending array loses access. Use `emit` to return the buffer.
- Only the worker schedules [animation frames](https://developer.mozilla.org/en-US/docs/Web/API/DedicatedWorkerGlobalScope/requestAnimationFrame). Resizes, visibility, page transitions, focus and optional `offscreen` intersection feed Stage. Each `worker.hold()` returns an independent release function. The `suspended` flag reflects holds on the page. The worker's own pause, context recovery and simulation remain local to Stage.
- Missing support, a setup exception, worker load errors and startup timeout (`timeoutMs`, default 10000) call `onError` when supplied and resolve to `null`. Later errors close the bridge and call `onError`. Aborting before startup rejects with the signal's reason. Aborting after startup closes the bridge. `await worker.dispose()` detaches listeners, observers and the canvas, then lets Stage clean up before [termination](https://developer.mozilla.org/en-US/docs/Web/API/Worker/terminate). Shutdown waits up to one second for the worker.

## Reproduce

Run `node --test spec/worker-stage.test.mjs`, `node tools/check-worker-stage.mjs` and `node tools/check-browser-link.mjs`. Inspect `checks/worker-stage.json` for interaction, ownership transfer, loss recovery and disposal. See `checks/browser-link.json` under `desktop.offscreen` for alternating main and worker runs. Timings stop at CPU submission, before composition or scanout.

In headless Chrome 158 on the local integrated AMD GPU, each run sent 24 sparse changes and 36 active updates at 1920 × 1080. During the active phase the page recalculated normals for a 320 × 320 terrain grid every third update. The median time for that work ranged from 20.8 to 31.1 ms across runs. Both paths retained uncapped pacing and identical final pixels.

| Metric in milliseconds | Page runs | Worker runs |
| --- | --- | --- |
| Startup to first reply | 18.3, 21.8 | 68.0, 74.8 |
| Median sparse command to submission | 0.5, 0.5 | 0.5, 0.4 |
| Active command to submission, p95 | 24.5, 34.9 | 16.7, 16.5 |
| Interval between active submissions, p95 | 35.8, 43.6 | 16.9, 16.9 |
| Active command to page reply, p95 | 24.5, 35.0 | 27.0, 33.6 |

These runs used immediate `send` commands and [aligned time origins](https://developer.mozilla.org/en-US/docs/Web/API/Performance/timeOrigin). The busy page still had to finish its own work before receiving a reply. All four runs averaged close to 60 fps. The advantage was more regular submission under contention.

A separate test sends 1,000 range changes in 20 batches while the worker is paused, then repeats during actual WebGL context loss. Each stall admitted one snapshot and zero draws. After recovery a second snapshot delivered the last value. The same test transfers a 4 MiB buffer both ways, checks detached ownership, and verifies that failed startup and disposal during a drag preserve the original fallback canvas.

The test also closes eight successive stages immediately after handing off a buffer. Once shutdown starts, the page discards late replies. When a transfer must survive teardown, wait for the worker to return it before closing. Keep a recoverable source for resources needed after a crash or context loss.
