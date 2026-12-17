# Underwater light

`Underwater` adds moving light shafts to [LensPass](lens.md). The same light field can illuminate the floor, models and small particles. Use WebGL 2, a conventional perspective camera, finite near and far planes, metres and Y up. Import the optional module from `saltkit-webgl/underwater`.

## Pick the shortest path

| Scene | Pass | Receiver |
| --- | --- | --- |
| The camera stays in the ocean | `new Underwater()` | `light.surface(sea.surface(options))` |
| A sunlit shallow bed without surface reflections | `new Underwater({ focus })` | `light.surface(sea.surface(options))` |
| A swimmer crosses a visible reflective surface | `new Underwater({ air, line, focus })` | `light.surface(water.surface(focus.surface(options)))` |
| An existing custom material already handles attenuation | Any of these passes | Keep its attenuation. Add `sea.header` only if it needs the light field |

The pass adds scattered radiance along the eye ray. The receiver attenuates the background radiance exactly once. Choose one receiver path per material. Using `water.surface` and `sea.surface` together would darken the same eye path twice. `WaterSurface` controls its own reflection and refraction cameras.

## Start with a submerged camera

This ES module draws a sphere above a floor. A slow camera drift reveals the parallax of the light. The canvas should have a CSS size. Set `drift` to zero for a stationary view.

```js
import { Color, Mesh, PlaneGeometry, SphereGeometry } from 'three'
import { Stage } from 'saltkit-webgl/runtime'
import { Lighting } from 'saltkit-webgl/lighting'
import { LensPass } from 'saltkit-webgl/lens'
import { Underwater } from 'saltkit-webgl/underwater'

export function dive(canvas, drift = .75) {
  const stage = new Stage({ canvas, minFps: 30, measure: true })
  const { camera, scene, renderer } = stage
  const sea = stage.own(new Underwater({ depth: 8, range: 19, steps: 9 }))
  const light = stage.own(new Lighting({
    direction: sea.direction.toArray(),
    energy: sea.energy.toArray(),
    haze: 0
  }))
  const stone = light.surface(sea.surface({ color: 0xb9c3aa, roughness: .8 }))
  const floor = new Mesh(stage.own(new PlaneGeometry(64, 64)), stone)
  floor.rotation.x = -Math.PI / 2
  floor.position.y = -7.98
  const rock = new Mesh(stage.own(new SphereGeometry(1.3, 32, 24)), stone)
  rock.position.set(1.5, -6.73, -2)
  scene.add(floor, rock)
  scene.background = new Color(...sea.scatter.toArray())
  stage.pass = stage.own(new LensPass(renderer, {
    atmosphere: sea, scale: .34, bloom: .13
  }))
  stage.start((_dt, seconds) => {
    sea.seek(seconds)
    camera.position.set(Math.sin(seconds * .24) * drift, -4.7, 5)
    camera.lookAt(0, -5.3, -3)
  })
  return stage
}
```

`stage.dispose()` frees the owned pass, field texture, materials and geometries. `minFps` is an adaptive resolution target. The default stage has no software frame cap.

## Reuse a sunlit surface

Build the following components once, before creating the lens. Use the same `waves`, volume dimensions and extinction as the visible water. `focus` may be a [Caustics or SmoothCaustics](caustics.md) instance. Install any `SunWindow` filter on the light before assembling the shaders.

```js
import { Atmosphere } from 'saltkit-webgl/atmosphere'
import { SmoothCaustics, WaterWaves } from 'saltkit-webgl/caustics'
import { Waterline } from 'saltkit-webgl/waterline'
import { Underwater } from 'saltkit-webgl/underwater'
import { LensPass } from 'saltkit-webgl/lens'

export function poolLight(stage, light, lean = false) {
  const waves = new WaterWaves({ amplitude: .0185 })
  const volume = { waves, level: 0, depth: 2.35, bounds: [-4.25, -7.5, 4.25, 7.5] }
  const absorption = [.315, .12, .074]
  const focus = stage.own(new SmoothCaustics(light, {
    ...volume, absorption, waterline: true, layers: 2, mipmaps: true
  }))
  const line = new Waterline(volume)
  const air = stage.own(new Atmosphere({
    lighting: light, density: .01, shafts: .57,
    flame: 0, smoke: 0, glow: 0, steps: 1, size: 8
  }))
  const sea = stage.own(new Underwater({
    air, line, focus, strength: .073, forward: .56, range: 16,
    steps: lean ? 7 : 13, jitter: lean ? .065 : .035
  }))
  stage.pass = stage.own(new LensPass(stage.renderer, {
    atmosphere: sea, scale: lean ? .25 : .407, bloom: lean ? null : .16
  }))
  let cut = true
  stage.use((s, dt) => {
    light.setTime(s.time)
    focus.update(s.renderer, s.time)
    line.update(s.camera, dt, cut)
    air.seek(s.time)
    cut = false
  })
  return { sea, volume, absorption, focus, line, cut() { cut = true } }
}
```

Call `cut()` on teleports. If there are ripples or a solar shadow cache, update them before the projected grid. Update any submerged shadow cache with `focus.direction` after the grid. Capture [water](water.md) once these inputs are current. Invalidate the caches and mark a cut on graphics restoration. The complete integration in `examples/pool-scene.js` also handles two light sources, a moving waterline, bubbles, adaptive exposure and still photography.

## Reuse a static hall while the swimmer moves

