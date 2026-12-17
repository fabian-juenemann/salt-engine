# Audio scores for scenes, camera tracks, and short films

`Score` assigns sound cues to a scene. For a quick audition, Node, a list of cues, and `encodeWav` are enough. When sources or the listener move, the same mixer computes gain and pan from their positions. Interactive playback runs on the browser's audio clock.

## Quick start

This self-contained recipe generates wind, two bell tones, and a metallic strike without external audio files. In a full scene, the array is named `sounds`; for a standalone score, it is named `cues`. `duration` and `bpm` sit at the top level in both forms.

```json
{
  "duration": 3,
  "bpm": 120,
  "cues": [
    {
      "id": "wind", "gain": 0.25, "fadeIn": 0.2, "fadeOut": 0.5,
      "synth": { "kind": "wind", "seconds": 1.5, "seed": 12 }, "loop": true
    },
    {
      "id": "tram", "beat": 1, "gain": 0.65,
      "synth": { "kind": "cue", "notes": [76, 79], "voice": "bell" },
      "at": [-2, 0, -1], "keys": [{ "time": 1.3, "at": [2, 0, -1] }]
    },
    {
      "id": "rail", "time": 1.25, "gain": 0.22,
      "synth": { "kind": "contact", "material": "metal" }
    }
  ]
}
```

An application can compare the initial mix and produce a second variation without mutating the source recipe.

```js
import {Score, validateScore, encodeWav} from 'saltkit-webgl/score'

export function preview(scene, from = 0, seconds = 3) {
  const cues = scene.sounds ?? scene.cues
  const options = {duration: scene.duration, bpm: scene.bpm, seed: scene.seed}
  const info = validateScore(cues, options)
  if (info.missing.length) return {missing: info.missing}
  const score = new Score(cues, options)
  try {
    const mix = score.mix({from, seconds, sampleRate: 24000})
    const {peak, rms, clipped, active, onsets, channelRms} = mix
    return {wav: encodeWav(mix), peak, rms, clipped, active, onsets, channelRms}
  } finally {
    score.dispose()
  }
}

export function softer(scene) {
  const field = scene.sounds ? 'sounds' : 'cues'
  return {...scene, [field]: scene[field].map(c =>
    c.id === 'tram' ? {...c, gain: 0.35} : c)}
}
```

Here `preview` returns 288,044 WAV bytes. At 24 kHz, `onsets` reports start frames 0, 12,000, and 30,000. The two tram notes belong to a single cue; to move them independently, give them two separate IDs. When embedding in a scene, assign stable IDs rather than relying on auto-generated `cue-1`, `cue-2` names, which follow the input array order.

## Cue fields

| Field | Meaning |
| --- | --- |
| `sound` or `synth` | Exactly one source. `"sound/step-wood-01"` and `"step-wood-01"` refer to the same sample. `synth` takes a [synthesis recipe](./synthesis.md) for tone, chords, contact, embers, splash, wind, rain, fire, or water. |
| `time` or `beat` | Start in scene seconds or beats from 0. Defaults to 0. At 120 BPM, `beat: 1` starts at 0.5 s. |
| `duration` | Maximum duration in scene seconds. A cue always ends no later than the scene; without looping, it also ends when the source material finishes. |
| `offset`, `pitch` | Starting offset in the audio file in seconds, and source seconds per scene second. `pitch` ranges from 0.125 to 4, default 1. With `offset: 0.2` and `pitch: 2`, source position is 0.6 s after 0.2 s of playback. |
| `loop` | When `true`, loops from the chosen offset to the end of the file and then wraps to the beginning. Cue or scene duration bounds the number of repetitions; if both are omitted, it plays once. Choose loop-ready samples for seamless joins. |
| `gain`, `pan` | Linear gain factor from 0 to 4 and stereo pan from -1 (left) to 1 (right), defaulting to 1 and 0. Mono uses constant-power panning; stereo is unchanged at center. |
| `fadeIn`, `fadeOut` | Fade-in and fade-out durations in scene seconds. Sine curves give approximately constant power for equal-length overlapping fades on uncorrelated signals; correlated or identical signals can boost in amplitude. |
| `at`, `follow` | Position in world coordinates or ID of a moving target. When both are set, `at` is a world-axis offset relative to the target. Units match the rest of the scene, typically meters. |
| `refDistance`, `rolloff` | Reference distance and distance attenuation factor, both defaulting to 1. Within the reference distance gain stays constant, and passing through the listener position pans smoothly across center. |
| `keys` | Up to 64 `{time, gain?, pan?, at?}` entries per cue. `time` is measured in seconds **from cue start** and must strictly increase. Each property interpolates linearly between keyframes. Target rotation does not affect the offset. |

