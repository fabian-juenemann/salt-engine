# Vehicle sound

Use `VehicleSound` for the car that the listener follows. It turns a live pose into a four-cylinder engine, transmission, air, surface noise, sliding tyres and short suspension and water events. It works with a browser audio destination or a bus on an existing [Mixer](./audio.md). The default path fetches no assets. It creates no context, worklet, worker, renderer or timer.

## Start and stop

Unlock audio inside a user gesture in the host. Construct one controller per followed car. Pass it the same current pose you use to draw the car. A reused object is safe. The controller reads the numbers it needs during `update`.

```js
import {VehicleSound} from 'saltkit-webgl/vehicle-sound'

const car = new VehicleSound(mixer.context, {
  destination: mixer.bus('vehicle'),
  volume: 0.7
})
const pose = {}
function frame(vehicle, interior) {
  vehicle.sample(pose)
  car.update(pose, {interior})
}
function menu(open) {
  car.pause(open)
}
function leave() {
  car.dispose()
}
```

With a standalone unlocked `AudioContext`, use `new VehicleSound(context)`. The destination defaults to `context.destination` and must belong to that context. Volume is a linear gain from 0 to 1. Its default is 0.7. A zero-volume controller allocates no graph.

Call `update` once per display frame after stepping the simulation. Native audio parameters smooth between readings on the audio clock. Calls on a suspended live context do not queue playback. A new update after activation starts the graph. The optional `interior` value defaults to false on each call. The interior setting damps upper frequencies and emphasizes the engine block. For a live blend with music or speech, adjust the mixer bus.

Use `pause(true)` before hiding the scene, entering a menu or suspending a shared live context. This fades the output and schedules all sources to end after 28 ms. `pause(false)` waits for the next pose, so a car that moved while hidden does not play obsolete impacts. A host should forward its visibility changes. `dispose()` disconnects owned nodes immediately and can be called twice. It leaves the host context and destination intact.

## Pose contract

Use signed forward speed in metres per second and engine speed in revolutions per minute. At 1,800 RPM a four-stroke four-cylinder engine has 30 crank revolutions, 15 complete engine cycles and 60 firing events per second. A zero RPM value shuts down motor layers while a coasting car can still make tyre and wind noise.

| Pose field | Meaning |
|---|---|
| `speed`, `lateral` | Longitudinal and lateral velocity in m/s. Magnitude drives wind and rolling sound. |
| `rpm`, `gear` | Engine speed clamped to 0 through 12,000 RPM. Reverse uses -1, neutral uses 0. A shift briefly reduces intake load. |
| `throttle`, `brake`, `handbrake`, `acceleration` | Pedals from 0 to 1 and forward acceleration in m/s². These estimate engine effort and overrun. |
| `time`, `vy` | Simulation seconds and vertical speed in m/s. Backward jumps and gaps over 250 ms discard transient history. Time defaults to the audio clock. |
| `wheels` | Up to four contacts, in front left, front right, rear left, rear right order. A missing wheel contributes no road sound. |

Each wheel uses `load` in newtons, `compression` in metres relative to the resting position, `grounded`, `omega` in rad/s, signed `slip` ratio, `angle` in radians and `skid` from 0 to 1. A contact with zero load or `grounded: false` contributes no surface sound. A supplied wheel without a load defaults to 3,500 N. Abrupt suspension travel, landing, fast load changes and rough surface boundaries can excite the body. Negative stroke is a quieter rebound.

The built-in [road surface](./road-surface.md) profiles supply `roughness`, `loose`, `softness` and `grip`. The current contact values take priority, preserving feathered boundaries. Unknown materials inherit asphalt defaults. Surface colour uses asphalt, concrete, cobble, paint, steel, gravel, dirt, grass, leaves, sand, mud, snow and ice. Hard contacts emphasize narrow rubber noise. Loose contacts excite short grains and body rumble. Wheelspin can sound at zero forward speed.

Provide `wetness` as a fraction and `water` as metres of standing water. A moving wheel crossing 2.5 mm can trigger an entry sound. It must leave the puddle or reach 0.9 mm or less before a further entry. Sustained spray continues while the tyre is wet. The first pose establishes the current state without firing an entry or landing. Each texture has one stereo position based on the relative contact contributions. The vehicle uses +Y up, +Z forward and +X left. The left tyres contribute negative Web Audio pan.

## Optional recorded idle

The local [sound library](./sound-library.md) has a loop-ready `car-engine-idle` recording. Borrow the decoded buffer after `library.unlock()` succeeds. Given a running library and a host function that runs until the driver leaves, use the following lifetime.

```js
import {VehicleSound} from 'saltkit-webgl/vehicle-sound'

async function drive(library, runUntilExit) {
  const mixer = library.mixer
  if (!mixer || !library.ready) throw Error('Unlock audio first')
  const lease = await library.acquire('car-engine-idle')
  let car
  try {
    car = new VehicleSound(mixer.context, {
      destination: mixer.bus('vehicle'), idle: lease.buffer, idleRpm: 780
    })
    await runUntilExit(car)
  } finally {
    car?.dispose()
    lease.release()
  }
}
```

