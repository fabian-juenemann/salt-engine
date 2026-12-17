# Lighting, reflections and wet surfaces

Use one `Lighting` object for surfaces that share daylight, probes, weather and an exposure multiplier. Construct shared features first. Shader combinations are chosen when `light.surface(options)` creates a material. Reuse those materials. Strengths and uniform values can change every frame without recompilation. Changing an object's JavaScript property after shader construction cannot add a missing shader feature.

## A sunlit floor

This example adds a shadow caster and a receiver to an existing [Stage](./runtime.md). Place the camera so the floor is visible. Light directions point from a receiver toward the light. The rig uses Y up, seconds and scene units.

```js
import {BoxGeometry, Mesh, PlaneGeometry, Vector3} from 'three'
import {Lighting, SunCache, PanelLight} from 'saltkit-webgl'

export function placeFloor(stage, prepareLight) {
  const shadow = stage.own(new SunCache({
    size: 1024, span: 12, depth: 32, interval: Infinity, penumbra: 0.18
  }))
  const lamp = new PanelLight({
    position: [1, 3, 2], target: [0, 0, 0], power: 3, width: 1.8, height: 1
  })
  const light = stage.own(new Lighting({
    direction: [-0.5, 0.73, 0.4], energy: [4, 3.8, 3.5], shadow, lamp
  }))
  prepareLight?.(light)
  const floor = new Mesh(stage.own(new PlaneGeometry(10, 10)),
    light.surface({color: 0xc4b79e, roughness: 0.58, soft: true}))
  floor.rotation.x = -Math.PI / 2
  const box = new Mesh(stage.own(new BoxGeometry()),
    light.surface({color: 0x88321c, roughness: 0.33}))
  box.position.y = 0.5
  shadow.cast(box)
  stage.scene.add(floor, box)
  const center = new Vector3()
  stage.use(s => {
    light.setTime(s.time)
    shadow.update(s.renderer, s.scene, light.uniforms.saltSun.value, center, s.time)
  })
  return {light, shadow, box, lamp}
}
```

`interval: Infinity` suits a stationary caster and light. Invalidate the shadow after a moving caster, light change or context restoration. For continuous animation choose a finite interval or force a new update. The shadow span must cover relevant receivers and casters, with a margin for the edge fade. Excess span reduces texel density. Enabling `penumbra` expands the color attachment from one channel to two and exposes it as `saltBlocker`. A cheaper receiver can request `soft: 'pcf'`. Test small contact details from the camera distance where they matter.

[PanelLight](../engine/fixtures.d.ts) approximates a rectangular source. Update `position` or `target` and call `aim()`. It supports up to 16 analytic sphere blockers. `contactField(spheres, options)` bakes a small horizontal occlusion sheet. Pass its `options` to a material and dispose the field separately. [LocalLights](../engine/local-lights.d.ts) handles limited point or spot lights, including a hand-held torch. The examples share one set of light uniforms among rain, fog and opaque geometry.

## Color and materials

- Use `picture(url, {color: true, renderer})` for sRGB albedo. Keep normal maps and scalar channels linear. The [material library](./material-library.md) loads albedo, OpenGL normals and occlusion, roughness and metalness packed as RGB. Salt color values entered as hex are decoded by Three.js. Vectors for energy, environment and transmission are linear.
- `surface` uses GGX microfacets, correlated visibility, Fresnel-Schlick, energy-dependent diffuse and screen derivatives for specular aliasing control. Set `metalness` to zero on dielectric finishes and keep the specular response at grazing angles. Reflections, direct lights and baked diffuse are separate contributions.
- `glass` on a lighting rig is a thin tinted surface with angular opacity. For curved entry and exit paths use [refraction](./refract.md) and [filled vessels](./vessel.md). For [glazed tile](./ceramics.md), [knit](./knit.md) and [water](./water.md), compose the options before creating the shader.
- `Lighting.dispose()` disposes the materials it created and its own noise texture. Imported images, sky meshes, lamps with resources, shadow maps, reflection probes and baked fields need their own owners. Dispose only after the final receiver is gone.
- For custom GLSL add declarations through `fragmentHeader` and uniforms through `uniforms`. `coat` runs after base maps, `paint` after the wet term, `shade` after the main BRDF and before extra lamps, `medium` after those lamps and before distance haze. In the fragment, `P`, `geometricNormal`, `N` and `V` are world-space values. Keep filter and user uniform names distinct. Changing the shader source creates another program variant. The complete options are listed in [lighting.d.ts](../engine/lighting.d.ts).

## Indirect illumination

The native baker operates offline on a static proxy. `bakeSource(root, options)` serializes triangles, diffuse reflectance and the grid. `decodeField` or `fetchField` loads six directional irradiance lobes per probe. Pass the field as `probes` to Lighting. `sampleField` provides a CPU reference. `new ProbeTrack(fields).sample(index)` interpolates adjacent fields on an identical grid for smooth time-of-day transitions. The track borrows each field. Major geometry changes need new bakes. A dynamic object can sample the field without contributing a moving bounce.

