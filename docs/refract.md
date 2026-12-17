# Thick glass for a small number of props

`GlassVolume` places a solid dielectric on one rigid mesh. It traces the front and back interfaces, then looks up scene color in a cropped depth view. The optional enclosed-object path solves for the image of an opaque object inside a sphere. It is useful for the orange knot in the lighting studio. For a container with an opening, wall thickness and a liquid surface, see [the glass vessel](./vessel.md).

![A glass sphere and a faceted solid over matching plinths](../checks/refract.jpg)

[Thin material](../checks/refract-alpha.jpg) · [Environment alone](../checks/refract-fallback.jpg) · [Sphere detail](../checks/refract-knot.jpg) · [Faceted detail](../checks/refract-gem.jpg) · [Moving camera and foreground object](../checks/refract.webm)

## A complete example

Use a Three.js WebGL 2 renderer with a nonzero drawing buffer. Call `makeGlass(renderer)` once. Call `draw(seconds)` on each frame and `dispose()` on teardown.

```js
import { Color, Mesh, PerspectiveCamera, PlaneGeometry, Scene,
  SphereGeometry, TorusKnotGeometry } from 'three'
import { GlassVolume, Lighting, ReflectionProbe } from 'saltkit-webgl'

export function makeGlass(renderer) {
  const scene = new Scene()
  scene.background = new Color(.13, .22, .31)
  const canvas = renderer.domElement
  const camera = new PerspectiveCamera(38, canvas.width / canvas.height, .025, 40)
  const light = new Lighting({ direction: [-.5, .61, .61] })
  const probe = new ReflectionProbe({ size: 96, position: [0, 0, 0] })
  const shell = new Mesh(new SphereGeometry(1, 64, 40),
    light.glass({ opacity: .08, reflector: probe }))
  const knot = new Mesh(new TorusKnotGeometry(.34, .11, 144, 24),
    light.surface({ color: 0xe94e14, roughness: .32, metalness: .34, reflector: probe }))
  const wall = new Mesh(new PlaneGeometry(16, 8), light.surface({
    color: 0x85ceda, paint: 'base *= .22 + .78 * smoothstep(-.02, .02, sin(3.2 * P.x));'
  }))
  wall.position.z = -3
  scene.add(shell, knot, wall)
  probe.exclude(shell, knot).capture(renderer, scene)
  const glass = new GlassVolume(light, shell, {
    probe, size: 320, ior: 1.42, absorption: [.14, .04, .02],
    contents: [knot], contentSize: 384
  })
  return {
    glass,
    draw(seconds = 0) {
      camera.aspect = canvas.width / canvas.height
      camera.updateProjectionMatrix()
      camera.position.set(1.25 * Math.sin(seconds), .37, 3.8)
      camera.lookAt(0, 0, 0)
      knot.rotation.y = .3 * seconds
      glass.capture(renderer, scene, camera)
      renderer.render(scene, camera)
    },
    dispose() {
      glass.dispose()
      for (const mesh of [shell, knot, wall]) mesh.geometry.dispose()
      probe.dispose()
      light.dispose()
    }
  }
}
```

The same class is available at `saltkit-webgl/refract`. Its public types include `GlassVolumeOptions` and `GlassPath`. The [example check](../tools/refract-docs.mjs) bundles the code block above, renders it in Chrome and checks its resource counters after disposal.

## Choose the solid

Create `new GlassVolume(light, mesh, options)` after setting up the [local package](./install.md), lighting rig and probe. The class replaces one mesh material. The original remains available through `glass.original`. Use `glass.enabled = false` to restore it and skip captures. Set it back to `true` to recapture on the next frame.