`idle` accepts a borrowed loop-ready mono or stereo `AudioBuffer`. The recorded layer fades between 1,000 and 1,830 RPM. Its playback rate is limited to 0.70 through 1.53 times the reference. `idleRpm` accepts 300 through 2,500 RPM and defaults to 780. The library owns its PCM. Releasing the last lease permits eviction and explicit `library.release('car-engine-idle')` relinquishes that library's entry.

## Diagnostics and limits

`report()` returns a snapshot. Call it when displaying diagnostics. The normal update path reuses its working values.

- `running`, `paused`, `disposed`, `voices`, `nodes` and `events` describe the graph. A standard running graph has 10 continuous sources, including one modulation source. The optional idle adds one. Up to four contact, water and shift sources can overlap. An immediate resume can overlap one fading graph for 28 ms. The host bus is excluded.
- `pcmBytes` counts the generated sample buffers shared by controllers in the same context. Count this once per context. `bankUsers` counts owners. The shared buffers stay warm on pause. `idleBytes` is the borrowed recording and may already be included in the library budget. Browser oscillator tables, native nodes and JavaScript storage are outside these counters.
- `updates` counts accepted poses and `changes` counts tracked parameter writes. `impacts`, `splashes` and `shifts` count admitted one-shots. The graph limits closely spaced hits and leaves space for water and gear changes. `events` is the number of active one-shots awaiting their native end callbacks.
- `firingHz`, `rpm`, `gear`, `load`, `coast`, `motor`, `cutoff`, `speed`, `grounded`, `roughness`, `wetness`, `water`, `slip`, `wind`, `road`, `grit`, `spray`, `skid` and the four corresponding `Pan` values describe the last targets. Measure actual loudness separately at the destination.

This is a perceptual approximation for a single followed car. The two periodic spectra share one firing phase. A third path modulates filtered air noise at the same firing rhythm. The vehicle model supplies actual motion. The audio model estimates load and uses a nominal 0.367 m wheel radius for stationary wheelspin. It does not solve cylinder pressure or exhaust acoustics. It provides driver-relative stereo, with centred fallback when the browser lacks a stereo panner. Use [TrafficSound](./traffic-sound.md) for spatialized background traffic. Allow headroom at the host bus when mixing music, other vehicles and custom recordings.

## Verification

Run `node --test spec/vehicle-sound.test.mjs` for fixture tests of motion, contact, all surface profiles, lifetime, memory sharing and failure cleanup. Run `node spec/vehicle-sound.test.mjs --offline` to include a native stereo render in Chrome with GPU and audible output disabled. The offline check uses the repository's existing browser test tools.

On 13 December 2026 the local 48 kHz offline test produced the following linear RMS values on the left channel. Levels use volume 1, no optional idle and no external effects. For the tyre tests the engine was off at 22 m/s. The dry and wet cases share the same speed. In the wet case the water reached only the left wheels.

| Test | RMS |
|---|---:|
| Synthetic 780 RPM idle | 0.0458 |
| Dry asphalt | 0.0286 |
| Asphalt with water on the left | 0.0382 |
| Gravel | 0.0518 |
| Sliding on dry asphalt | 0.0482 |

The wet right channel measured 0.0299. At 6,400 RPM and 42 m/s, the RMS of adjacent sample differences fell from 0.0206 outside to 0.0101 inside. This is a simple high-frequency indicator. The generated buffer total was 184,848 bytes. A steady fixture caused zero additional parameter writes across 1,000 updates. These tests check signal behaviour and lifecycle. They cannot establish perceived realism or performance on another device.

## Design references

- [VDrift's vehicle sound controller](https://github.com/VDrift/vdrift/blob/master/src/carsound.cpp) separates wheel contacts and surface-specific sounds. Its suspension section is marked unfinished. This implementation computes stroke and load transients directly from the incoming poses.
- [The Wreckfest Wwise guide, pages 6 and 14](https://www.audiokinetic.com/media/blog/LoopBasedCarEngineDesign/vehicle_audio_modding_guide_for_wreckfest-Wwise2019_2_9.pdf#page=6) explains the independent roles of load and RPM. The engine here uses those axes to shape procedural layers.
- [Antonio-R1's browser engine sound generator](https://github.com/Antonio-R1/engine-sound-generator) illustrates separate intake, block and outlet paths. The current module uses native [PeriodicWave oscillators](https://developer.mozilla.org/en-US/docs/Web/API/OscillatorNode/setPeriodicWave) and [time-constant smoothing](https://developer.mozilla.org/en-US/docs/Web/API/AudioParam/setTargetAtTime).
- [Kraftaggregat's CC0 Car Engine recording](https://freesound.org/people/Kraftaggregat/sounds/737642/) is the source of the optional local idle and the timbre reference. A Hann-windowed spectrum of the local 48 kHz mono idle cut showed peaks near 25.6 and 52.0 Hz. The default 780 RPM is a tuning estimate under a four-cylinder assumption. The recording has no measured RPM metadata.

These references informed the design. No external implementation code or recordings are embedded in the module. It directly reuses the local `roadSurfaces` and math utilities. A pair of damped resonances and a filtered noise envelope use the same noise buffer as the running engine to generate the suspension, gear and water transients.
