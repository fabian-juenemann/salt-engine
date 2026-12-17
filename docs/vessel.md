# An open glass vessel

Use `createGlassBowl` for a hollow spherical container. The opening, inner lining, outer wall and annular rim are actual mesh surfaces. An optional flat liquid surface can move up and down. The controller traces air, glass and liquid interfaces separately. A camera can look into the opening, sit inside the cavity or cross the fill surface.

![A reference grid viewed through the glass walls and liquid](../checks/vessel.jpg)

[Empty](../checks/vessel-empty.jpg) · [Hemisphere](../checks/vessel-half.jpg) · [Side view](../checks/vessel-side.jpg) · [Open top](../checks/vessel-top.jpg) · [Inside the cavity](../checks/vessel-inside.jpg) · [Immersed](../checks/vessel-immersed.jpg) · [Changing level](../checks/vessel.webm)

## A self-contained example

The [example module](../examples/glass-bowl.js) uses the [local package](./install.md) and a Three.js WebGL 2 renderer. Set the canvas size and call `const demo = makeBowl(renderer)`. Call `demo.draw(seconds)` each frame. Finish with `demo.dispose()` before disposing the renderer. The reference stripes reveal the bending of transmitted rays. The orange ball is ordinary scene geometry in the cavity.

```js
import { Color, Mesh, PerspectiveCamera, PlaneGeometry, Scene, SphereGeometry } from 'three'
import { Lighting, createGlassBowl } from 'saltkit-webgl'

export function makeBowl(renderer) {
  const scene = new Scene()
  scene.background = new Color(.13, .22, .31)
  const canvas = renderer.domElement
  const camera = new PerspectiveCamera(38, canvas.width / canvas.height, .025, 40)
  const light = new Lighting({ direction: [-.5, .61, .61] })
  const glass = createGlassBowl(light, {
    radius: 1, thickness: .08, cut: .55, size: 384,
    ior: 1.5, absorption: [.34, .12, .046],
    fillHeight: -.16, fillIor: 1.333, fillAbsorption: [.32, .19, .076]
  })
  const guide = new Mesh(new PlaneGeometry(24, 16), light.surface({
    color: 0x7bc7da, paint: `
      base *= .1 + .9 * smoothstep(-.04, .04, sin(7.5 * P.x));
      float line = 1. - smoothstep(.024, .044, abs(P.y + .63));
      base = mix(base, vec3(.9, .22, .025), line);
    `
  }))
  guide.position.z = -2.45
  const marker = new Mesh(new SphereGeometry(.15, 36, 20),
    light.surface({ color: 0xf35415, roughness: .34 }))
  marker.position.set(.13, -.39, -.06)
  scene.add(glass.mesh, marker, guide)
  return {
    glass,
    draw(seconds = 0) {
      glass.setFill(-.16 + .42 * Math.sin(seconds * .7))
      camera.aspect = canvas.width / canvas.height
      camera.updateProjectionMatrix()
      camera.position.set(1.15 * Math.sin(seconds), .89, 3.68)
      camera.lookAt(0, -.17, 0)
      glass.capture(renderer, scene, camera)
      renderer.render(scene, camera)
    },
    dispose() {
      glass.dispose()
      guide.geometry.dispose()
      marker.geometry.dispose()
      light.dispose()
    }
  }
}
```

The class form `new GlassBowl(light, options)` is equivalent. Both exports are also available from `saltkit-webgl/vessel` with `GlassBowlOptions`, `GlassBowlPath`, `BowlInterface` and `BowlMedium` types.

To run the example on its own, place this [entry module](../examples/glass-bowl-entry.js) beside `glass-bowl.js` in the same project and load it with the local bundler.

```js
import { WebGLRenderer } from 'three'
import { makeBowl } from './glass-bowl.js'

const renderer = new WebGLRenderer({ antialias: true })
renderer.setSize(960, 540)
document.body.append(renderer.domElement)
const demo = makeBowl(renderer)
renderer.setAnimationLoop(ms => demo.draw(ms * .001))
window.addEventListener('pagehide', event => {
  if (event.persisted) return
  renderer.setAnimationLoop(null)
  demo.dispose()
  renderer.dispose()
  renderer.domElement.remove()
})
```

