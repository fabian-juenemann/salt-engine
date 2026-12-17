# `nature` - Three.js-Ready Living Sky, Weather, Wind, Water & Terrain

Drop living skies, storms, swaying wind foliage (with swaying shadows!), reflective ponds/puddles, and sculpted organic terrain into any `createStageRig()` scene in 1-3 lines:

```js
import {
  createStageRig, makeLivingSky, makeStorm, makeWindy, makeWaterPlane, makeTerrain, makeSandMaterial
} from 'saltkit-webgl/create';

const rig = createStageRig({ canvas, look: 'golden-hour', air: 'shafts' });
const sky = makeLivingSky(rig, { mode: 'clouds', cover: 0.6 });
const terrain = makeTerrain({ preset: 'dunes', size: 220, height: 10, material: rig.stage.own(makeSandMaterial()) });
rig.scene.add(terrain.mesh);
const water = makeWaterPlane(rig, { kind: 'puddles', size: 60, y: 0.03, puddles: 0.45, rainRings: 0.6 });
const storm = makeStorm(rig, { kind: 'rain', intensity: 0.55, ground: terrain.heightAt });
makeWindy(grassGroup, { stage: rig, strength: 0.3, height: 1.8 });
```

- `makeLivingSky`: `'clouds' | 'storm' | 'aurora'` (`CloudSky` / `Aurora` + optional `SkyBolt` HDR lightning).
- `makeStorm`: `'rain' | 'snow' | 'thunderstorm'` (GPU particles + optional `terrain.heightAt` ground splashes).
- `makeWindy`: organic `onBeforeCompile` wind sway + matching swaying `customDepthMaterial` shadows on any Three.js `Mesh`/`InstancedMesh`/`Group`.
- `makeWaterPlane`: `'pond' | 'puddles'` with real `PlanarReflection`, Fresnel, multi-wave ripples & rain rings.
- `makeTerrain`: `'dunes' | 'hills' | 'canyon' | 'plateau'` with exact `heightAt(x, z)` and `normalAt(x, z)`.
