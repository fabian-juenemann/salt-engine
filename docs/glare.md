# Lens glare

`LensGlare` adds light from selected emitters to a [LensPass](lens.md). The camera's linear image receives an aperture star, a small veil and coloured internal reflections before grading, exposure and display conversion. The sun and lamps share the same camera depth. No auxiliary texture, scene pass, light sprite or CPU readback is needed.

## A sun and a street lamp

```js
import { Vector3 } from 'three'
import { LensPass, Stage } from 'saltkit-webgl'
import { LensGlare } from 'saltkit-webgl/glare'

const canvas = document.body.appendChild(document.createElement('canvas'))
canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%'
const stage = new Stage({ canvas })
const lens = stage.own(new LensPass(stage.renderer, { bloom: null }))
stage.pass = lens
const glare = stage.own(new LensGlare({ maxLights: 3 }).attach(lens))
const lights = [
  { direction: new Vector3(.26, .19, -1), color: 0xffe6c1, intensity: 6 },
  { position: new Vector3(-2, 1, -8), color: 0xffbc75, intensity: 5, radius: .075, range: 32 }
]

await Promise.all([stage.warmup(), lens.warmup(stage)])
stage.start(dt => {
  // Animate the scene and camera first.
  glare.update(stage.camera, lights, dt)
})
```

Use one instance per perspective camera. Attach it before warming the shaders. Either mutate your source records or pass fresh ones to `update`. Positions and directions use world coordinates. Assign a unique `id` to each source if its list index can change. Direct the camera toward the source to see its reflections. The effect supplies the optical response. Model the luminous fixture and its illumination separately.

## Choosing the input

| Setting | Meaning |
| --- | --- |
| `color` | Linear Three.js `Color` or linear RGB triple. A hexadecimal integer is interpreted as sRGB. White by default. |
| `intensity` | Non-negative scene intensity, default 1. This multiplies colour before the bounded glare response. |
| `direction` for a sun | From the observer toward the sun. Translation of the camera has no effect. |
| `angularRadius` | Solar half-angle in radians. Default .00465. Salt's daytime `CloudSky` disc uses about .00566. |
| `position` | A finite point or spot source. The desktop example uses metres. |
| `radius` | Radius of the luminous face. Default .075. A value of zero models a point. |
| `range` | Fade distance. Zero or omitted keeps the inverse-square falloff without a cutoff. |
| `direction` for a spot | Outward axis from the lamp. Supply `outer` and optionally `inner` as cone half angles in radians. The inner angle defaults to .74 times the outer angle. |
| `depthBias` | Additional distance in front of the luminous face used when comparing scene depth. Default 0. Keep it small to prevent leakage through foreground surfaces. |
| `minLuminance` | Optional linear scene luminance required for full transmission. Zero disables it. The response fades between 40% and 100% of this threshold. |

The local response follows the radius, distance, cutoff and spot profile of `LocalLights`. Its reference distance is eight world units. The intensity compresses smoothly at high values. Adjust `glare.strength` to scale incident light before this compression. The default is 1. Zero removes all candidates at the next update.

For a weather cycle, the linear colour can carry the full energy. A brightness check is helpful when a cloud hides a depth-free sun.

```js
const sun = {
  direction: state.sun,
  color: state.energy,
  intensity: 1.5,
  angularRadius: .00566,
  minLuminance: lens.hdr ? 3 : 0
}
glare.update(camera, [sun], dt)
```

A `Photometry` plan already has the right units and directions. Cache `const sources = [plan.sun, ...plan.lights]` and pass it to `update`. A missing sun is skipped. Use the scaled `intensity` fields directly. Raw lux and candela need exposure scaling first.

## Visibility and cost

The CPU rejects sources outside the camera, near and far planes, spotlight cone and range. A soft frame edge accounts for lens distortion. Among the remaining candidates it keeps up to `maxLights`, with a 12% preference for sources selected on the previous update. `count` reports this CPU selection. An opaque wall can still hide a selected source on the GPU. Keep the candidate list local to the current view if many strong lights occupy separate rooms.

The existing full-screen triangle estimates source coverage at its three vertices. Each probe bilinearly interpolates four depth comparisons using the current temporal jitter. The sun requires clear depth. A local emitter accepts depth at or beyond its front face with one 24-bit depth step of tolerance. The bright centre also checks its own depth per pixel. The wider optical pattern remains visible on a foreground silhouette while part of the source is exposed. Blended geometry without depth writes cannot block these probes. Use `minLuminance` for attenuating glass or clouds, or attenuate the source explicitly. A threshold above 1 requires a high-dynamic-range scene target.

| Profile | Default candidates | Probes per source per vertex | Optical pattern |
| --- | ---: | ---: | --- |
| Full | 4 | 25 | Long and short rays, four reflections |
| Lean | 2 | 9 | Long rays, two reflections |

Set `glare.lean = true` when reducing render resolution. This changes uniforms immediately, preserves the configured slot budget of 1 through 4 and avoids recompilation. Both profiles use fixed sample patterns. Confirmation via `minLuminance` adds five scene-colour samples per visible source per vertex. Fragments outside the star and reflection footprints skip the detailed shading.

## Lifetime and integration

`dt` is in seconds. A positive step smooths intensity changes with a 50 ms time constant. Camera position, source visibility and extinction update immediately. Omit the step or use zero for a snapshot. Call `glare.cut()` together with `lens.cut()` on a teleport, then update the new view. An interval greater than .2 seconds or a camera change also clears selection history.

The attachment extends the two final shader variants used by Salt, including the stock SDR path of an HDR output. It preserves the camera's existing uniforms and the original source strings for removal. Use `glare.detach()` or `glare.dispose()` before replacing the lens. A second attachment or incompatible shader layout is rejected before either material is changed. The helper owns no render targets.

Run `node --test spec/glare.test.mjs` for projection, depth thresholds, lamp falloff, response and attachment checks. These CPU tests do not compile GLSL or benchmark the GPU.

## Implementation references

Projection, element placement and vertex visibility adapt [Three.js r187 Lensflare](https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/jsm/objects/Lensflare.js#L230-L290) and its [visibility shader](https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/jsm/objects/Lensflare.js#L387-L421), under the Three.js MIT notice in [NOTICE.txt](../NOTICE.txt). Salt samples the existing depth attachment directly. The colour separation and edge fade also draw on techniques described by [Filament](https://github.com/google/filament/blob/main/filament/src/materials/flare/flare.mat#L86-L133) and [Babylon.js](https://github.com/BabylonJS/Babylon.js/blob/master/packages/dev/core/src/LensFlares/lensFlareSystem.ts#L296-L328).
