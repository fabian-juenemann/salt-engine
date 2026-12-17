# SpatialInstrument

Play positional, pitch-shifted samples with optional stereo metering, lazy room reverb and an audio-clock note recorder.

Use this optional module for a playable installation, a sound puzzle or a live performance. Construct it from a user gesture. The default instrument owns a dedicated AudioContext. Supplying a context or an output leaves its lifetime with the caller.

```js
import {SpatialInstrument, NoteLoop} from 'saltkit-webgl/spatial-instrument'

const keys = new SpatialInstrument({
  bytes:1024**2, maxVoices:8, meters:true, binaural:true, idleAfter:.4,
  rooms:{gallery:{material:'brick', size:[8,5,16], wet:.24, maxSeconds:2}}
})
keys.register({chime:{kind:'tone', frequency:440, decay:.3, release:.8}})
if (await keys.mixer.unlock()) {
  keys.enter('gallery', 0)
  keys.play('chime', {position:[1,.8,-2], pitch:1.5})
}
```

## Instrument and memory

- Mixer options such as `bytes`, `maxVoices`, `obstruction` and `maxProbes` go to the owned [Mixer](audio.md). Update it once per animated frame with `keys.mixer.update(camera)` for moving emitters and listener probes. A compressor after the dry signal and room return uses a -14 dB threshold, 5 dB knee, 8:1 ratio, 3 ms attack and 180 ms release. Leave headroom for layered notes.
- `register(recipes, {render})` stores named recipes. The default renderer is [synthesize](synthesis.md). A custom renderer receives the context and recipe and returns an AudioBuffer. For example, supply [stringBuffer](string-voice.md) for plucked strings. First use builds the sample synchronously. Prewarm a key, a list or all sounds with `prepare(key)`, `prepare(keys)` or `prepare()` before timing-critical attacks. Keep the sum of rendered samples within the configured dry budget. Registered names cannot collide.
- `play(key, options)` takes Mixer playback options. `late` is elapsed real seconds since the intended attack. The inserted source offset is multiplied by pitch and capped at `maxLate` (default .045 seconds), since the [source offset](https://developer.mozilla.org/en-US/docs/Web/API/AudioBufferSourceNode/start) follows the sample's own timeline. The result is a Voice or null when the voice limit or sample bounds prevent a start.
- `headphones(true)` warms [HRTF panning](https://developer.mozilla.org/en-US/docs/Web/API/PannerNode/panningModel) once and applies the model to new positional voices. Existing tails retain their panning model. Use false for equal-power stereo.
- Room descriptors use [RoomReverb](room.md) settings plus a wet gain. The constructor estimates stereo Float32 memory at device rate. Default `roomBytes` is the larger of 2 MiB and three seconds of stereo. `enter(name, seconds)` bakes each response once on first use and crossfades. The `sfx` and `score` groups share the room. Pass null for dry output. The room remains null if no descriptors are supplied.
- `meters:true` adds [AudioScope](audio-scope.md) with two post-compression [Envelope](rhythm.md) meters. Call `update(nowSeconds)` on each meter when visible. The optional `idleAfter` delay applies only to a dedicated context. The last note starts a silent audio-clock deadline covering the longest room response, compressor tail and idle delay. A new play cancels it. Set `running(true)` during sequences with intentional rests, then `running(false)` when stopped. Automatic [suspension](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/suspend) pauses the context clock. A later interaction can require another unlock. Send all notes through the instrument for automatic idle detection.
- `fade(seconds)` fades the instrument groups. `clear()` stops voices immediately, detaches metering and deselects the room without discarding the bank. `dispose()` closes only an owned context and releases the graph.

## Record a phrase

```js
const pattern = new NoteLoop({
  length:4, bpm:112,
  onBeat(event, pitch, late) {
    if (pitch !== undefined) keys.play('chime', {pitch, late})
  }
})
pattern.begin()
function tap(pitch) {
  keys.play('chime', {pitch})
  if (pattern.record(pitch)) keys.running(true)
}
function update(dt, nowSeconds) {
  pattern.advance(dt, nowSeconds, keys.context)
}
```

`begin()` clears the previous phrase and records one supplied value per beat. `record(note)` returns true on the last tap. Stop recording then. That final note already sounded, so the first recorded value returns on the next beat. `clear()` removes the pattern. Without a complete recording, `onBeat` receives undefined as its note and can use a fallback melody.

The defaults are eight notes, 96 BPM, two subdivisions and at most two catch-up steps. Change `bpm` without resetting phase. The underlying Rhythm uses beat units. Callbacks receive lateness separately in seconds. Use `onStep(event, late)` for subdivisions and `onPulse` with a shared PulseGate for visual effects. `advance(dt, nowSeconds, context?)` uses the audio clock between frames and falls back to elapsed simulation seconds when no context is supplied. Call `resetClock()` after pausing or `seek(beat, includeAt)` for an explicit restart.

Run `node --test spec/spatial-instrument.test.mjs spec/sound-loom.test.mjs` for first-note panning, sample identity, tail-aware suspension, budget handling and loop timing.