The [standalone view](../checks/vessel-demo.jpg) shows the reference stripes and marker. The [entry test](../checks/vessel-demo.json) checks live level changes and synthetic page hide events with and without persistence.

## Geometry and media

The sphere is centered at local `(0,0,0)` and the rim lies in the plane `y = cut`. Position the mesh at `floorHeight + radius` along Y to place the lowest point on a horizontal floor. For an upright sphere with outer radius *R*, thickness *t* and rim height *h*, the aperture radius is `sqrt((R - t)² - h²)`. A positive cut leaves a shoulder above the equator. With *R* = 1, *t* = 0.08 and *h* = 0.55 the clear opening is about 1.475 units across.

| Setting | Default | Accepted values |
| --- | --- | --- |
| `radius` | 1 | Outer radius from 0.0001 to 100,000 local units |
| `thickness` | 7.5% of radius | Radial thickness from 0.4% to 45% of radius |
| `cut` | 0 | Local rim Y up to 97% of the inner radius above or below the equator |
| `segments` | 96 | 24 to 256 angular subdivisions around Y |
| `fillHeight` | `null` | Local surface Y, at least 0.2% of the radius above the bottom of the cavity and below the rim |
| `fillIor` | 1.333 | Liquid index relative to air, from 1 to 3 |
| `fillAbsorption` | `[.13, .052, .026]` | RGB extinction per world unit inside the liquid |

