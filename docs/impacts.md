# Collision sound, rolling, scraping and vibration

`ImpactSounds` connects `Physics` to the existing Web Audio mixer, seeded contact synthesis and optional haptics. It works with standalone bodies and instanced structures. The optional module needs Three.js and the `cannon-es` peer. The five material samples are generated locally on activation. No audio files, microphone, timers or network requests are needed.

## A drop test

```js
import { PerspectiveCamera } from 'three'
import { Physics } from 'saltkit-webgl/physics'
import { ImpactSounds } from 'saltkit-webgl/impacts'

const camera = new PerspectiveCamera()
const physics = new Physics({ impactRadius: 0.4, impactLimit: 8 })
physics.add({ shape: 'plane' })
const fx = new ImpactSounds(physics, {
  material: 'wood', roughness: 0.6, resonance: 0.55, volume: 0.32
})

async function enableSound() {
  return await fx.start()
}

function enableVibration(event) {
  return fx.vibration(true, event)
}

function drop() {
  return physics.add({ mass: 1, shape: 'sphere', radius: 0.2, position: [-1, 2, -3] })
}

function frame(worldDelta, soundScale = 1) {
  physics.advance(worldDelta)
  fx.update(camera, soundScale)
}

function closeScene() {
  fx.dispose()
  physics.dispose()
}
```

Connect `enableSound` directly to a click. Check its Boolean result before showing the sound as enabled. Connect `enableVibration` to its own opt-in button and pass the trusted event. Enabling either control produces no test pulse. A successful vibration opt-in means the browser exposes a candidate API. Hardware may still be missing, disconnected or blocked.

Call `drop()` after activation and `frame` once per display update. Remove unneeded bodies through `physics.remove(body)`. The camera can be any moving Three object. A scale of one gives normal playback. `fx.pause(true)` detaches the simulation observers, clears pending events and stops the current voices. Use `fx.pause(false)` when the scene returns. `fx.stop()` turns off audio and releases the generated samples. `fx.vibration(false)` turns off vibration. Dispose the controller before releasing its physics world or shared mixer.

## Surface response

`fx.set({ material: 'metal', roughness: 0.2, resonance: 0.9, volume: 0.3 })` changes the next events without rebuilding the sample bank. Each numeric control accepts 0 to 1. Volume zero also stops the controller's current voices. Choose `stone`, `wood`, `metal`, `glass` or `cloth`. A `surface(a, b, contact)` option can select one of these per event. Otherwise the controller uses the first recognized shape or body material name, preferring a static surface, then the configured fallback. Read contact data synchronously. An optional `onEvent(event)` receives a snapshot for each accepted voice.

- A hit needs a new, closing collision above the physics threshold and the additional audio threshold, 0.8 units per second by default. The score grows with closing speed and the square root of reduced mass, bounded to 0.08 through 16 mass units before taking the square root. Stronger contacts play louder. Heavier objects produce a lower pitch. Seeded variation avoids identical attacks.
- `contactMotion(contact, out?)` returns the signed normal speed, tangential slip and estimated rolling speed. It adds angular velocity crossed with the contact offset to each body's translation. The tangential speed left after subtraction drives scraping. Tangential translation canceled by rotation contributes to rolling. A sphere rolling without slip can therefore make a sound.
- The controller samples loaded contacts after the solver. It ignores triggers, tiny residual impulses, strongly separating or closing contacts and movement below 0.18 units per second for slip or 0.28 for rolling. It selects one strongest motion per scan. Scraping reuses the noise-rich cloth texture with a surface-dependent pitch. Rolling uses short, lower-pitched material samples. Speed and roughness affect timing and timbre. No sustained audio loop needs to be stopped when the object settles.
- Roughness controls high-frequency filtering, pitch spread and the strength and frequency of friction grains. Resonance changes the hit fade from 38 to 838 ms. The natural sample duration can end it earlier. Motion estimates and material responses are approximations for interaction. Material strength and vibration propagation through a solid remain outside the model.

## Limits

| Option | Default | Effect |
| --- | ---: | --- |
| `threshold` | 0.8 | Minimum closing speed for an impact |
| `radius` | 0.55 | Nearby candidates share one strongest hit |
| `interval` | 0.08 | Simulated seconds between batches, with a final flush at sleep |
| `maxHits` | 3 | Strongest impacts per batch, 1 to 32 |
| `maxContacts` | 48 | Solver contacts inspected in a rotating scan, 0 disables motion |
| `maxVoices` | 12 | Maximum simultaneous voices for this controller, 1 to 64 |
| `history` | 256 | Played events retained for an attached replay, 0 disables storage |
| `seed` | 52 | Repeatable sample generation and pitch variation |

There are two independent limits. `Physics` can merge and cap callbacks on each fixed tick. `ImpactSounds` then selects among delivered callbacks across its own interval. Simulation contacts and solver order stay intact. The optional controller installs no hooks until audio or vibration is active. Its `solved` observer cannot keep an idle physics clock running.

A private mixer reserves a 384 KiB sample budget. Its five mono 16 kHz buffers use 231,720 decoded bytes. A history event uses 11 double-precision numbers, 88 bytes. The default 256-event ring adds 22,528 bytes when replay is configured and sound is enabled. These are sample and typed-array payloads. Audio nodes, the host mixer, recorder poses, JavaScript objects and driver memory are separate. No pose history or whole body references are copied into the sound ring.

