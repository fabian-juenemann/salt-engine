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
give 28° to 33° and a half-length of 5.0 ± 0.2 kpc.
[Bland-Hawthorn and Gerhard (2016)](https://arxiv.org/abs/1602.07702)
give the inner, thicker part an X shape that is strongest 1.5 ± 0.2 kpc
from the centre, and axis ratios of about 1 to 2.1 from above and 0.26
from the side. The model draws a warm oval, a thin bridge out to the ends of
the long bar, two lobes 1.26 kpc from the centre and a round core. Light is
gathered towards the centre more strongly than a fit would have it, so the
visible bar is shorter than the measured one. Its widths are a visual profile
without a statistical interpretation.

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
atlas texel stores young stars in red, obscuring dust in green, ionised
hydrogen emission in blue and older stars gathered in the arms in alpha.
For the light the texel holds the structure only. The shader applies the
decline of the stars with radius, so eight bits resolve the faint outer arms
as finely as the inner ones. The dust channel already contains the decline
of the dust beyond 5.1 kpc. A repeating three-dimensional field breaks up
the gas along the line of sight and shifts the midplane by up to 100 pc.

Clouds, threads and spurs come from noise on a lattice of azimuth and the
logarithm of the radius. This plane is conformal, so a cloud keeps its
proportions and its trailing pitch at every radius. The scales multiply, as
they do in turbulent gas. A few groups are bright, many are faint, and a small
part of the area holds most of the dust. Pitch angles, group sizes and
contrast are synthetic.

| Layer | What the sources say | What the renderer does |
| --- | --- | --- |
| Light of the old disc | [Lian et al. (2024)](https://arxiv.org/abs/2406.05604) find a bulge inside 3.5 kpc, a nearly flat part to 7.5 kpc, an exponential decline to 14 kpc and a steep one past 15 kpc | A smooth decline without the plateau. A multiplier shared by all old stars reaches a half at 4.8 kpc and an eighth at 10.6 kpc, and ends softly between 13.3 and 15.3 kpc. The light between the arms falls faster by a second factor. It is down to 33% and 5% of its central value at the same two radii |
| Outskirts | The same paper measures out to 17 kpc and finds the decline past 15 kpc steep | Faint light on the warped midplane sets in between 11.3 and 15.6 kpc, halves every 2.8 kpc and ends at 18.1 kpc. This is gentler than the steep decline measured there, so the disc fades out softly on a display. Its arms repeat those further in, turned by a pitch of 12 degrees. They are an illustration. The light is left out close to the plane, seen edge on and for an eye inside the disc |
| Young stars | [Elia et al. (2022)](https://arxiv.org/abs/2211.05573) find that star formation falls as 10^(−0.28 R) beyond 5 kpc | A halving every 4.5 kpc beyond 4.3 kpc. This is about four times gentler, so the outer arms stay visible on a display. From 9.2 to 13.8 kpc the atlas also takes away 30% and evens out the bright groups |
| Thickness of the old disc | [Bland-Hawthorn and Gerhard (2016)](https://arxiv.org/abs/1602.07702) give scale heights of about 300 pc and 900 pc for the thin and the thick disc, so half of the density is reached at about 210 pc and 620 pc | Two layers that reach half their density at 87 pc and 260 pc. The disc is about 2.4 times thinner than measured, which keeps the plane slender in an edge-on view |
| Dust, outwards | [Drimmel and Spergel (2001)](https://arxiv.org/abs/astro-ph/0101259) fit a scale length of 0.28 times the Sun's distance from the centre, about 2.2 kpc at the 8 kpc they adopt | The atlas holds this decline, unlike that of the stars. The envelope is constant to 5.1 kpc. Out to 8.6 kpc it falls more slowly than the young stars, halving in 7.1 kpc instead of 4.5. Beyond, it halves in 1.9 kpc, faster than the young stars but still more gently than the fit, which halves every 1.5 kpc, and ends with the rim. Lanes and threads vary about the envelope |
| Dust, upwards | [Marshall et al. (2006)](https://arxiv.org/abs/astro-ph/0604427) give a scale height of 125 (+17, −7) pc | A Gaussian layer. Near the Sun its half width at half maximum is 62 pc. For an eye outside the disc, above it or beside it, it narrows to 46 pc with the same column. The dust in front of the resolved stars follows it |
| Colour | [Licquia et al. (2015)](https://arxiv.org/abs/1508.04446) find g − r = 0.682, among the redder and more luminous spirals | Cream to light brown inside, the arms cooler. The exact hues are an illustration |
| Arms in old stars | [Drimmel et al. (2023)](https://arxiv.org/abs/2206.06207) see segments in young stars and no clear spiral in old giants | The alpha channel gathers older stars in the arms and can reach zero between them. The light there comes from the smooth old disc, which has no arms. The amount is an illustration |

Seen from the side, the old stars are dimmed to about a third per unit of path.
Otherwise the long sightlines through the disc would saturate and hide the
bulge and the dust lane.

Nobody has seen the disc from outside. The parallaxes cover part of the near
side only. The far side, every cloud and every dust thread are illustrations.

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
faster. Near the disc the steps are longer than its clouds. Where a sightline
crosses the plane, the light there takes the finer relief of the atlas.
For an eye above or below the disc near the Sun, thin threads of dust
continue the lanes below the atlas resolution. They trail along the arms
and are an illustration. They shrink towards the centre and end where a pixel
would skip parts of them, so they stay calm in motion.

Resolved stars take a separate column up to their own distance. The dust
layer is much thinner than the distance between a few samples, which could
miss it, and in the warped disc a sightline can cross it twice or skim it.
The shader first cuts the sightline to the cylinder and to a slab that widens
with the warp. It follows the height in five pieces, or in one where the way
is short, and adds up the analytic integral of the Gaussian. Then it reads
the atlas and the clouds at three places, each in the middle of a third of
the gas.

The threads around the Sun hang in a thin wall that can lie beside most of
the gas, where those three places would miss them. For an eye near the Sun
the shader therefore finds the stretch of the sightline inside this wall and
cuts it in two. Each half has the exact mean of the wall's profile and one
read of the clouds and of the fine noise. Two reads say little about noise
this fine, so its usual value counts for half of the result.

An error remains, because three reads stand for all the clouds on the way.
This table compares the transmitted green light, from 0 to 1, with a fine
integration of the volume for 5,000 random stars per row. It includes the
threads near the Sun.

| Eye | Root mean square | Too bright by up to | Too dark by up to | Too bright by more than 0.3 | Too dark by more than 0.3 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Above the disc, 2.24 radii away | 0.016 | 0.26 | 0.15 | none | none |
| 36 degrees above the plane, 2 radii away | 0.027 | 0.40 | 0.20 | 0.06 % | none |
| 15 degrees above the plane | 0.049 | 0.74 | 0.25 | 0.28 % | none |
| 8 degrees above the plane | 0.082 | 0.79 | 0.52 | 0.92 % | 0.54 % |
| 2 degrees above the plane, 2.2 radii away | 0.149 | 1.00 | 0.77 | 2.20 % | 6.44 % |
| Random, outside, within 0.35 of the plane | 0.103 | 0.92 | 0.87 | 0.90 % | 1.94 % |
| Random, outside, within 0.06 of the plane | 0.123 | 0.90 | 0.77 | 1.84 % | 3.18 % |
| Random, inside the disc, within 0.03 of the plane | 0.094 | 0.81 | 0.86 | 1.02 % | 1.20 % |
| Random, within 0.1 of the Sun and 0.03 of its height | 0.105 | 0.86 | 0.59 | 1.96 % | 0.92 % |

So a single star along the plane can still be much too bright or too dark,
while the mean stays within 0.03. The points lie in memory in the order of
their place in the disc, so consecutive atlas reads stay close.
This approximation provides no calibrated photometry or extinction map.

### Projection at display resolution

When `prepare` uses a smaller integration target, the existing presentation
pass reconstructs a ray for each displayed pixel. It accounts for the
camera's projection offset and the cropped rectangle. For an inclined
view through the disc, three successive height estimates locate the
warped midplane. The trial positions stay inside the radial bounds of
the same cylinder used by the volume. Flat inner intersections need no
iteration. This is an approximate intersection, especially near a tangent.

Two filtered atlas reads compare gas structure at the projected pixel
footprint and 1.35 mip levels coarser.
The difference increases contrast around compact associations and dust.
The adjustment is limited to multipliers from 0.52 to 1.40 per colour
channel. It fades towards the rim, at shallow angles, near the plane, at
large distances, in dim regions and as the target approaches display
resolution. The brightness gate uses green light. Alpha, the point layer
and the rest of the scene are unchanged. This adds no pass or texture.

### Interleaved marching

With `buildGalaxy({ temporal: true })` a moving view marches one pixel of
every 2 × 2 cell of the integration target per frame, or of every 4 × 2
cell in a flight in and just above the dust. A second pass takes
the rest from the previous image. It moves that light with the camera by
the light-weighted mean of the inverse distances in the ray. Equal light at
distances 1 and 3 moves as if it were at 1.5. Light far away counts as an
inverse near zero, so the far disc only follows the rotation of the camera.
Dust in front dims a distance as it dims the light. Beside an empty ray the
distance of the bright one counts.
The moved light must stay near the light marched just now, which keeps the
trail of an old dust edge short. Past a dust edge close by, a sideways move
can still leave a faint one for a few frames.
A clean image hides less. From outside the disc, and in long steps some
way above it, each frame marches two pixels of every 2 × 2 cell in a
chequered pattern.
The first two frames after a rest march one, because an image at rest is
an average of several samples and the graphics chip has not yet raised its
clock.

Seen from outside, a marched pixel replaces the old one. The closer the
camera is to the dust, the more of the old light stays, down to a weight
of a quarter for the new. The dither of the steps changes with every round
of the cells. This averages the grain and the false bands that single
marches show in near dust. There the marched pixels are also dithered as if
they were neighbours, because the usual pattern leaves ripples on every
second pixel.

A march inside the dust costs the most, and in a flight the average hides
wider gaps there. So the cells grow to 4 × 2 pixels when the camera moves by
more than 0.8% of its distance to the disc in one frame. That distance counts
as at least 0.03 local units, so near the plane the limit is 12 light years per
frame. In a slower view the weave of the larger cells would show, so there the
cells stay small. In larger cells the moved light stays within
15% of the local contrast around the new light, so old grain and the trails
of dust edges leave at once. In long steps just above the dust the limit is
30%, and 25% to 40% of the light between the marched pixels is new. The
distance of the light is the mean over the neighbouring cells, or a dust edge
would move in scallops.

A single march fades the small clouds around the Sun out where its steps
are longer than the clouds. Averaged marches sample a step at several
places, so they keep these clouds in steps up to four times as long. Inside
the dust near the Sun they also take up to 1.7 times as many steps, most of
them where the dust is dense. Otherwise the average would settle on dust
that is too smooth and too bright. A march of the whole target keeps the
usual steps.

The first image, a new size or `quality`, a restored context and a shift of
more than a quarter of the image march the whole target at once. So does a
shift of more than a twentieth after a pause of 0.4 seconds, for example in
a page that was hidden, and the first image of another renderer. These
frames cost and look the same as without the option. Call `galaxy.cut()` at
every cut, seek or change of scene, before the new view can be drawn. Then
the next image takes nothing from the last shot, however similar the view is.

The shift is measured at the distance of the disc itself. Fast flights low
above it exceed the limit in every frame, although nearly all the light is
much farther away. A step that goes on from the one before is therefore a
movement and is judged at four times that distance. Such a fast frame keeps
the dither of a whole march and gives the old light less weight. A single
jump of the same length still is a cut.

A view at rest adds eight samples per pixel with other step positions,
over 32 frames. `galaxy.refining` is true after every image that more frames
of the same view would still improve, also after the first image of a new
view. A page that draws on demand prepares and draws until it is false. The
result then stays unchanged and costs no march. About a sixteenth of the
last moving image remains in it. Where the disc covers only a few pixels, the
last argument of `prepare`, `refine = false`, saves these marches. The image
then stays as it is, and `galaxy.refining` is false. Use one galaxy per camera, since two
alternating views would share one history.

The targets hold 16 bits per channel, so the option also works on a device
that offers only `EXT_color_buffer_half_float`. This extension promises
only `RGBA16F`, so the distances then take four channels instead of one.

An image in motion depends on the frames before it and on the time between
them. For exported frames or a fixed clock, set `galaxy.temporal = false`.
Each image then depends on its view and settings alone and is marched
whole. The target of a large export is released as soon as a smaller
interleaved view is drawn again. For a single picture of higher quality, call `cut()` and prepare the
same view until `refining` is false. This always gives the same samples in
the same order.

## Cost and verification

| Resource | Default | `lean: true` |
| --- | ---: | ---: |
| Disc atlas | 1,024 × 1,024 | 512 × 512 |
| Cirrus | 64³ | 32³ |
| Global stars | 155,000 | 42,000 |
| Local stars | 5 × 2,800 | 5 × 1,000 |
| Base volume intervals | 18 to 38 | 12 to 24 |
| Places read for the dust in front of a star | 3, near the Sun up to 5 | 3, near the Sun up to 5 |

Both modes keep mipmaps and draw points at display resolution. The ray
budget depends on path length, viewing angle and `quality`. It is bounded
between 10 and 52 intervals before early exits, or 72 near the Sun with
`temporal`. A ray that stays clear of the dust layer on one side of the
disc uses a third of that, with a minimum of six. Intervals past the edge
of the lit layer read no textures. The default integration scale is 0.625
on each axis. A half-float target costs eight bytes per pixel. The buffers
of `temporal` cost 21 bytes instead, or 24 where the GPU cannot draw
distances into a single channel (`R16F`). The first movement near the dust
adds 1.25 or 2 bytes for the larger cells. Each mode creates its buffers when
it first draws and keeps them, so after an export without `temporal` both
count: up to 30.25 or 34 bytes. A scale of one or an unsupported target
selects direct rendering.

Three views inside the disc were timed on an integrated Radeon 740M while
the camera moved, with a target of 1,280 × 720 pixels and both modes in
turn. The volume took 8.9 to 11.0 ms per frame. With `temporal` it took
3.2 and 3.3 ms, and 5.9 ms inside the dust near the Sun. The whole disc
from outside took 4.0 and 2.9 ms. The first frame after a jump still costs
the full amount.

These times are from before the larger cells. A flight of 120 frames
through the inside, down to the Sun, compared both versions in turn on
the same chip, held at about 800 MHz by its light load. Volume, history
and stars together took 12.6 instead of 20.2 ms on average, and 16.0
instead of 27.5 ms in the slowest twentieth. The four slowest steps of
the flight keep the small cells and count with their older times. Turns
of 5° per second around the centre near the dust took 28 to 34% less
time. Slower movements and a turn of the head there cost as much as
before. Views at rest and from outside did not change beyond the scatter
of a few per cent.

The target for a flight through the inside in a whole application at
1,920 × 1,080 is 10 ms per frame on average, at the clock the chip
chooses itself and with everything else the application draws. It is not
met yet. Two flights of each version in turn on a quiet machine took
12.6 instead of 15.4 ms per frame on average, 17.4 instead of 23.2 ms in
the slowest twentieth and 20.3 instead of 24.8 ms at the longest. A
flight past the disc from outside, which runs the same code in both,
took 12.8 and 12.7 ms. The clock changes from run to run: an earlier
comparison, before slow movements went back to the small cells, gave
10.6 instead of 12.9 ms.

A projected cylinder bounds the volume pass and a guard texel protects
bilinear filtering at the crop boundary. When camera and volume inputs
are unchanged the renderer can reuse the previous integration. For a
comparison, set the arguments `reuse` and `crop` of `prepare` to `false`. Keep the camera fixed from preparation to draw.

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