Use [the glass options](./refract.md#choose-the-solid) for the wall index, wall absorption, depth tolerance, capture size, budget, internal reflection limit and optional room probe. This shape owns its geometry. Omit `shape`, `contents` and `contentSize`. Add opaque objects alongside `glass.mesh` in the same scene. Exclude the bowl from its own room probe.

`glass.setFill(height, index)` changes the level and optionally the liquid index. Pass `null` as the height to empty the bowl. Updating the level writes just the terminal disk vertices in the existing position and UV buffers. The material and render targets remain allocated. A level change leaves the captured room valid. Pass a new epoch to `glass.capture(renderer, scene, camera, epoch)` when the background, markers or lights change.

`glass.enabled = false` uses an ordinary thin material on the generated geometry. `glass.dispose()` detaches the mesh and releases the generated geometry, fallback material, replacement material and capture. The application still owns the lighting, optional probe and any objects placed in the cavity.

## Ray paths and limits

The shader finds the next positive intersection with the outer sphere, inner sphere, rim annulus or liquid disk. It compares indices of the actual adjacent media at each interface. A horizontal beam through the filled center can pass from air through glass, liquid, a second glass wall and back into air. A beam down the opening encounters the free surface and the bottom wall. Lining normals point into the cavity. A ray out through the opening has no glass cap to cross.

The CPU method `glass.trace(origin, direction)` returns a [solid glass path](./refract.md#how-rays-are-evaluated) with two extra fields. `liquidDistance` is the world distance in the fill. The inherited `distance` counts only glass. `interfaces` lists the point, surface name, incident medium, neighboring medium and total reflection flag for each encounter. An unblocked ray through the aperture returns `null`. A trapped path at the bounce limit has a null outgoing direction.

The traversal is bounded by `6 + 2 * internalBounces` interface visits. Partial reflections use room radiance. Total reflection redirects a ray within the current medium. The camera may sit in air, liquid or glass. The main render uses the mesh's actual depth, so a nearby opaque object seen directly from within the same medium keeps its own shading. Apply any desired underwater fog to those objects separately.

The liquid surface stays flat in mesh-local space. Rotation tilts it with the bowl. This model does not simulate gravity, pouring, a meniscus, arbitrary vase profiles or reflected caustics. Use a larger view target for a camera that fills the screen with a wall. The two interior screenshots use 1024² captures. In the example the ordinary single depth image supplies submerged-object color. It cannot reveal every hidden side.

## Checks and timings

The [Chrome run](../checks/vessel.json) used a 1920 × 1080 drawing buffer on AMD Radeon integrated graphics through ANGLE D3D11. Each row has 42 measured frames after warmup. Times are milliseconds. Moving views include their cropped scene captures. The stationary view and changing level reuse one cached view. CPU times measure submission. The GPU timer covers the scene capture when needed and the final draw. Static room-probe preparation precedes timing. These measurements do not guarantee a frame rate.

| Scene | GPU mean | GPU median | GPU p95 | GPU max | CPU median | CPU p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Thin material, moving camera | 7.48 | 6.73 | 11.54 | 12.98 | 0.40 | 0.50 |
| Empty, moving camera | 13.84 | 10.36 | 21.99 | 24.53 | 0.60 | 0.80 |
| Filled, moving camera | 12.11 | 10.10 | 20.14 | 21.83 | 0.60 | 0.70 |
| Filled, static view | 9.82 | 9.80 | 9.96 | 10.04 | 0.40 | 0.50 |
| Changing level, static camera | 9.93 | 9.93 | 10.33 | 10.38 | 0.40 | 0.50 |

The primary bowl has 12,960 triangles and a 384 × 384 HDR capture using 1,769,472 target bytes. The separate close-up controller uses 12,582,912 bytes. These figures are per controller and exclude the other comparison variants, geometry, driver overhead and the borrowed probe. The public factory, including the shared glass implementation, measures 14,929 bytes after esbuild minification and gzip level 9 with Three.js external.

### Choosing a profile

The [profile comparison](../checks/vessel-study.json) moved the camera through the same fixture with a filled bowl and no marker, using 30 GPU samples per variant. Quality was compared in a central 968 × 968 region at two ordinary views and a third overhead view containing the marker.

- **Only liquid in the cavity.** Set `interior: false`. In the two marker-free views this gave pixel-identical results and lowered the median from 10.02 to 8.85 ms. Glass and liquid interfaces remain active.
- **Objects in the cavity.** Retain `interior: true`. Disabling the search caused a peak channel error of 159 in the overhead view with the submerged marker.
- **Limited memory.** With `size: 192`, `hdr: false`, `segments: 64` and `steps: 3`, the target occupies 294,912 bytes. Median GPU time was 9.49 ms. Luminance SSIM ranged from 0.964 to 0.975 against the 384-pixel HDR reference. Bright stripes can clip in the byte target.
- **Internal reflection.** Keep at least one reflected segment for this bowl. With the interior search off, reducing `internalBounces` from 1 to 0 changed the median from 8.85 to 8.74 ms and dropped the overhead SSIM from 0.994 to 0.777.

### Optical verification

- The [linear-color test](../spec/browser/vessel-optics.js) compares 5,154 accepted GPU samples with CPU paths through a known gradient. Maximum channel error is one value out of 255. The comparison counts rays that escape the image, cross the aperture or hit the bounce cap separately.
- In the oblique rim view, two fixed-point refinements produced 51 samples with a channel error over four among 578 rays. A secant using the same two initial depth samples and one final check reduced this count to 0. Mean absolute channel error fell from 4.47 to 0.22. The control is compiled only in the test.
- Looking up from inside, all 1,681 aperture samples showed the unobstructed background. Ten camera positions cross the liquid surface and nine fill settings reuse a single room capture. Each tested blue value is within one byte level of the predicted result.
- The [thin control](../checks/vessel-alpha.jpg), [unit-index fill](../checks/vessel-index1.jpg) and [marker](../checks/vessel-marker.jpg) views isolate changes in transmission. The [three-second clip](../checks/vessel.webm) contains 90 VP9 frames and occupies 601,741 bytes. Chrome decoded it at three timestamps. It illustrates the effect separately from the benchmark.
- The browser bundled the example above and verified two captures, static reuse and zero reported textures or geometries after teardown. The [unit tests](../spec/vessel.test.mjs) cover interface order, reversibility, total reflection, transformed distances, geometry updates and invalid inputs. A seeded set of 2,400 rays tests path reversal for six different profiles under rotated, nonuniformly scaled and mirrored parents. Misses and paths that reach the reflection cap are excluded from the reversal check.

Run the following checks from the engine workspace with local dependencies and Chrome.

```sh
node --test spec/vessel.test.mjs
node tools/vessel.mjs --optics
node tools/vessel.mjs --study
node tools/vessel-demo.mjs
node tools/vessel.mjs
```
