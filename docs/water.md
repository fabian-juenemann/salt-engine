# Two-sided water

Use `WaterSurface` for a rectangular opening in a pool, cistern or sheltered dock. Its local Y axis is vertical. One scene unit should be one metre for the default absorption. A single `WaterWaves` instance keeps the grid, [caustic projection](./caustics.md) and [waterline](./waterline.md) in phase.

## Small integration

This function expects a [Stage](./runtime.md) with a perspective camera in a furnished scene, its `Lighting` instance and an existing opaque floor mesh. The caller retains the original floor material. Set `level` in world coordinates. Place the floor at or above the computed bottom and keep the walls outside the opening.

```js
import {WaterSurface, WaterWaves, SmoothCaustics} from 'saltkit-webgl'

export function pool(stage, light, floor) {
  const bounds = /** @type {const} */ ([-4, -7, 4, 7])
  const depth = 2.35
  const waves = new WaterWaves({amplitude: 0.016, wavelength: 0.81})
  const water = stage.own(new WaterSurface(light, {
    bounds, depth, waves, room: [-6, -10, 6, 10], ceiling: 8,
    width: 800, height: 450, wetWidth: 384, wetHeight: 672
  }))
  const focus = stage.own(new SmoothCaustics(light, {waves, bounds, depth}))
  floor.material = light.surface(water.surface(focus.surface({
    color: 0x7eb8c2, roughness: 0.38
  })))
  stage.scene.add(water.mesh)
  let revision = 0
  stage.use(s => {
    light.setTime(s.time)
    focus.update(s.renderer, s.time)
    water.capture(s.renderer, s.scene, s.camera, revision, revision + focus.count)
  })
  return {
    water,
    changed() { ++revision },
    restore() { water.invalidate(); focus.invalidate() }
  }
}
```

Call `changed()` when lighting, visible meshes, textures or a projector changes. For a changing lamp attached to the camera, invalidate even while the lamp direction alone changes. The example uses monotonically increasing integers. Use a single shared counter or the same epoch for both targets when necessary. Do the capture after camera and world transforms, before the final scene draw. Reset both effects on context restoration. Add every other direct receiver that can be seen underwater through `water.surface(...)`. It installs extinction along the eye ray and disables that term during the two captures.

## What costs a draw

- An off-axis view looks into the opposite volume. This capture survives pure rotation, vertical movement and changes of zoom. Translation along the surface, a new far plane, a layer change or a new content epoch can invalidate it.
- In an indoor pool the virtual eye below the building can project the underside of the raised rim across a high window. Set `airClearance` to the height of that trim above the water, e.g. `0.29` for a 28 cm lip. This clips the low strip only in the upward transmitted view and preserves the projected positions of higher objects. Use the default zero if the view must include low objects just above the waterline. The value must be below `ceiling`.
- A reflected camera uses an oblique clip plane and overscan. At grazing angles a signed, projection-dependent footprint keeps the bilinear filter away from samples behind the wall. It affects the lookup position. Fresnel weight and optical distance remain unchanged.
- The visible grid draws once in the main view. The ray directions obey Snell’s law. The shader splits power with unpolarized Fresnel and rejects transmission beyond the critical angle. It checks an intermediate depth sample for submerged objects closer than the projected floor. The medium uses exponential RGB extinction toward a constant scattering color.
- When the grid is outside the camera frustum, the surface skips both scene renders. The eye depth still updates for objects viewed underwater. `capture` returns whether either target was redrawn. Inspect `dry.count` and `wet.count` to separate the two.
- The optional masks `airLayers` and `subLayers` are bit masks. For layer 2 pass `1 << 2`. Enable both on the main camera. Use `water.exclude(mesh)` to omit a feedback source or a screen-space overlay. An exclusion invalidates both targets.

## Memory and limits

`water.bytes` counts position data, indices, color and estimated depth storage for both captures. The default 32 MiB `maxBytes` guard runs before the mesh and targets are allocated. Waves, caustics, the presenting canvas, material textures, driver alignment and [lens buffers](./lens.md) have separate budgets. Prefer smaller captures before sacrificing the main image resolution. For devices without renderable half floats use `hdr: false`. `depthCorrection: false` retains Fresnel and absorption, but removes depth-based foreground correction. Bare rectangular tanks can use that profile.

These views approximate single intersections inside axis-aligned volumes. Hidden surfaces, objects beyond a wall, curved tanks and multiple internal reflections need different geometry or passes. A wave crest crossing the camera is a difficult case. The [waterline mask](./waterline.md) can blend lens and audio across it. Use [Vessel](./vessel.md) for a curved glass bowl. Use [RunoffField](./runoff.md) for moving surface water on terrain. This optical interface does not simulate the fluid volume.

## Evidence

In the source workspace, run `node --test spec/water.test.mjs`, `node tools/check-water.mjs` and `node tools/check-pool.mjs --long`. The calibration scene compares analytically projected targets and checks for leaks by changing only the bright background outside the pool. At the tested revision, 15 pairs of 1920 × 1080 frames had zero changed pixels attributable to that background. A suspended marker was within 0.26 px at an eye height of 0.6 m. At 0.0501 m the near-view deviation was 1.01 px. Against the variant without the footprint correction, the paired median cost rose by about 0.08 to 0.09 ms. Two millimetres above the waterline, the RMS luminance gradient changed by -1.90 and +2.05 percent at the two measured roll angles. See [measurements](../checks/water.json), [paired detail](../checks/water-inset.json) and [types](../engine/water.d.ts). The values apply to these fixtures and the tested device.
