# Adaptive image decoding

`ImageBank` shares a Three.js texture between matching views of a file. Each acquisition reserves room for the decoded image and its mipmaps before loading. Keep a lease while the texture is visible or needed for graphics context recovery.

```js
import { ImageBank } from 'saltkit-webgl/image-bank'

let permits = 1
const bank = new ImageBank({
  bytes: 24 * 1024 * 1024,
  workers: 2,
  parallel: () => permits,
  timeoutMs: 12000
})

async function preload(files, signal) {
  const leases = []
  try {
    for (const file of files) {
      leases.push(bank.acquire(file, { width: 1024, height: 512, signal }))
    }
    await Promise.all(leases.map(lease => lease.ready))
    return leases
  } catch (error) {
    for (const lease of leases) lease.release()
    throw error
  }
}

// Raise permits to 2 during an idle loading window.
// Return to 1 if input latency or memory pressure increases.
// After use, call release() on each lease and dispose() on the bank.
```

## Choosing a device budget

- Omitting both `workers` and `parallel` keeps the original unqueued main-thread path. To serialize loads on constrained devices, set `parallel: () => 1`. It also works without worker support.
- Set `workers` to 0, 1 or 2. A bank lazily starts up to that many dedicated workers and reuses them across images. With workers enabled, the default permit count equals the worker count. Setting a higher permit count lets additional loads use the main thread.
- The scheduler reads `parallel()` before admitting each load, rounds down and limits the result to 1 through 3. A thrown error or NaN selects 1. A permit covers fetching, decoding and any main-thread retry. Lowering the limit lets running work finish. Raising it takes effect when a new load enters or an active load completes. The queue has no polling loop.
- The memory cap applies to reserved texture bytes. Source blobs, browser scratch space and worker heaps need additional headroom. Split large preloads into small batches and release unused views. Per-bank limits are independent.

## Compressed textures

With `blocks: new BlockEncoder(stage)` the bank turns each picture into blocks. They take a quarter of the bytes of RGBA8. One and two channels need half of what they need as R8 and RG8. Nobody waits for that: a lease is ready with the decoded picture, and later the same texture object takes over the blocks. The decoded picture is closed then, and `report()` counts the smaller size. A picture that fails the measured rule stays as it is. See [block compression](block-textures.md). A view with `blocks: false` is never encoded.

## Worker lifecycle

A small embedded worker requests [createImageBitmap](https://developer.mozilla.org/en-US/docs/Web/API/WorkerGlobalScope/createImageBitmap) with the same target size, flip, filtering, alpha and colour settings as the built-in decoder. It sends the bitmap back via a [transfer list](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects). The main thread keeps the source Blob until the operation completes so it can retry without a second network request. No additional worker file is needed.

If workers are unavailable, a site's policy disallows blob workers, startup or transfer fails, a bitmap has the wrong dimensions, or the worker exceeds `timeoutMs`, this bank retires its workers. Remaining loads continue with the main-thread decoder. A custom `decodeImage` serves as that decoder even when workers are requested. The worker deadline starts when a job is dispatched. Network and main-thread work follow the lease's cancellation signal.

A download has no time limit by default. With `stallMs` the bank gives up a request after that long without any data, so a slow connection can take its time and a silent one cannot hold a permit. The clock starts with the request, not while the load waits for its permit, and again with every piece that arrives. The load then fails with a `TimeoutError`, and the next `acquire()` of the view starts a new request.

Aborting one lease leaves other consumers of the same view intact. Releasing the last lease removes waiting work, aborts fetching or terminates the worker holding that image. A late bitmap is closed. After eight seconds without queued or active work, one timer stops the workers and revokes their script URL. The next request can start them again. A [pagehide event](https://developer.mozilla.org/en-US/docs/Web/API/Window/pagehide_event) preserves a cached page and disposes a discarded page's queued bank. Call `bank.dispose()` explicitly when tearing down a scene.

## Off-thread HTML image upload (`uploadViaImageBitmap`)

`uploadViaImageBitmap(stage, texture, options)` temporarily decodes an `HTMLImageElement` texture (or six-face `CubeTexture`) with `createImageBitmap`, uploads it with `stage.renderer.initTexture(texture)` and restores the original image element so WebGL context restoration stays intact. It resolves to `true` when the bitmap upload ran, or `false` if a direct upload is needed or the request became stale.

- `allowFlipY`: set to `true` only after verifying with `probeBitmapFlipY()` that the browser honours `imageOrientation: 'flipY'`. Defaults to `false`.
- `cancelled`: optional callback checked before decoding and before transferring pixels to the GPU.
- `refetch`: decode encoded bytes fetched through the HTTP cache instead of the image element, keeping the main thread free. Falls back to the element if the read fails or the dimensions differ; servers that forbid caching send the bytes twice. Defaults to `false`.
- `signal`: `AbortSignal` to interrupt a pending decode and close temporary bitmaps as they arrive.
- `before`: optional callback awaited after decoding and before the GPU upload so large uploads can wait for a quiet frame. If `stage` has no `own()` method, pass `signal` so disposal ends the wait.

## Diagnostics

`bank.report()` retains the asset pool counters. `bank.decodeReport()` returns null for an unqueued bank. Queued banks report active permits, waiting jobs, current worker count, successful worker transfers (`completed`), main-thread starts (`fallbacks`, including intentional overflow) and worker shutdowns caused by errors (`failures`). Worker count can return to zero while loaded textures remain valid.

Run `node --test tests/image-bank.test.mjs` for deterministic queue, bitmap upload and failure tests with simulated worker events. Measure startup, long frames and memory on the target browser before changing a project's defaults.
