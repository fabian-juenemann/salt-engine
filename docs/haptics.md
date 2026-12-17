# Optional haptics

Use one `Haptics` instance per game. Output starts disabled. Provide a visible opt-in and off switch, and keep gameplay understandable without vibration. Enabling sends no pulse. Unsupported devices can remain silent.

```js
import { Haptics } from './engine/haptics.js'

const feedback = stage.own(new Haptics({
  gain: 0.5,
  surfaces: { tile: { strong: 0.4, weak: 0.7, duration: 30 } }
}))

vibrationButton.onclick = event => {
  if (feedback.enabled) feedback.disable()
  else feedback.enable(event)
  vibrationButton.setAttribute('aria-pressed', String(feedback.enabled))
}

physics.onImpact = (speed, a, b) => {
  if (a === playerBody) feedback.impact(speed, b.material)
  if (b === playerBody) feedback.impact(speed, a.material)
}

// Call at foot contact from the animation system.
function onStep(surface, running) {
  feedback.footstep(surface, running ? 1 : 0.65)
}

stage.use(() => feedback.frame())
```

Call `enable(event)` synchronously from the user's gesture. Passing no event requires active browser user activation. A true result records opt-in when an output API exists. It cannot confirm that a compatible controller is connected or a pulse will be felt. The first compatible controller gets a dual-rumble request. Set `gamepad: 0` to select slot zero or `gamepad: false` for phone vibration only. Set `vibrate: false` to disable the phone fallback.

## Events and limits

- `impact(speed, surface)` accepts positive collision speed. Speeds up to 0.5 are ignored and 8 reaches the full profile. `footstep(surface, weight)` uses a shorter, softer pulse. Weight ranges from 0 to 1.
- Supply a string or a material with a `name`. Built-in names are `stone`, `metal`, `wood`, `dirt`, `grass`, `carpet` and `water`. Matching ignores case. Unknown names use `default`. For a custom event, call `pulse(strong, weak, durationMs)` with channel weights from 0 to 1.
- `frame()` sends at most one merged request. It keeps the maximum per channel and maximum duration. Requests expire after 180 ms. No timers run and idle frames do no device polling. The default `cooldown` is 160 ms with a 120 ms minimum. `gain` defaults to 0.6. Motor magnitudes are capped at 0.5 and duration at 48 ms. Phone fallback scales duration by the strongest channel and caps it at 24 ms.
- `stop()` clears queued feedback and attempts to stop active output. Blur, page hiding and `pause()` also stop output. Use `pause(false)` when resuming the game. `disable()` revokes opt-in and removes listeners. A rejected controller effect is never replayed later. A subsequent event may use the fallback. `dispose()` permanently closes the instance.

Tests run with `node --test spec/haptics.test.mjs`. They inject an isolated `host` with simulated devices and a controlled clock. No physical actuator is used.