| Option | Default | Effect |
| --- | --- | --- |
| `shape` | `'sphere'` | Use a full sphere in local space. Apply scale to the mesh or its parents for an ellipsoid. `'convex'` accepts a closed outward-facing polyhedron such as a cut stone or slab. |
| `ior` | 1.48 | Index relative to air. The allowed range is 1 to 3. |
| `absorption` | `[.16, .045, .02]` | RGB extinction coefficients per world unit. Zero is clear. Larger red absorption gives a cyan tint along longer paths. |
| `roughness` | .07 | Reflection blur and sun width, from 0 to 1. Transmission stays sharp. |
| `probe` | `null` | Optional borrowed `ReflectionProbe` for reflection and missed rays. The rig environment or procedural sky supplies the fallback. |
| `panel` | Rig panel if present | Optional `PanelLight` softbox reflection. Pass `null` to omit it. |
| `size`, `hdr` | 384, `false` | Square view width in pixels and a request for half-float scene color. Allowed widths run from 32 to 2048. |
| `margin` | .32 | Extra width on each side relative to projected diameter, from 0 to 3. More margin trades resolution for coverage. |
| `distance` | 24 | Maximum exterior ray distance in world units. |
| `tolerance` | .09 | Depth match tolerance relative to the largest transformed radius. Lower values reject more edge samples. |
| `interior`, `steps` | `true`, 5 | Search the ordinary depth image for objects inside the solid. Use 2 to 24 samples or disable this search for empty glass. |
| `internalBounces` | 1 | Additional segments after total internal reflection, from 0 to 3. |
| `contents` | `null` | Optional list of 1 to 16 enclosed rigid, opaque `light.surface()` meshes for a uniformly scaled sphere. |
| `contentSize` | Same as `size` | Width of the optional inclusion image, from 32 to 2048. |
| `exclude` | Empty | Iterable of objects to hide while capturing, for example rain particles or other glass. |
| `enabled`, `maxBytes` | `true`, 16 MiB | Initial material choice and allocation ceiling for this volume's targets. |

Keep the glass geometry fixed. Move or rotate the mesh freely. A sphere uses its geometric center and radius in local space. A dense silhouette helps in close views. For a faceted solid, the constructor checks winding, paired edges and convexity, then merges coplanar triangles. The limit is 32 distinct planes and 12,288 vertices or indices. Geometry passed as a sphere also gets radius, orientation and volume checks. Use complete solids with positive volume. Open bowls, concave pieces, skinning, morphing and instanced meshes lie outside this model.

## Draw order and ownership

1. Update camera and object transforms, lighting, shadows and any local reflections. Exclude the glass and its contents from its own reflection probe. Use a standard WebGL perspective depth buffer with a finite far plane. Off-center and jittered perspectives work when the same projection is active for both draws.
2. Call `glass.capture(renderer, scene, camera, epoch)` before rendering the main view. The optional numeric `epoch` defaults to zero. Advance it when the room, lighting, materials or dynamic occluders change. The method returns `true` when it redraws. Camera, glass and enclosed-object pose changes automatically require a new capture. A repeated static view reuses the result, including when a camera inside the sphere has switched off the enclosed-object projection.
3. Render the scene normally. The replacement material is opaque and writes depth. The main view draws real foreground geometry in front of it. Another camera, such as a planar reflection, uses the room lighting until it has a matching capture.
4. Call `glass.invalidate()` after context restoration or edits that need an immediate refresh. Finish with `glass.dispose()`. This releases the replacement shader, render targets and optional inclusion shaders. The caller retains the original mesh, materials, lighting and probe.

The current capture rectangle is in `glass.rect` in normalized device coordinates ordered left, bottom, right, top. `glass.camera` is the cropped perspective camera. `glass.count` counts successful captures. `glass.ready` indicates an available image. Rendering the view temporarily hides the volume and exclusions, suspends automatic shadow updates and restores the previous render target, cube face, mip level and visibility even if drawing throws.

The [studio helper](../examples/studio-glass.js) installs a stage task after the room and planar reflection tasks. The stage releases this controller on teardown. Studio controls invalidate the view, camera motion bypasses the slower lighting clock and the low profile omits the volume.

For a custom shader that reads this capture, use `const release = glass.bind(colorUniform, depthUniform)`. Both arguments are distinct mutable `{ value: null }` uniform slots. The capture clears them while writing the target and restores them on success. Call `release()` on removal. An independent sampler pointing directly at the active attachment can trigger a WebGL feedback error even when its branch is skipped.

## How rays are evaluated

The entry surface bends the incident ray according to Snell's law. The shader intersects the resulting world-space ray with the transformed local sphere or every outward half-space. It retains the direction's transformed length so the exit parameter is a world distance. Each segment of length *d* multiplies throughput by `exp(-absorption * d)`. The shader uses unpolarized dielectric Fresnel factors at both interfaces.

