# Rhythm and reactive sound

Use `BeatMap` for a constant tempo, `Rhythm` for scheduled events and `Envelope` for an unknown waveform. Import only the pieces needed from `engine/rhythm.js`. No Web Audio context is created by these classes.

## Sync a scene

```js
import { BeatMap, Rhythm, PulseGate, Envelope } from './engine/rhythm.js'

const map = new BeatMap({ bpm: 124, beatsPerBar: 4, offset: 0.125 })
const gate = new PulseGate(2)
const score = new Rhythm({
  map, gate, divisions: 2,
  onStep({ step, offset }) {
    if (step % 4 === 2) audio.play('tick', { offset, group: 'rhythm' })
  },
  onBar({ bar }) { updateChapter(bar) }
})
const meter = new Envelope({ gate }).attach(audio.bus('music'))

function frame(songSeconds) {
  const now = performance.now() / 1000
  score.advance(songSeconds, now)
  meter.update(now)
  lamp.intensity = 0.9 + 0.08 * gate.value(now)
}

function leaveScene() {
  meter.dispose()
}
```

Pass absolute playback seconds from the director or another transport. For a decoded track, capture `audio.context.currentTime` at playback start and subtract it from the current context time. For a stream played by [Mixer](audio.md), use `voice.mediaTime` after `voice.started` and while `voice.active`. This accounts for streaming startup delay.

The optional second clock is monotonic real time in seconds. By default it uses `performance.now() / 1000`. Share one `PulseGate` across nearby lights and camera accents. It accepts up to 2.5 triggers per second by default and clamps a requested rate to 3 Hz. `gate.value(now)` gives a smooth 65 ms rise and 255 ms release. Keep changes small. Use `onPulse` or this curve for visual accents. `onStep`, `onBeat` and `onBar` are independent timing events and can arrive in bursts.

## Tempo and transport

All indices start at zero. `offset` is the song time of beat zero, including negative values for a pickup. `map.at(time)` returns the whole beat, bar, beat within the bar, beat phase and bar phase. `map.beat(time)` returns fractional beats. `map.seconds(beat)` inverts it.

`map.quantize(time, every, mode)` rounds to multiples of `every` beats. Use 0.5 for half a beat and `map.beatsPerBar` for a bar. Modes are `ceil` by default, `floor` and `round`. Exact grid points stay put.

- `advance(time)` emits crossed steps in order, including time zero on the initial call. `divisions` is steps per beat. Every callback receives `step`, `part` within the beat, `beat`, `bar`, `beatInBar`, ideal song time `at` and nonnegative lateness `offset`. Use the offset when resuming an effect after a late frame. For sample scheduling ahead of playback, use `map.seconds()` with the Web Audio clock. JavaScript callbacks arrive at frame time.
- `maxEvents` limits a single advance to the newest 64 steps by default. `count` and `dropped` describe the latest call. At most one visual trigger is considered from the latest whole beat in that call.
- `seek(time)` repositions silently and skips the target edge. A backward advance performs a silent seek. Use `seek(0, true).advance(0)` to replay the first edge after a restart. Seeking keeps the visual cooldown.

## Audio input

`Envelope.attach(node)` taps an AudioNode with a 512-sample analyser or borrows an existing AnalyserNode. `update(now)` reads a reusable buffer of up to 2048 samples. For procedural or offline PCM, call `sample(floatSamples, now)` directly. The envelope removes DC, reports `rms`, and smooths `level` with 25 ms attack and 180 ms release. An onset needs a rise above both `floor` and the adaptive baseline scaled by `ratio`. `triggered` and `onPulse` reflect only accepted visual events.

Call `detach()` to remove the tap. `dispose()` also resets the detector and drops its callback. External analysers remain connected to their original graph. Run `node --test spec/rhythm.test.mjs` to check frame-rate independence, seeking, gating and analyser ownership.
