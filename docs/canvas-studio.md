# CPU studio lighting

Use `StudioCanvasRenderer` for a small product view, a rotating exhibit or an
assembly diagram. It extends [CanvasRenderer](fallback.md) and accepts the same
geometry, texture, sample and memory limits. It needs a fresh Canvas 2D
surface. The renderer makes no WebGL requests.

```js
import { HemisphereLight, Mesh, MeshStandardMaterial, PerspectiveCamera,
  PointLight, Scene, TorusGeometry } from 'three';
import { StudioCanvasRenderer } from '../engine/canvas-studio.js';

const renderer = new StudioCanvasRenderer({
  canvas: document.querySelector('canvas'), maxPixels: 384000, partial: true, smoothEdges: true,
  backdrop(rgba, width, height) {
    for (let y = 0; y < height; ++y) {
      for (let x = 0; x < width; ++x) {
        const i = 4 * (y * width + x);
        rgba[i] = 12;
        rgba[i + 1] = 18;
        rgba[i + 2] = 24 + 22 * (1 - y / height);
        rgba[i + 3] = 255;
      }
    }
  }
});
renderer.setSize(800, 480);
const scene = new Scene();
const camera = new PerspectiveCamera(35, 800 / 480, 0.1, 24);
camera.position.z = 5;
const ring = new Mesh(new TorusGeometry(0.86, 0.2, 18, 60),
  new MeshStandardMaterial({ color: 0xc98e59, metalness: 0.82, roughness: 0.26 }));
ring.rotation.y = 0.5;
const panel = new PointLight(0xffeccd, 70, 10);
panel.position.set(-2, 2, 3);
scene.add(ring, panel, new HemisphereLight(0xbde3ff, 0xd78145, 0.34));
renderer.render(scene, camera);
// On teardown, dispose ring.geometry, ring.material and renderer.
```

## Material response

Standard and physical materials with scene lighting use view-dependent
vertex shading. Directional and point lights appear in reflections as soft
panels. A hemisphere light adds broad sky and floor reflections. A Schlick
curve lifts the reflectance at grazing angles. Metalness tints the reflection
and roughness broadens highlights. Physical material clearcoat adds a small
gloss boost. Vertex colour scales the reflected and diffuse light together,
which is useful for baked contact darkening. The shader compresses bright
values before texture modulation and the inherited sRGB output conversion.

Use additional profile vertices around a chamfer to sample a narrow highlight.
A broad polished face with very few vertices can miss the reflection entirely.
These are approximations for opaque exhibits. Environment maps, normal maps,
transmission, interreflection and ray-traced shadows are outside this model.
The base renderer still handles basic materials, Lambert surfaces and Salt
materials. The base light count and clipping limits still apply.

## Background and static layers

- A `backdrop` painter fills one renderer-owned, row-major RGBA8 array.
  Write all pixels with alpha 255. The origin is at the top left. The painter
  runs on first use and after the drawing buffer changes size. The result
  replaces the clear colour. Call `setBackdrop(painter)` to repaint after an
  input change or `setBackdrop(null)` to return to the scene colour.
- The backdrop retains four extra bytes per pixel. `report().backdropBytes`
  is included in `report().bytes`. A disposed renderer releases the array.
- Set `smoothEdges` to soften high-contrast stair steps before presentation.
  The filter samples a one-pixel neighbourhood in the CPU array and estimates
  local contrast from green. It can miss changes between colours of similar
  green intensity. It is a spatial approximation without temporal history
  or multisampling. Partial presentations include a one-pixel margin.
  The optional output buffer adds four bytes per pixel, reported as
  `edgeBytes` and included in `bytes`. No canvas readback is required.
- The optional `floor` mesh lets a transparent ground shadow share a static
  colour and depth layer. Include it under a root passed to `cacheStatic`.
  Keep depth testing on and every moving object in front of this plane for
  every camera position. Omit the option for arbitrary transparency or
  cameras that cross the floor.
- Use `invalidate()` whenever the lighting, a fixed object or its texture
  changes. Camera movement and viewport changes already invalidate the
  layer. A cache miss draws the ordinary scene. The next unchanged frame
  can build a new layer if it fits the configured budget.

See `examples/fallback.js` and `examples/fallback-machine.js` for an
interactive CPU-only assembly with a small texture atlas and a cached shadow.
