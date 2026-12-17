# Living Presence & Talking Sculpture Rig (`saltkit-webgl/presence`)

Give any custom Three.js sculpture, character, robot, puppet or monument alive physical presence in 5 lines: smooth gaze tracking (`lookAt` / `trackPointer`), natural breathing & blinking, audio-energy-driven jaw motion (`speak`), and comic interruption gestures (`flinch`, `nod`, `shakeHead`).

## Quick Usage

```js
import { PresenceRig } from 'saltkit-webgl/presence'

const creature = stage.own(new PresenceRig({
  head: headGroup,
  jaw: lowerBeakMesh,
  eyelids: [leftLid, rightLid],
  body: torsoMesh,
  maxYaw: 0.75,
  jawMaxAngle: 0.38
}))
creature.trackPointer(stage.camera, stage.canvas, 12)

// Interrupt when visitor drags a handle:
handle.onStart = () => creature.flinch(0.9)

// Inside stage.start(dt):
creature.speak(voiceEnergy) // 0..1 from audio-prep or live voice
creature.update(dt)
```