`WaterViewCache` is optional. It can reuse a previous dry view across a small movement because `WaterSurface` projects the current world hit into the stored capture matrix. The primary camera, Fresnel split, waves and eye depth still follow the live view. A moving underwater caustic map can refresh its capture independently.

```js
import { WaterViewCache } from 'saltkit-webgl/underwater'

export function poolViews(water) {
  const cache = new WaterViewCache(water, { distance: .068, turn: .012 })
  let room = 1
  return {
    roomChanged() { room++ },
    cut() { cache.invalidate() },
    draw(stage, focus) {
      return cache.capture(stage.renderer, stage.scene, stage.camera, room, room + focus.count)
    }
  }
}
```

Call `draw` after updating the grid and the line, in place of `water.capture`. Advance the room epoch when a light, object or material in a captured view changes. Add changes to any other dynamic wet content to the wet epoch as well. Invalidate the cache on cuts or context restoration. The cache borrows the surface and adds one CPU camera. It allocates no new render target.

`distance` defaults to .10 metres and `turn` to .018 radians. Tolerance narrows to zero when looking steeply up through the opening. The cache requests the exact pose within .21 metres of the still surface, using a larger margin for tall waves. Reuse across motion is approximate. Fine occlusion edges can shift on refresh. Use `water.capture` directly for precision shots or views with rapidly changing nearby objects. `cache.reused` counts displaced frames where the dry capture did not change.

## Tune the field

| Setting | Default | Meaning |
| --- | --- | --- |
| `level`, `depth` | `0`, `16` | Still surface Y and positive distance to the bed. Inherited from an attached grid or line |
| `bounds` | Unbounded horizontally | `[minX, minZ, maxX, maxZ]` in metres. Attached volumes must match |
| `direction` | `[-.32, .82, .49]` | Direction toward the light after refraction. Its normalized Y must exceed .01 |
| `energy` | `[2.6, 6.3, 7.8]` | Linear RGB incident light |
| `absorption` | `[.32, .132, .089]` | Effective RGB extinction per metre, including out-scattering |
| `scatter` | `[.009, .074, .112]` | Distant equilibrium colour for `sea.surface` and `saltWaterMedium` |
| `strength` | `.052` | Scattered light per metre. Zero removes the wet contribution |
| `forward` | `.46` | Phase asymmetry from -.95 to .95. Positive values brighten a view toward the sun |
| `range` | `21` | Maximum length in metres included in the shaft integral |
| `steps` | `10` | Integer 1 to 64. Fixed at shader construction |
| `jitter` | `.67` | Amount of fixed sample staggering, 0 to 1 |
| `shadow` | `true` | Include the grid's optional submerged shadow in the volumetric samples |

Choose `focus` or `pattern`. A grid provides the light, refracted direction, projected depth layers, level, bounds, extinction and animated pattern. The open-water alternative accepts a borrowed repeating linear 2D intensity texture and reads its red channel. Use a smoothly filtered noise field. The seeded fallback is a 64 by 64 R8 texture with mipmaps, 5,461 bytes of texture payload. Its moving field is an artistic approximation. Set absolute time in seconds with `sea.seek(t)`. Borrowed objects keep their own clocks and lifetime.

For an open-water shadow map, align the light with `sea.direction`. Set `haze` close to zero in the `Lighting` constructor for scenes entirely below the surface. `sea.strength` changes live. To animate lighting, mutate the existing `sea.energy` colour. With a grid this also changes the shared light rig. `sea.bytes` counts only the new texture payload owned here. It excludes the CPU copy, driver overhead, borrowed maps and the lens. `sea.dispose()` is idempotent.

## Custom shaders

Merge `sea.uniforms` by reference and prepend `sea.header` in a Three shader. All inputs are in world space.

- `saltWaterContains(p)` checks the still volume.
- `saltWaterEntry(p)` traces the central refracted direction to the still surface.
- `saltWaterGain(p, lod)` samples the scalar intensity field. Outside the illuminated volume it returns zero.
- `saltWaterLight(p, lod)` includes the incident RGB and the extinction between the surface and `p`. Apply the pane tint at `saltWaterEntry(p)` when using colored glass. Submerged shadowing belongs to the receiver or beam integrator.
- `saltWaterMedium(rgb, eye, p)` attenuates only the segment inside the volume and mixes in the equilibrium colour.

For instance, the Flutbad particles evaluate the field at particle centres in the vertex shader. One shared instanced buffer stores 16 bytes of seed data per fleck. No position buffer is uploaded per frame.

## Cost and limits

The effect shares the lens scattering target with the dry atmosphere. At a lens scale of .407 it shades about 16.6 percent of the full pixel count. A `Waterline` mask keeps the dry integrator on the air side. Without a line, the eye's location selects the whole view. The ray is clipped at opaque scene depth, the volume and the projected opening. The mean transmittance for each segment is integrated analytically. Only the changing light needs sampling inside the loop.

The approximation uses a flat central refracted path for volumetric projection. Local wave curvature lives in the projected texture. Upsampling can soften a thin silhouette at low resolution. Transparent objects without depth writes do not shorten the ray. A torch attached to the dry atmosphere uses a near-eye approximation underwater. This pass models single scattering. It does not simulate multiple scattering or caustics from arbitrary curved objects.

In a source checkout run `node --test spec/underwater*.test.mjs` for the CPU contracts and `node tools/review-pool.mjs optics` for analytic GPU comparisons. The browser check reads tiny test targets outside the render loop.
