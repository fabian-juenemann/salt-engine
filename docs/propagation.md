# Wind, voices, and spatial sound paths

`SoundPropagation` extends a [Mixer](audio.md) with audible travel delay, directional wind, speaker coloration, and transitions between prepared rooms. The same voice continues following its source as wind direction, door state, or vocal projection changes. For ambient weather beds, footsteps, and surface sounds, see [Soundscape](soundscape.md). Both share the same occlusion and direction calculations.

## Computing a sound path

`propagationProfile` lets you inspect a path without an audio device or browser. Positions can be world-space coordinates in meters or Three.js objects, with +Y up.

```js
import { propagationProfile } from 'saltkit-webgl/propagation'

const ear = [0, 0, 0]
const source = [0, 0, -13]
const a = propagationProfile(ear, source, { windZ: 1 })
const b = propagationProfile(ear, source, { windZ: -1 })
console.assert(a.gain > b.gain && a.reach > b.reach)
console.assert(Math.abs(a.travel - 13 / 343) < 1e-8)
```

Here the listener sits in the +Z direction from the source, so `windZ: 1` blows from source to listener. The result includes the effective path length `path`, direct `distance`, virtual source `position`, uncapped `travel` time in seconds, and target values for `gain`, `occlusion`, `wind`, `speaker`, and `reach`. Across a passage between separate worlds, `distance` reports the total path length because the two worlds share no common origin. The panner's inverse-distance attenuation applies in addition.

## Connecting to the game loop

Call `begin` from a click on your audio button. This example synthesizes a quiet local cue. `camera` and `source` are Three.js objects in the same scene. Call `step` each frame with elapsed time in seconds, a local weather sample, and the active room ID. Call `dispose` on the returned handle when leaving the scene.

```js
import { Mixer } from 'saltkit-webgl/audio'
import { RoomReverb } from 'saltkit-webgl/room'
import { SoundPropagation } from 'saltkit-webgl/propagation'
import { synthesize } from 'saltkit-webgl/synthesis'

export async function begin(camera, source) {
  const mixer = new Mixer({ maxVoices: 12 })
  const reverb = new RoomReverb(mixer, { groups: ['world'], wet: 0.3 })
  const field = new SoundPropagation(mixer, { reverb })
  function dispose() {
    field.dispose()
    reverb.dispose()
    mixer.dispose()
  }
  try {
    if (!await field.start()) throw Error('Audio failed to start')
    reverb.prepare('cab', { size: [2.4, 2.2, 2.2], material: 'curtain' })
    reverb.prepare('hall', { size: [18, 7, 24], material: 'brick' })
    mixer.add('radio', synthesize(mixer.context, {
      kind: 'cue', notes: [55, 62, 67, null], volume: 0.18
    }))
    field.update(0, { listener: camera, room: 'cab', transition: 0 })
    const voice = field.emit('radio', {
      position: source, speaker: 'handheld', loop: true, refDistance: 3
    })
    if (!voice) throw Error('No free voice')
    return {
      step(dt, air = {}, room = 'cab') {
        field.update(dt, { listener: camera, ...air, room })
      },
      project: amount => field.project(voice, amount),
      read: () => field.inspect(voice),
      dispose
    }
  } catch (error) {
    dispose()
    throw error
  }
}
```

In a shared audio setup, call `mixer.update(camera, scale)` once per frame after updating positions, and construct `SoundPropagation` with `syncMixer: false`. Whoever owns a shared mixer or reverb is responsible for disposing it. `SoundPropagation` manages only its own voices and filters; it does not open a microphone, load audio files, or synthesize speech.

### Moving sources in wind shelter

For a moving source, the application can pass a prepared [weather field](fronts.md)-for instance, when a voice steps out from behind a building while the camera stands still. Update the field once for all systems. Sound propagation reads local airflow and shelter at the listener every frame, and shelter at the source on each profile query.

```js
import { WeatherFronts } from 'saltkit-webgl/fronts'
import { SoundPropagation } from 'saltkit-webgl/propagation'

export function withWind(mixer) {
  const fronts = new WeatherFronts({
    min: [-16, -16], max: [16, 16], resolution: 65,
    shelters: [{ x: 0, z: -13, width: 3, depth: 3, height: 1 }]
  })
  const field = new SoundPropagation(mixer, { fronts })
  return {
    field,
    step(dt, seconds, camera) {
      fronts.update(seconds, { flow: { x: 0, z: 1 } })
      field.update(dt, { listener: camera })
    }
  }
}
```

Values passed to `update` override the weather sample for that step. An explicit `sourceShelter` when emitting a voice replaces spatial sampling for that source. Connections routed through a `passage` skip source-side weather sampling because the listener's weather field covers only its own world.

## Shaping voices

| `speaker` | `reach` at normal projection and calm wind | Tone |
| --- | ---: | --- |
| `natural` | 24 m | No additional device filters |
| `car` | 35 m | 7 dB bass boost at 145 Hz, low-pass at 7,200 Hz |
| `handheld` | 15 m | High-pass at 420 Hz and low-pass at 5,400 Hz |
| `loudspeaker` | 52 m | High-pass at 155 Hz and 6 dB boost at 1,800 Hz |

