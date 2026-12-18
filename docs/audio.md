# Audio

Import `Mixer` from `saltkit-webgl/audio`. A mixer owns one interactive Web Audio context. Keep it across scenes. Serve the project and its sounds together on localhost for offline use. The mixer contains no network dependencies and ships no sound assets.

## Recipe for a game or film

Use a decoded buffer for frequent effects or timing-sensitive dialogue. Register a stream for a long soundtrack. Start the scene in a user gesture after loading the short sounds.

```js
import { Mixer } from 'saltkit-webgl/audio'

const audio = new Mixer({ volume: 0.7 }).arm()
await Promise.all([
  audio.load('step', './sound/step.wav'),
  audio.load('line', './sound/line.mp3')
])
audio.stream('calm', './sound/calm.mp3')
audio.stream('rush', './sound/rush.mp3')

startButton.addEventListener('click', () => {
  audio.crossfade('calm', 0.6)
  startScene()
}, { once: true })

// Call after moving the camera and actors each frame.
function soundFrame(camera, domains) {
  audio.update(camera, domains.sound.scale)
}

function enterHall(actor) {
  audio.environment(0.65, 0.25)
  audio.play('step', { position: actor, refDistance: 1.5, volume: 0.55 })
  audio.crossfade('rush', 1.4)
}
```

`arm()` listens on the window for pointer, touch, click and key activation. Pass an event target to scope it, or `null` to detach it. Alternatively call `audio.unlock()` directly inside the gesture. Browser autoplay rules still apply. A permission-blocked stream retries on the next unlock. Start frequent one-shots after activation to avoid queuing them during a locked context.

Pass the same mixer to `new Director(clips, { mixer: audio })`. The director routes sound cues through `cinema` and supplies the source offset on a seek. Include the cue duration so a seek can resume it. Use `speech: true` for a spoken cue in any group.

```js
const line = {
  at: 2, duration: 1.8, sound: 'line',
  options: {
    speech: true,
    onEnded(voice, reason) {
      if (reason === 'ended') hideCaption()
    }
  }
}
```

## Playback

Times are seconds. Volume is a linear multiplier. Set headroom on the master when layering many sounds.

| Call | Behavior |
| --- | --- |
| `play(key, options)` | A fresh voice with group `sfx`, volume and pitch 1, no loop and zero offset by default. `fade` sets fade-in time. Missing assets, expired buffer cues and lower priority requests at capacity return `null`. |
| `voice.fade(level, seconds)` · `voice.stop(seconds)` | Per-voice gain and optional fade-out. Stop defaults to immediate. `onEnded(voice, reason)` runs once in a microtask after cleanup. Reasons are `ended`, `stopped`, `stolen`, `error` and `disposed`. |
| `crossfade(key, seconds, options)` | Linear transition, defaulting to a one-second looping music change. A stream starts the transition when playback begins. Reserve two voices and two stream slots for overlapping tracks. |
| `fade(group, level, seconds)` | Group gain. Music also passes through a separate ducking gain. `speech` voices reduce music to 0.28 over 35 ms. The last speech end holds the level for 120 ms and releases over 320 ms. Tune `duck`, `attack`, `hold` and `release`. |
| `volume(level)` · `mute(flag)` · `pause(flag)` | Mute keeps playback moving. Pause suspends the live context and pauses its media elements. Resume with `pause(false)`. |
| `restart(key, options)` · `stopGroup(name, seconds)` · `stopAll()` | Replace matching voices in one group, stop a group, or clear playback and the room tail while keeping the sound bank. |
| `dispose()` | Cancel loads, release media, disconnect nodes and remove gesture listeners. The mixer closes only a context it created. Use a dedicated context when injecting `context` or an `output` node because pause affects the whole context. |

`maxVoices` defaults to 48 including up to `maxStreams: 4` streams. The oldest voice at the lowest eligible priority gives way first. Defaults are 0 for effects, 1 for loops, 2 for music and 3 for speech. Override with `priority`.

## Space and time

`position` accepts an Object3D, a mutable XYZ vector or a coordinate triple. An Object3D follows its world transform. `update(camera, soundScale)` syncs the listener and emitters. Inverse distance starts at `refDistance` and uses `rolloff`, both defaulting to 1. Use `voice.occlude(0.8)` for a manual low-pass transition or supply a bounded ray test.

```js
import { Raycaster } from 'three'

const ray = new Raycaster()
const hits = []
const audio = new Mixer({
  maxProbes: 3, probeInterval: 0.1,
  obstruction(listener, source) {
    ray.ray.origin.copy(listener)
    ray.ray.direction.subVectors(source, listener)
    ray.far = ray.ray.direction.length() - 0.02
    if (ray.far <= 0) return 0
    ray.ray.direction.normalize()
    hits.length = 0
    ray.intersectObjects(soundWalls, false, hits)
    return hits.length ? 0.9 : 0
  }
}).arm()
```

