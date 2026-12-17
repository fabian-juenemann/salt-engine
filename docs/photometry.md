# Sunlight, lamps and exposure

`Photometry` converts a JSON lighting description to a snapshot for [Salt surfaces](./lighting.md) and Three.js materials. Use metres for world coordinates and +Y for up. This example describes a low sun and two practical lights over a worktop.

```json
{
  "sun": {"altitude": 6, "azimuth": 235, "cloud": 0.8, "lux": 450, "skyLux": 110},
  "lights": [
    {"type": "point", "position": [2, 1.8, 0], "lumens": 800, "kelvin": 2700, "radius": 0.04},
    {"type": "spot", "position": [0, 3.2, 0], "direction": [0, -1, 0],
     "candela": 900, "kelvin": 4000, "inner": 0.35, "outer": 0.55}
  ],
  "meter": [0, 0.8, 0],
  "ev100": 7
}
```

Pass the parsed JSON object as `description`. Run this setup once per lighting change.

```js
import { Photometry } from 'saltkit-webgl/photometry'
import { Lighting } from 'saltkit-webgl/lighting'
import { LocalLights } from 'saltkit-webgl/local-lights'

const plan = new Photometry(description)
console.log(plan.meterLux, plan.ev100, plan.scale)
console.log(plan.luxAt([0, 0.8, 0], 'three'))

// For MeshStandardMaterial, MeshPhysicalMaterial and imported glTF meshes.
const nativeLights = plan.three()
scene.add(nativeLights)

// For Lighting.surface and its shared uniforms.
const slots = new LocalLights(2, { spot: true })
const lighting = new Lighting({ lamp: slots })
plan.apply(lighting)
```

Use either integration alone or both for a mixed scene. Keep the native group at the world origin with identity rotation and scale. The group contains lights and their targets. Remove an old group before adding another, then call `dispose?.()` on each former light. Shadows are opt-in. For Salt, create the slot bank before creating materials. Allow one slot per local light, up to 16. Enable spot support if a slot will ever use a cone. Omit the bank for a sun-only scene.

`plan.apply(lighting, slots)` updates the existing vectors and colours. It replaces the sun, sky, ground, air tint, cloud and daylight values and switches unused slots off. Omitting `sun` clears the daylight contribution. Apply this after any weather update that writes those uniforms. Keep your environment, probes and emissive materials in compatible scene units. Dispose of the owning `Lighting` when finished.

## Choosing units

- **Sun.** `altitude` is degrees above the horizon. `azimuth` starts at -Z and turns towards +X in degrees. The resulting direction points towards the sun. `lux` is direct illuminance on a plane facing it. The horizontal reading adds `skyLux` to `lux × max(0, sin(altitude))`. The direct term vanishes below the horizon. Set `skyLux` explicitly for twilight.
- **Daylight estimate.** With no lux overrides, a clear zenith gives 105,000 lx direct and 20,000 lx diffuse. At full cloud cover it gives 0 and 10,000 lx. For positive solar height `h = sin(altitude)`, the estimates are `126000 h / (0.2 + h) × (1 − cloud)²` and `(20000 − 10000 cloud) h`. These are scene defaults informed by [Filament's daylight examples](https://github.com/google/filament/blob/main/docs/Filament.md.html). They omit location, atmospheric transport and occlusion. Ground fill assumes 20% reflection.
- **Point.** Supply exactly one of `lumens` and `candela`. An isotropic lamp emits `4π × candela` lumens. An 800 lm bulb delivers about 63.7 lx on axis at 1 m and 15.9 lx at 2 m.
- **Spot.** `direction` points out of the lamp. The half angles `inner` and `outer` are radians, with `0 ≤ inner < outer ≤ π/2`. Defaults are `outer = π/4` and `inner = 0.74 × outer`. The peak intensity is `lumens / (π × (2 − cos(inner) − cos(outer)))`. This integrates the smooth falloff in cosine space used by [Three's shader](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lights_pars_begin.glsl.js) and Salt. [Three's SpotLight.power](https://github.com/mrdoob/three.js/blob/r187/src/lights/SpotLight.js) uses a fixed π convention. Read `plan.lights[i].lumens` for the input flux and `candela` for the on-axis intensity.
- **Temperature.** `kelvinColor(k)` uses the [Kang 2002 chromaticity approximation](https://colour.readthedocs.io/en/latest/generated/colour.temperature.CCT_to_xy_Kang2002.html) between 1667 K and 25000 K. Linear sRGB channels are clipped at zero and normalized to unit luminance. Channels can exceed one. The local default is 3000 K. A colour temperature alone cannot model a lamp's spectrum.

The units and spot geometry follow the [glTF punctual light conventions](https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_lights_punctual/README.md). This JSON is a Salt-specific input format.

## Exposure and diagnostics

Use a fixed `ev100` to compare lamp powers. `cameraEV100(16, 1 / 128, 100)` returns 15. Omit `ev100` to use the unobstructed horizontal incident reading at `meter`, defaulting to the world origin. The meter ignores sources at or below its plane. Following [Filament's exposure convention](https://github.com/google/filament/blob/main/filament/src/Exposure.cpp), the automatic setting is `log2(meterLux / 2.5)`, falling back to EV 0 for a dark reading. This is a one-time estimate. Place the meter where the subject receives light.

`scale = 2 ** (compensation - ev100) / 1.2`. One positive stop of `compensation` doubles all source contributions. The generated lights already contain this scale in their `intensity`, for both SDR and HDR. Keep `saltExposure`, lens exposure and renderer exposure at one for a neutral comparison. Leave the lens meter disabled for fixed comparisons. Tone mapping can compress a change in linear brightness.

`luxAt(position)` uses inverse-square falloff and a hard cutoff at `range`. Zero or omitted range means unlimited. Use `'three'` or `'salt'` as the second argument to include that shader's distance clamp and smooth cutoff. Salt also supports a softening `radius`, default zero. These readings omit shadows, surface reflectance, indirect transport and post-processing. They describe the light incident on a virtual meter, independent of screen brightness.
