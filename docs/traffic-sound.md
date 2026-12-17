# Traffic and harbor audio

In Quay 17, the speaker button in the header enables audio. Press **2** and **W** to walk along the waterfront; your footsteps alternate slightly left and right, and the nearest pedestrian is audible from their direction as they pass. Press **R** to start rain: tires hiss on wet asphalt while engine tones continue to track speed and load. Press **3** to follow a car with the camera. Under the bridge, rain and wind quiet down and a brief reflection emerges. Press **1** to return to the street view.

All sounds are synthesized locally from computed waveforms and noise. Until the audio button is clicked for the first time, Quay 17 creates neither an `AudioContext` nor any sound buffers. The scene loads no audio files, and each page load starts muted.

## Vehicles in your own scene

`TrafficSound` reads the active vehicle set from [Traffic](traffic.md). Your application updates the vehicles and calls `traffic.view` before updating audio; if you already call `traffic.update(dt, position)`, the active selection is ready. The listener uses the camera's world position.

This example assumes a prepared fleet. Call `enable()` directly from a button click handler. After moving the camera, call `update` once per frame with elapsed time in seconds. The world vector used for culling is reused across frames.

```js
import { Vector3 } from 'three'
import { Mixer } from 'saltkit-webgl/audio'
import { TrafficSound } from 'saltkit-webgl/traffic-sound'

export function streetAudio(camera, traffic) {
  const ear = new Vector3()
  let mixer, road, closed = false
  return {
    async enable() {
      if (closed) return false
      mixer ??= new Mixer({ volume: 0.75 })
      if (!await mixer.unlock() || closed) return false
      road ??= new TrafficSound(mixer, {
        slots: 3, interval: 1 / 25, range: 82,
        cover: x => Math.min(1, Math.max(0, (Math.abs(x) - 65) / 6))
      }).start()
      return true
    },
    update(dt, wet, puddles, hero = null) {
      if (!road || closed) return
      traffic.view(camera.getWorldPosition(ear))
      road.update(dt, { camera, traffic, wet, puddles, hero })
    },
    pause(flag) {
      if (closed) return
      mixer?.pause(flag)
      road?.reset()
    },
    dispose() {
      closed = true
      road?.dispose()
      mixer?.dispose()
    }
  }
}
```

| Option | Behavior |
| --- | --- |
| `slots` | 1 to 8 vehicles, default 3. Each slot runs two mono sources for engine and tires. |
| `interval` | Update cadence in seconds, default 1/24. Zero evaluates on every call. A camera cut or changed vehicle selection triggers an immediate update. |
| `range` | 82 m audible range. Roll-off begins at 52% of the configured distance. |
| `cover(x, y, z)` | Overhead shelter factor from 0 to 1. Differing cover at source and listener attenuates the sound path; tire spray also fades beneath shelter. |
| `group`, `volume`, `seed` | Mixer group `road`, gain factor 0.84, and synthesis seed 1701. |
| `syncMixer` | By default the module also calls `mixer.update(camera)`. Set to `false` if your game updates the mixer centrally. |
| `wet`, `puddles` | Per-frame water film and puddle fractions between 0 and 1. Tire noise falls silent at rest. |
| `hero` | ID of the followed car from the active selection, or `null`. Receives slot priority and steady pitch relative to the chase camera. |

Slot selection weighs proximity, speed, and a small hysteresis bonus for already-audible cars. When swapping cars, the old slot fades out for at least 55 ms. Per-vehicle pitch variation is keyed to the car ID and persists even if it later returns in a different slot. A car outside the active traffic selection cannot hold a slot.

`trafficVoiceProfile` computes target voice parameters without a browser. Pass the previous result object as a second argument to reuse it across calls.

```js
import { trafficVoiceProfile } from 'saltkit-webgl/traffic-sound'

const car = { speed: 11, approach: 11, distance: 10 }
const dry = trafficVoiceProfile(car)
const wet = trafficVoiceProfile({ ...car, wet: 1, puddles: 1 })
console.assert(wet.rpm === dry.rpm && wet.tire > dry.tire)
console.assert(dry.doppler > 1)
console.assert(trafficVoiceProfile({ ...car, follow: true }).doppler === 1)
```

