# Plucked strings for Salt

Use `saltkit-webgl/string-voice` to bake a tuned mono pluck once, then play the buffer at different pitches and world positions. No worklet, downloads, recordings or microphone are needed. The module is optional and independent of WebGL. Use [synthesis](synthesis.md) for noise, cues, weather and impacts.

## Minimal use

```js
import { renderString } from 'saltkit-webgl/string-voice'

const pcm = renderString({
  frequency: 220,
  sampleRate: 24000,
  seconds: 2,
  decay: 1.8,
  position: 0.18,
  seed: 33,
  bytes: 192000
})
console.log(pcm.numberOfChannels, pcm.bytes, pcm.channels[0].length)
// 1 192000 48000
```

`renderString(options)` returns a [SoundPCM](../engine/synthesis.d.ts) object with one `Float32Array`, sample rate, length, byte count, duration and `loop: false`. This version works on the server and in a worker. For a live browser, `stringBuffer(context, options)` creates and fills a mono `AudioBuffer` directly at the selected rate.

```js
import { Mixer } from 'saltkit-webgl/audio'
import { stringBuffer } from 'saltkit-webgl/string-voice'

let instrument

// Call from an explicit play gesture. Keep the same buffer for all notes.
export async function playString(semitones, point) {
  if (!instrument) {
    instrument = new Mixer({ maxVoices: 6, bytes: 512 * 1024, volume: 0.16 })
    instrument.add('brass', stringBuffer(instrument.context, {
      frequency: 220, seconds: 2.4, brightness: 0.81,
      position: 0.12, detune: 2.5
    }))
  }
  if (await instrument.unlock()) {
    return instrument.play('brass', {
      pitch: 2 ** (semitones / 12),
      position: point, refDistance: 1.5
    })
  }
}

// For spatial sound, call this from the scene update with the active camera.
export function updateListener(camera) {
  instrument?.update(camera)
}

export function disposeStrings() {
  instrument?.dispose()
  instrument = undefined
}
```

`playString(7, [1, 0, -2])` sounds a fifth above the reference string. Playback rate scales both pitch and decay. Bake separate pitches if the envelopes must have equal duration. For moving notes, pass a mutable Three.js `Vector3` or `Object3D` as the position and update the mixer each frame. See [audio](audio.md) and [room](room.md).

## Options

| Option | Default | Range and effect |
| --- | ---: | --- |
| `frequency` | 261.625565 | Fundamental in Hz, 24 through 0.15 times the sample rate |
| `sampleRate` | 24000 | Integer Hz, 8000 through 96000 |
| `seconds` | 2.8 | Output duration, 0.04 through 8 seconds |
| `decay` | 2.6 | Target time for a 60 dB fundamental loss, 0.06 through 18 seconds |
| `brightness` | 0.62 | 0 to 1. High values sustain upper partials |
| `position` | 0.19 | 0.04 to 0.5 of the string length from the nearest bridge. A centered pick damps even harmonics |
| `friction` | 0.084 | Release noise, 0 to 0.4 |
| `detune` | 2.7 | Auxiliary string offset in cents, -18 through 18. Zero disables it |
| `volume` | 0.72 | Normalized buffer peak, 0 through 1 |
| `seed` | 42 | Safe integer. The generator uses the low 32 bits |
| `bytes` | 8388608 | Nonnegative safe integer. PCM allocation limit for this note |

The PCM requirement is `4 * Math.ceil(sampleRate * seconds)` bytes. The cap excludes scratch delay lines, browser audio nodes, room impulses and the mixer's separate bank limit. A budget violation throws `RangeError` before creating the buffer. Generate a few timbres during setup. Avoid synthesis in a render loop. The demo [Klanggewebe](../examples/sound-score.js) uses three contact heights, a sympathetic string and a subharmonic layer.

A triangular displacement and comb-filtered friction excite a fractional delay loop. A symmetric loss filter sets the high-frequency decay. An allpass corrects the fundamental's phase. Its group delay sets the gain per round trip, so high notes follow the requested loss as well. The optional second wire is quieter and fades faster. A high-pass stage and short fades remove DC and clicks. Decay is a target for the main wire. A short buffer truncates long decays. Higher frequencies allow fewer separate partials.

The delay loop adapts Yusuf Pisan's [pluck-lab implementation](https://github.com/pisan-labs/pluck-lab/blob/e2a73e6e5c8653817f1966f3d72b13001d9db22e/src/core/ks.ts) under MIT. The full notice is in [string-voice.js](../engine/string-voice.js). Preserve it in redistributions.

Run `node --test spec/string-voice.test.mjs` to check frequency, attenuation, timbre, determinism and allocation limits.
