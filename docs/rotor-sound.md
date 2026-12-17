# Rotor sound

Give fans and propellers a speed-dependent blade tone and turbulent airflow using a shared mono buffer, with an optional separate warning channel.

## A ventilation fan

The first click opens the device and starts a five-blade fan. Further clicks change the spin rate. The host owns the context and releases the graph on page exit.

```js
import {RotorSound} from 'saltkit-webgl/rotor-sound'

const button = document.createElement('button')
button.textContent = 'Change fan speed'
let context, fan, fast = false
button.onclick = async () => {
  context ??= new AudioContext()
  await context.resume()
  fan ??= new RotorSound(context, {blades: 5, volume: .45})
  fast = !fast
  fan.update({rpm: fast ? 1420 : 830, throttle: fast ? .83 : .32, pan: -.3})
}
window.addEventListener('pagehide', () => {
  fan?.dispose()
  context?.close()
  context = fan = undefined
})
document.body.append(button)
```

## Wiring and units

Construct after a deliberate gesture on a live or offline context. Pass `{destination, warning, blades:2, volume:1}`. The main destination defaults to the context output. To route through a [Mixer](audio.md), pass `mixer.bus('rotor')`. A second output such as `mixer.bus('alerts')` enables the optional reed. All outputs need the same context. Blades ranges from 1 to 16. The overall gain ranges from 0 to 1.

`update(pose, view)` requires nonnegative `pose.rpm`. Known optional inputs are `throttle` and `stall` in zero to one, `airspeed` in m/s, `beta` in radians and `grounded` as a boolean. Airflow remains audible when an unpowered rotor moves through air. The warning is a sound design cue driven by supplied stall strength when airborne above 9 m/s. Keep actual flight modelling separate.

Give `pose.pan` a signed stereo offset or supply world `x,y,z` plus `view.camera` for a listener-relative projection using current world axes and camera position. For a parented camera, pass its world position. `view.interior` lowers the cutoff and blade level. `view.damage` ranges from zero to one and attenuates the rotor. Pass a reused view object to avoid allocations during continuous updates. The engine's [VehicleSound](vehicle-sound.md) can supply piston and contact sounds separately.

## Cost and limits

A new rotor starts two quiet native sources, plus the optional third for the warning. Supply the first pose immediately after construction. `report()` exposes voices, nodes, writes, shared PCM bytes, bank users and the target blade frequency. Identical frames cause no new parameter writes. The first instance on a context generates 16,381 mono noise frames at 16 kHz (65,524 bytes) and one periodic wave. Other rotors on that context reuse them. Native processing and oscillator memory are extra. Avoid dense groups of identical synchronized fans.

`dispose()` releases individual nodes and drops the shared bank after the last user. This leaves the host context and destination connected. Mute or pause through the host and dispose unused rotors. The model omits Doppler, distance attenuation and aerodynamic pressure calculations. The blade frequency is rpm times blade count divided by 60, capped below Nyquist. Very slow rotation fades out below the modeled operating range.

The harmonic design follows [blade-passage fundamentals](https://www1.grc.nasa.gov/wp-content/uploads/Propellers-and-Helicopters-Talks-1952.pdf#page=4). The browser constructs a [periodic wave](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/createPeriodicWave) and [routes its signal to the noise gain](https://developer.mozilla.org/en-US/docs/Web/API/AudioNode/connect). [Flight-simulator](https://github.com/jonnyleigh/flight-simulator) offers another public example of separating generated flight sounds. The implementation here extracts the existing laboratory sound design.

Run `node --test spec/rotor-sound.test.mjs` to check frequency, writes, direction, shared memory, warning routing and failure cleanup.
