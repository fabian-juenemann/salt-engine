# Fire, smoke, beams and particles

In the full technical lab, open **Atmosphäre** at `fx/`. Drag or use A and D to orbit. Focus the canvas and zoom with the wheel, W and S or a two-finger pinch. **Stillstand** holds the simulation clock while the camera remains interactive. **Ansicht zurücksetzen** restores the starting view and clears shutter history.

## Minimal browser scene

This standalone example uses a fixed camera. Install the [local package](install.md), provide a canvas with a nonzero CSS size and bundle this module. The WebGL 2 post pass expects a conventional perspective camera with finite near and far distances.

```js
import { BoxGeometry, Mesh } from 'three'
import { Stage, Lighting, LocalLights, Atmosphere, LensPass, ParticleCloud,
  features } from 'saltkit-webgl'

const canvas = document.querySelector('canvas')
const caps = features(canvas)
if (!caps.webgl2) {
  canvas.replaceWith('This demonstration requires WebGL 2.')
} else {
  const stage = new Stage({ canvas })
  stage.camera.position.set(0, 1.1, 6)
  stage.camera.lookAt(0, 1.1, 0)
  const lamp = new LocalLights().set(0, [0, 1, 0], 0xff7629, 8, 6, 0.4)
  const light = stage.own(new Lighting({ lamp, haze: 0 }))
  const floor = new Mesh(stage.own(new BoxGeometry(12, 0.1, 12)),
    light.surface({ color: 0x434146, roughness: 0.42 }))
  floor.position.y = -0.05
  const embers = stage.own(new ParticleCloud({ count: 260 }))
  const air = stage.own(new Atmosphere({ lighting: light, steps: 32 }))
  stage.scene.add(floor, embers.mesh)
  const lens = stage.own(new LensPass(stage.renderer, {
    atmosphere: air, scale: 0.42, reducedMotion: caps.reduceMotion
  }))
  stage.pass = lens
  let time = 0
  canvas.onclick = () => {
    if (air.effects.z < 0) air.trigger(time)
  }
  stage.start(dt => {
    time += dt * (caps.reduceMotion ? 0.2 : 1)
    air.seek(time)
    embers.seek(time, stage.dimensions.y)
    light.setTime(time)
  })
  window.addEventListener('pagehide', e => {
    if (!e.persisted) {
      canvas.onclick = null
      stage.dispose()
    }
  })
}
```

The example uses a direct point light to illuminate solid surfaces. The volume renders its own emission. Drive both from the same clock when brightness changes. The lab primes shadow, scene, plume, burst particles and lens before revealing the canvas. For a manually managed scene, stop drawing before disposing of the stage or its resources.

## Controls and ownership

| Control | Effect |
| --- | --- |
| `air.seek(seconds)` | Samples an absolute simulation time. A stopped clock freezes the plume. The camera can continue on wall time. |
| `air.trigger(seconds)` | Sets one 3.3-second visual event. A later call replaces the previous start. `air.cancel()` clears the event immediately. Rewinding through that interval reconstructs the effect. |
| `air.effects.x`, `.y`, `.w` | Continuous flame, smoke and emission gain. Read `.z` for the event age, or -1 outside the interval. |
| `air.fog.x`, `.y`, `.z`, `.w` | Extinction per world unit, sun scattering gain, forward scattering coefficient strictly between -1 and 1, and maximum ray distance. |
| `air.uniforms.airDiffuse.value` | Diffuse fill from `haze`. Zero removes the fill and keeps beam visibility and extinction. |
| `air.position`, `air.wind` | Origin and horizontal bend of the local plume. Set the uniform `emitterScale.value` to a positive number. |
| `cloud.seek(age, pixelHeight)` | Samples analytic particle trajectories. Supply internal render height after resize. Negative ages hide the batch. |
| `cloud.density(share)` | Changes the visible prefix of the fixed seed buffer, clamped to 0 through 1. Zero hides the mesh. |
| `lens.cut()` | Resets temporal state at a transition. Call before drawing a new camera pose. |

