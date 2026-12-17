# Aperture windows

Restrict a secondary render to the pixels visible through a rectangular opening, including guard bands for reflected or distorted samples.

## Example

A flooded subway platform is visible through a shutter. The opening is a rectangle centred at the local origin in XY. Supply its current world matrix. Keep the full projection for texture sampling. Update camera and opening matrices before calling `fit`.

```js
import {ApertureWindow} from 'saltkit-webgl/aperture'
import {waterRows} from 'saltkit-webgl/water-window'

const opening = new ApertureWindow({
  size: [3, 2.4], matrix: shutter.matrixWorld,
  flipX: true, pad: [0.03, 0.08], border: 2
})
function drawReflection(camera, target) {
  const {width, height, scissor} = target
  const rows = waterRows(camera, height, 0.08)
  if (!opening.fit(scissor, camera, width, height, rows)) return
  target.scissorTest = scissor.z !== width || scissor.w !== height
  const previous = renderer.getRenderTarget()
  renderer.setRenderTarget(target)
  try { renderer.render(platform, reflectedCamera) }
  finally { renderer.setRenderTarget(previous) }
}
```

Use the full, unreflected camera for `fit(out,camera,width,height,rows)`. `flipX` mirrors the projected X axis for a horizontal mirror. Default is false. `out` is a Vector4 with bottom-left X, Y, width and height in [scissor pixels](https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/scissor). False means the caller can skip the pass. Optional `rows` limits height measured from the bottom. Omit it for a full-height target.

## Budget and checks

Four corner projections use one reusable matrix. No new render target or pass is created. `pad` is a pair of fractions of full target size. Include your largest distortion. `border` adds two filter pixels by default. Allow additional room for mip filtering. Give the target a dedicated owner, restore shared renderer state after use and invalidate any cached view when the exposed rectangle grows.

Off-axis and non-perspective lenses keep all permitted rows. So does an opening crossing the near plane. A scissor reduces shaded area while vertex cost can remain unchanged. Pair with `sector-culling` for curved background meshes. Test both sides of the doorway, rolling views and maximum sample displacement. Run `node --test spec/aperture.test.mjs spec/portal-scenery.test.mjs`.