`bpm` ranges from 1 to 1,000 and defaults to 120. A synthetic `cue` inherits this tempo unless it specifies its own; [note synthesis](./synthesis.md) accepts 36 to 240 BPM. `seed` is also inherited, defaulting to 42. Referenced synthesis recipes and cue metadata are copied when read; create a new `Score` instance for a modified recipe.

## Embedded recordings and motion

```js
import {Score} from 'saltkit-webgl/score'

export function crossing(step) {
  return new Score([{
    id: 'walk', time: 0.25, sound: 'sound/step-wood-01',
    follow: 'walker', gain: 0.6
  }], {
    duration: 1.2,
    samples: {'step-wood-01': step},
    position(id, t) {
      if (id === 'walker') return [5 * (t - 0.5), 0, -1]
      throw Error('Unknown source ' + id)
    },
    listener(t) {
      return {at: [0, 1.4, -0.3 * t], right: [1, 0, 0]}
    }
  })
}
```

`samples` is a `Map` or plain object whose values are `AudioBuffer` or `{sampleRate, channels: [Float32Array, Float32Array]}` (a single channel suffices for mono). The module borrows existing buffers, so the application must keep them immutable until teardown. The Node path expects already-decoded audio data.

Both position callbacks must compute results purely from the ID and **absolute** scene time in seconds. Offline rendering can query future times and revisit the same timestamp multiple times. Precomputed paths, analytical motion, or recorded motion tracks work well; querying must never advance a live simulation. Without a listener callback, the listener sits at the origin with +X to the right.

`score.sample(t)` returns only the cues active at time `t` without changing the playhead or scene. All intervals are half-open: start inclusive, end exclusive. Results include cue start, age, source position, `gain`, and `pan`, plus target ID and position when applicable. If sources are still unresolved, natural end times and loop wraps are provisional-resolve all files first for exact values.

Stereo mixing applies output-rate-dependent low-pass filtering and interpolates spatial gains on a fixed grid of 128 output samples plus automation boundaries. By contrast, `sample` evaluates spatial values directly at the requested timestamp. Points in front of and behind the listener can share the same stereo pan. For occlusion, paths through doorways, and weather effects, see [Soundscape](./soundscape.md) and [Acoustics](./acoustics.md).

## Browser playback, preview, and lifecycle

```js
import {Score} from 'saltkit-webgl/score'
import {SoundLibrary} from 'saltkit-webgl/sound-library'

export async function connectSound(button, scene, options = {}) {
  button.disabled = true
  const score = new Score(scene.sounds, {...options,
    duration: scene.duration, bpm: scene.bpm, seed: scene.seed})
  const library = await SoundLibrary.open('./sounds/catalog.json')
  let closed = false
  button.onclick = async () => {
    button.disabled = true
    try {
      if (!(await library.unlock()) || closed) return
      await score.prepare(library)
      if (closed) return
      const mixer = library.mixer
      score.play(mixer.context, {output: mixer.bus('score')})
    } catch (error) {
      if (!closed) console.error(error)
    } finally {
      if (!closed) button.disabled = false
    }
  }
  button.disabled = false
  return {
    score,
    dispose() {
      closed = true
      button.onclick = null
      button.disabled = true
      score.dispose()
      library.dispose()
    }
  }
}
```

In this example, the catalog and audio files live beside the application. [SoundLibrary](./sound-library.md) decodes each required sound and lends it until `score.dispose()`. The same file can play across multiple cues. Pass an `AbortSignal` in the second argument `{signal}` to `prepare` to cancel loading. Dispose the score before releasing the library or any buffers it borrows. Calling `await score.prepare()` without a library prepares only pre-supplied samples and synthetic sources. Longer ambient recordings that do not need frame-accurate cuts can be streamed separately through the library.

| Call | Usage |
| --- | --- |
| `score.play(context, {time, rate, output})` | The audio context must already be running. Defaults to start at 0, rate 1, and the context destination. Pass a mixer bus as `output` for shared volume control. |
| `score.time` | Current scene time in seconds for sampling camera tracks, world state, and subtitles. Update the camera target before the camera. |
| `score.pause(true)`, `score.pause(false)` | Pause and resume only this score after a prior `play`. Pause when the page is hidden or at a hold point. |
| `score.seek(t)` | Move the cursor while paused. During playback, fades out and restarts only after 32 ms with no further seek, avoiding rapid bursts while scrubbing. |
| `score.update(t, rate)` | Optional external master clock sync. Re-anchors when drift exceeds 75 ms of wall time or when rate changes. Keep `rate` constant between 0.125 and 4 for steady playback; rate changes also affect pitch. |
| `score.report()` | Returns active IDs, `queued`, `late`, and the latest async error, among other fields. `late` counts blocks refilled behind schedule; it does not measure device latency. |
| `score.dispose()` | Stops output and releases buffers and borrowed samples. The audio context and other voices remain owned by the application. |

