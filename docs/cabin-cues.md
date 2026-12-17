# Cabin cues

Trigger a relay click on each visible indicator edge and one rubber sweep per wiper half-stroke, with two small mono clips generated on demand.

Use these opt-in cues in a truck, tram or any cabin that has a moving windscreen. The caller owns an [audio mixer](audio.md), starts it in a user gesture and updates the glass before asking for sound.

```js
import {createCabinCues, indicatorPulse} from 'saltkit-webgl/cabin-cues'

const cues = createCabinCues({group:'tram-cab', gain:.8})
function updateCab(mixer, pane, dashboard, side, seconds) {
  dashboard.blink.value = indicatorPulse(side, seconds)
  cues.update(mixer, pane, side, seconds)
}
```

## Control

- Pass the [windscreen](windscreen.md) handle or an object with `stroke` and `strokeDuration`. Use 1 for the outward stroke, -1 for the return and 0 for rest. Give the duration of a half-stroke in seconds. A null pane disables sweeps.
- Use -1, 0 or 1 for the indicator side. Feed the same simulation time to the dashboard and audio. Set `hz` in the options and pass that same third argument to `indicatorPulse` for another blink rate.
- `cues.stop()` fades only the configured group and resets its event state. Reserve a separate group per active cab. A null, closed, paused or muted mixer also stops the cues. `dispose()` closes this controller, leaving the mixer and cached clips with their owner. `report()` counts successful clicks and wipes.

## Cost and limits

The default keys are `cabin-relay` and `cabin-sweep`. Adjust `relay` and `sweep` to share existing clip keys. A custom sweep should last 0.5 s at normal pitch. The [playback rate](https://developer.mozilla.org/en-US/docs/Web/API/AudioBufferSourceNode/playbackRate) tracks the physical stroke. The click uses two pitches for contact and release.

A missing clip is drawn once into a mono [Web Audio buffer](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/createBuffer) at 12 kHz. Both together take 27,168 bytes of sample storage. A mixer with insufficient free sample space skips the missing cue. The mixer enforces its normal voice budget. Updates sample the current direction and flash. Very large time steps can skip intermediate edges.

Run `node --test spec/cabin-cues.test.mjs` to check cache reuse, muted startup, phase, pitch, low memory and ownership.