Use [lightmaps](./lightmaps.md) for high frequency static detail. Those surfaces need consistent atlas coordinates and a matching illumination convention. Check for double-counted direct light on any mesh with both an atlas and a live sun. Inspect the reference [studio build](../tools/studio.mjs), [pool build](../tools/bath-bake.mjs) and [probe definitions](../engine/probes.d.ts). The runtime does not need C++.

## Filtered sun and moving clouds

`SunWindow` projects a linear transmission texture through a finite parallelogram. Alpha controls coverage. Supply the origin and two full edge vectors in world space. A point on the wrong side, a parallel ray or a miss receives unfiltered sunlight. `project(worldPoint, outUV)` returns the supplied output on a hit and null on a miss. `place` updates orientation without replacing uniforms. The map is borrowed. `lod` selects a mip for the projected blur. `feather` softens the pane perimeter in normalized coordinates.

```js
import {SunWindow, combineSun, CloudSky} from 'saltkit-webgl'

export function addSky(stage, light, tint) {
  const windowFilter = new SunWindow(light, {
    map: tint, origin: [-3, 1, 1.5], u: [4, 0, 0], v: [0, 3, 0],
    strength: 0.9, lod: 2, feather: 0.01, index: 0
  })
  light.filter = combineSun(light.filter, windowFilter)
  const sky = stage.own(new CloudSky(light, {size: 128, shadows: true}))
  stage.scene.add(sky.mesh)
  light.uniforms.saltCloud.value = 0.5
  stage.use((s, dt) => sky.update(dt))
  return {sky, windowFilter}
}
```

When combining these examples, call `placeFloor(stage, light => addSky(stage, light, tint))` with a loaded color texture. Attach filters before building surfaces and the [atmosphere](./fx.md). `combineSun` multiplies transmission, renames shader functions and rejects conflicting uniforms. Give each additional window a distinct index from 0 to 63. Hardware limits on texture units and uniforms still apply. The transmission field colors direct light and light shafts. It does not create spectral dispersion or bounce light. `CloudSky` installs a matching moving shadow field unless disabled. `update(dt, weather)` accepts wind flow from the active weather model. The painted cloud field is a layered projection. A fully traversable cloud volume needs another technique.

## Reflections

| Use | Module | Capture rule |
| --- | --- | --- |
| Curved metal, indoor paint | [ReflectionProbe](../engine/reflections.d.ts) | Capture six faces at a chosen position, optionally parallax-corrected by a room box. Update when the environment changes. With `liveSky: true` exclude the sky mesh and use the analytic sky through the transparent areas. |
| Floor or mirror | [PlanarReflection](../engine/planar.d.ts) | Specify a world-space point and normal. Exclude its receiver and call `capture(renderer, scene, camera, epoch)` before the visible draw. The view tracks camera projection, transform, masks and epoch. |
| Water with a submerged camera | [WaterSurface](./water.md) | Separate mirrored and transmitted targets, optical path correction and total internal reflection. |
| Glass object | [GlassVolume](./refract.md) | A clipped background view plus analytic geometry. Check unsupported silhouettes and hidden surfaces. |

For the first two, pass the probe or mirror as `reflector` when creating receivers. Exclude any object that samples the same target during capture. A cached cube uses the illumination present at its last capture, except rays resolved through the live sky. A switched light needs invalidation. A planar mirror sees only one half-space. Blurred highlights need mip levels. `ViewTarget` is the base for custom secondary views. Its `layers` setting is a bit mask, unlike the caster layer number used by `SunCache`.

## Wetness and rain

`WetGround` uses a local height/exposure texture and two normalized state variables. Supply `height(x,z)` for a basin threshold and `exposure(x,z)` for shelter. Use `light.surface(ground.surface(options))`. Call `ground.update(dt, rain)` every active step. `film` darkens the material quickly. `water` fills and drains depressions more slowly. `set(film, water)` seeds the two states. A borrowed `RippleField` adds wave normals. Call its update separately. Use `Rain` with a consistent `ground(x,z,tiltX,tiltZ)` callback for impacts on roofs and raised surfaces. Its `update` receives elapsed seconds, intensity, optional waves, pixel height and the optional `levelAt(x,z)` query. Rain visibility, surface film and deposited volume are different quantities.

For a physical volume ledger, roof catchment and water flowing over sloped ground, use the [runoff model](./runoff.md). The [nature](./nature.md) and [weather front](./fronts.md) guides cover wind, vegetation and spatial weather. See [wet.d.ts](../engine/wet.d.ts), [rain.d.ts](../engine/rain.d.ts), [glass.d.ts](../engine/glass.d.ts) and [clouds.d.ts](../engine/clouds.d.ts).