Set the density to zero to disable atmospheric scattering and extinction, including the spot. Set flame and smoke to zero as well and let the one-shot finish to skip the entire volume pass. The lens still owns its allocated targets until disposal. Omitting `atmosphere` from the lens constructor avoids the target entirely. Leave the lighting rig's surface haze at zero if the post pass supplies all fog.

Each `ParticleCloud` owns its geometry and material. A burst cloud starts hidden. Call `trigger()` and `advance(dt)`, or pass the elapsed event age into `seek`. Continuous particles use wind as drift, bursts use acceleration. Recompute `bounds()` after editing wind or extent. Each seed occupies 16 bytes, plus a shared quad per batch. Only uniforms and the instance count change during animation. Particle quads test opaque depth and do not write depth.

**World-meter size presets & near-camera fade:** `size: [min, max]` is in **world meters** (not screen pixels). Oversized values near the camera render as giant spheres blocking the lens. Recommended ranges: ambient dust `[0.08, 0.20]`, impact/blast dust `[0.45, 1.35]`, smoke/steam `[0.5, 1.5]`, sparks `[0.04, 0.15]`. Pass `nearFade: 1.5` (meters) to softly fade out particles approaching the lens, and set `emissive: false, power: 1.0` for dust/smoke so HDR bloom does not blow them out to pure white.

`Atmosphere` borrows the lighting, optional shadow, optional filter uniforms and any supplied 3D texture. Its default 48³ RGBA8 turbulence tile occupies 442,368 bytes of texel data. The generator is deterministic for the same size and seed. Dispose a shared tile after every borrower is done. A volume created without a shared tile releases its own.


## Colored shafts and spotlights

Use one `Lighting` instance for opaque surfaces and mist. Add the two imports at the top of the module above. In the `else` block replace the lamp and light declarations with the rest of this snippet. Remove the old `const air` declaration. Construct the surfaces after setting `light.filter`. The two-texel map contains linear RGB transmission coefficients. An alpha of 255 applies all three coefficients, an alpha of zero gives clear glass.

```js
import { DataTexture, LinearFilter } from 'three'
import { SunWindow } from 'saltkit-webgl'

const lamp = new LocalLights(1, { spot: true })
  .set(0, [2, 3, 0], 0x75d4ff, 60, 8, 0.3)
  .cone(0, [-2, -3, 0], 0.32, 0.17)
const light = stage.own(new Lighting({
  lamp, direction: [-0.5, 1, 0], haze: 0
}))
const map = stage.own(new DataTexture(
  new Uint8Array([36, 159, 251, 255, 255, 94, 27, 255]), 2, 1
))
map.magFilter = map.minFilter = LinearFilter
map.needsUpdate = true
light.filter = new SunWindow(light, {
  origin: [-3, 4, -2], u: [2, 0, 0], v: [0, 0, 4], map
})
const air = stage.own(new Atmosphere({
  lighting: light, spot: lamp, spotPower: 1.6,
  skylights: { height: 4, panes: [[-3, -2, -1, 2]] }
}))
```

The example restricts the illuminated fog analytically. For opaque shadows, pass a `SunCache` as the `shadow` option in the lighting constructor. Register actual occluders with `shadows.cast(mesh)` and run `shadows.update(renderer, scene, light.uniforms.saltSun.value, center, time)` before rendering. Invalidate a static cache when moving a caster. Keep the horizontal openings in the geometry and `skylights` aligned. Moving the sun reprojects the windows. The floor in this small example has no roof occluder, so its direct light outside the glass remains unfiltered.

- `skylights` accepts one to eight nonoverlapping rectangles in `[minX, minZ, maxX, maxZ]` order on a common horizontal plane. The sun must be above the horizon. Without these openings, integration covers the visible ray inside the shadow map, or the whole visible segment up to `range` when only a filter is provided.
- `Atmosphere` inherits `lighting.filter` at construction. Use `filter: false` to leave the medium uncolored. A custom filter provides a shader header defining `vec3 tintAt(vec3 worldSpacePosition)` and its uniforms. The shader receives `saltSun` and `saltEnergy`. Use explicit texture LOD inside the sampling loop. A passive filter returns linear factors between zero and one.
- `LocalLights` has 1 to 16 slots. Enable `spot: true` for cone support. The cone points away from the source. Its outer and inner half angles use radians. Set the position and intensity with `set`, restore a spherical light with `point` or switch off the slot with `off`. Moving a light preserves its cone.
- One local slot can illuminate the medium. Choose it with `spotIndex`, default 0. Set `air.uniforms.spotPower.value = 0` to leave only its surface contribution. The source has finite range, a soft edge and bounded near-field intensity when its radius is positive. The camera depth buffer limits the ray. Local lights have no independent shadow maps.

