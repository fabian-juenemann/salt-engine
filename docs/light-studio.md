# Light Studio for a new scene

Start from the shot. Pick the subject, time of day and one visible reason for the light. Choose an intent yourself. For a late train arrival, keep the platform blue and use a warm doorway to draw attention to the passenger. Match the clock, place the source and frame the subject before judging exposure.

Call `salt_light` with `{"intent":"golden"}` for a plan. The browser can choose the same settings locally. To retrieve this guide use `salt://guide/light-studio`, `salt_guide` with `{"id":"light-rig","read":"docs"}` or `npx --no-install salt docs light-rig`. Follow `next` with `offset` for long results.

## Compatibility with standard Three.js

| Feature | Salt shader path (`rig.light.surface()`) | Standard Three.js (`MeshStandardMaterial`) |
| --- | --- | --- |
| Daylight, sky dome & `WeatherCycle` | Native (`rig.light.sky()` + shared uniforms) | Use `rig.light.sky()` + `syncThreeLights(rig, { sun, hemi, fog, glare })` |
| `LensPass` (bloom, grading, TAA) & `LensGlare` | Native | Native (keep default `Stage` `linear: false` for single ACES tonemap) |
| Cast shadows | `SunCache`, `RayShadows`, `ContactShadows` | Three.js `DirectionalLight` + `PCFShadowMap` driven by `syncThreeLights` |
| `clippingPlanes` / `CanvasTexture` decals | Custom GLSL via `paint` hook (e.g. `if (dot(P, uPlane.xyz) + uPlane.w < 0.) discard;`) | Native on Three.js materials |

## First shot

Run this as a bundled browser module after the document body exists. It uses only the installed Salt preview and Three.js. The test subject is a ceramic sphere on dark slate. A low sun from the left shapes it and casts a soft shadow. A warm rectangular light on the same side adds a reflection. The scheduler can fade its reflection and diffuse fill together. Daylight remains present at any budget.

```js
import {Mesh, PlaneGeometry, SphereGeometry} from 'three'
import {Stage} from 'saltkit-webgl/runtime'
import {WeatherCycle} from 'saltkit-webgl/weather'
import {directLighting} from 'saltkit-webgl/light-rig'
import {RayReflections} from 'saltkit-webgl/ray-reflections'
import {RayShadows} from 'saltkit-webgl/ray-shadows'
import {EmitterBounce} from 'saltkit-webgl/emitter-bounce'

const canvas = document.createElement('canvas')
document.body.append(canvas)
const stage = new Stage({canvas, width:640, height:360, antialias:true, autoResize:false, measure:true})
stage.camera.position.set(0, 1.12, 4)
stage.camera.lookAt(0, 0, 0)
const weather = new WeatherCycle({yaw:-2.22, haze:0.014, keys:[{at:0, hour:17, cloud:0.18}]})
const panel = stage.own(new RayReflections({capacity:1, weight:0}))
panel.set(0, [-2,1,1], [0,0,-0.65], [0,1,0], [1,0.66,0.42], 3)
const fill = stage.own(new EmitterBounce({lamp:panel, range:6, weight:0}))
const rig = directLighting(stage, {
  intent:'golden', weather,
  scheduler:{onWeight(w) { panel.weight = w; fill.weight = w }}
})
const surface = rig.light.surface({color:0xd19b73, roughness:0.24, lamp:fill})
const sphere = new Mesh(stage.own(new SphereGeometry(0.82, 48, 32)), surface)
const shadow = stage.own(new RayShadows({capacity:1, softness:0.08}))
shadow.set(0, sphere.position, sphere.position, 0.82)
const slate = rig.light.surface({color:0x1f2431, roughness:0.72, filter:shadow,
  paint:'ao *= smoothstep(0.0, 0.62, length(P.xz));'})
const floor = new Mesh(stage.own(new PlaneGeometry(80, 80)), slate)
floor.rotation.x = -Math.PI / 2
floor.position.y = -0.82
stage.scene.add(stage.own(rig.light.sky()), sphere, floor)
const result = rig.calibrate({subject:[0.38,0.28,0.24,0.44], steps:2})
console.log(result.accepted, result.before.loss, result.after.loss, result.after.issues)
stage.start()
```

Call `stage.dispose()` when leaving the scene. The rig releases its own lighting, control and scheduler. If you supply a `light`, `lens`, `focus` or `night` object, retain responsibility for it. Register helpers with `stage.own` if appropriate. Register the rig before passes that consume the updated light. Use one control per stage. For an existing `LightControl` integration keep its hooks and use `directScene(stage, options)` from `saltkit-webgl/light-director` directly.

If the report says `too-bright` and `subject-dark` at the same time, inspect the background and light direction. In this example the first setup placed a dark sphere against a bright sky. The fix was to turn the sun, include dark ground and cast a shadow. Changing exposure alone moved the whole image together.

## Give the shot a purpose