- **Vocal projection.** `projection` between 0 and 1 controls reach and level: 0 is quiet, 0.5 is normal, and 1 is loud. `field.project(voice, amount)` updates an active voice on the next step. Use `reach` to set the base radius in meters. Fade-out begins at 53% of the effective radius and reaches zero at the edge. Leave headroom in your mix, as projection and speaker filters can boost signal levels.
- **Wind.** `windX` and `windZ` are normalized downwind flow components. Propagation projects the wind onto the final leg of the path; the effect begins past 1 meter and grows with distance and clear line of sight. `sourceShelter`, listener `shelter`, and `underwater` each attenuate the wind effect from 0 to 1. Output from `fronts.sample(x, z)` can be passed directly-its local wind already accounts for obstacles, and `shelter` further damps the acoustic effect. Without a weather field, omitted values keep their previous state.
- **Speech.** Set `group: 'speech'` for dialogue assets. For a voice in the `world` group, `speech: true` can still trigger music ducking. The mixer ducks music based on the active source voice, independent of travel delay or current audibility, so avoid marking silent loops as speech. If needed, shift subtitles by the target `inspect(voice).delay`.
- **Impacts.** [ImpactSounds](impacts.md) accepts the running instance as `soundscape` alongside the same `mixer`. Short fades started at impact retain their initially computed path; other voices keep updating as they move. Both fixed coordinate triples and mutable `Object3D` positions are supported.

## Doors, portals, and reverb

For scene geometry, pass a prepared [AcousticScene](acoustics.md) as `acoustics` in the constructor. Importing `propagation` alone does not pull in a BVH package at runtime. Probes test the actual source, and the panner receives the last audible direction placed at the total path distance. An open side door can therefore deliver a delayed sound from the right even when the source lies straight ahead behind a wall. Through a closed barrier, only the residual signal attenuated by `material` remains. `direction`, `directivity`, and `occlusion` match the options of `soundTransfer`.

For a manual opening within the same space, `portal: { position: door, open: 1 }` is sufficient. A connection between separate worlds instead uses `passage: gate` with a [Portal](portal.md). The listener is on the `gate.entry` side and the source on the `gate.exit` side; total path length is the sum of both distances to the portal centers. The source radiates toward the remote center at `exit`, evaluated in the source's coordinate frame, while the listener hears the direction toward the near center at `entry`. Translating or rotating the entire remote scene together with the source and exit therefore leaves the sound path unchanged. Disabling or disposing the portal fades the connection out. Both explicit routes bypass automatic geometry probes, so the application must supply any extra occlusion. The model handles a single opening at 1 world unit per meter on both sides, without recursive portal traversal.

When moving from a cabin into a hall, `update(dt, { room: 'hall' })` triggers a crossfade in the provided [RoomReverb](room.md) right on the change. `transition` sets the duration in seconds (default 0.18), and `room: null` returns to a dry signal. Reverb applies to the mixer groups selected when creating `RoomReverb`, and its tail can outlast individual sources.

## Cost and lifecycle