`speed` is given in m/s, `load` is relative engine load from 0 to 1, and `braking` marks braking phases. The engine model crossfades between gear ratios and responds to load and braking. Road spray controls tire noise level and filter cutoff. A [Doppler effect](https://openstax.org/books/university-physics-volume-1/pages/17-7-the-doppler-effect) approximation uses `343 / (343 - approach)`, where `approach` is radial closing speed in meters per second clamped to ±90 and 343 is a fixed gameplay speed of sound. With a moving camera, separate source and listener velocities collapse into a single relative velocity. Call `reset()` on abrupt camera cuts to clear derived camera velocity; switching the followed car, large time steps, and camera jumps above 38 m/s also suppress derived velocity.

## Sound architecture and lifecycle

- Two shared 1-second buffers at 16 kHz occupy 128,000 bytes of PCM. Each vehicle slot holds two sources, two gain nodes, a tire filter, a shared low-pass filter, and a constant-power stereo panner. Audio nodes persist across passes, with filters and gains ramping smoothly to new targets.
- Vehicle loops route directly into the chosen [Mixer](audio.md) group, respecting group gain, master output, and mute state. They have their own voice budget outside the mixer's `maxVoices` cap, and their pitch follows vehicle motion without extra scaling from `scaledGroups`. Use `road.stop()` to halt loops (allowing a later `start()`); `dispose()` permanently disconnects all nodes. With a shared mixer, dispose traffic audio first. A normal live context suspends its clock on pause; during offline rendering, the mixer mutes output on pause while directly connected loops continue advancing internally.
- `road.report()` returns a diagnostic snapshot: `voices` counts connected continuous loops, and `cars` lists currently assigned vehicles and their targets (briefly shrinking while a slot fades out). `actualMotorRate` reports the latest playback rate sent to Web Audio including per-vehicle variation. `examined` counts candidates scanned in the latest tick, `ticks` counts evaluations, and `assignments` counts slot assignments.
- `examples/quay-sound.js` adds stereo wind and rain, a moving waterfront source, mooring-line creaks, and dry/wet footsteps. The nearest pedestrian's heels strike at one-third and five-sixths of their gait cycle, while player footsteps follow the step counter from [Walk](walk.md). A damped reflection runs in parallel with traffic under the bridge using a single feedback-free delay.
- In Quay 17, at most six vehicle sources, three ambient beds, and four short contact sounds play concurrently. Shared PCM payloads total 804,896 bytes, excluding filter states, delay lines, and browser-internal buffers. Synthesis on first click is sliced across short tasks. Browsers supporting [silent audio output and async sink selection](https://developer.chrome.com/blog/audiocontext-setsinkid/) can connect the default output asynchronously without enumerating devices or accessing a microphone; otherwise the standard `AudioContext` is used, whose first start may briefly stall a frame.
- Mute and game pause are independent states; the scene resumes the live context only when both are inactive. Short contact triggers are discarded while paused, and a new footstep only starts on the next foot strike. `QuaySound.report()` includes directly connected loops. `startSliceMs` measures the longest synthesis slice on the app side, excluding audio-device wait time.

## Verification in the source workspace

```sh
node --test spec/traffic-sound.test.mjs
node tools/check-traffic-sound.mjs
node tools/check-traffic-sound.mjs --quay
```

The first browser run generated stereo samples at 24 kHz on December 13, 2026 under Windows using Headless Chrome 158, recorded in `checks/traffic-sound.json`. The pitch check holds speed constant; a second measurement drives the car from left to right.

| Check | Result |
| --- | --- |
| Engine component at 11 m/s | 114.75 Hz approaching, 111.0 Hz in chase view, 107.625 Hz receding |
| Pass-by | Right-channel energy: 3.7% at start, 48.9% at center, 96.1% at end |
| Switch to chase view and back | Same slot and same two sources. RMS before, during, and after chase: 0.0223, 0.0375, and 0.0224. No silent 10 ms window across transitions |
| Wet road | Engine unchanged at ~1,759 RPM. RMS of adjacent sample differences (high-frequency proxy) rose from 0.00218 to 0.01584 |
| Bridge | Sheltered wet car RMS 0.00694 vs. 0.02827 in the open. Isolated test-pulse reflection at 46 ms |
| Footsteps and boat | Right-channel energy: 63.3% and 36.7% for player steps, 4.8% for pedestrian on the left, 71.5% for mooring line on the right |
| Combined mix | Eight player steps, eight pedestrian steps, one mooring line, at most twelve active sources, peak 0.286. Held pause stayed silent |

The separate live test opened an `AudioContext` only after the click and verified the mixed signal via an `AnalyserNode`. Synchronous activation took 1.6 ms; total startup including async default-sink connection took 135.9 ms, with a longest own slice of 5.0 ms. During the first device connection, one 50.1 ms gap occurred between consecutive frames. The audio clock froze during pause, the same nine source nodes resumed afterward, and source and PCM counters returned to zero after disposal. Hardware output was muted in the test browser; this check verifies neither subjective sound quality on physical speakers nor mobile performance.

The stress test moved 256 prepared candidates over 1,800 steps at 60 Hz, yielding 183 slot assignments across 750 evaluations with three audible cars. JavaScript time for `TrafficSound.update` including the mixer averaged 0.024 ms per step, with a 95th-percentile 60-step block mean (across 30 blocks) of 0.047 ms; candidate movement and Web Audio rendering are outside this measurement. Minified separately with esbuild targeting ES2022 and compressed with gzip level 9, the traffic-sound module is 3,776 bytes.

Running with `--quay` builds the local scene with its prepared material maps and tests the combined setup at 1920 × 1080 uncapped. Results are stored in `checks/traffic-sound-quay.json` alongside the SHA-256 digest of the tested package. On AMD Radeon with Direct3D 11, the run recorded 236 frame intervals over 3.97 s including the first click, averaging 59.50 fps with at least 57 frames in every full second. After startup, it held 60.00 fps with at most 16.9 ms between frames.

In the full scene, synchronous handling of the first click took 5.2 ms, total startup with device connection took 177.8 ms, and the longest own preparation slice was 5.2 ms. A single long frame occurred during initial activation (`requestAnimationFrame` timestamps 50.0 ms apart, measured callback arrivals 65.7 ms apart), so startup can still hitch briefly despite sliced synthesis. This short sample characterizes audio startup in the scene; for sustained full-scene performance, consult the longer Quay 17 runs.
