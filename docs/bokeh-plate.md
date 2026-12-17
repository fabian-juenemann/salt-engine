# Bokeh plate

Bake distant glows, soft light discs and reflected streaks into a single canvas texture for a defocused background.

Import `bokehPlate` from `saltkit-webgl/bokeh-plate`. Nothing is drawn on import. The painter runs once, synchronously, when you create the plate. Keep moving silhouettes and close reflections in your live material.

## Model distant harbor lights

```js
import {MeshBasicMaterial} from 'three'
import {bokehPlate} from 'saltkit-webgl/bokeh-plate'

const harbor = bokehPlate(({context, aspect, soft, lamp}) => {
  context.fillStyle = '#091524'
  context.fillRect(0, 0, aspect, 1)
  soft(1, 0.44, 0.94, 0.23, [28, 55, 73])
  lamp(0.65, 0.41, 0.037, [248, 125, 45])
  lamp(1.38, 0.42, 0.023, [167, 224, 255], 0.8)
}, {height: 192, aspect: 2, reflect: (x, y) => 1.1 - y})
const backdrop = new MeshBasicMaterial({map: harbor, depthWrite: false})
```

Use `backdrop` on a distant plane with the same aspect. For camera travel, sample an overscanned plate from a custom `studioBackdrop` shader and move its UV offset. Dispose the material and texture separately.

- Coordinates use canvas heights, X from 0 to `aspect` and Y from 0 at the top to 1 at the bottom. Colors are sRGB triples of 0 to 255. `soft(x,y,rx,ry,rgb,gain,disc)` uses positive radii and a nonnegative brightness. Set `disc` to true for a flatter core. `lamp(x,y,radius,rgb,gain)` combines a halo and disc with additive blending. A positive gain above 1 strengthens the halo as the core saturates.
- `reflect(x,y,radius)` optionally supplies the Y of a reflected streak or returns null to skip one. This is an authored approximation for distant sources. It does not update with water waves, focal length or moving lights.
- Default height is 256 and aspect is 3. Height is limited to 2,048, width to 4,096 and area to 4,194,304 pixels. The GPU image uses approximately four bytes per pixel without mipmaps. Budget the CPU canvas separately. A dedicated `canvas` may be supplied. The function resets its dimensions and needs a 2D context. Keep it alive for context restoration.

The brush uses [radial gradients](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/createRadialGradient) and [canvas compositing](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/globalCompositeOperation). A [Three.js CanvasTexture](https://threejs.org/docs/pages/CanvasTexture.html) carries the result. Run `node --test spec/bokeh-plate.test.mjs` and confirm that panning the view leaves the texture version unchanged.
