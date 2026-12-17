# Audio controls

Throttle scene-to-audio updates, avoid redundant parameter writes and schedule short accents on the audio clock independently of the display rate.

## A ticking planetarium

This example starts on the first click and changes the pitch of each tick with the dome's rotation. The interval stays stable even when the display rate changes.

```js
import {AudioQueue, tonePulse} from 'saltkit-webgl/audio-controls'

const button = document.createElement('button')
button.textContent = 'Start the planetarium'
button.onclick = async () => {
  button.disabled = true
  const context = new AudioContext()
  await context.resume()
  let step = 0
  const queue = new AudioQueue(context, when => {
    const hz = step++ % 12 ? 250 : 500
    tonePulse(context.destination, hz, when, .09, .04)
    return .5
  }).start()
  window.addEventListener('pagehide', () => {
    queue.dispose()
    context.close()
    button.disabled = false
  }, {once: true})
}
document.body.append(button)
```

## Updating a live scene

- `new AudioCadence(interval, {carry:true, maxDelta:Infinity, immediate:false})` uses seconds. `advance(dt, force)` returns -1 between control ticks or the elapsed control time when due, including zero on an immediate or forced tick. At most one tick runs per call. `carry` retains fractional phase. Nonpositive, nonfinite and `dt >= maxDelta` samples contribute zero, avoiding catch-up bursts after a hidden tab. `reset(immediate)` clears both clocks. Use real simulation time and force a tick on crossings such as entering water.
- `const target = audioTargets(context)` gives one writer for a group of AudioParams. `target(param, value, seconds=.05, epsilon=0)` compares against the last scheduled destination and returns true for a new write. The seconds argument is a [time constant](https://developer.mozilla.org/en-US/docs/Web/API/AudioParam/setTargetAtTime). Zero cancels pending automation and sets an immediate value. Pass `{linear:true}` as the second argument to `audioTargets` for a held linear ramp with the given duration. This mode skips writes after a parameter settles at its target, preserving the shape of an ongoing sequence of ramps. Give each parameter one writer. External automation can make a cached target stale.
- `audioRamp(param, now, value, duration)` holds the current value and linearly ramps to the new value. Pass the current audio clock. It uses [cancelAndHoldAtTime](https://developer.mozilla.org/en-US/docs/Web/API/AudioParam/cancelAndHoldAtTime) when available, falling back to cancellation plus an explicit start value.
- Store `previous = fadeVoice(voice, previous, level, seconds=.125, epsilon=.002)` per voice. Begin with `undefined`. Small changes accumulate relative to the last scheduled level. Both target helpers explicitly schedule silence even inside the tolerance.
- `audioPoint(position, camera, side=0, ahead=0, out={})` copies a world point or triple. Offsets use a Three.js camera's normalized horizontal right and forward directions. Vertical rolls fall back to the projected forward axis, then world right. A scaled parent no longer scales the offset. Update its world matrix first. Omit the camera for world +X and -Z. Reuse an output object only for a moving emitter, since the mixer follows the supplied object.
- `new AudioIdle(mixer, delayMs=520)` leaves time for a release. Call `rest()` after the last sound, `wake(visible)` before the next, `cancel()` to drop the timer or `dispose()` on exit. `pending` reports the single outstanding timer. A hidden wake cancels the timer and keeps a paused mixer asleep. Visibility remains caller-owned. Choose a delay long enough for the final room tail. A Mixer pause can suspend a shared context.

## Looping ambience and early reflections

`new AudioBed(mixer, key, options)` starts an existing loop on a [Mixer](audio.md). It starts at the specified volume, defaulting to zero. Pass `occlusion:0` or a position to enable filtering. Call `set(level, loss, seconds)` for level and optional obstruction from zero to one. The default fades are .132 and .13 seconds. Changes within .002 gain and .007 occlusion are skipped, with explicit zero preserved. Use `voice` to check activity and `level` for the latest target. `dispose()` stops this voice. For a complete weather and footstep system see [Soundscape](soundscape.md).

`new AudioReflection(context, source, destination, {seconds:.046, cutoff:2650})` creates a parallel low-pass, [delay](https://developer.mozilla.org/en-US/docs/Web/API/DelayNode) and gain. Choose a separate return bus to avoid feedback. The original dry route stays intact. A delay must be positive and no longer than one second. `set(level, seconds=.065, epsilon=.003)` changes the wet gain with a target time constant. Start at silence and try a level around .15 as a listener enters cover. `dispose()` detaches the tap, leaving the host's buses available. Each active tap processes audio even when muted.

## Scheduling

`new AudioQueue(context, schedule, {ahead:.35, lead:.018, period:.14})` follows the [two-clock scheduling pattern](https://web.dev/articles/audio-scheduling). The callback receives an absolute audio time and returns seconds until the next attack, at least .001. Lookahead is at most 30 seconds and must exceed lead and period. `fill()` works manually without a timer. `start()` fills and installs a single interval when a live context is running. On suspension or interruption it clears the interval. A `statechange` listener restarts scheduling when the device resumes. `stop()` clears both the interval and the listener, `active` reports the interval and `dispose()` drops the callback. A clock exposing only `currentTime` is assumed to be running. Call `stop()` from your visibility handler if background music is unwanted. Already scheduled notes belong to the caller. A late fill skips missed time. Long device stalls may still create gaps.

`tonePulse(destination, frequency, start, length, level, type='sine')` creates one native oscillator and gain, with an 8 ms attack and exponential release. Use positive Hz and level, start in audio seconds and length above 8 ms. Both disconnect on end. Reuse a sample for dense effects. Use [BufferTrack](buffer-track.md) for seekable timelines.

No module timer or audio device runs on import. Run `node --test spec/audio-controls.test.mjs` for pacing at 30 to 144 Hz, parameter counts, delayed release, clock scheduling and cleanup.
