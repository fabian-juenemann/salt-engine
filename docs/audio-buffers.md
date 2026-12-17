# Procedural audio buffers

Bake reproducible loops, damped resonances and stereo reverberation in bounded pieces that can yield control during scene loading.

## A brass observatory dial

The button strikes two modes of a small metal dial. Repeated taps share the same dry PCM. The first activation builds it on demand.

```js
import {AudioStartup} from 'saltkit-webgl/audio-preparation'
import {addPartial} from 'saltkit-webgl/audio-buffers'

const audio = new AudioStartup({bytes: 65536, maxVoices: 4, budgetMs: 1.5})
function* prepare(mixer) {
  const hz = 16000
  const bell = mixer.context.createBuffer(1, hz, hz)
  const x = bell.getChannelData(0)
  yield* addPartial(x, 2 * Math.PI * 530 / hz, .24, 0, 7 / hz)
  yield* addPartial(x, 2 * Math.PI * 817 / hz, .10, 0, 12 / hz)
  return mixer.add('dial', bell)
}
const button = document.createElement('button')
button.textContent = 'Strike the dial'
button.onclick = async () => (await audio.start(prepare)).play('dial')
document.body.append(button)
window.addEventListener('pagehide', () => audio.reset())
```

## Signals

The generator functions below do no work until consumed. Use `yield*` inside a setup generator, or `const {value} = await prepareAudio(job, options)` from [audio preparation](audio-preparation.md). Source arrays are mutable nonempty Float32Array channels. Supply a seeded function such as `random(42)` from `saltkit-webgl/math` for repeatable noise. Keep frequencies below half the sample rate and leave mixing headroom.

- `addPartial(x, step, amplitude, phase=0, decay=0)` adds a sine with an exponential envelope by a two-sample recurrence. Step is radians per sample, phase is radians and decay is the natural exponent of attenuation per sample. For an amplitude that falls to 1/1000 at time `t`, use `Math.log(1000)/(sampleRate*t)`. Cost is linear per mode.
- `modulateLoop(x, delay, pressure)` snapshots the channel once, then interpolates a circular sample offset and gain every 64 frames. The callbacks receive phase from zero to 2π. Use smooth periodic functions. Delay is the signed offset into the source in samples. One extra channel of scratch memory is live while processing.
- `filteredNoise(x, rng, poles, combine, warmup=480)` fills the channel and then runs one to four parallel one-pole filters over the same noise field. Each coefficient is between zero and one. The final samples prime the filters before the first output sample. `combine(index, raw, low, body, mid, top)` returns the output sample, with zero for unused filters.
- `noiseBuffer(context, {rate, frames, rng})` runs immediately. It generates mono noise, defaulting to one second at the context rate. The maximum is 2,097,152 frames (8 MiB at four bytes per sample).
- `addDrop(x, at, rate, hz, level, seconds, options)` immediately adds a damped grain wrapping at the loop seam. Supply a start frame and duration up to the channel length. Adjust the attack slope per sample, pitch drift across the grain, tone and noise with `{attack:.18, drift:.91, tone:1, grain:0, rng:Math.random}`. Yield between batches of short grains.

## Stereo room responses

`roomImpulse(context, model, {seed:42, maxFrames, bytes})` takes a [roomResponse](room.md) model. It projects directional taps and three decays into two decorrelated channels from a seeded generator. `maxFrames` shortens the response with a taper. Choose a lower cap for distant rooms. The tap model approximates geometry and absorption.

`diffuseImpulse(context, {seconds:2, seed:42, level:.87, predelay:.032, taps:[], stereoDelay:.005, bytes})` uses an energy-scaled diffuse tail for each ear. Taps are `[seconds, gain]` pairs. The right tap is delayed by stereoDelay. Level controls the square root of the tail energy before taps, with a floor on the denominator for very short or silent tails.

Both generators return a stereo AudioBuffer at the context rate. Each defaults to an 8 MiB PCM budget, checked before allocation. Reserve `8 * frames` bytes plus the native processor's working memory. To preserve the designed level set [ConvolverNode.normalize](https://developer.mozilla.org/en-US/docs/Web/API/ConvolverNode/normalize) to false before setting its buffer. Connect one shared return and allow headroom on the wet bus. Prepared data and native convolution are separate costs.

### Clearing a return after a seek

`new ImpulseReturn(context, impulse, inputs, output)` connects one or more sends to a shared wet return. Pass an AudioBuffer at the context rate with one, two or four channels. The impulse is used at its authored gain. Keep the return separate from each input to avoid feedback. Adjust wet level downstream. The caller retains the buffer, inputs and output.

If a timeline jumps, call `reset()` behind a closed gate. The previous processor disconnects and a fresh processor receives the same PCM. No impulse regeneration occurs. This avoids repeated buffer assignments on the same processor, a [historical compatibility issue tracked by Tone.js](https://github.com/Tonejs/Tone.js/issues/392). Use the [BufferTrack](buffer-track.md) onReset callback for this. `active` indicates a connected processor. `dispose()` detaches the wet path while retaining any pre-existing dry routes. Use [SpaceAudio](space-audio.md) for audible room transitions.

Run `node --test spec/audio-buffers.test.mjs spec/voyage-sound.test.mjs` to check phase, deterministic noise, seam wrapping, cancellation, limits and complete instrument banks.
