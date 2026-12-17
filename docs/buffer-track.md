# Buffer track

Follow a visual playhead with native Web Audio events, seek inside pitched loops and automatically close the output if visual updates disappear.

## A clock tower with three bells

This browser example bakes one strike and plays it at three pitches and stereo positions. The audio graph starts on a click and closes at the end of the animation or on page exit.

```js
import {BufferTrack} from 'saltkit-webgl/buffer-track'
import {synthesize} from 'saltkit-webgl/synthesis'

const ring = document.createElement('button')
ring.textContent = 'Ring the tower bells'
ring.onclick = async () => {
  ring.disabled = true
  const context = new AudioContext()
  await context.resume()
  const bell = synthesize(context, {kind: 'contact', material: 'metal', size: 1.3})
  const track = new BufferTrack(context, [
    {key: 'bell', start: 0, pan: -.5, pitch: .75},
    {key: 'bell', start: .5, pan: .5, pitch: 1.2},
    {key: 'bell', start: 1, pan: [.3, -.3], pitch: .9}
  ], {clips: {bell}, duration: 3})
  const origin = performance.now()
  function close() {
    window.removeEventListener('pagehide', close)
    track.dispose()
    context.close()
    ring.disabled = false
  }
  function frame() {
    if (track.closed) return
    const t = (performance.now() - origin) / 1000
    if (t >= track.duration) return close()
    track.update(t)
    requestAnimationFrame(frame)
  }
  window.addEventListener('pagehide', close)
  frame()
}
document.body.append(ring)
```

## Authoring

`new BufferTrack(context, events, options)` borrows an already created AudioContext or OfflineAudioContext. `options.clips` maps strings to decoded AudioBuffers, using a Map or a record. Retain any [sound library](sound-library.md) leases until disposal. No fetch, decode, resume or timer runs here. For a cue document with synthesized instruments, sample loading and WAV export, see [Score](score.md).

Each event needs a clip `key`. Optional fields are listed below. All times are seconds.

| Field | Default and meaning |
| --- | --- |
| `start`, `duration` | Start at zero, duration defaults to remaining audio at the event pitch. The global duration defaults to the latest event end and may extend it. |
| `pitch` | Source playback rate, .001 to 64, default 1. Independent of visual clock speed. |
| `offset`, `loop` | Start frame time in the source and whether to wrap. A non-looping source stops at its natural end. Give loops an explicit duration. |
| `gain`, `shape` | Peak 0 to 4, default 1. Shape defaults to `[.02,.75]` for end of attack and start of release, ordered as fractions of duration. |
| `pan` | A constant -1 to 1 or a pair for a linear stereo sweep. A centered event skips the extra node. Without a stereo panner the path stays centered. |
| `bus` | Required if `options.routes` is supplied. |

The default path creates a gain connected to `options.output` or the context destination. For a custom graph supply `routes` (a map of bus names to nodes on the same context) and `gate` (a dedicated common downstream gain parameter). Route all buses through it. The track writes this parameter and closes it on disposal. Keep unrelated audio off this gate. The caller retains the graph. Use `onTick(now, initial)` for occasional mix changes and `onReset()` for clearing local effect state after cutting the sound. Keep callbacks synchronous.

## Clock and cost

Call `track.update(time, {rate, paused, muted, spread, force})` during rendering. State persists apart from force. Rate defaults to 1 and zero pauses. Spread scales the pan of newly scheduled events from zero to one. Explicit `seek(time)` calls coalesce during a scrub. Continue feeding the live time after the last seek. `cut()` closes the previous schedule without changing time. Backward movement or a large difference between audio and visual clocks also triggers a cut. Time is clamped to the track, whose maximum duration is 86400 seconds.

The live defaults are `interval:.047`, `lookahead:.51`, `timeout:.73`, `seekDelay:.074` and `fadeOut:.12`. Keep `interval <= lookahead <= timeout`. The [audio clock](https://web.dev/articles/audio-scheduling) schedules attacks, envelopes, stops and a short safety fade. A playhead unchanged for over .29 seconds is treated as still. Provide regular frames during motion. If callbacks stop, the gate closes and scheduled sources still have finite stop times. Call `dispose()` at teardown to release nodes and references immediately.

An offline update fills the remaining render window in one pass. Its release uses `offlineRelease`, defaulting to fadeOut. No live debounce is applied. Long offline renders can allocate many nodes at once. Each active or future event requires one [one-shot source](https://developer.mozilla.org/en-US/docs/Web/API/AudioBufferSourceNode), one gain and an optional stereo panner. The compiled schedule stores references to the original PCM, sorts once and uses cumulative end times to skip expired ranges on seeks. Budget the event density yourself.

`report()` includes time, rate, active, still, voice count, peak live voices, ticks, scheduled events and seeks. Active indicates playhead eligibility. Scheduled voices can include future attacks and fading tails. Inspect the counters with `node --test spec/buffer-track.test.mjs spec/voyage-sound.test.mjs`.
