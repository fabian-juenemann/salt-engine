# The Milky Way model

The `saltkit-webgl/galaxy-warped` module draws a barred spiral galaxy that a
perspective camera can enter. Two sets of published fits constrain its
geometry. Maser parallaxes trace parts of the spiral arms. Classical
Cepheids trace the bending of the outer disc. The engine generates the
individual stars, gas and dust. A bright point or a dust lane in the image
cannot establish the position, identity or distance of a real object.

[The arm model](engine/galactic-structure.js) supplies the planar tracks.
[The warped renderer](engine/galaxy-warped.js) builds the fields, samples the
stars and projects both layers. These notes concern that renderer. The
[original galaxy module](docs/galaxy.md) has different populations and budgets.

## Coordinates and sightlines

The origin is the Galactic centre. One local unit represents 50,000 light
years, about 15.33007 kpc. `KPC_PER_UNIT` uses 3,261.563777 light years per
kiloparsec. The unit test derives the scale independently from the
[IAU definition of the parsec](https://arxiv.org/abs/1510.06262) and a
Julian year of 365.25 days.

| Axis | Positive direction |
| --- | --- |
| X | From the centre towards the Sun's projection on the disc |
| Y | Galactic north |
| Z | Galactic rotation at the Sun, towards Galactic longitude 90° |

The fixed solar anchor is `S = (0.53, 0.0013, 0)`. Its in-plane radius is
8.125 kpc and its height is 65 light years, about 19.93 pc. For comparison,
[Bennett and Bovy](https://arxiv.org/abs/1809.03507) estimate 20.8 ± 0.3 pc
above their local midplane. Reid adopts a solar radius of 8.15 kpc and Poggio
uses 8.277 kpc. The engine retains the published Galactocentric lengths and
its own navigation anchor. The two fits retain their original reference frames.

For a separate catalogue layer, convert Galactic longitude `l` and latitude
`b` to radians. With heliocentric distance `d` in light years, the local
position is

```text
p = S + (d / 50000) × (−cos b cos l, sin b, cos b sin l)
```

At the Sun, longitude zero and latitude zero point along negative X. A ray
to the exact origin slopes down by about 0.14° because the Sun sits above
the plane. Apply the group's world transform once. Adding the synthetic
disc warp to measured positions would move them away from their sightlines.

### Reproducible views

For an untransformed group, a square viewport and a 55° vertical field of
view, set the camera's up vector before calling `lookAt`.

| View | Eye | Target | Up | What to check |
| --- | --- | --- | --- | --- |
| From north | (0, 2.4, 0) | (0, 0, 0) | +X | Sun above centre, near end of the bar to the upper right |
| Edge-on | (2.4, 0, 0) | (0, 0, 0) | +Y | The left side rises towards Galactic north |
| From the Sun | S | (0, 0.0013, 0) | +Y | Positive longitudes to the left, centre just below the horizon |

## Spiral segments in a face-on view

[Reid et al. (2019), equation 1](https://arxiv.org/pdf/1910.03357#page=5)
defines azimuth `β = atan2(z, x)` from the centre towards the Sun, increasing
clockwise as seen from Galactic north. This angle differs from heliocentric
longitude. With angular differences in radians, each segment follows

```text
R(β) = Rk × exp((βk − β) × tan ψ)
x = R cos β / KPC_PER_UNIT
z = R sin β / KPC_PER_UNIT
```

`ARM_FITS` stores the central values from
[Table 2](https://arxiv.org/pdf/1910.03357#page=43). `armRadiusKpc` takes
degrees, selects the pitch on the appropriate side of the kink and returns
kiloparsecs. The atlas sampler takes **radians and local radii**.

| Track | Parallax span in β | βk | Rk (kpc) | Pitch before / after | Width (kpc) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Norma | 5° to 54° | 18° | 4.46 | −1.0° / 19.5° | 0.14 |
| Scutum-Centaurus | 0° to 104° | 23° | 4.91 | 14.1° / 12.1° | 0.23 |
| Sagittarius-Carina | 2° to 97° | 24° | 6.04 | 17.1° / 1.0° | 0.27 |
| Local | −8° to 34° | 9° | 8.26 | 11.4° / 11.4° | 0.31 |
| Perseus | −23° to 115° | 40° | 8.87 | 10.3° / 8.7° | 0.35 |
| Outer | −16° to 71° | 18° | 12.24 | 3.0° / 9.4° | 0.65 |

The six tracks describe segments. The short near 3 kpc segment is omitted.
The published widths are intrinsic Gaussian dispersions at the kink.
The renderer uses them as starting scales, adds the 36 pc per kpc radial
trend from [figure 4](https://arxiv.org/pdf/1910.03357#page=10) and broadens
the light profiles. A visible width therefore has no statistical
interpretation.

Outside each fitted span, `makeArmTable` eases the pitch over 22°, perturbs
the radius and fades the extensions. The suggested connection between Norma
and Outer remains uncertain. Lower emission near Sagittarius at β ≈ 24°
and along Perseus at longitudes roughly 50° to 90° illustrates the gaps in
[sections 3.2.3 and 3.2.4](https://arxiv.org/pdf/1910.03357#page=13).
Branches, brightness, obscuration and the far side are illustrative.

The bar's nearer end lies in positive X and Z. Its 27° orientation follows
the 27° ± 2° inner bulge estimate from
[Wegg and Gerhard](https://arxiv.org/abs/1308.0593). The engine uses the
same angle for the warm stars, dust and integrated central light.
[Measurements farther along the bar](https://arxiv.org/abs/1504.01401)
give 28° to 33°. The model's ellipsoids and pair of thicker inner lobes
provide a visual profile without specifying a measured bar length.

## Vertical structure in an edge-on view

The default outer disc uses the classical Cepheid fit in
[Poggio et al. (2025), equations 6 and 7 and Table 2](https://arxiv.org/pdf/2407.18659#page=8).
Its radial coverage extends beyond the rendered rim. With `R` in kpc and
the node angle converted to radians before evaluating the sine, the
published first harmonic is

```text
H = 0.057 × max(0, R − 7.7)^1.3                 in kpc
φ = 0.9° + 8° × max(0, R − 12.6)               with R expressed in kpc
Y = H × sin(β − φ) / KPC_PER_UNIT              in local units
```

The ascending node turns in the direction of rotation. These
values use the rounded coefficients in the paper. Heights are the
amplitude of the first harmonic, before adding local structure.

| Radius (kpc) | Published formula (kpc) | Default renderer (kpc) | Model node |
| ---: | ---: | ---: | ---: |
| 10 | 0.168 | 0.154 | 0.9° |
| 11 | 0.269 | 0.269 | 0.9° |
| 12 | 0.380 | 0.380 | 0.9° |
| 13 | 0.498 | 0.498 | 4.1° |
| 14 | 0.624 | 0.624 | 12.1° |
| 15 | 0.755 | 0.755 | 20.1° |
| 15.33 | 0.800 | 0.800 | 22.7° |

Different samples give different profiles. At 14 kpc the young giant fit
in Poggio's Table 1 gives about 0.70 kpc.
[Dehnen et al.](https://arxiv.org/abs/2305.09343) find a tilt of about 3°
there, equivalent to roughly 0.73 kpc.
[Romero-Gómez et al.](https://arxiv.org/pdf/1812.07576#page=11)
find that the inferred onset depends on stellar population.

The public `warpHeight(x, z, onset)` and the shared shader use the same
geometry. Four choices affect the result.

* **Solar neighbourhood.** The fit's 7.7 kpc offset remains in the power
  law. To keep the inner disc flat, the renderer fades from zero at
  `warpOnset = 0.60` (9.20 kpc) to the full fit at 10.18 kpc. This smooth
  transition is a modelling choice.
* **Radial coordinate.** For a local radius `r` up to one, set
  `u = (r − onset) / (1 − onset)` above the onset. The fit uses
  `R = KPC_PER_UNIT × (0.60 + 0.40u)` and the fade uses
  `smoothstep(0, 0.16, u)`. At the default onset this gives the physical
  radius. Other values in 0 to 0.9 stretch the profile while preserving
  the rim. Past the rim the profile levels off smoothly for sparse stars
  and guide lines.
* **Twist.** A quadratic join from 12.5 to 12.7 kpc makes the slope
  continuous. The largest change to the node is 0.2° at 12.6 kpc.
* **Corrugation.** A positive ridge reaches 160 pc near the anticentre.
  Its centre follows `R × (1 − 0.25 sin β) = 12` in kpc. It fades with
  distance from this curve and with azimuth. Its scale and orientation
  illustrate the positive residual in
  [figures 8 to 10](https://arxiv.org/pdf/2407.18659#page=9).
  Its precise shape is synthetic. The renderer holds it fixed in time.

An additional flare thickens selected stellar and gas layers by up to
36% from `r = 0.62` to the rim. This changes their spread about the
midplane. The model omits stellar motions, warp precession and wave
propagation. [Gaia kinematics](https://arxiv.org/abs/1912.10471) give
evidence that the real warp evolves.

## From fields to light

The seed defaults to 173. A temporary table with 2,048 azimuth bins makes
the spiral profiles inexpensive to sample while baking the disc. Each
atlas texel stores young associations in red, obscuring dust in green,
ionised hydrogen emission in blue and local elevation in alpha. The
renderer decodes the latter as `0.056 × (alpha − 0.5)` local units. The
global warp remains separate. A repeating three-dimensional field breaks
up the gas along the line of sight.

[ESA's Gaia visualisation](https://www.esa.int/media/about-us/directorates/science/gaia/gaia-s-new-map-of-our-galaxy-and-its-neighbours)
informed the face-on and edge-on views. [Webb observations of 19 other
spirals](https://esawebb.org/news/weic2403/) inspired the filaments and
cavities around young associations. The engine generates its own textures.
The palette, dust opacity, point sizes and light levels are illustrative.
Infrared colours in other galaxies cannot calibrate visible light in this one.

Inside the disc, five progressively smaller stellar samples around the Sun
provide parallax. Nearby model clouds and the low-density region around
the observer have no catalogue identifiers. The renderer integrates gas
and stellar light along each ray. It uses accumulated optical depth plus
half the current interval's depth to attenuate local emission. Relative
red, green and blue coefficients of 1, 1.48 and 2.24 make blue light fade
faster. Resolved stars sample a separate column up to their own distance.
This approximation provides no calibrated photometry or extinction map.

### Projection at display resolution

When `prepare` uses a smaller integration target, the existing presentation
pass reconstructs a ray for each displayed pixel. It accounts for the
camera's projection offset and the cropped rectangle. For an inclined
view through the disc, three successive height estimates locate the
warped midplane. The trial positions stay inside the radial bounds of
the same cylinder used by the volume. Flat inner intersections need no
iteration. This is an approximate intersection, especially near a tangent.

Three filtered atlas reads recover the local elevation and compare gas
structure at the projected pixel footprint and 1.35 mip levels coarser.
The difference increases contrast around compact associations and dust.
The adjustment is limited to multipliers from 0.52 to 1.40 per colour
channel. It fades towards the rim, at shallow angles, near the plane, at
large distances, in dim regions and as the target approaches display
resolution. The brightness gate uses green light. Alpha, the point layer
and the rest of the scene are unchanged. This adds no pass or texture.

## Cost and verification

| Resource | Default | `lean: true` |
| --- | ---: | ---: |
| Disc atlas | 1,024 × 1,024 | 512 × 512 |
| Cirrus | 64³ | 32³ |
| Global stars | 155,000 | 42,000 |
| Local stars | 5 × 2,800 | 5 × 1,000 |
| Base volume intervals | 18 to 38 | 12 to 24 |
| Dust samples per visible star | 4 | 3 |

Both modes keep mipmaps and draw points at display resolution. The ray
budget depends on path length, viewing angle and `quality`. It is bounded
between 10 and 52 intervals before early exits. The default integration
scale is 0.625 on each axis. A half-float target costs eight bytes per
pixel. A scale of one or an unsupported target selects direct rendering.

A projected cylinder bounds the volume pass and a guard texel protects
bilinear filtering at the crop boundary. When camera and volume inputs
are unchanged the renderer can reuse the previous integration. For a
comparison, set the last two arguments of `prepare` to `false, false` to
disable reuse and cropping. Keep the camera fixed from preparation to draw.

### Construction and memory

A larger atlas and more stars make the initial build more expensive.
These are medians from eight fresh processes per column and preset,
using Node 24.19, Three.js r187, seed 173 and a Ryzen 5 PRO 7540U.
Process CPU time sums worker threads. Array buffers are the change
after garbage collection while the galaxy is still reachable.
These figures exclude the browser, texture uploads and frame rendering.

| Measure | Lean 2.1.0 | Lean 2.2.0 | Default 2.1.0 | Default 2.2.0 |
| --- | ---: | ---: | ---: | ---: |
| Generated stars | 27,900 | 47,000 | 70,000 | 169,000 |
| Elapsed time in ms | 259 | 325 | 551 | 802 |
| Process CPU time in ms | 430 | 547 | 765 | 1,094 |
| Array buffers in bytes | 1,380,288 | 1,933,584 | 4,527,872 | 7,948,816 |

The default 2.2.0 builds ranged from 754 to 938 ms. An isolated
comparison against the same model with a single nested loop found
that filling the atlas one row at a time reduced the median build time
by about 14% in each preset. The two implementations produced identical
bytes for four seeds in both presets. Timing varies by machine and load.

Call `dispose()` to detach the model and release graphics resources.
Drop references to the handle and its arrays when the scene ends.
Disposal alone leaves the CPU data accessible. After the handles were
released and collected, array buffer use returned to its pre-build value
in all 32 processes. The JavaScript heap also contains compiled code and
runtime bookkeeping.

To repeat the two balanced passes, use Node 24 in a source checkout
that includes the 2.1.0 Git history. Pool rows by version and preset
across both passes. Each pass prints its own four-sample summaries.

```sh
node tools/measure-galaxy-build.mjs 1
node tools/measure-galaxy-build.mjs 2
```

### Deterministic checks

Run the deterministic checks from the package root.

```sh
node --test --test-concurrency=1 tests/galactic-structure.test.mjs tests/galaxy-warped.test.mjs
```

The tests cover the published arm parameters, unit scale, handedness,
warp amplitudes, angular twist, smooth joins and generated stellar
distribution. They also check renderer state and resource ownership.
They run without a browser. Shader compilation, motion artefacts and
device timings require separate WebGL checks.