## What the renderer approximates

A lower-resolution target stores emitted and scattered light in RGB and remaining transmission in alpha. The pass reconstructs world rays from opaque depth. Uniform extinction gives exact Beer-Lambert weights between the clipped endpoints. The sun integrator samples at equal transmission intervals. A stable midpoint avoids animated jitter. The local light integrates in angle to account for the fast inverse-square falloff near the source. This is a single-scattering approximation.

One bounded volume combines a hot front, rising soot and the temporary burst. Two advected 3D noise lookups break up the front and bend the smoke. For normalized byte textures a conservative reach bound skips the second lookup in empty regions. Accumulation stops below 0.9 percent remaining transmission. The plume's opacity centroid estimates how much fog lies in front. At low resolution, opaque silhouettes can show soft edges. Long overlapping plumes, fluid simulation, self-shadowing and particle-by-particle depth sorting are outside this model.

The illustration uses linear HDR intermediates when the browser supports them. The 8-bit path can clip bright emission. Neither path requires HDR display output. The [lens](lens.md) derives motion from camera reprojection. Static cameras give no shutter trail on moving particles alone. Depth of field follows opaque depth, including behind transparent smoke.

## Inspect the lab

- **Nebel** controls the medium. With it active, **Streulicht** and **Lichtstrahlen** isolate diffuse and directional scattering. Turning the fog off disables both controls and remembers the selection for the next activation. **Farbglas** stains direct sunlight and its shafts. **Spot** lights surfaces even in clear air. Its visible cone requires fog.
- **Feuer**, **Rauch**, **Funken**, **Staub** and **Glühen** are separate. **Explosion** starts a single visual event. **Stopp** ends it early. A short lockout prevents rapid retriggering. Let the event end or cancel it before comparing steady states.
- **Zeitlupe** slows the simulation. **Stillstand** holds it. **Kamerafahrt** continues independently. **Fokusfahrt** alternates between the near foreground and the emitter. **Bewegungsunschärfe** starts camera motion with a shutter. The system preference for reduced motion selects a slower start, a fixed focus and no shutter.
- The FPS button shows drawing-buffer dimensions, intermediates, GPU and CPU timings, draw count and focus distance. Shared memory estimates overlap. The scene estimate can include material maps and shadow textures already counted elsewhere.

## Quality budgets

| Setting | Standard lab | Low lab |
| --- | ---: | ---: |
| Maximum drawing pixels | 2,304,000 | 921,600 |
| Turbulence edge | 48 | 32 |
| Plume samples | 42 | 30 |
| Sun samples per visible interval | 14 | 9 |
| Spotlight samples | 18 | 9 |
| Blur taps | 10 | 6 |
| Aperture target, each axis | 50% | 50% |
| Shutter only, each axis | 100% | 50% |
| Shadow map edge | 1,536 | 768 |
| Continuous sparks | 330 | 150 |
| Dust particles | 5,620 | 1,760 |
| Additional one-shot particles | 1,250 | 450 |
| [Material pool](material-library.md) | 30 MiB | 9 MiB |

The atmospheric target uses 47% of each drawing-buffer dimension. In the HDR path, `blurScale: 0.5` reduces the aperture target to a quarter of the pixel count. The standard profile also uses `nativeShutter: true` to retain fine detail when the shutter is the only camera effect. The 8-bit path uses full-resolution blur. The floor, brick, oxidized metal and planks use four entries from the local material catalogue.

Append `?low` to try the low profile and `?ldr` for the 8-bit path. The default stage follows the browser's animation callbacks. Adaptive resolution can reduce the drawing buffer under load. For a fixed-resolution comparison, disable adaptation with `stage.quality(1, false)` after sizing.

