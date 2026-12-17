# Audio preparation

Prepare a reusable sound bank after a gesture, share one activation across concurrent requests and release incomplete work on cancellation.

## A mail slot that rings when a letter arrives

This browser example needs no network, microphone or hardware until a click. It keeps two low-rate cues ready between clicks. Use a button on an existing page if you already have one.

```js
import {AudioStartup, registerSounds} from 'saltkit-webgl/audio-preparation'

const setup = new AudioStartup({bytes: 256 * 1024, maxVoices: 4, maxStreams: 0})
const button = document.createElement('button')
button.textContent = 'Deliver a letter'
button.onclick = async () => {
  try {
    const mixer = await setup.start(m => registerSounds(m, {
      latch: {kind: 'contact', material: 'wood', size: .6},
      bell: {kind: 'cue', notes: [72, 76], voice: 'bell', bpm: 132, beats: .45}
    }, {defaults: {sampleRate: 16000, seed: 56}}))
    mixer.play('latch', {volume: .42})
    mixer.play('bell', {volume: .25})
  } catch (error) {
    if (error.name !== 'AbortError') console.warn(error)
  }
}
document.body.append(button)
window.addEventListener('pagehide', () => setup.reset())
```

## Activation and ownership

- `new AudioStartup(options)` accepts [Mixer](audio.md) options. No context or timer exists at construction. Call `start(prepare, {signal, unlock})` from a deliberate input. It creates a mixer, calls `mixer.unlock()` before awaiting, then calls `prepare(mixer, scope)`. An optional `unlock(mixer, scope)` replaces the unlock step and must return true or a promise of true on success.
- A preparation may return a value, a promise or a synchronous generator that returns a value. Concurrent calls and subsequent warm calls receive the same promise. Only the first call's options apply. Keep preparation independent of playback. Trigger a sound after awaiting. An already prepared mixer may be paused, so resume it explicitly from the next gesture as needed.
- `scope.signal` aborts on teardown. Register extra processors with `scope.own(resource)`. Cleanup calls `resource.dispose()` in reverse order before disposing the mixer. Supplying `context` or `output` keeps its context caller-owned. Pausing a Mixer can suspend the whole context. Coordinate pauses when sharing a context.
- `cancel()` returns true only for an interrupted activation. `reset()` can also release a ready setup. Both allow retries. `dispose()` is terminal. A failed start cleans up and rejects. Canceled starts reject with `AbortError` by default. A caller-supplied cancellation reason from `AbortSignal` or `reset(reason)` also reaches `scope.signal.reason`. The signal passed to `start` controls preparation only. A late native operation may settle after teardown.
- Read `mixer`, `value`, `ready`, `running`, `closed`, `maxSliceMs` and `asyncOutput`. The prepared value can exist before output is ready. Await the promise before playing.

### Optional output overlap

With `asyncOutput:true`, a secure browser exposing [setSinkId](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/setSinkId) can start an internally owned [silent context](https://developer.chrome.com/blog/audiocontext-setsinkid), then open the default output while preparing the bank. `asyncSampleRate` selects 8000 to 96000 Hz for that path. The default uses the device rate. `silentContext` exposes this owned context, including during activation. No device discovery or input request is made. On unsupported routes or switch failure a normal mixer is used. Preparation and unlock may run twice, so use the scope for per-attempt resources. A browser can still require another user gesture.

## PCM and CPU costs

`registerSounds(mixer, recipes, {defaults, prefix, render})` synchronously installs named [synthesis](synthesis.md) recipes. Pass `{render:pcmBuffer}` for existing `{sampleRate,channels}` data. `pcmBuffer(context, pcm)` copies one or two equal-length Float32 channels at 8000 to 192000 Hz. Budget for both copies while transferring. Existing keys are protected. The built-in paths check the whole bank against the remaining PCM bytes before rendering. Custom `render(context, recipe)` callbacks return an AudioBuffer and should avoid side effects. An error rolls back new keys. A custom renderer may allocate a temporary buffer before its size can be checked.

For longer operations, pass a generator to `start`, or `await prepareAudio(job, {budgetMs:2, offline:false, signal})`. It returns `{value, maxSliceMs, yields}`. Break the work up with `yield` or `yield*` and [audio buffers](audio-buffers.md). The budget is checked between generator steps. One slow native allocation, custom renderer or synchronous bank cannot be preempted. Offline contexts run the same code continuously. `yieldAudioTask()` prefers [scheduler.yield](https://developer.mozilla.org/en-US/docs/Web/API/Scheduler/yield) and falls back to setImmediate or a timer. An optional `yieldTask` replaces that handoff.

Run `node --test spec/audio-preparation.test.mjs spec/traffic-sound.test.mjs` for pacing, cancellation, ownership, budgets, fallback and reuse.
