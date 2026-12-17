# Procedural Industrial Foley & Percussion (`saltkit-webgl/foley`)

Zero-latency offline WebAudio synthesizer for tactile mechanical foley and beat-grid industrial percussion - no audio files required, routes directly through `Mixer` (respecting `mixer.muted` and master volume), and couples straight to `GrabRig` detents and velocity.

## Quick Start

```js
import { IndustrialFoley } from 'saltkit-webgl/foley'

const foley = stage.own(new IndustrialFoley({ mixer: audio, volume: 0.7 }))

// 1. Tactile detent clicks, slams & shatter impacts:
// Voices: 'anvil' | 'piston' | 'concrete' | 'latch' | 'hydraulic' | 'steam' | 'sub'
const handle = grab.add(dialGroup, {
  mode: 'dial', detents: [0, 0.33, 0.66, 1],
  onDetent: () => { shake.impact(0.14); foley.hit('latch', 0.7) }
})

// 2. Continuous velocity-coupled metallic/concrete/hydraulic scrape inside stage.start(dt):
foley.scrape(handle.speed, { material: 'steel' }) // 'steel' | 'concrete' | 'hydraulic'

// 3. Optional beat-grid industrial machine percussion:
foley.startBeat({
  bpm: 116,
  pattern: ['piston', null, 'latch', 'anvil', 'piston', 'steam', 'latch', 'concrete'],
  intensity: 0.5
})
```

## Notes
- Lazily connects to `mixer.context` (or creates an `AudioContext` on first user gesture), so it never throws in headless Chromium or Node tests.
- Call `stage.own(foley)` so beat timers and audio nodes dispose cleanly on shutdown.
