# A flight through the Milky Way

`buildGalaxy` adds a barred galaxy to a Three.js WebGL 2 scene. Its centre is
the local origin, its outer disc radius is one, and Y points out of the
disc. The solar neighbourhood is at `(.53, .0013, 0)`. Looking towards
negative X there frames the galactic centre. One radius can represent
roughly 50,000 light years for camera planning. The arm paths, colours,
stellar populations and cloud complexes form an artistic model.

The galactic chapter of `examples/voyage.js` shows this model. A separate
module, `engine/galaxy-warped.js`, draws the Milky Way with a fitted warp and
with declines and layer heights guided by the literature. Its page,
[MILKY-WAY.md](../MILKY-WAY.md), lists where it departs from the
measurements. It draws its resolved stars smaller, for scenes that add
catalogue stars.

## A camera approach

Use a perspective camera and a linear HDR target. This example expects a
canvas with a nonzero CSS size. It flies towards the solar neighbourhood
for twelve seconds. The stage owns the two disposable resources.

```js
import { Vector3 } from 'three'
import { LensPass, Stage } from 'saltkit-webgl'
import { buildGalaxy } from 'saltkit-webgl/galaxy'

const stage = new Stage({ canvas: document.querySelector('canvas') })
const galaxy = stage.own(buildGalaxy({ scene: stage.scene, seed: 173 }))
const lens = stage.own(new LensPass(stage.renderer, {
  bloom: .28, threshold: .51, saturation: 1.04, vignette: .096
}))
const start = new Vector3(.83, .134, .30)
const finish = new Vector3(.5301, .0013, 0)
const gaze = new Vector3()
stage.pass = lens
stage.start((dt, seconds) => {
  const { renderer, camera, dimensions } = stage
  const t = 1 - Math.pow(1 - Math.min(1, seconds / 12), 2)
  camera.position.lerpVectors(start, finish, t)
  gaze.copy(galaxy.sun)
  gaze.x -= .055 * Math.pow(t, 6)
  camera.lookAt(gaze)
  galaxy.sample(seconds, camera, { quality: .86 })
  galaxy.prepare(renderer, camera, dimensions.x, dimensions.y, .5)
})
```

For a longer shot, interpolate position and look target separately. The
following local keys also serve as reproducible review views.

| View | Eye | Look target | Vertical field of view |
| --- | --- | --- | --- |
| Orbit | 1.50, 1.53, 1.50 | 0, 0, 0 | 40 degrees |
| Turn | 1.26, .55, .72 | .17, 0, .05 | 43 degrees |
| Dive | .83, .134, .30 | .42, .002, 0 | 48 degrees |
| Crossing | .584, .016, .06 | .53, .0013, 0 | 56 degrees |
| Local clouds | .554, .006, .02 | .53, .0013, 0 | 60 degrees |
| Solar neighbourhood | .5301, .0013, 0 | .45, .0013, 0 | 70 degrees |

## Rendering and lifetime

- `buildGalaxy({scene, seed, lean})` creates a group named `root` and
  attaches it to the optional parent. Translate, rotate or uniformly scale
  that group. For a world-space destination use
  `galaxy.root.localToWorld(galaxy.sun.clone())`.
- After changing the transforms, call `sample(seconds, camera, options)`.
  Positions stay fixed over the duration of a human flight. Seeking a shot
  and reversing it use exactly the same cloud field and stellar positions.
  Time is in seconds and appears in `report()`.
- All three fades default to one. `opacity` multiplies both layers.
  `volume` and `stars` control the absorbing continuum and the individual
  light sources separately. Set a factor to zero to skip that layer. Draw
  an interior panorama earlier in the background order and fade the
  galaxy down as the panorama rises. `Starfield` with `dust: 0` is another
  useful backdrop.
- The volume and points are far-depth background draws, ordered 10002 and
  10003. Neither writes depth. The volume supplies premultiplied linear
  radiance and scalar opacity to the framebuffer. RGB extinction inside
  the galaxy absorbs blue faster than red. Background content behind the
  layer uses a single opacity channel. Foreground geometry keeps its own
  depth range. The shader does not integrate a local object into the gas.
- The optional `prepare(renderer, camera, width, height, scale)` step goes
  between `sample` and the main draw. Width and height are physical output
  pixels. It integrates only the continuum at the chosen scale and leaves
  the stars at native resolution. It returns true when the reduced pass
  runs. The default scale is .625, the accepted interval is .25 to 1.
  A scale of one, an unsupported floating-point target or the next
  `sample` restores the direct path. Keep the camera and projection fixed
  between preparation and presentation. Use direct rendering for multiple
  views or a per-frame projection jitter applied after preparation.
