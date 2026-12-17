# Glazed tile

`ceramicTiles` adds procedural joints, bowed faces, bevel normals and per-tile color variation. The projection uses a dominant world axis. It works best on fixed floors, pools and walls. A moving or rotated object will pass through the pattern.

```js
import {ceramicTiles} from 'saltkit-webgl/ceramics'

export function tiles(light, reflector) {
  return light.surface(ceramicTiles(
    {color: 0x95c6b8, roughness: 0.21, reflector},
    {size: [0.2, 0.1], joint: 0.003, bevel: 0.002, stagger: 0.5,
     grout: 0x67797c, variation: 0.14, origin: [0, 0]}
  ))
}
```

`size` is the pitch including the joint. Dimensions, origin and bevel are in world units. The joint plus twice the bevel must be less than the smaller pitch. `stagger` offsets each row by a fraction of a column. `variation` controls face brightness, `slope` controls the edge tilt and `bow` bends the face. Keep the world origin nearby for small tiles.

The shader projects screen derivatives of world position before choosing each UV width. It integrates joint coverage over the footprint, removing the common integer tile index for numerical stability. Narrow bevels and random face variation fade with distance. Four uniforms and the shared Salt noise map are sufficient. This approach makes no new images or draw calls. A real geometric edge still needs a mesh.

Combine `water.surface` and `focus.surface` around the returned options for [water](./water.md) and [caustics](./caustics.md). To assign a stripe by wall orientation, test `geometricNormal` rather than the beveled `N`. The extra `coat` hook runs after the procedural layer. The pool uses `tileFace` as the weight for submerged marking paint.

See [types](../engine/ceramics.d.ts) and [composition tests](../spec/ceramics.test.mjs).