For an audio-driven camera, read `score.time` once per frame-there is no need to call `update` periodically as well. [Director](./cinematics.md) can handle input and branching decisions, provided only one of the two players triggers any given sound cue. On a seek, update the world, camera view, and time readout immediately; the short fade-out applies only to audio output.

## Verification without an audio device

`score.prepare(library, {parallel:2, onBuffer})` loads up to two distinct recordings concurrently (default 1, maximum 16); the library may further cap active decodes. Only after cue timings are validated does `onBuffer(id, buffer)` receive each newly borrowed recording once in score order. The caller may read PCM data during the callback-for example, a [WaveformCache](audio-scope.md) retains only its condensed preview. On error, the score releases any newly borrowed recordings, though callbacks that already ran may leave their own side effects.

`score.wav({from:0, seconds:3, sampleRate:48000})` mixes the selected window and returns the stereo WAV in `bytes`. On clipping, a shared `scale` factor attenuates both channels to a 0.99 peak while leaving quieter mixes untouched. `peak`, `rms`, and `stereo` report levels prior to scaling, and the WAV is written directly with that factor applied. Standalone `encodeWav` instead hard-clips individual out-of-range samples.

- `validateScore(cues, options)` validates structure, timings, synthesis specs, and known PCM cost. It returns `duration`, `durationKnown`, `cues` (count), unique `sounds`, `missing`, and `bytes`. Without loaded sources or an explicit time bound, the reported duration is provisional. File reachability and existence of followed targets require runtime verification.
- `score.mix({from, seconds, sampleRate})` renders the exact requested window (defaults: 0 s, 3 s, 24,000 Hz). Regions outside the scene produce silence. Both `from` and the exclusive end round to the nearest absolute sample; pass the end of one slice as the start of the next for seamless abutment.
- `active` lists overlapping cues even when `gain: 0`. `onsets` lists scheduled start frames within the window (a cue with leading silence will become audible later). `peak` is the largest absolute sample value, `rms` averages power across both channels, `channelRms` splits left and right, and `clipped` counts individual samples exceeding magnitude 1. These metrics reflect the score before any downstream bus effects.
- `encodeWav(mix)` writes an uncompressed PCM16 WAV file as a `Uint8Array`, clamping values outside `[-1, 1]` at encode time. If `clipped` is positive, inspect overlapping cues and reduce gain.
- `ScoreError` exposes `code` and `path`. For `$[2].keys[1].pan` in a scene, check the second keyframe of the third cue under `sounds`. For a missing sound (`SCORE_SOURCE`), add it to the catalog or supplied sample map. For `SCORE_BUDGET`, reduce the number of concurrently loaded sources, the output window, or the sample rate.

## Limits and cost

Up to 256 cues, 4,096 automation keyframes in total, and one day of scene time. The default 24 MiB budget for distinct decoded sources can be raised up to 128 MiB via `options.bytes`. Borrowed buffers count toward this budget even though they occupy shared memory only once. Each `mix` call supports 8,000 to 96,000 Hz, at most 16 MiB of stereo output, and 8,388,608 mixed source frames across all active cues. Filter tables occupy at most 192 KiB combined; under extreme speed changes or sample-rate ratios, the bounded filter length may become audible.

Live playback queues at most three blocks of up to 60 ms each-69,120 bytes of stereo Float32 data at 48 kHz. During crossfades, one trailing block may briefly overlap. Extended silent stretches are skipped. Browser-internal copies, audio from other sources, and WAV output are counted separately. A long main-thread stall can exhaust the lookahead buffer. For reproducible output, rely on `mix` with immutable inputs and deterministic timing callbacks.

## Tests in the source workspace

```sh
node --test spec/score.test.mjs
node tools/check-score.mjs
```

The second command runs local headless Chrome without GPU or audible output and requires `step-wood-01.wav`, `water-trickle.mp3`, and `catalog.json` under `dist/sounds`. It checks click activation, live MP3 streaming, spatial voice reuse, bus switching, pause, seeking, disposal, and decoding of its own WAV output.