- Use `quality` in the sample options to adjust the ray budget between
  .25 and 1.5. The default is one. Short rays and opaque columns exit
  early. A fixed near-eye sampling pattern avoids moving bands on long
  grazing rays.
- `report()` gives layer count, distance to the Sun, point count and
  storage. The full model uses 70,000 light sources and 4,527,872 bytes
  for the two fields and point attributes. The lean model uses 27,900
  sources and 1,380,288 bytes. Atlas mip levels, the tiny fullscreen
  geometry and driver overhead are additional. A reduced HDR target costs
  eight bytes per pixel, or 6,480,000 bytes for 1200 by 675 pixels. Reuse
  the model between shots. `dispose()` detaches the group and releases
  the owned materials, textures, geometry and optional target.

## How the volume works

A seeded disc atlas stores young stellar light, dust, ionized gas and
vertical warp. The generator unwinds two principal logarithmic arms before
applying turbulence. Shorter concentrations of gas and the local spur
break their symmetry. A three-dimensional field displaces and erodes the
gas. The nearby filaments have finer, directionally stretched turbulence.
The warm bar and nuclear structures use integrated ellipsoids so that
the smallest source survives a long sampling interval.

For each interval the shader attenuates incident light over half a step,
adds local emission and applies the remaining half-step attenuation.
Distant points sample their own foreground column only up to the source.
Five successively smaller neighbourhoods populate the approach to the
Sun. These are synthetic positions, with continuous visibility by
distance. There is no catalogue, remote image or video texture.

## References

The [NASA Milky Way schematic](https://science.nasa.gov/resource/the-milky-way-galaxy/)
informs the dominant arm pair, gas-rich secondary arms and Orion spur.
[ESA's Gaia account](https://www.esa.int/articles/about-us/directorates/science/gaia/gaia-finds-parts-of-the-milky-way-much-older-than-expected)
describes the thin and thick discs. The blue clusters, dark bar lanes and
pink emission follow visual features in
[Hubble's NGC 1300](https://science.nasa.gov/asset/hubble/spiral-galaxy-ngc-1300/).

Engineering references included the separate broad disc and resolved
stars of [Galaxy Explorer](https://github.com/zjoooooo/galaxy-explorer)
and the [OpenSpace galaxy raycaster](https://github.com/OpenSpace/OpenSpace/blob/master/modules/galaxy/shaders/galaxyraycast.glsl).
The generation code and shaders here are original. No third-party model,
shader text or image is bundled.

## Review

The following medians are from eight disjoint-checked WebGL timer queries
per view on Chrome 158, AMD Radeon Graphics, ANGLE D3D11. The full view
integrated into 960 by 540 pixels and the lean view into 720 by 405.
These are short stationary measurements. A moving scene adds other
rendering costs and can have different frame times. The GPU timing includes
preparation, compositing and points, and excludes Lens and all other scene
content.

| View | 1920 by 1080 | 960 by 540 lean |
| --- | ---: | ---: |
| Orbit | 4.05 ms | 1.35 ms |
| Dive | 6.79 ms | 2.35 ms |
| Crossing | 10.82 ms | 3.58 ms |
| Solar neighbourhood | 9.26 ms | 3.53 ms |
| Slowest individual sample | 12.30 ms | 3.77 ms |

Both paths draw the stars at output resolution. The lean field is a
box-filtered version of the same three-dimensional turbulence. Fine
wisps are softer. The atlas and number of light sources also differ.

## Warped disc (`saltkit-webgl/galaxy-warped`)

`buildGalaxy({ scene, lean, seed, warpOnset = 0.60, temporal = false })` in
`saltkit-webgl/galaxy-warped` combines the six spiral arm segments of Reid et
al. (2019) (`engine/galactic-structure.js`) with the outer disc warp of Poggio
et al. (2025, equations 6 and 7 and Table 2, classical Cepheids), including its
twisting line of nodes and an illustrative positive anticentre corrugation,
shared between JS `warpHeight(x, z, onset)` and the GLSL `uWarpOnset` uniform.
`DEFAULT_WARP_ONSET` is `0.60` (`9.20 kpc`, outside the solar circle at
`0.53`), blending the warp in smoothly to keep the inner disc and solar
neighbourhood flat. See [MILKY-WAY.md](../MILKY-WAY.md) for the equations,
departures from the measurements and the deterministic checks in
`tests/galactic-structure.test.mjs` and `tests/galaxy-warped.test.mjs`.

Setting `temporal: true` enables interleaved marching: moving views march a
quarter of the integration target per frame (or half where the image is clean)
and reproject the rest from the previous image, while a view at rest gains
samples until `galaxy.refining` becomes `false`. Call `galaxy.cut()` on scene
or camera cuts, and set `galaxy.temporal = false` for exported frames that must
depend only on the current view.
