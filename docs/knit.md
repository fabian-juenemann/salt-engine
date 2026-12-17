# Knitted fabric

The optional `knitFabric` helper adds ribbed stitches to a [lit material](./lighting.md) without a texture. It uses existing mesh UVs. The default is 112 columns and 72 rows per repeat. In the [portrait](../examples/portrait.js) the two axes follow the circumference and the accumulated arc length of the collar. Matching normals across the seam prevents a narrow line through the garment.

```js
import {knitFabric} from 'saltkit-webgl/knit'

export function wool(light) {
  return light.surface(knitFabric({
    color: 0x255860, roughness: 0.86
  }, {stitches: [148, 82], relief: 0.3, sheen: 0.035}))
}
```

- A UV repeat with an integer number of columns closes on a seam. Set a repeat according to the physical length of the surface. `relief` in [0, 2] controls the normal slope. `sheen` in [0, 1] sets a broad grazing reflection.
- One `vec4` holds all four values. No additional vertices, samplers or render passes are required. The fragment program evaluates the row and column frequencies independently, fades them near the pixel limit and reconstructs the tangent basis from screen derivatives. Detail has a real arithmetic cost, particularly on a close garment covering the screen.
- The optional `knitGLSL` fragment declares `float knitRib(vec2 uv, vec3 worldPosition, inout vec3 normal)` and `float knitSheen(vec3 normal, vec3 view)`. The first returns the albedo multiplier and updates a unit normal. The second returns grazing intensity. Run derivative functions in uniform control flow. Keep the unperturbed normal for shadow bias.
- Stitches are a surface approximation. They do not change the silhouette or cast separate shadows. For moving fabric combine the material with the [cloth solver](./cloth.md). Avoid degenerate UVs. The example uses the same knit functions with the portrait lighting rig.

See [types](../engine/knit.d.ts) and [composition tests](../spec/ceramics.test.mjs).
