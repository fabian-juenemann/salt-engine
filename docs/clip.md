# Saving Your Stage as Video

`CanvasClip` records an HTML canvas from your game. Passing your Salt `Mixer` also includes its game audio. Recording stays entirely in the browser: the class never opens a camera or microphone, never prompts for screen sharing, and transmits no data. Your UI decides whether and how to save a finished clip.

## In the Tech Lab

1. In the `/cine/` WebGL example, click **Save Film** (on narrow screens, the button displays a downward arrow).
2. Choose **Time-lapse** or **Slow motion** for the branch after second six. When audio capture is supported, game audio can be toggled independently. The encoder only starts when you click **Start Recording**.
3. The film plays from the start in the active view and automatically continues through the chosen branch. **Stop** finishes a shorter clip; **Cancel**, pressing Esc, or switching tabs discards the active recording.
4. Review the result in the local preview. **Save Video** offers the file for download; closing the dialog or clicking **Discard** releases the reference to the video buffer.

The recording captures the rendered 3D scene, including both cameras when split view is active. Controls, captions, and HTML overlay gradients live outside the canvas. Selected game audio comes from the same scene. Internal resolution stays fixed during capture. On the Canvas fallback path, a separate controller adjusts resolution for CPU load; the record button stays hidden there and whenever browser support is missing.

## In Your Own Project

The example below assumes a stage that is already drawing. Omitting the mixer produces a silent video; when provided, the mixer is tapped only for the lifetime of a recording. Unlock your `AudioContext` beforehand from a user gesture. Managing audio and scene state remains the application's responsibility.

```js
import { CanvasClip, clipSupport } from 'saltkit-webgl/clip'

export function mountRecorder(canvas, mixer) {
  const support = clipSupport(canvas)
  if (!(mixer ? support.audio : support.video)) return () => {}

  const clips = new CanvasClip(canvas, { seconds: 6, maxBytes: 8 * 1024 ** 2 })
  const panel = document.createElement('section')
  panel.innerHTML = `
    <button>Record</button>
    <button disabled>Stop</button>
    <button disabled>Cancel</button>
    <video hidden controls playsinline></video>
    <a hidden>Save video</a>
    <output></output>`
  canvas.after(panel)
  const [start, stop, cancel, video, save, status] = panel.children
  let url
  function clear() {
    if (!url) return
    video.pause()
    video.removeAttribute('src')
    video.load()
    save.removeAttribute('href')
    video.hidden = save.hidden = true
    URL.revokeObjectURL(url)
    url = undefined
  }
  start.onclick = async event => {
    clear()
    start.disabled = true
    stop.disabled = cancel.disabled = false
    status.textContent = 'Recording'
    try {
      const result = await clips.start(event, mixer)
      if (!result || !panel.isConnected) return
      url = URL.createObjectURL(result.blob)
      video.src = save.href = url
      save.download = 'scene.' + result.extension
      video.hidden = save.hidden = false
    } catch (error) {
      status.textContent = error.message
      return
    } finally {
      start.disabled = false
      stop.disabled = cancel.disabled = true
      if (status.textContent === 'Recording') status.textContent = ''
    }
  }
  stop.onclick = () => clips.stop()
  cancel.onclick = () => clips.cancel()
  return () => {
    clips.dispose()
    clear()
    panel.remove()
  }
}
```

Call the returned cleanup function when leaving the scene. `CanvasClip` does not manage object URLs; if you create a preview URL, revoke it before starting a new recording and during page teardown. Record only your own stage canvas and game audio.

## Contract and Limits

| Call or property | Meaning |
| --- | --- |
| `clipSupport(canvas)` | Returns `supported` plus the `video` and `audio` MIME types reported by `MediaRecorder.isTypeSupported`. An empty string indicates an unsupported capability. No stream is created. |
| `start(event, mixer?)` | Must be called synchronously inside a trusted click, key press, `pointerup`, or `touchend` listener. Only one active recording or shutdown is allowed per canvas; concurrent starts reject with `InvalidStateError`. |
| `clip.state` | `'idle'`, `'recording'`, or `'stopping'`. The application may still cancel during a normal stop. |
| `clip.bytes` | Sum of accepted encoded chunks so far; resets to zero after completion or cancellation. |
| `stop()` | Requests remaining buffered data; the finished result resolves through the promise returned by `start`. |
| `cancel()` | Stops source tracks immediately and discards all data, resolving the `start` promise with `null`. The same happens if the document becomes hidden, the page unloads, the WebGL context is lost, or a source track ends. |
| `dispose()` | Cancels any active capture and releases the canvas reference. Stage and mixer remain owned by the game. |

