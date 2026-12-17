# Static surfaces

Pack many rigid parts into a single draw, bake colour into distant geometry or give a UV-less surface a projected texture.

## Combine a machine housing and controls

`mergeSurfaceParts(parts, {dispose:false})` expects indexed triangle geometries in a common coordinate frame. Translate and rotate the parts before merging. The output is a fresh BufferGeometry with no material groups and one unsigned byte called `finish` per vertex. A single opaque shader can branch on this byte. Each part can specify a constant from 0 to 255 or a Uint8Array with one value per vertex. The default is zero.

```js
import {BoxGeometry, CylinderGeometry} from 'three'
import {mergeSurfaceParts} from 'saltkit-webgl/static-surface'

const caseBody = new BoxGeometry(1, 0.6, 0.3)
const dial = new CylinderGeometry(0.13, 0.13, 0.04, 32)
dial.rotateX(Math.PI / 2).translate(0.2, 0, 0.17)
const panel = mergeSurfaceParts([
  {geometry:caseBody, finish:3},
  {geometry:dial, front:1, finish:7}
], {dispose:true})
```

Read `attribute float finish` in the vertex shader. For a discrete fragment selector, pass the value as a flat varying. Give all three vertices of a triangle the same label, duplicating shared vertices at boundaries. Larger `front` values sort earlier. Favour the dominant viewing angle to give opaque depth testing a chance to reject hidden fragments. This order stays fixed when the viewer walks behind the object.

The merge requires separate Float32 positions and normals. Optional Float32 UVs become zero on parts without them. Additional streams, morphs and partial draw ranges are outside this compact layout. Use [Three.js mergeGeometries](https://threejs.org/docs/pages/module-BufferGeometryUtils.html) when a different layout is needed. The merge allocates final typed arrays up front, remaps indices directly, computes a bounding sphere and switches from 16 to 32-bit indices at 65,536 vertices. With `dispose:true`, each unique source geometry is released once after success. The caller owns the returned geometry. Keep distant groups separate when merging would prevent useful culling.

Use `GeometryBatch` from `saltkit-webgl/geometry-batch` for repeated templates that still need transforms and vertex colours. Use `mergeSurfaceParts` when positions and normals are already in one frame and the material needs an exact byte identifier.

## Bake a distant proxy

`bakeVertexColor(geometry, paint)` modifies a private geometry in place before upload. Fill the reusable Three.js Color with linear RGB. The remaining arguments are normal X, Y, Z and vertex index. A successful bake removes normal and UV attributes. Use an unlit material with vertex colours. An error in the painter leaves those inputs intact.

```js
import {Mesh, MeshBasicMaterial, SphereGeometry} from 'three'
import {bakeVertexColor} from 'saltkit-webgl/static-surface'

const proxy = bakeVertexColor(new SphereGeometry(1, 24, 16), (colour, x, y) => {
  const daylight = Math.max(0, 0.6 * x + 0.8 * y)
  colour.setRGB(0.07 + daylight, 0.04 + daylight * 0.8, 0.05)
})
scene.add(new Mesh(proxy, new MeshBasicMaterial({vertexColors:true})))
```

This replaces three Float32 normal channels and two UV channels with three Float32 colour channels. It saves eight bytes per vertex when both input streams exist. Baked lighting stays attached to the object. Replace the proxy before the viewer resolves individual faces or expects dynamic highlights.

## Project a tiled colour map

`triplanarGLSL` supplies the WebGL 2 fragment function `saltTriplanar(sampler2D imageMap, vec3 point, vec3 normal, float density)`. Use a repeat-wrapped texture with mipmaps, a unit normal and a matching position frame. The density is repetitions per world unit. Here a separate sandstone surface receives one repetition every four units.

```js
import {triplanarGLSL} from 'saltkit-webgl/static-surface'

const coat = light.surface({
  uniforms:{stone:{value:stoneTexture}},
  fragmentHeader:triplanarGLSL + 'uniform sampler2D stone;',
  paint:'base *= saltTriplanar(stone, P, N, 0.25);'
})
```

This implementation blends the [three axis projections](https://developer.nvidia.com/gpugems/gpugems3/part-i-geometry/chapter-1-generating-complex-procedural-terrains-using-gpu) by fourth powers of the normal components. It evaluates derivatives before the branches and skips weights at or below 0.001. Call it in uniform control flow. A flat face aligned with an axis typically needs one sample, a corner can need three. It returns RGB without transforming tangent-space normals. Confirm the result under the intended shader, camera distance and GPU.

Run `node --test spec/static-surface.test.mjs` to compare labels and indices with a conventional merge, test the 32-bit boundary, verify ownership and exercise the lighting material setup. CPU checks do not compile GPU programs.