A negative refraction discriminant gives total internal reflection. The shader redirects the ray inside the solid up to the segment budget. At the limit it evaluates the reflected room radiance. Partial reflection at the exit also uses room radiance to limit branching. `glass.trace(origin, direction)` returns a CPU path through the solid for picking and checks. It returns `null` for a miss. A hit includes `entry`, `exit`, `direction`, `distance`, `inside`, `bounces` and RGB `transmission`. A trapped path at the budget has a null direction and zero through-transmission. The caller can intersect other scene objects separately.

The capture uses a tight perspective crop based on extrema of the projected bounding sphere. It moves the near plane just ahead of the volume when possible. This preserves the background behind foreground objects that lie completely ahead of the glass. For an exterior ray, the shader uses two depth samples to estimate an intersection by a secant in screen space and checks it against a third depth sample. A bounded gather then blends four color samples with compatible depths. Interior searches use a coarse sweep and two depth reprojections. Missing depth, out-of-frame rays and crop edges fall back to the local probe or sky. A single depth layer can still miss a hidden object or a narrow silhouette. Exclude particles or transparent overlays that have no matching depth. For several glass pieces, exclude each from its neighbors' captures if they overlap.

### Enclosed objects

A normal camera depth image contains only the visible side of the knot. In `contents` mode, the renderer also projects the original triangles onto a separate image through the entry interface. For each vertex, the eye, sphere center and vertex define a plane. Within that plane a 12-step bisection locates a stationary optical path on the visible spherical cap. The projected triangles depth-test against each other. Their original Salt material supplies lighting, and the distance from the entry point sets absorption.

Keep these objects entirely inside the sphere. The inclusion draw respects their layer masks and the camera mask. Recreate the volume if you replace their geometry or material. Use enough subdivisions for the curved projection. This approximation resolves one image of a vertex and uses the original view-dependent shading. Multiple images from strong lensing and intersections with the outer surface can be inaccurate. The inclusion pass turns off when the camera enters the sphere or the transform becomes nonuniform. The ordinary depth search remains available if `interior` is enabled. The enclosing solid continues to support nonuniform scale, rotation, shear and mirrored parents.

### Cost controls

Each active prop owns one cropped color and depth image. Budget eight bytes per texel for RGBA8 and depth, or twelve for RGBA16F and depth. Half-float requests fall back to RGBA8 when the renderer lacks a suitable color buffer extension. The inclusion image adds eight bytes per texel. It stores square-root encoded linear RGB up to four and uses alpha for coverage. `glass.bytes` includes both targets, excluding driver overhead, borrowed resources and shader programs. The default 384-pixel target occupies 1.125 MiB. A 256-pixel byte target with a 384-pixel inclusion image occupies 1.625 MiB.

Start with one prominent object. Use `interior: false` for an empty crystal. A uniform sphere viewed only from outside needs no extra internal bounces. On a constrained device keep the original `Lighting.glass()` and omit construction. The shader requires WebGL 2 with ordinary depth. Logarithmic depth, reversed depth and orthographic cameras are rejected by the capture API.

## Measurements

The [Chrome tests](../checks/refract.json) ran on AMD Radeon integrated graphics through ANGLE D3D11 on Windows. The table gives milliseconds per draw after warmup. The GPU timer covers both background capture and final rendering for the moving glass cases. CPU submission is measured separately. Local room probes and static shadow maps were prepared before timing. These measurements do not guarantee a frame rate.

| Scene | Samples | GPU mean | GPU median | GPU p95 | GPU max | CPU median | CPU p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Two props, 1920 × 1080, thin | 54 | 7.71 | 5.84 | 15.77 | 19.87 | 0.60 | 0.90 |
| Two props, 1920 × 1080, solid | 54 | 11.05 | 8.73 | 19.13 | 19.51 | 1.20 | 1.60 |
| Studio overview, thin | 42 | 8.70 | 8.39 | 9.51 | 10.99 | 0.50 | 0.70 |
| Studio overview, solid | 42 | 10.60 | 10.08 | 13.65 | 14.37 | 1.00 | 1.20 |
| Studio close view, thin | 42 | 7.13 | 7.07 | 7.44 | 7.66 | 0.50 | 0.80 |
| Studio close view, solid | 42 | 9.77 | 9.72 | 10.16 | 10.46 | 1.00 | 1.40 |
| Studio overview, static cache | 42 | 9.11 | 9.11 | 9.20 | 9.28 | 0.50 | 0.60 |
| Example, 390 × 844, moving | 42 | 3.33 | 1.47 | 17.24 | 17.38 | 0.60 | 0.80 |
| Example, 844 × 390, moving | 42 | 4.86 | 1.05 | 17.27 | 17.62 | 0.40 | 0.60 |

