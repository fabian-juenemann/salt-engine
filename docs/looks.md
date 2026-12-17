# Art-Directed Look Presets (`saltkit-webgl/looks`)

`applyLook()` sets cohesive lighting, weather, atmospheric fog and `LensPass` film grading in a single calibrated call so scenes immediately have an intentional visual palette without blowing out high-albedo concrete or fighting default noon exposure.

## Available Presets (`LOOK_NAMES`)

| Preset | Light Intent | Sun Hour / Cloud | Best For |
| --- | --- | --- | --- |
| `bleached-noon` | `desert` | 13.4 h / 0.08 | Sun-baked concrete, limestone, chalk plazas - stops highlights from clipping to white. |
| `golden-hour` | `golden` | 17.7 h / 0.22 | Long low-angle amber shadows, warm architectural depth, cinematic third-act turns. |
| `overcast-studio` | `storm` | 14.5 h / 0.82 | Neutral diffused slate daylight with calm contrast and clean material read. |
| `sodium-industrial` | `practical` | 20.6 h / 0.34 | Moody dusk-to-night industrial yards, amber work lights and deep silhouettes. |
| `midnight-cyan` | `moonlit` | 23.2 h / 0.14 | Cool nocturnal scenes where emissive blueprints, wireframes and beacons pop. |
| `monochrome-ink` | `product` | 15.2 h / 0.28 | High-contrast graphic editorial grayscale emphasizing typography and shadow planes. |

## Quick Usage

```js
import { applyLook, LOOK_NAMES } from 'saltkit-webgl/looks';
import { directLighting, syncThreeLights } from 'saltkit-webgl/light-rig';

const look = applyLook('bleached-noon', {
  rig, lens, fog, weather,
  cameraAzimuth: 20 // keeps sun raking front-left relative to your camera
});

stage.use(() => {
  syncThreeLights(rig, { sun, hemi, fog, glare: sunGlare }, {
    distance: 70,
    sunScale: look.sunScale,
    hemiScale: look.hemiScale
  });
});
```

## Starter CLI Shortcut

```bash
node salt.mjs init interactive --look bleached-noon
node salt.mjs init narrative --look midnight-cyan
```

## Notes
- `applyLook()` returns the full resolved preset object (`{ key, name, intent, hour, cloud, sunScale, hemiScale, fogColor, fogDensity, bloom, threshold, exposure, contrast, saturation, warmth, vignette, yaw }`).
- Pair `look.sunScale` and `look.hemiScale` with `syncThreeLights` so direct Three.js sunlight stays matched to the `LensPass` exposure curve.
- **Change Sun Side Quickly (`setSunSide`):** On `createStageRig()`, call `rig.setSunSide('front-left' | 'side-left' | 'side-right' | 'rim' | 'back', optionalHour)` to swing key lighting into dramatic raking side-light or rim-light in one line (also exposed as `window.__saltSetSunSide` for `capture.mjs --light-study`).
- You can cross-fade between moods inside `Director`'s `sample(t)` by transitioning `rig.transition(LOOKS[next].intent, 1.5)` and lerping `lens.warmth`, `lens.contrast`, `lens.saturation` and `fog.color`.