- `start()` activates the supplied mixer. Before a successful start and while the mixer is paused, `emit` returns `null`-as it also does for a missing sound key, exhausted emitter slots, or one-shots beyond audible range. Loops are allowed to start silent so they can fade in as they approach.
- `maxEmitters` limits slots to 8 by default, including draining delay tails. Current positions are read every frame. `interval` controls profile refresh cadence (default 0.08 s). `maxProbes` permits 2 geometry probes per update, including voices emitted afterward; when the budget is spent, newly emitted sources start occluded until their first probe. The next sweep resumes after the last probed voice. Setting `maxProbes: 0` disables geometry probing.
- The implementation inserts at most two device filters and one stereo `DelayNode` between the gain node of the newly created Salt voice and its original mixer group, which requires the matching version of the Salt mixer. Travel time uses a fixed game constant of 343 m/s. The smaller of `maxDelay` (default 0.16 s) and each voice's share of `delayBytes` (512 KiB total) sets the actual ceiling; `maxDelay: 0` omits delay nodes. The byte budget counts two Float32 channels per buffer, excluding browser internals, filter state, mixer, and reverb overhead.
- `inspect(voice)` returns a snapshot of target values including current panner position, target `level`, and clamped `delay`. Level and filter changes ramp over 60 ms. Delay changes ramp over at least 65 ms at a maximum rate of 50 ms of delay change per second, limiting the induced pitch shift to 5% (larger path jumps therefore take correspondingly longer). An interrupted ramp starts from the computed intermediate value of the previous ramp rather than relying on when `AudioParam.value` is read. `report()` returns counts including active voices, draining paths, added nodes, nominal buffer bytes, and probes: `pending` counts unprobed paths, `limited` counts clamped delays, `culled` counts inaudible one-shots, and `rejected` counts failed emit attempts due to full slots or mixer rejection.
- When a voice ends naturally or fades out, audio already in flight is allowed to arrive. The next call to `update`, `emit`, or `report` tears down extra nodes once the delay time plus a 25 ms margin has elapsed; both channels stay intact after disconnecting the source. `field.stop()` immediately removes its voices and delays, and `field.dispose()` permanently closes the instance. Delay and tail-draining behavior follows the [W3C Web Audio API](https://www.w3.org/TR/webaudio-1.0/).

## Reuse and limitations

Propagation copies the options per emitter and retains a reference to the position source, so frozen options (`Object.freeze`) are safe. `project` mutates internal state only. Computation reuses a per-emitter result vector and scratch values for portals. Callers using `soundTransfer` directly can pass a previous result object as the fourth argument; omitting it returns an independent snapshot. Geometry probes, `inspect`, and `report` may still allocate objects.

Speaker filters and travel delay belong to individual voices. Sharing filters after mixing would alter processing order relative to time-varying delays, and per-voice wiring also preserves each voice's original mixer group along with its volume, music ducking, and reverb send. For many moving vehicles with only a few audible sources, use the smaller [traffic mixer](traffic-sound.md).

## Verification in the source repository

```sh
node --test spec/propagation.test.mjs
node tools/check-propagation.mjs
```

On December 13, 2026, the browser run rendered real 24 kHz stereo samples in an `OfflineAudioContext` under Headless Chrome 158 on Windows using local test tones and synthetic contacts, saving measurements to `checks/propagation.json`. This does not substitute for hardware listening tests or speech intelligibility measurements.

| Measurement | Result |
| --- | --- |
| Impulse, 9 ms source, 10 m distance | Direct peak at 29.17 ms; through the right side door 37.42 ms over a 12.81 m path with 81.2% of energy in the right channel |
| Hard delay cap | Arrived at 10.00 ms with a 10 ms cap |
| 13 m distance, 700 Hz, panner without distance loss | Relative amplitude 0.328 into headwind, 0.994 in shelter, 1.391 with tailwind |
| Speaker profiles | At 120 Hz: amplitude 1.720 in car and 0.081 on handheld. At 1,800 Hz: amplitude 1.989 on loudspeaker |
| Cabin-to-hall transition | 21 consecutive 10 ms windows with RMS 0.0295 to 0.0411 during crossfade; two convolvers holding 197,760 bytes of impulse data |
| Remote portal | Opening moved left to right, right-channel energy shifted from 20% to 80%; RMS zero when disabled. Path stayed 7 m even after rotating the remote scene; no geometry probe crossed the scene boundary |
| Eight interrupted delay ramps | 700 Hz shifted alternately to 665 Hz and 735 Hz; largest sample-to-sample step was 19.2% of amplitude |
| Real physics contact | A 38 ms source arrived at 39.125 ms versus 39.115 ms computed from the contact point |

With 8 moving voices, a box obstacle, and a door, 1,860 steps at 60 Hz performed 2,978 geometry probes. Twenty extra nodes held 245,760 bytes of nominal delay buffers, and the weather field occupied 135,200 bytes. After 60 warmup steps, JavaScript time for motion and control (including local weather sampling and mixer updates) averaged 0.078 ms per step, with a 95th percentile of 0.117 ms across 30 sixty-step block means. Audio time continued running between steps.

In a stress test with 64 moving `Object3D` sources and 160 extra nodes, 62 sources started occluded. After 31 more frames at 60 Hz (about 0.52 s), every source had been probed at least once; because the budget is per `update`, convergence takes longer at lower update rates. Control averaged 0.385 ms per frame, with a 95th percentile of 0.458 ms across 30 twelve-frame block means. The shared 512 KiB budget capped delay per voice at 42.67 ms, and 21 paths exceeded that cap on the final frame. Under tight CPU budgets, avoid starting many sources at once.

For pure offline rendering of one second with eight stationary emitters, six paired runs showed a median of 7.80 ms with the plain mixer versus 18.00 ms with speaker filters and delays (alternating run order per pair). These numbers reflect the test machine and a simple scene, not an upper bound for dense triangle meshes or real-time audio drivers. Built standalone with esbuild (external Three.js, ES2022, minified ESM, gzip level 9), the module weighed 4,450 bytes.

## Background

The experiments on voices in wind, speaker profiles, and room transitions were prompted by a [TechRadar interview with Alastair MacGregor](https://www.techradar.com/gaming/we-built-an-entirely-new-system-for-this-game-to-capture-dialogue-dynamic-range-and-model-how-it-propagates-through-space-gta-6-dev-explains-the-intricacies-of-leonidas-sound-design-that-creates-a-sense-of-deep-immersion). [FHWA Section 3.3](https://www.fhwa.dot.gov/ENVIRonment/noise/noise_barriers/design_construction/design/design03.cfm) describes how wind gradients affect near-ground sound propagation. The game model borrows only the direction of that effect; ranges, filter curves, and gains are custom design choices, and it solves neither atmospheric ray bending nor physical aperture diffraction.