Keep `soundWalls` to simple occluder meshes with current world matrices. Vectors are reused. The mixer samples at most `maxProbes` emitters per update in rotation, with a minimum interval per voice. Return 0 for clear, 1 for blocked, or skip a sample by returning nothing. Filter transitions take 80 ms by default. Pass `probe: false` for voices whose path another controller manages. A stereo voice without a position can opt into the same filter with `occlusion: 0`, then use `voice.occlude(amount)` without collapsing the stereo field.

`environment(wet, seconds)` adds a shared short stereo reverb on `wetGroups`. The first nonzero value creates the impulse response. `scaledGroups` selects which sounds follow bullet time. Both lists default to `['sfx', 'world']`. Pitch changes ramp over 25 ms for buffers. Media playback rates are clamped to 0.25 through 4. Use pause for a complete freeze.

## Loading and limits

- `await audio.load(key, url, { signal })` shares a fetch and decode for matching keys and URLs. Canceling the final subscriber aborts the request. A native decode already running keeps its slot until completion, and the result is discarded.
- `audio.add(key, buffer)` registers procedural PCM immediately. `audio.has(key)` checks residency. `audio.unload(key)` stops matching voices, cancels pending work and frees the key for reuse.
- Defaults are `parallel: 3`, `maxPending: 48` distinct requests including active jobs, `fileBytes` of 8 MiB per download and `bytes` of 24 MiB for retained PCM. Idle samples are evicted in least-recently-used order. Voices pin samples. The budget excludes in-flight decoding, browser media caches, reverb and buffers retained by application code.
- `stream(key, url)` stores the URL until playback. Use same-origin files and a server with byte-range support. Native media seeking and startup vary by browser. Streams require a live AudioContext. For OfflineAudioContext use decoded buffers and render on the offline context's clock.
- `report()` exposes voices, streams, speaking count, probes, occupied PCM bytes, evictions and load counts. `bus(group)` exposes a GainNode for an analyser tap. Attach listeners or meters once and detach them at teardown.

For long tracks, `voice.mediaTime` exposes current playback seconds while the stream is active. For decoded buffers or ended voices it returns `null`. See [Rhythm](rhythm.md) for beat scheduling and analyser taps, and [Acoustics](acoustics.md) for an optional BVH and door callback. [Synthesis](synthesis.md) creates procedural PCM, [Room](room.md) adds material-dependent shared reverb and [Soundscape](soundscape.md) manages weather, footsteps and directional emitters.

For the scheduler and cancellation tests run `node --test spec/audio.test.mjs`. Run `node tools/check-audio.mjs` for actual offline rendering and a headless Chrome activation, local WAV stream, pause, crossfade and cleanup test.

## Voice loudness trims, pre-duck and mobile safety (v2.1.0)

- **Loudness targets (AES TD1004):** Keep raw speech clips near `-23 LUFS` and
  target `-16` to `-20 LUFS` delivered integrated loudness with true peaks at or
  below `-1.0 dBTP`.
- **Per-clip trim map:** Convert offline BS.1770 measurements (`{ [key]: { lufs, truePeakDb } }`)
  with `buildTrimMap(levels, { targetLufs: -17.5, maxBoostDb: 8, truePeakCeilingDb: -1 })`
  from `saltkit-webgl/audio-preparation`, then pass the result to
  `mixer.setVoiceTrims(trims)` (or the `voiceTrims` constructor option). Trims
  are clamped to `[-24, +24] dB` and applied cleanly without altering `Mixer`'s
  existing routing or stream pool.
- **Pre-duck & limiter preset:** Call `mixer.preDuck(0.08)` just before a
  spoken cue to pull music down ahead of the first syllable (it releases
  automatically if no speech voice starts). `TRUE_PEAK_LIMITER_PRESET` exports
  the measured voice-bus fallback compressor parameters (`-6 dB`, `2 dB` knee,
  `20:1`, `1 ms / 150 ms`, `+3.06 dB` makeup) when a project adds a dedicated
  speech bus limiter.
- **iOS / Safari verification matrix:** Whenever routing `HTMLAudioElement`
  through Web Audio (`MediaElementAudioSourceNode`), gate on same-origin URLs
  (no cross-origin HTTP 302 redirects) and `ctx.state === 'running'`, pause
  routed elements on `statechange` (`suspended` / `interrupted`), resume on
  `pointerdown`, and verify on real iOS/iPadOS hardware: hardware mute switch
  ON, phone call or Siri interruption mid-cue, app switch and return, playback
  rate `1.25x`, seek, and background tab pause.
