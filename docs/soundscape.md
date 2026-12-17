# Weather, movement and directional sound

Import `Soundscape` from `engine/soundscape.js`. It shares a [Mixer](audio.md), synthesizes its own short effects and ambient loops, and accepts additional mixer assets. Every layer is silent until `start()` succeeds. The listener is a virtual camera. This code never requests microphone input.

## Poolside recipe

```js
import { Mixer } from './engine/audio.js'
import { Soundscape } from './engine/soundscape.js'

const mixer = new Mixer({ volume: 0.3 })
const scene = new Soundscape(mixer, { id: 'pool', stride: 0.72, material: 'tile' })
scene.prepare()
scene.update(0, { listener: camera, rain: 0.35, wind: 0.16 })

soundButton.addEventListener('click', async () => {
  if (scene.running) scene.stop()
  else await scene.start()
  soundButton.setAttribute('aria-pressed', String(scene.running))
})

// Call this after walking and moving the camera.
function frame(dt, metersWalked, roofCoverage, waterAtFeet, earDepth) {
  scene.update(dt, {
    listener: camera,
    distance: metersWalked,
    shelter: roofCoverage,
    water: waterAtFeet,
    underwater: earDepth
  })
}

function entrySplash(worldPoint, strength) {
  scene.splash({ position: worldPoint, strength })
}

function dispose() {
  scene.dispose()
  mixer.dispose()
}
```

All weather inputs range from zero to one and persist until changed. Frame time uses seconds. `distance` is the horizontal travel since the previous frame, in meters. Omit it for manual timing and call `scene.step({ position: foot, material: 'wood' })` from an animation contact event. The automatic stride emits at most one footfall per update. A time gap over 0.3 seconds or travel beyond 1.6 strides resets the accumulator. The two feet alternate pitch slightly.

| Control | Response |
| --- | --- |
| `rain`, `wind` | Raise the corresponding stereo layer. Rain also adds a small amount of wetness to uncovered ground. |
| `shelter` | Muffle weather and reduce the rain hitting the ground. |
| `water` | Increase shoreline noise and mix a splash into footfalls. Standing water keeps the listener's ears clear. |
| `underwater` | Shift to a low-pass wash, lower steps and damp managed emitters and the static background. UI and dialogue on other mixer voices remain clear. |
| `material` | Select `tile`, `stone`, `wood`, `metal`, `glass` or `cloth`. Sets the step timbre, pitch and level. |

`soundProfile(conditions)` returns the controller's target levels and filter amounts. These are artistic profiles. `water` and `underwater` should be mapped from scene geometry or a simulation.

## Project a source through an opening

```js
const doorway = { position: [-2, 1.3, -1], open: 1 }
const voice = scene.emit('machine', {
  position: machine,
  direction: machine,
  directivity: 0.75,
  portal: doorway,
  material: 'wood',
  volume: 0.45,
  loop: true
})

// Update the opening in place. The controller reads it each frame.
doorway.open = 0.2
voice?.stop(0.25)
```

Register `machine` with `mixer.add()`, `mixer.load()` or `mixer.stream()` first. `emit` returns the mixer's voice or null. Use an Object3D, a world XYZ vector or a coordinate triple. A directional Object3D radiates along local negative Z. The rear gets quieter and darker as `directivity` increases. The barrier `material` sets transmission and filter depth, independently of the ground material. The controller owns gain and filter updates on managed voices.

For an open portal, the panner lies on the listener-to-door ray at the full listener-to-door-to-source distance. Directivity follows the source-to-door leg. A closed portal returns attenuated sound from the source direction. A manually supplied portal always takes precedence. For automatic routing pass a prepared [AcousticScene](acoustics.md) as `acoustics` in the constructor. Its trace returns a snapshot of the chosen door center as `via`. Reuse the same scene for many emitters. No BVH dependency is required for manual routing.

`soundTransfer(listener, source, options, out)` exposes the math independently. Supply an explicit `portal` or an existing `trace` result. The returned `position`, `path`, direct `distance`, linear `gain` and `occlusion` can drive another mixer. Omit `out` for an independent snapshot. In a loop, pass the previous result or a mutable object as `out` to reuse both it and its position vector. Keep this vector separate from all input coordinates. This is a one-opening approximation. [SoundPropagation](propagation.md) adds travel delay and room transitions. Multi-room reflection paths and diffraction are outside the model.

## Timing, memory and ownership

- `prepare()` bakes nine 16 kHz buffers during loading. Their total is 1,974,400 bytes. It checks free mixer PCM first to preserve existing assets. Use a distinct `id` per controller. Keys beginning with that id and a colon belong to the controller. A supplied `seed` selects repeatable procedural variation.
- Call `await scene.start()` in the user's sound gesture. It unlocks the existing mixer and prepares missing buffers. The first activation of each weather layer starts one looping voice. The controller fades a silent layer down and keeps it synchronized until stopped.
- `update(dt, frame)` synchronizes the camera through `mixer.update()` once while running. Avoid a second camera update for the same frame. An emitter uses `probe: false` on its mixer voice because the controller probes the physical endpoint. The default `maxEmitters` is 24. Up to `maxProbes` of 2 traces are issued per update in rotation with `probeInterval` of 0.08 seconds. A new emitter can use a remaining probe immediately.
- `scene.bed(key, seconds, volume)` crossfades a previously registered loop or stream. Defaults are 0.6 seconds and 0.65 volume. Pass null to fade back to the procedural layers only. This static bed and the weather loops have separate groups. Footsteps, splashes and spatial emitters use `world` by default, which can feed [RoomReverb](room.md).
- `step` and `splash` accept an optional `position` and a `strength` between zero and one. Movement and playback events are ignored while paused. Use the mixer's master mute and pause controls for the entire project.
- `stop(seconds)` fades just this controller's voices, default 0.08. Pass zero for an immediate stop. Use the same controller for the next opt-in. `dispose()` also unloads the generated buffers and leaves application-owned assets and the mixer intact.
- `report()` returns active voices, managed emitters, probe count, cumulative step and splash counts, running state and the current profile.

Run `node --test spec/soundscape.test.mjs` to verify state, materials, movement and portal paths. Run `node tools/check-room.mjs` to measure channel direction, spectral changes under a roof and underwater, and silence after a stop in Chrome's OfflineAudioContext.
