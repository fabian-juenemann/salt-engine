# `light-sculpt` - Cinema Lighting & Dynamic Light Stories

Direct motivated 3-point / chiaroscuro / Rembrandt / silhouette / museum / neon lighting, practical lamps with raymarched mist halos (`HaloVolume`), procedural `SpotLight.map` gobos, and deterministic scrub-safe lighting beats in 5-10 lines:

```js
import { createStageRig, sculptLight, lightTrack } from 'saltkit-webgl/create';

const rig = createStageRig({ canvas, look: 'golden-hour', air: 'shafts' });
const lights = sculptLight(rig, {
  subject: hero,
  style: 'chiaroscuro',     // threePoint | rembrandt | chiaroscuro | rim | silhouette | museum | neon
  ratio: 3.5,               // key-to-fill contrast in EV stops
  rim: { kelvin: 8500, ev: 1.5 },
  practicals: [{ at: [3.2, 2.6, 1.5], kelvin: 2200, halo: true }],
  gobo: 'blinds',
  beam: { sweep: 0.25 }
});

const track = lightTrack(rig, [
  { at: 0, look: 'overcast-studio', practicals: 0.2 },
  { at: 4, look: 'golden-hour', ease: 'cinema', airShafts: 0.65 },
  { at: 8, cloud: 0.95, flash: 1.0 },
  { at: 12, eclipse: 0.9, practicals: 1.4 }
], { sculpt: lights });

// Scrub cleanly inside Director.sample(t) or window.__saltScrub:
track.seek(t);
```

All lights returned (`lights.key`, `lights.fill`, `lights.rim`, `lights.bounce`, `lights.goboSpot`, `lights.practicals`) are ordinary Three.js lights - tweak them directly at any time.
