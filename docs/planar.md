# Planar reflections (`PlanarReflection`, `ViewTarget`)

`PlanarReflection` renders a live mirror camera clipped obliquely to any flat plane (floors, water, puddles, glass panels, wall mirrors) into an offscreen texture. It works with **both** standard Three.js `ShaderMaterial` / custom materials and Salt's `light.surface()` shaders.

## Ready-to-paste Three.js mirror (with optional alternate-reality layer)

```js
import { Mesh, PlaneGeometry, ShaderMaterial } from 'three'
import { PlanarReflection } from 'saltkit-webgl/planar'

const mirror = new Mesh(stage.own(new PlaneGeometry(40, 40)), null)
mirror.rotation.x = -Math.PI / 2

const planar = stage.own(new PlanarReflection({
  point: [0, 0, 0],
  normal: [0, 1, 0],
  width: 640,
  height: 360,
  exclude: [mirror],
  // Optional: show layer-2 objects ONLY inside the mirror!
  layers: (1 << 0) | (1 << 2)
}))

// CRITICAL when using a custom layer bitmask:
// Enable that layer on every Three.js light or layer-2 meshes render dark/unlit!
sun.layers.enable(2)
hemi.layers.enable(2)

mirror.material = stage.own(new ShaderMaterial({
  uniforms: {
    tRefl: planar.uniforms.planarView,
    uVP: planar.uniforms.planarVP
  },
  vertexShader: `
    uniform mat4 uVP;
    varying vec4 vClip;
    void main() {
      vec4 w = modelMatrix * vec4(position, 1.0);
      vClip = uVP * w;
      gl_Position = projectionMatrix * viewMatrix * w;
    }
  `,
  fragmentShader: `
    uniform sampler2D tRefl;
    varying vec4 vClip;
    void main() {
      vec2 uv = vClip.xy / max(vClip.w, 0.0001) * 0.5 + 0.5;
      vec3 refl = texture2D(tRefl, clamp(uv, 0.001, 0.999)).rgb;
      gl_FragColor = vec4(refl * 0.78, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `
}))

stage.scene.add(mirror)
let epoch = 0
stage.use(({ renderer, scene, camera }) => {
  planar.capture(renderer, scene, camera, ++epoch)
})
```

## Salt `light.surface()` integration

For Salt surfaces, pass `planar.header`, `planar.uniforms`, and call `planar.sample` (`planarReflection(P, R, rough)`) as the reflection source:

```js
const floor = light.surface({
  roughness: 0.16,
  uniforms: planar.uniforms,
  fragmentHeader: planar.header,
  reflection: planar.sample
})
```

## API and options

| Option / Member | Meaning |
| --- | --- |
| `point`, `normal` | World-space anchor and unit normal of the mirror plane (defaults `[0,0,0]` and `[0,1,0]`). Update dynamically via `planar.setPlane(point, normal)`. |
| `width`, `height` | Offscreen render target dimensions in pixels (defaults `480 x 270`). `640 x 360` balances sharpness and 60 FPS on integrated GPUs. |
| `hdr` | Use half-float color target (`false` by default). Set `true` when compositing into HDR `LensPass` for bright specular highlights. |
| `mips` | Generate mipmaps (`true` by default) for roughness-blurred reflections. |
| `exclude` | Array of objects hidden during capture (always exclude the mirror mesh itself!). Add more later with `planar.exclude(...objs)`. |
| `layers` | Optional camera layer bitmask for the reflection camera (defaults to main camera's mask). Remember to enable custom layers on lights too (`sun.layers.enable(2)`). |
| `bias` | Oblique near-plane clip offset (default `0.001`). |
| `uniforms` | `{ planarView, planarVP, planarFlags }` - shared live uniform objects. |
| `capture(renderer, scene, camera, epoch)` | Renders the reflected view before the main draw. Increment `epoch` when scene geometry or lights animate; skips redundant draws when static. |
| `enable(flag)` / `invalidate()` / `dispose()` | Toggle capture, force refresh, or release the render target. |

## Helpers

- `mirrorTransform(plane, out)` writes the 4x4 reflection matrix across a `THREE.Plane`.
- `clipProjection(camera, plane, bias)` applies Eric Lengyel's oblique near-plane clipping to a perspective or orthographic camera so geometry behind the mirror cannot bleed into the reflection.
- `ViewTarget` is the shared offscreen render-target lifecycle class also used by `Portal`.
