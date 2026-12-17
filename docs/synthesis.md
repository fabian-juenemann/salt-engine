# Procedural sound

Use `engine/synthesis.js` to make sound in memory from short recipes. The module has no global audio state, no automatic context and no sample downloads. Synthesis is synchronous. Bake each variation during loading, register it once, then play it through the [Mixer](audio.md).

## Recipe for a quiet scene

```js
import { Mixer } from './engine/audio.js'
import { synthesize, soundInfo } from './engine/synthesis.js'

const audio = new Mixer({ volume: 0.32 })
const recipes = {
  weather: { kind: 'rain', seconds: 5, density: 0.36, seed: 82 },
  hearth: { kind: 'fire', seconds: 7, density: 0.24, seed: 55 },
  step: { kind: 'contact', material: 'wood', size: 1.4, strength: 0.55 },
  cue: { kind: 'cue', notes: [60, 67, null, [64, 72]], bpm: 96, voice: 'bell' }
}
for (const [key, spec] of Object.entries(recipes)) {
  audio.add(key, synthesize(audio.context, spec))
}

startButton.addEventListener('click', async () => {
  if (!await audio.unlock()) return
  audio.play('weather', { group: 'weather', loop: true, fade: 1 })
  audio.play('hearth', { group: 'world', loop: true, position: [-2, 0, -3] })
}, { once: true })

function footfall(actor) {
  audio.play('step', { group: 'world', position: actor, refDistance: 1.3 })
}
function enterShelter() {
  audio.fade('weather', 0.2, 0.7)
  audio.play('cue', { group: 'music' })
}

console.log(soundInfo(recipes.weather).bytes)
```

For a broad stereo background leave `position` unset. A positioned fire uses the mixer's panner as a local source. Give adjacent layers different loop lengths and seeds. Make only one sustained voice per layer, then change its gain as the scene changes. Avoid re-triggering the loop every frame. For material-dependent reverb see [Room](room.md).

## Recipes

`sampleRate` defaults to 24000 Hz and accepts integer values from 8000 through 96000. `seed` defaults to 42 and selects deterministic noise, tuning variation and event positions. The same recipe and runtime give repeatable samples. `volume` defaults to 0.65 on a linear scale from 0 to 1. Samples are peak-limited to 0.88 before that multiplier. Leave extra mix headroom when layering sounds.

| Kind | Controls |
| --- | --- |
| `rain`, `wind`, `fire`, `water` | Stereo loops. Set `seconds` from 0.5 to 12, default 4. `density` from 0 to 1, default 0.5, changes the bed and number of rain or fire events. Zero retains soft background noise. |
| `ember`, `splash` | A short pair of dry crackles or a water impact with falling droplets. Set `strength` from 0 to 1, default 0.65. |
| `contact` | Choose `material` from `wood`, `stone`, `glass`, `metal` and `cloth`. `size` from 0.5 to 2 changes modal pitch and decay. `strength` changes the level and the brightness of the initial contact. |
| `cue` | `notes` holds 1 to 24 steps. Each is a MIDI note from 24 to 108, an array of up to four notes for a chord or null for a rest. MIDI 69 is 440 Hz. Choose `voice` of `pluck` or `bell`, `bpm` from 36 to 240 and `beats` from 0.125 to 4 per step. Defaults are 108 BPM and half a beat. |
| `tone` | An oscillator with `wave` set to `sine` or `triangle`. Set `frequency` and `endFrequency` in Hz for a sweep. Set `attack`, `decay`, `sustain`, `release` and `echo` in seconds. `sustainLevel` and seeded pitch `jitter` range from 0 to 1. |

Cue fundamentals and tone endpoints must fit below 45% of the sample rate. Contact and cue modes use damped oscillators. Each cue is a single mono buffer with sample-aligned steps. For a live tempo change, schedule separate notes via [Rhythm](rhythm.md). Stereo ambient beds use circular filter history, periodic modulation and grains that wrap through the loop point. Set `loop: true` on playback for those beds.

## Budgets and a worker

`soundInfo(recipe)` checks the recipe before PCM allocation and reports sample rate, frame count, duration, channel count, loop recommendation and bytes. A buffer uses `4 * length * numberOfChannels` bytes. Each recipe accepts a `bytes` budget, default 8 MiB and maximum 16 MiB. All sounds are limited to twelve seconds. The mixer separately limits the sum of retained assets.

`renderSound(recipe)` returns the same metadata and an array of planar Float32 channels without requiring any Web Audio APIs. For longer loops, precompute in a module worker and transfer the channel buffers to the main thread.

```js
// Module worker
import { renderSound } from './engine/synthesis.js'
self.onmessage = ({ data }) => {
  const block = renderSound(data)
  self.postMessage(block, block.channels.map(channel => channel.buffer))
}

// Main thread, given the resulting block and the existing mixer
function register(key, block, audio) {
  const buffer = audio.context.createBuffer(block.numberOfChannels, block.length, block.sampleRate)
  block.channels.forEach((plane, i) => buffer.getChannelData(i).set(plane))
  audio.add(key, buffer)
}
```

The tone renderer adapts Frank Force's MIT-licensed [ZzFX buildSamples](https://github.com/KilledByAPixel/ZzFX/blob/master/ZzFX.js) with named parameters, a seeded oscillator and a finite echo. The material modes, cue rendering and weather beds are local designs.

Run `node --test spec/synthesis.test.mjs` to check pitch, timing, deterministic loops and allocation caps. Run `node tools/check-room.mjs` for combined synthesis, mixer and room routing in Chrome's OfflineAudioContext.