| Intent | Direction |
| --- | --- |
| `natural` | Follow local daylight and the actual weather. |
| `golden` | Use a low sun and a warm edge for relief. |
| `blue-hour` | Let the sky separate silhouettes from lit windows. |
| `practical` | Pick a visible lamp, sign or doorway to lead the eye. |
| `moonlit` | Align a night clock with a readable cool rim. |
| `moonless` | Reduce moonlight and artificial sky glow. Preserve dark space. |
| `storm` | Darken the sky. Check flashes separately from the resting shot. |
| `product` | Shape the highlight to reveal curvature and material roughness. |
| `silhouette` | Expose for the background. Keep the outline legible. |

The intent sets relative light and camera preferences. Author the actual weather, geometry, surfaces and lamp placement. For a rural night pass `new WeatherCycle({keys:[{at:0,hour:1}],night:{moon:0.7,city:0.04}})` as `weather`. Salt 1.3 already applies `NightLight` during weather sampling. Applying it again would darken the shot twice.

## Judge a real frame

1. Load geometry, textures and shaders. Calibrate only on load or at a hard cut, outside `stage.draw`. A call renders at fixed simulation time. It can block for a small sRGB readback. The default sample is 192 by 108 pixels. Keep `prepare` and the game step deterministic at zero delta.
2. Mark the subject with normalized `[left, top, width, height]`. Leave surrounding pixels to measure contrast. Use `exclude` for up to eight HUD rectangles. Use `steps:0` to measure, or 1 to 3 to try changes. The maximum is five draws including baseline and possible restoration. Clear any view-dependent cache in `beforeDraw` if it would otherwise keep a stale reflection.
3. Review `result.after.issues`, `result.after.metrics.contrastEV`, `result.attempts` and the actual image. A lower loss means closer to the selected targets. A rejected trial can restore the best frame. A good score cannot detect every artifact. Bright points, sky and a poorly framed subject can bias the reading. Review again when optional effects are fully visible.
4. If only a face or window is dark, light that subject locally. Bind `FocusLight({uniforms:[gain]})` from `saltkit-webgl/focus-light` to the real scalar uniform used by its lamp. Pass this as `focus` and calibrate with a subject. A detached number cannot change the image. Keep unrelated lamps steady.
5. For MCP feedback call `salt_light` with `intent`, `prior: result.settings` and `metrics: result.after.metrics`. Optional `scene` accepts only numeric `day`, `moon` and `city` fractions. Omit unknown values. The reported loss describes the supplied image. Render suggested settings to verify them. The MCP tool only evaluates data.

## Control the cost

The scheduler warms up with optional work off, then estimates available time from stage statistics. Its defaults target at most 5 FPS loss against that baseline and at least 30 FPS. Neither target caps the frame rate or guarantees a minimum. GPU timers depend on the browser. Inspect `rig.report().budget` for the baseline, target, weight, high-percentile cost and headroom. Unknown timing is distinct from zero.

Only a connected effect can save work. Attach `scheduler.onWeight` as above or read `rig.weight`. At zero, skip optional passes and updates. Multiplying the final color by zero still pays the shading cost. Keep silhouettes, contact and the main light. Use `scheduler:false` for a fixed composition. Use `rig.scheduler?.reset()` after a major scene or device change. Compare identical camera paths, dimensions and background load with and without the effect. Check p95, p99, GPU time and moving edges. A steady 60 FPS can hide extra cost.

## Reuse the controls

- `rig.transition('blue-hour', 2)` blends a look over two seconds. `rig.studio.capture()` saves settings. Supply `cues` as a list of light patches with `at` in seconds, then call `rig.cue(time)` while playing a timeline. Suspend cue writes during calibration. `prepare(light, dt, time, frame)` runs after weather and before the correction.
- `RayReflections` uses a rectangle's two half axes. Their cross product points towards lit surfaces. It approximates glossy reflection of selected emitters. Share the lamp with `EmitterBounce` for diffuse fill. Account for walls with visibility data. `RayCandidates` stabilizes selection when lights compete for slots.
- `RayMask` stores visibility for static geometry. `RayShadows`, `StreetShadows` and `VehicleLights` approximate dynamic blockers. `ReflectionClock` schedules costly captures. None of these methods reconstructs every reflected object or traces every light path.
- `SkyShade` and `BounceLight` are optional helpers. With a lens, `LightControl` can protect exposure, `ShadowToe` can adjust deep shadows, and the lens must be part of the actual render pass. Inspect `rig.report().light.warnings` before lifting night exposure.
- Inspect signatures with `salt_guide` and `{"id":"light-rig","read":"types"}`. Try `light-director`, `lighting-budget`, `light-scheduler` or `ray-reflections` as the id. The separate `studio-light` module describes a lamp track. For automatic direction start with `light-rig`.

## Hybrid scenes with standard Three.js lights

When a scene uses `MeshStandardMaterial`, `PCFShadowMap`, `localClippingEnabled` or imported GLBs alongside Salt's `WeatherCycle` and sky dome, call `syncThreeLights` once per frame inside `stage.use(...)` after the rig updates (see recipe `light-three-hybrid`). It mirrors `saltSun`, `saltEnergy`, `saltZenith`, `saltHorizon`, `saltGround`, `saltAir` and `saltExposure` onto your Three.js `DirectionalLight`, `HemisphereLight`, `FogExp2` and optional `LensGlare` sun descriptor with zero per-frame allocations.