## Example measurements

A lab run used headless Chrome 158 with integrated AMD Radeon graphics and ANGLE D3D11. The touch profile is a smaller emulated viewport on the same GPU. Actual phones can behave differently. Frame intervals include browser scheduling. GPU means come from available timer queries. These are whole-scene measurements. Use the isolated comparisons below when estimating the cost of a single effect. The source workspace stores the runs in `checks/fx.json` and `checks/fx-mobile.json`.

| Condition | 1080p FPS | 1080p frame p95, ms | 1080p GPU mean, ms | 390 × 660 FPS | 390 × 660 GPU mean, ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Live simulation | 60.00 | 16.80 | 12.48 | 60.00 | 2.07 |
| Medium, particles, glow and flame off | 60.01 | 16.80 | 7.91 | 60.00 | 1.15 |
| Colored glass | 60.01 | 16.80 | 12.22 | 60.00 | 2.12 |
| Spotlight | 60.01 | 16.80 | 13.59 | 60.01 | 2.27 |
| Burst | 60.00 | 16.80 | 13.35 | 60.01 | 2.10 |
| Focus rack | 60.00 | 17.00 | 15.27 | 60.01 | 2.46 |
| Camera orbit | 58.24 | 16.80 | 12.40 | 60.01 | 2.06 |
| Orbit with shutter | 58.24 | 16.80 | 16.59 | 60.01 | 2.37 |
| Focus and shutter | 58.24 | 16.80 | 14.67 | 60.00 | 2.43 |
| Combined effects | 55.01 | 33.30 | 18.28 | 60.01 | 2.74 |
| Combined effects, close view | 43.52 | 33.40 | 21.77 | 60.00 | 3.03 |

One 1080p callback interval reached 50 ms during the camera orbit and another reached 50 ms during the orbit with shutter. The averages do not guarantee a frame-time limit.

Estimated lens target sizes totaled 23.69 MiB in the standard profile and 2.94 MiB in the low profile. Material pool usage was 27.00 and 6.75 MiB. Both profiles fetched 5.94 MiB of source material files. The first eight test frames with additional effects required no new buffer or texture uploads and no shader compilation. Closing each stage returned tracked geometry, texture, program and material-pool counters to zero.

## Verification in the source workspace

Run `node --test spec/fx.test.mjs` for deterministic state, slot and ownership checks. With the local lab materials already prepared, `node tools/check-fx.mjs --proof` builds an isolated loopback page and records timing and visual comparisons at a 1920 × 1080 drawing size. It uses a 1920 × 1222 browser viewport to leave room for the controls. Add `--mobile` for a 390 × 844 touch viewport emulated in the same desktop browser. This only tests the layout and low profile on the host GPU.

The `live` sample uses 180 browser callbacks after 20 warm-up frames, with the original simulation clock. Other profiles advance simulation by 1/30 second per frame for repeatable comparisons while recording actual callback intervals. `combined` and `close` activate the burst, glass, spotlight, focus rack and moving shutter together. The test also checks warm uploads, final resource counts, camera cuts, depth occlusion and independent controls. Resource counts describe objects tracked by the renderer and library. The operating system and GPU driver manage their own caches.

Use `--validate --reduced` or `--validate --ldr` for the accessibility and 8-bit cases. `--fallback` checks the message and absence of material requests without WebGL 2. The following comparisons require GPU timer queries and floating-point color targets.

| Option | Comparison |
| --- | --- |
| `--tune` | Volume integration and empty-space rejection against a 128-step reference |
| `--optics` | Shared glass projection and spot visibility against specialized shader variants |
| `--scales` | Lower-resolution volume targets against native sampling |
| `--blur` | Complete scene with focus, shutter and both together against 40-tap native blur |

Timer runs are separate from readbacks. Image differences use the central half of the width and full height at two camera poses. Compare the same pose, visibility and buffer dimensions before interpreting timings.

The [third-party notices](../NOTICE.txt) cover adapted portions of the Three.js volume example, Babylon.js fire texture and Three.Quarks instance layout.