The [studio A/B test](../checks/refract-studio.json) uses the actual 1920 × 938 drawing area within the 1920 × 1080 page. It attaches a switchable instance of the [studio helper](../examples/studio-glass.js) after startup, with both timing paths using the same knot at 0.77 scale. The full path uses 3,584,000 target bytes. The overview changed from 13 to 23 draw calls during capture and returned to 13 when cached. A separate [direct startup test](../checks/refract-start.json) exercises 24 steps including lamp-off weather changes, wet planar reflections, underwater mode and switching scenes. It ended with zero reported textures and geometries.

[Studio overview](../checks/refract-studio-smaller.jpg) · [Thin control](../checks/refract-studio-smaller-alpha.jpg) · [Studio close view](../checks/refract-studio-smaller-knot.jpg) · [Thin close view](../checks/refract-studio-smaller-thin.jpg) · [Original knot size](../checks/refract-studio-knot.jpg)

The [portrait and landscape checks](../checks/refract-mobile.json) emulate touch and viewport size on the **same desktop GPU**. They exercise the public example, rotation and return to the initial view. They include timing outliers up to 17.62 ms. No physical handset was measured. The [portrait](../checks/refract-mobile.jpg) and [landscape](../checks/refract-mobile-wide.jpg) views each use 1,998,848 target bytes.

The [single-prop study](../checks/refract-study.json) compares a 448-pixel HDR capture with a 512-pixel insert against a 256-pixel byte capture with a 384-pixel insert. The smaller variant also disables ordinary interior search and extra internal bounces. Target payload drops from 4,505,600 to 1,703,936 bytes. Median GPU time including a forced recapture changes from 6.88 to 6.18 ms. In one fixed full-frame view the reduced variant has 0.99722 luminance SSIM. Peak RGB byte error reaches 190 at individual pixels. The standalone GlassVolume entry measures 11,641 bytes compressed by gzip at level 9 after esbuild minification, with Three.js external.

### Optical checks

- The sphere and prism match CPU throughput predictions to within one 8-bit channel value at 2,900 accepted points across straight and oblique views. The [readbacks](../spec/browser/refract-optics.js) use linear targets before tone mapping.
- Independent triangle intersections give silhouette IoU values of 99.57% and 99.22% for the enclosed knot from two angles on different rendering layers. Ordinary depth search gives 82.34% and 83.84%. The original unbent silhouette gives 40.64% and 40.30%.
- The foreground bar tests include 36 moving views across two shapes. The rendered masks and untouched background matched their controls exactly. Returning to the starting pose was pixel-identical. The suite also checks 408 off-screen rays, 30 camera positions around the entry surface and total reflection from inside the sphere.
- The [three-second proof](../checks/refract.webm) contains 90 VP9 frames at 960 × 540 and occupies 600,880 bytes. It was decoded at three timestamps. It illustrates the camera and occluder motion. The performance table uses independent timer queries.

Run the following checks from the engine workspace with the local dependencies, built studio assets and Chrome available.

```sh
node --test spec/refract.test.mjs
node tools/refract.mjs
node tools/refract.mjs --study
node tools/refract-studio.mjs --start
node tools/refract-studio.mjs
node tools/refract-mobile.mjs
```

## References

The optical equations follow [PBRT's discussion of specular reflection and transmission](https://www.pbr-book.org/4ed/Reflection_Models/Specular_Reflection_and_Transmission). The [Three.js r187 transmission shader](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/transmission_pars_fragment.glsl.js#L114-L156) provided a comparison for projected sampling and material thickness. Three.js uses the [MIT license](https://github.com/mrdoob/three.js/blob/r187/LICENSE). The intersections, screen search, inclusion solver and integration here are original code.
