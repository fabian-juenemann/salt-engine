# Waterline

A swimmer can look down through the surface with the eye still in air.
`Waterline` measures which part of the camera's near plane is in the
water. Use the per-pixel mask for a split view and the screen average
for a gradual effect such as a change in colour grading.

## Share a surface

Use one [WaterWaves](caustics.md) instance and the same dimensions for
`WaterSurface`, `Caustics` and `Waterline`. World coordinates are metres
with Y up. The example uses the default waterline bounds and depth.

```js
import { ShaderMaterial } from 'three'
import { WaterWaves } from 'saltkit-webgl/caustics'
import { RippleField } from 'saltkit-webgl/ripples'
import { Waterline } from 'saltkit-webgl/waterline'

const ripples = new RippleField({ displacement: true, span: 8 })
const waves = new WaterWaves({ ripples })
const pool = { waves, level: 0, bounds: [-4.25, -7.5, 4.25, 7.5], depth: 2.35 }
const line = new Waterline(pool)

// Diagnostic material for a full-screen plane with positions in [-1, 1].
const chroma = new ShaderMaterial({
  uniforms: line.uniforms,
  depthTest: false,
  depthWrite: false,
  vertexShader: `
    varying vec2 vUV;
    void main() {
      vUV = uv;
      gl_Position = vec4(position.xy, 0., 1.);
    }`,
  fragmentShader: line.header + `
    varying vec2 vUV;
    void main() {
      float wet = saltUnder(vUV);
      gl_FragColor = vec4(1. - wet, .24 + 2.8 * wet * (1. - wet), wet, 1.);
    }`
})

function updateMask(camera, seconds, dt, cut = false) {
  ripples.update(dt)
  waves.setTime(seconds)
  camera.updateWorldMatrix(true, false)
  line.update(camera, dt, cut)
  return line.fraction
}
```

Advance each shared input once per frame. Finish the camera pose before
calling `update`. Refresh its projection matrix after changes to the lens
or viewport. Use a separate waterline per simultaneous view. The camera
used to draw a full-screen pass can differ from the scene camera passed
to `line.update`.

The bounds order is `[minX, minZ, maxX, maxZ]`. The wall edges and bed at
`level - depth` belong to the volume. Omit `waves` for still water.
Only four-channel ripple fields displace the surface. The two-channel
mode changes shading normals alone.

## Choose a reading

| Reading | Meaning |
| --- | --- |
| `line.eye` | Signed vertical distance from the local free surface in metres. Positive means above. The wave field extends mathematically outside the footprint. |
| `line.underwater` | True when the eye is strictly below the surface and inside the walls and bed. |
| `line.fraction` | Estimated wet area of the current near plane, from 0 to 1, including the exposure interval. |
| `line.sample(u, v)` | CPU wet fraction at a point in the unit square, before spatial antialiasing. |
| `saltUnder(vec2 uv)` | Fragment shader mask, with (0, 0) at bottom left and positive Y pointing up. |

The eye and the near plane can cross at different times. Use
[Swim](swim.md) and its hysteretic `onCross` for physical entry events.
Use a ray length or a depth buffer for underwater attenuation. The mask
measures coverage and has no information about the distance to a wall.

## Integrate a pass

- Spread `...line.uniforms` into a material and prepend `line.header` to
  the fragment shader. Preserve the uniform wrappers. The header includes
  the guarded wave declarations when a wave field is present.
- Evaluate `saltUnder(uv)` before pixel-dependent branches or `discard`.
  It uses `fwidth` for a narrow edge. Mix linear colours in the same pass
  with `mix(dryColour, wetColour, wet)`.
- Supply `dt` in seconds. On the first update, a camera change, a cut,
  zero elapsed time or a gap longer than 125 ms, only the current frame
  contributes. For a teleport call `line.update(camera, dt, true)`.
- The waterline borrows the waves. Dispose of the host material and the
  ripple field when their owners finish with them. The mask creates no
  render target, texture or additional draw call.

## Accuracy and cost

The near plane is reconstructed from the projection and camera pose.
Perspective and orthographic lenses can have a shifted centre, skew,
roll and inherited rig scale. Use the main camera with a fixed local
near distance. A custom oblique clip plane needs a different projection
model.

The fragment shader evaluates the current eight harmonics directly.
Their phases are shifted to the lens centre in double precision before
upload. A displaced ripple field adds one filtered lookup into the
existing texture. A uniform shortcut skips this work on wholly dry or
wet frames when conservative bounds prove the result.

Only the change in signed height is interpolated from a 4 by 4 stencil.
Small changes use a short exposure. Fast motion can use the whole frame
interval, preserving a transition even when a dive moves farther than
the lens height in one step. The current walls and bed always clip the
result.

The CPU clips the near plane to the volume, splits the polygon into
triangles and integrates submerged area over the exposure. With waves,
each edge is divided into twelve intervals. A very wide orthographic
view or unusually short waves can reduce the accuracy of this average
and of the motion estimate. The current per-pixel surface still uses the
full wave field. A coarse water mesh can also differ from the analytical
surface between its vertices.

## Verify

```sh
node --test spec/waterline.test.mjs
node --expose-gc spec/waterline.test.mjs --bench
node spec/waterline.test.mjs --chroma
```

The optional Node profile writes `checks/waterline.json`. It times
batches of updates with a moving camera and fixed wave phase. The trace
counts collections during 16,384 warmup steps, then records heap change,
garbage collections and ArrayBuffer growth over 8,192 further updates.
JIT behaviour and temporary numbers can vary with the runtime.
Scratch bytes count instance-owned typed arrays
and exclude the shared wave data, JS objects and driver storage.

The WebGL check reads back RGBA8 pixels and compares them with CPU
queries before JPEG compression. It records errors and device details
in `checks/waterline-chroma.json`. In `checks/waterline-chroma.jpg`,
the top row shows a flat surface, wind and an impact ripple. The bottom
row shows a shifted lens in a translated pool, wall and bed clipping,
then a rapid descent. Orange means air, blue means water and the green
band marks mixed coverage.
