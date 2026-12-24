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

## The response of an eye

```js
const glare = new LensGlare({ response: 'eye', scatter: 1, rays: .3 }).attach(lens)
```

The default response `image` compresses the light and draws an aperture star. How strong it looks depends on `strength`, which a scene has to choose. `eye` has no such choice: the veil at an angle from a light is its illuminance at the camera times one measured function, so the Sun blinds and a planet does not.

The function is the point spread of the human eye after Vos 1984, as printed in [Yoshida et al. 2008](https://www.cl.cam.ac.uk/~rkm38/pdfs/yoshida08bgi.pdf), equations 3 to 6. Per unit illuminance and steradian, with the angle in degrees, the scattered part is `10 / (t + .02)³ + 10 / (t + .02)²` (both rounded, the exact factors are in `point-spread.js`). Added up over the half sphere with the image itself it gives 1.000, so it neither adds nor loses light. `discVeil()` adds it up over a disc in closed form. Outside the disc of the Sun it is up to 22 % above the direct sum right at the rim, 11 % at 1.3 radii and less than 4 % from two radii on. For discs of 1° radius and more it stays within 9 %.

Inside the disc only the wide part is added, 5 % of the brightness of the disc for the Sun and 13 % for a radius of 16°. The narrow part is light that the disc spreads over itself. The scene already holds it, because it draws the disc at full brightness. At the rim the veil starts at about a quarter of that brightness and falls outwards. This holds if the scene draws the disc with its true radiance, the illuminance divided by `Math.PI * Math.sin(radius) ** 2`. Around a disc drawn darker than that, the veil shows as a bright ring.

* For a light with a `direction`, `intensity` times `color` is the illuminance at the camera in the units of the scene. In a scene where `1` is white paper, sunlight is near `Math.PI`.
* For a light with a `position`, it is the illuminance at 8 units and falls with the square of the distance, as for `LocalLights`. To reach the illuminance `E` at the distance `d`, use `E * (d * d + radius * radius) / 64`. For a sun, a `direction` is simpler.
* `scatter` is the scattered share against an eye. A clean photographic lens scatters less. Set it once for a camera.
* `rays` gathers a part of the veil in six rays. The mean over the turn stays. This part is a drawing choice, no measurement.
* The veil ends where it is darker than one step of the screen, after the exposure of the lens and its meter.
* `strength` still works as a fade, for example for a filter. Leave it at 1 otherwise.
* There are no reflections between lenses in this response.

A disc that is itself exposed correctly has almost no veil, as in a photograph of the Sun through a filter. The illuminance therefore has to carry the exposure of the scene: `Math.PI` belongs to a sunlit landscape. In a view exposed for the surface of the star itself, that value washes out the disc and hides its spots. `glare.response` can be changed while attached and compiles the final pass again.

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

Run `node --test tests/glare-eye.test.mjs tests/lens-pose.test.mjs` for eye point-spread, glare clearing and attachment checks. These CPU tests do not compile GLSL or benchmark the GPU.

## Implementation references

Projection, element placement and vertex visibility adapt [Three.js r187 Lensflare](https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/jsm/objects/Lensflare.js#L230-L290) and its [visibility shader](https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/jsm/objects/Lensflare.js#L387-L421), under the Three.js MIT notice in [NOTICE.txt](../NOTICE.txt). Salt samples the existing depth attachment directly. The colour separation and edge fade also draw on techniques described by [Filament](https://github.com/google/filament/blob/main/filament/src/materials/flare/flare.mat#L86-L133) and [Babylon.js](https://github.com/BabylonJS/Babylon.js/blob/master/packages/dev/core/src/LensFlares/lensFlareSystem.ts#L296-L328).