`fx.report()` includes delivered, rejected, merged and dropped candidates, selected `impacts`, `rolls` and `scrapes`, inspected contacts, played and suppressed sounds, replayed sounds, queued history size, active voices, sample bytes, haptic frames and errors. A voice can be suppressed by available gain, voice limits or a missing sample. Counts of selected events can exceed played voices. Haptic requests merge before the display update and respect the independent device cooldown.

## Shared audio and playback

Pass `{ mixer }` to use an existing `Mixer`. The user gesture still calls `fx.start()`. The controller preflights the free PCM budget before adding its own keys. If there is insufficient free space, activation returns false without evicting other assets. A later external load can evict unused samples. Repeating `start()` restores them when space is available. The caller retains the mixer, controls its master mute and normally calls `mixer.update(camera, soundScale)` once per display update. Set `driveMixer: true` only if this controller should perform that update while sounding.

For a spatial path, pass the same mixer and an active `soundscape`. Start and update the soundscape separately. Each short voice takes the path and obstruction at its onset. The controller starts its release immediately. The world panner continues to track the listener. Route changes during a tail do not retrace that emission. A compatible emitter can also provide `running`, `closed` and `emit(key, options)` using the same mixer.

For the wall example in [Physics](physics.md), construct the controller with `new ImpactSounds(physics, { replay: tape })`. Before rebuilding a wall call `fx.reset()`. It clears active voices, pending vibration, counters, pitch variation and event history, preserving the activation state. Use `tape.record()` before the edit. Replace the direct physics advance in the example above with the tape advance.

```js
function wallFrame(worldDelta, soundScale = 1) {
  const changed = tape.advance(worldDelta)
  fx.update(camera, soundScale)
  return changed
}
```

The ring stores admitted events involving one of the recorded wall's moving bodies. Independent objects remain audible during live simulation and leave the wall history untouched. A new take invalidates the previous event sequence even if sound was disabled throughout the new recording. Seeking and negative-rate playback are silent. Positive playback reads the crossed interval once. Repeating `update` on the same interval cannot duplicate a hit. It restores the recorded pitch, level, envelope, location and material with the current volume, listener and voice limits. Replay pitch follows the positive tape rate, clamped to 0.35 through 2.5. Vibration only follows live contacts. Old events can expire before poses. Large jumps consider the last 150 ms and at most twice `maxHits` plus two events, avoiding a backlog after a stall. This is a bounded event replay, independent of the output device's scheduling precision.

## Verification

Run `node --test spec/impacts.test.mjs` and `node tools/check-impacts.mjs` from the source checkout. The latter creates the temporary browser bundle, renders real stereo PCM in Chrome with a 23,040 Hz `OfflineAudioContext`, checks a separate trusted activation click and removes the temporary bundle. The local measurements are recorded in `checks/impacts.json`.

- At a closing speed of 4, the strongest short-window frequency bins were 310 Hz for wood, 500 Hz for metal, 645 Hz for stone and 1050 Hz for glass. The cloth response is noise-rich. The 60 ms Hann-windowed scan uses 5 Hz increments. The peaks describe spectral differences within that short window.
- Glass tail RMS from 140 to 420 ms went from zero to 0.00507 as resonance went from zero to one. Left and right placements each gave about 4.2 times greater RMS on the corresponding channel. A more distant stone contact reduced RMS to about 36% of the nearby value.
- A rolling sphere produced 24 rolling grains over two seconds with no scrape or impact. A sliding box slowed down and went silent. Increasing roughness from zero to one raised its first-difference RMS divided by signal RMS from 0.23 to 0.65. A resting body, a weak contact below the threshold and a muted mixer all had zero output.
- A burst of 36 simultaneous contacts produced three sounds with peak 0.251 at volume one. In the 180-block fall, 117 impact pairs became 90 physics callbacks. The controller selected 26 impacts and 21 rolling grains. The browser admitted 43 voices across the take with at most eight active at once. The next 600 idle calls produced zero new samples, solver ticks, scans or sounds.
- The six-second reverse interval was silent. Forward replay reproduced all 43 accepted events at the same sample offsets and levels without a solver step. The stereo waveform RMS difference was below 1e-9 in this run. The regression tolerance is 1e-6. A separate variable-pitch buffer test starts at sample 47,616, pauses and resumes. Its first samples and resumed samples matched the same buffer played from time zero.
- A comparison during development exposed first-block pitch drift when the mixer held and rescheduled the initial rate at a floating-point timestamp just past a render quantum. The wall replay RMS difference was 0.000177. The isolated `rateProbe` reproduced 0.08022 RMS error for the previous scheduling sequence on a different material at the same timestamp. Setting the rate directly on the new buffer source before starting it removed that discrepancy. Later automation and pause handling retain the mixer ramps.

The browser ran headless with GPU, WebGL and audible output disabled. Device activation, controller selection and cooldown logic were also tested with mock haptic hosts. These results do not measure loudspeaker acoustics, physical actuator response or subjective realism.
