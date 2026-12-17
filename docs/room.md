# Material-dependent room reverb

Use `engine/room.js` to distinguish a tiled stairwell, a curtain-lined booth and an open terrace. It adds a shared stereo return to an existing [Mixer](audio.md). The direct signal retains the mixer's panning, distance and [obstruction](acoustics.md). The module creates no audio context and fetches no assets.

## Recipe for a scene

Prepare rooms while loading a level. Cross the threshold by changing the active key. Keep the same room and mixer while moving within a zone.

```js
import { Mixer } from './engine/audio.js'
import { RoomReverb } from './engine/room.js'
import { synthesize } from './engine/synthesis.js'

const audio = new Mixer({ volume: 0.4 })
const hall = new RoomReverb(audio, { groups: ['world'], wet: 0.3 })
hall.prepare('stairs', {
  size: [4, 6, 8], material: 'brick',
  surfaces: { floor: 'tile', ceiling: 'concrete' }
}).prepare('booth', {
  size: [3, 2.8, 4], material: 'curtain',
  surfaces: { floor: 'wood', ceiling: 'acoustic' }
})
audio.add('knock', synthesize(audio.context, { kind: 'contact', material: 'wood' }))

startButton.addEventListener('click', async () => {
  if (!await audio.unlock()) return
  hall.enter('stairs', 0)
  audio.play('knock', { group: 'world', position: [1, 1, -2] })
}, { once: true })

// Call these from zone events. The dry path remains connected.
function enterBooth() { hall.enter('booth', 0.2) }
function stepOutside() { hall.enter(null, 0.3) }
function rewind() { audio.stopAll(); hall.clear() }
function shutdown() { hall.dispose(); audio.dispose() }
```

Leave `audio.environment()` at zero for groups using this return to avoid layering two room effects. Update the mixer's camera and emitter positions normally. All timings below use seconds.

## Shape and sound

- `size` gives width, height and depth in meters. Each dimension accepts 0.2 through 100. The default is `[6, 3, 5]`.
- `listener` places the baked reference point at fractions of the room dimensions measured from the left, floor and front. The default `[0.5, 0.5, 0.5]` is the center. For stronger returns on the left try `[0.2, 0.5, 0.5]`.
- `material` defaults to `wood`. Set `surfaces.left`, `right`, `floor`, `ceiling`, `front` or `back` to override individual faces. Choose `brick`, `concrete`, `curtain`, `glass`, `tile`, `wood`, `metal`, `acoustic` or `open`. A triple such as `[0.12, 0.5, 0.8]` sets the absorbed fractions at 125, 1000 and 4000 Hz. One means complete absorption.
- `roomResponse(options)` reports area-weighted absorption, modeled RT60 in each band, predelay, six early taps and the capped impulse duration. RT60 estimates how many seconds it takes to decay by 60 dB. The estimate can exceed the audible buffer length.
- `bakeRoom(context, options)` returns a stereo AudioBuffer using that context's sample rate. Pass `seed` for repeatable noise. `maxSeconds` caps the bake between 0.05 and 3, default 1.6. `bytes` defaults to 8 MiB for a standalone bake.

The model assumes a rectangular room and approximates early returns with round trips from the reference point to the six planes. Diffuse decay uses three noise bands and Eyring's equation with air loss. Geometry, emitter-specific paths, moving walls and door diffraction remain outside this model. Use presets and fades when the environment changes.

## Return, memory and lifetime

`new RoomReverb(mixer, options)` taps `groups`, default `['sfx', 'world']`, and returns to a separate `returnGroup`, default `room`. Both wet and dry follow master mute, gain and context pause. Keep score and narration on separate buses. A tap on the music group precedes the mixer's narration ducking gain.

| Method | Behavior |
| --- | --- |
| `prepare(name, recipe)` | Synchronous bake into a named cache. Rejects duplicate keys and PCM over the remaining budget before allocating a buffer. Default cache limit is 2 MiB. |
| `enter(name, seconds)` | Fade to a prepared room over 0.16 by default. Pass null for dry. Two convolvers at most overlap. A third request waits for the current fade and replaces any earlier queued request. An explicit zero switches immediately. |
| `wet(level, seconds)` | Change the wet return from 0 to 1 over 0.08 by default. Initial wet level is 0.26. The dry level stays unchanged. |
| `clear()` | Flush the current tail after a seek or restart. Keep the selected preset and discard queued transitions. |
| `remove(name)` | Release a preset once it is outside the active, fading and queued set. |
| `report()` | Inspect preset count, PCM bytes and limit, selected and pending names, overlap state, processor count and wet target. |
| `dispose()` | Disconnect the sends and return and drop cached PCM. The mixer retains its context and buses. |

A stereo impulse requires `8 * ceil(duration * sampleRate)` PCM bytes. The mixer sound bank and browser convolution internals have separate memory costs. An audio-clock deadline handles transition cleanup, so suspending a live context also pauses the transition.

## Sources and checks

The material bands, decay calculation and filtered-noise method adapt Google's Apache-2.0 [Resonance Audio Web SDK](https://github.com/resonance-audio/resonance-audio-web-sdk), including [materials](https://github.com/resonance-audio/resonance-audio-web-sdk/blob/master/src/utils.js), [room model](https://github.com/resonance-audio/resonance-audio-web-sdk/blob/master/src/room.js) and [late reflections](https://github.com/resonance-audio/resonance-audio-web-sdk/blob/master/src/late-reflections.js). The stereo return, bounded cache and transition logic are local.

Run `node --test spec/room.test.mjs` for model and cache checks. Run `node tools/check-room.mjs` to render actual Web Audio graphs offline in Chrome.
