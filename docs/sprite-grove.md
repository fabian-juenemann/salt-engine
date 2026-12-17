# Instanced foliage and canopy shading

spriteGrove draws wind-bent foliage from one atlas using spatial batches of instanced quads and conservative bounds.

## A garden border

Use a transparent colour atlas with two equal crops. Positions denote the base of each plant in world metres. Keep the parent transform at identity.

```js
import { Group } from 'three'
import { Lighting } from 'saltkit-webgl/lighting'
import { spriteGrove } from 'saltkit-webgl/sprite-grove'

export const garden = new Group()
export const light = new Lighting()
export function plant(atlas) {
  const plants = Array.from({ length: 60 }, (_, i) => ({
    x: i * .4, y: 0, z: (i % 3) * .14,
    width: .56, height: .8, tile: i % 2, flip: i % 4 < 2
  }))
  const grove = spriteGrove(light, atlas, [[0, 0, .5, 1], [.5, 0, 1, 1]], plants)
  garden.add(...grove.meshes)
  return grove
}
```

Call `light.setTime(seconds)` to animate and set `light.uniforms.saltWind.value.x` for sway. This vertical card shader handles sunlight, haze and cutout alpha. Keep a mesh representation for close or overhead views. Raycasting against these cards is disabled. The returned object exposes `count`, `meshes` and `bytes`. `dispose()` removes the meshes and releases geometry and material. Lighting and atlas remain caller-owned.

## Budget and optional features

Each card stores a base, dimensions, gain and normalized crop in 40 bytes. Each nonempty batch adds 60 bytes for its indexed quad. This count excludes textures and implementation overhead. [InstancedBufferGeometry](https://threejs.org/docs/pages/InstancedBufferGeometry.html) submits the repeated geometry. Order plants by location. `chunk` defaults to 440 plants per draw. Smaller chunks allow tighter culling. Other settings include `name`, alpha `cutoff` (0.32) and minimum bound expansion `pad` in metres. Transparent texels still cost fragment work.

`canopyMask(sun, { left, back, width, length, maxWidth, maxHeight })` builds an optional R8 field with mipmaps. Call `shade(x,z,height,span)` once per plant before use. Sample `map` at `(worldXZ - offset.xy) * offset.zw` and use red as coverage. Larger coverage should darken the ground. Width and length use world metres. The field begins at one texel per metre and caps at 1024 by 1280 by default. Choose a smaller limit for constrained devices. Rebuild under a new sun and dispose the old field.

For a separate overhead renderer, inject `canopyVertexGLSL` and `canopyFragmentGLSL` into WebGL 2 shaders. `canopyRight(eye)` accepts the vector from base to camera and handles a vertical view. `canopyPair(atlas,uv,top)` expects UVs in the lower half for the overhead tile. A zero blend samples only the upper side tile, one samples only the overhead tile, and intermediate values mix both. Derivatives are evaluated before branching. Call from uniform control flow.

Run `node --test spec/sprite-grove.test.mjs` to verify instance payload, atlas flips, shadow samples and resource ownership.