Options allow up to **18 s** of wall-clock duration, **30 fps** capture rate, and **20 MiB** of encoded data - which are also the defaults. Your game loop's frame rate remains independent. `videoBitsPerSecond` is an encoder hint defaulting to 5 Mbit/s with an 8 Mbit/s ceiling (the lab selects 0.48 to 6 Mbit/s based on frame size). Optional audio requests 96 kbit/s and taps the mixer after master gain, so mute and master volume affect the recording. On cleanup, the class disconnects only the extra branch feeding the `MediaStreamAudioDestinationNode`.

`ClipResult` contains `blob`, `bytes`, `mimeType`, `extension`, `width`, `height`, `audio`, and `duration`. `duration` is the elapsed time between start and stop request; a blocked main thread can delay the timer, and the encoder, frame cadence, and idle periods affect final media duration. Capture runs in real time: the application must keep rendering the scene, and dropped frames are never synthesized retroactively.

The encoder is asked for chunks every 250 ms. If an incoming chunk would exceed the byte budget, the entire recording is discarded with `QuotaExceededError`. Canvas dimensions are verified on every non-empty chunk and on finish; a size change, an empty video, or a normal stop that fails to finalize within three seconds rejects with an error. The byte cap applies only to encoded chunks held by the module - decoder, encoder, raw video frames, browser buffers, an in-flight chunk, and the returned `Blob` each require their own memory.

Await the promise from `start` before launching another recording. Calling `MediaRecorder.stop()` transitions the browser state synchronously to `inactive`, while the final data chunk and `stop` confirmation arrive asynchronously as specified in [MediaStream Recording, section 2.3](https://www.w3.org/TR/mediastream-recording/#dom-mediarecorder-stop). Accordingly, the canvas stays locked after cancellation until confirmation arrives (or for three seconds if confirmation never arrives), after which a new user gesture may start another recording. Rejected requests are never queued.

## Verification in the Source Repository

```sh
node --test spec/clip.test.mjs
node tools/check-cine.mjs --record --cpu
node tools/check-cine.mjs --export
node tools/check-cine.mjs --burst
```

Synthetic failure tests cover cancellation, byte overflow, concurrent recordings, hidden tabs, and cleanup. The browser test records small local color swatches once muted and once with a 700 Hz test tone, plays both videos back from memory, samples pixel colors, and decodes the audio track. A second test exercises the live stage and local preview. None of the tests trigger a file download. Full-run metrics are recorded in `checks/cine.json`. Supported formats and real-world performance depend on the browser and device.

### Tested Exports

On December 13, 2026, Headless Chrome 158 on Windows produced WebM with VP8 and optional Opus. From two 320 x 180 test videos with a two-second target duration, both red and green swatches read back cleanly. The silent video measured 5,705 bytes; the audio video measured 31,198 bytes with a decoded signal amplitude of 0.252 against a 0.25 target, and the test tone was absent in the silent run.

A 640 x 360 live stage recording was stopped manually at 6.3 seconds and displayed muted in the preview dialog. Another run at 320 x 256 hit the 18-second cap, producing a 1,395,729-byte in-memory blob with 17.88 s of decoded game audio (RMS 0.0231) while the player readout stood at 17.95 s. A third recording was cancelled. The test verified no automatic download occurred and that the local object URL was revoked on close, discarding the test clips afterward. Other containers and browsers are not covered by these figures.

### Rapid Cancellations

A review with Gemini 4 Neon prompted a stress test of 60 consecutive start-and-cancel attempts. Before the lock was added, a Chrome test on a 160 x 90 canvas created 60 recorders and 60 pending stop confirmations, with at most one recorder reporting active and tracks ending immediately (though the test did not establish a native memory leak).

After the fix, the same burst created a single recorder while 59 requests rejected before stream creation. Sixty sequential starts with separate user gestures then succeeded. During the first 29 individual starts, `writePhoto` kept an HDR capture open on the same renderer with two samples and 403,200 bytes of scheduled GPU buffers. On the 30th run, WebGL context loss and recovery were forced. An extra check changed canvas width from 160 to 162 pixels after the final data chunk and confirmed the expected error.

`checks/cine-burst.json` records a completion event for all 62 created recorders, at most one pending confirmation at any time, and zero active tracks or buffered bytes at the end, while the mixer's test tone stayed intact at 0.11 peak. This check exercises the browser API at small resolution and cannot determine the exact release timing of internal hardware buffers.

Built standalone with esbuild targeting ES2022, minified ESM, and gzip level 9, the module measures 2,100 bytes.
