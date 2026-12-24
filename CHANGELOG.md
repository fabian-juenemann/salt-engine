# Salt Engine changes

## 2.3.0

This release adds catalogue star fields, still-image settling, steady points
and lines, GPU block compression, verification helpers and an updated Milky
Way and sky model. All 333 root export names stay compatible and new modules
use their own paths, with the picture, timing and behaviour changes below.

### Moving from 2.2.0

* The Milky Way seen from outside has a new form, and the alpha channel of
  its disc atlas now stores older stars gathered in the arms instead of local
  elevation.
* Resolved stars of the Milky Way follow the thin dust layer and near-Sun
  dust threads, and are stored in the order of their place in the disc. A
  given index in the `position` attribute now names a different star. The
  star layer takes 10 to 47 % less GPU time in five of the six views measured.
* A Milky Way seen edge-on from far away stays one closed band instead of
  breaking into dashes, and volume rays clear of the dust layer take fewer
  steps (matching the previous image to within three steps of 255).
* `createSkyLUT()` fixes haze absorption (previously ten times too large)
  and directional multiple scattering. Skies, scene lighting and aerial
  perspective look brighter and bluer near the horizon, banding disappears in
  packed scene images, and ground lighting changes for high `groundAlbedo`
  values such as snow.
* Clouds on `Globe` now fade out while the camera sinks from 30 to 10 km.
  Updated twilight and wind-patch ocean glint also change the image of every
  globe slightly.
* The glint and occulting disc from `makeStarAsset` now face the eye instead
  of the picture plane, follow flattened, pulsating and teardrop outlines,
  hide the coronagraph corona and prominences when too close or blocked by
  the near plane, and base the 16-pixel limit on the longest outline diameter
  at peak pulsation.
* `captureCanvasPng` never omits the credit, enlarges captioned pictures
  below 320 x 180 pixels (or 180 x 320 upright) to that size, uses larger
  width-scaled text on upright and square pictures, and rejects with a
  `RangeError` before allocating full size when a caption does not fit.
* Reads inside a subrect view no longer divide integers per texture read,
  making the final camera pass and depth-reading effects cheaper with the
  same rounding.

### New modules

* `surface-approach` carries a camera from a framed view of a body down to
  its surface with one zoom value. The height shrinks evenly per step and
  the way out is the way in. `fadeNearCamera` lets shells, clouds and bodies
  fade where they come close to the camera. See
  [Fly down to a surface](docs/astronomical-scenes.md#fly-down-to-a-surface).
* `Recede` (`./recede`) lets all groups of a scene but one step back in
  place. Only the light of an object is scaled, so bodies still hide what
  lies behind them and nothing is drawn twice. What steps back changes to a
  second program for the length of the focus alone. `prepare(stage)` links
  these programs one by one in a calm moment, one for each kind of object
  that shares a material. With a lens pass it also draws each of them once
  into a single pixel, so that the first focus does not wait for the
  driver. `keepsLight(object, renderer)` names what cannot step back.
* `StarField` from `saltkit-webgl/star-field` draws star catalogues with
  millions of entries. It streams the cells a view needs, draws at most a
  fixed number of stars, and keeps the light of all others as a glow in
  the right place, strength and colour. Eye and stars are subtracted in
  whole steps of a cell, so nothing trembles next to a star. The tool
  `node tools/star-pack.mjs` packs a table with about 7 to 9 bytes per
  star and checks a packed file. `StarChoice` from
  `saltkit-webgl/star-cells` makes the same choice without a renderer.
  See [Millions of stars from a catalogue](docs/star-field.md).
* `saltkit-webgl/foil` draws creased foil that stays calm at any distance,
  and thin lines. `foilMap` is a tileable map of flat facets with its mean
  slope and squared slope. The detail that a pixel no longer shows becomes
  roughness. `saltLines` in the shader gives the exact share of a pixel
  that a row of thin lines covers. `foilMapSteps` spreads the bake over
  several frames. The document shows the fade to an even tone that a
  dense row needs. See [Foil and thin lines](docs/foil.md).
* `saltkit-webgl/smooth-edges` gives a few solid objects smooth edges in a
  view without multisampling. `SmoothEdges` draws only the part of the
  view that they cover with four samples per pixel and lays it into the
  scene with its coverage as alpha. Later draws still find the depth of
  the objects. It refuses materials that need the lights of the scene and
  draws the objects as usual on devices without such a target. See
  [Smooth edges](docs/smooth-edges.md).
* `point-triangles` is new. It draws large static Points as one triangle per
  point, reads the rows from textures in the order of their place and
  leaves out whole blocks outside of the picture. The Points stay the
  object to work with, also for their render callbacks. Sorting the rows
  and copying later attributes can run in slices. A cloud that it could
  not draw in the same way is refused with an error. Points that
  `steadyPoints` or `evenPoints` smooths keep their size, and a point of size
  0 draws nothing. On an integrated GPU a cloud of 300,017 points took
  about half of the time with all points in the picture and a tenth or
  less with most of them outside, with the same light.
* Three modules prove a change. `reference-image` draws the picture a view
  would have with 256 samples in every pixel. `picture-distance` tells how
  far a picture is from it: a FLIP map with pooled values, lost and new
  stars, a common shift, and for motion sharpness, flicker, shimmer and lag.
  `ab-timing` compares GPU times of two versions drawn in turn and says
  faster, slower, same or cannot tell. See
  [Same picture, less time](docs/picture-proof.md).
* `ToneCurve` from `saltkit-webgl/tone` gives a `LensPass` another tone
  curve. `hue` keeps the colour of bright light, where the film curve per
  channel turns orange into yellow and white. `luminance` and `neutral`
  are there to compare. Without it nothing changes. A still image at rest
  and a photo through the lens use the same curve. See
  [Tone curves](docs/tone.md).
* `LensGlare` takes `response: 'eye'`. The veil around a light then
  follows from its illuminance and one measured point spread of the human
  eye, without a strength for each scene. The default stays the image of
  an aperture. `saltkit-webgl/point-spread` holds the function. See
  [The response of an eye](docs/glare.md#the-response-of-an-eye).
* `BlockEncoder` turns loaded pictures into BC7, BC5 or BC4 textures on
  the graphics card, a slice per frame. They take a quarter of the memory
  of RGBA8, or an eighth of it for a single channel. It measures the error
  of every picture, and one that loses too much stays uncompressed. Pass it
  as `new ImageBank({ blocks })` or `createCubemapSky({ blocks })`. Pictures
  show at once and change in place when their blocks are complete. The work
  waits while the page links programs, uploads textures or is hidden. It is
  off by default, and devices without the formats are unaffected. See
  [Block compression while loading](docs/block-textures.md).
* `steadyPoints(material)` from `saltkit-webgl/steady-marks` keeps the
  light of small point sprites constant while they move by parts of a
  pixel. `steadyLine(line)` draws a thin line as a smooth band. Both work
  without a history, so nothing smears or doubles. The frames of a
  `StillImage` leave the smoothing to its mean. `evenPoints(material)`
  keeps the light constant with the vertex shader alone, for layers with
  many points. Its option `least` sets the size below which a sprite is
  drawn larger with the same light. The width of the light may differ from
  point to point. See
  [Points and lines](docs/steady-marks.md).
* `StillImage` lets a view at rest settle into the mean of 13 frames, each
  shifted by a fraction of a pixel, before the Stage stops. The mean is
  taken after glow and tone mapping, so stars keep their light. It uses one
  half-float buffer while it settles and none afterwards. `still.take()`
  draws the finished picture at once for a saved image, without the Stage
  step and tasks. See
  [A still image at rest](docs/lens.md#a-still-image-at-rest).

### Rendering

* The Milky Way seen from outside has a new form. Its light declines
  smoothly to a soft rim. Clouds, threads and spurs keep their proportions
  and pitch at every radius. The inner disc is warmer, the disc is
  thinner in an edge-on view and a separate round bulge stands above it.
  The alpha channel of the disc atlas now stores older stars gathered in
  the arms instead of the local elevation. Faint outskirts carry the arms
  on to 18 kpc, and thin dust threads cross the near disc seen from
  above the Sun. The faint outskirts also appear where the warped plane
  lies ahead and the flat one behind the eye. See
  [From fields to light](MILKY-WAY.md#from-fields-to-light).
* The dust in front of the resolved stars of the Milky Way follows the
  thin gas layer, also in edge-on views, where a sightline can cross the
  warped disc twice. Far fewer bright stars shine through it. Seen from
  outside, this layer is as thin as that of the volume. Threads of dust
  around the Sun dim the stars behind them as they dim the volume, and only
  for an eye near the Sun. The stars are stored in the order of their place
  in the disc. On an integrated GPU the star layer takes 10 to 47 % less
  time in five of the six views measured. The view from the side is about
  as fast as before.
  A given index in the position attribute now names a different star.
* The Milky Way volume takes fewer steps on rays that stay clear of the
  dust layer and reads no textures outside the lit layer. The image is
  the same to within three steps of 255.
* `buildGalaxy({ temporal: true })` marches a quarter of the volume image
  per frame in motion, or half of it where the image is clean, and takes
  the rest from the previous image, moved with the camera. In and just above
  the dust, flights through the inside of the Milky Way march one pixel of
  every 4 × 2 cell per frame instead of one or two of every 2 × 2 cell; the
  old light is held closer to the new light, so old dust edges leave at
  once, and near the Sun a fine weave of the larger cells replaces the older
  hatching. On a Radeon 740M the Milky Way takes 38% less time in such a
  flight, the larger cells add up to two bytes per pixel, and slow
  movements, views at rest and views from outside stay as they were. Fast
  flights just above the disc keep their history instead of treating the
  shift of the nearest dust as a cut in every frame (which previously
  marched the whole image up to 16 times in a row), and the first two frames
  after a rest march one pixel per cell instead of two. A view at rest gains
  samples for up to 32 frames while `galaxy.refining` is true, from the
  first image of the view on. `prepare(…, refine = false)` leaves them out
  where the disc covers only a few pixels, and `refining` is false.
  `galaxy.cut()` announces a new shot. Set `galaxy.temporal` to `false` for
  exported frames that must not depend on the frames before them; the larger
  target of such an export is released once a smaller interleaved view is
  drawn again. The default stays `false` and draws the same image as before.
  The glow around the Galactic Centre no longer counts as close to the eye
  when the camera looks past the centre or away from it, so the image there
  keeps its place in motion. Near the Sun the averaged marches take more
  steps and keep the small clouds. See
  [Interleaved marching](MILKY-WAY.md#interleaved-marching).
* `buildStellarDisc({ catalogue: { position, light } })` draws stars with known
  places instead of the synthetic points of the atlas. Groups from `clusters`
  follow behind them, as far as `count` leaves room. The colour bytes 98 to
  157 belong to these groups, so a catalogue that uses them is refused.
  Without a catalogue nothing changes.
* `stepShare` of a stellar disc sets the share of its integration steps, from
  0.5 to 1. An application can halve the steps while the view moves and bring
  them back at rest. In between, some pixels take all steps and the others
  half, so each pixel changes once and a dust lane does not waver. The default
  of 1 draws the same picture as before, and no program is compiled again.
* The sky of `createSkyLUT()` follows an exact calculation of the
  scattered light within 1 to 2 percent on average from noon to sunset. It
  was 6 to 11 percent off, most of it at the horizon, where the sky was
  too dark and too green. Two causes: the absorption of the haze was ten
  times too large, and light scattered more than once lost its direction.
  Skies, their light on the scene and aerial perspective look brighter and
  bluer near the horizon. A clear sky no longer shows bands in a packed
  scene image. The light on the ground stays right for any `groundAlbedo`,
  also for snow. See [Sky light](docs/sky-lut.md).
* `Globe` reads measured cloud reflectances with the new option
  `cloudAlbedo`. Thick clouds are brighter, shade the ground and dim the
  city lights, over snow as well. No detail is added to the measured
  values. `cloudGap`, `setCloudGap` and `cloudGapAmount` clear the sky
  around one place, and a cleared place costs no reads of a cloud map
  and no light of cloud. Without these options clouds look as before.
* The twilight on `Globe` follows the height of the planet's shadow and
  runs without a step from the disk into the rim, down to the last pixel
  of the ground. The ocean glint varies with patches of wind. Both change
  the image of every globe slightly.
* `pick` of a sky picker takes a `rank` function. It judges every centre
  inside the viewport and the pointer disc before the limit applies, so a
  large symbol stays selectable behind many closer points. The `margin`
  option adds symbols whose centre lies just outside the viewport.
* Reads inside a subrect view no longer divide integers for every
  texture read. This makes the final camera pass and the effects that
  read depth cheaper. The rounding is the same.
* `lens.trimFinal` draws the final camera pass with a program that
  holds only the features in use. The programs compile in the background.
  Shader code that the engine did not write keeps the full program. Final
  materials that share one `defines` object all follow a change in it, also
  when the object is taken away.
  It is off by default.
* `lens.jitter` holds the shift of the current frame in render pixels.
  The glare of `LensGlare` and the upscaler follow it.

### Loading and memory

* `AssetPool.shrink()` lowers the charge of a value that became smaller, and
  `capabilities` reports `rgtc` for BC4 and BC5.
* `new ImageBank({ stallMs })` gives up a download after that long without
  any data. The load fails and the next request for the view asks again.
  It is off by default. Neither a custom `fetch` nor a body without a stream
  or with a reader that ignores `cancel()` can hold the lane longer. The error
  is always a `TimeoutError`, whatever the browser reports, and a custom
  `fetch` whose body ignores the signal is closed too.
* `uploadViaImageBitmap(stage, texture, { before })` awaits `before()`
  between decoding and the upload, so a large texture can wait for a
  quiet moment. With `{ refetch: true }` the bytes are decoded instead of
  the image elements, which keeps the main thread free. They come from the
  HTTP cache. A failed read or an image of another size falls back to the
  element, and a request that nobody waits for any more is cancelled.

### Fixes

* A Milky Way seen edge-on from far away stays one closed band. Its thin
  layers of dust and young stars could slip between two pixels and break it
  up into reddish dashes. Each layer now grows with the pixel, and the whole
  disc keeps its light. Nearer views stay as they were. The first frame, a
  photo and a moving picture show the same height.
* The clouds on `Globe` fade out while the camera sinks from 30 to 10 km.
  Nearer to their shell at 6 km, or below it, they were drawn wrongly.
* The glint and the occulting disc of a star from `makeStarAsset` face the
  eye instead of the picture plane. They now keep to the edge of the star
  near the border of a wide picture. This holds for orthographic cameras
  and under mirrored or stretched parents too. The occulting disc also
  follows the outline of a flattened star from every side and grows and
  shrinks with a pulsating one. From near by it stays in front of the
  surface. Orthographic cameras see the corona along parallel lines.
  The disc and its dashed limb also follow a star that a companion pulls
  into a teardrop, and the waves of a pulsation. Too close to the star for
  a disc, or with a near plane that leaves no room for it, the coronagraph
  view no longer draws a corona or prominences around the bright surface.
  The whole rim
  counts for that, also when the disc is tilted near the border of a wide
  picture. The limit of 16 pixels uses the longest diameter of the outline
  in the picture, at the height of a pulsation, so the disc does not come
  and go with it. A camera under a scaled or stretched parent measures the
  depth of the disc and the size of the star as the picture does. The near
  plane of an orthographic camera may lie at the camera or behind it.
* `captureCanvasPng` never leaves out the credit. Without room beside
  the title it moves to its own lines, and an address wider than the
  picture is split between characters. Browsers without
  `Intl.Segmenter` split only Chinese and Japanese text and otherwise set
  the caption in smaller type. Lines end at every Unicode space except
  the no-break spaces, which also keep their neighbours when a long word
  is split. A picture below 320 x 180 pixels, or 180 x 320 upright, is
  enlarged to that size for a caption. The full size is allocated only
  after the caption fits and freed as soon as the file is ready; for a text
  that does not fit, the promise is rejected with a `RangeError` before the
  full size is allocated. The text of an upright or
  square picture is larger and follows its width, and the lighter credit
  and the deeper shade keep every line readable over a bright picture.

## 2.2.0

This release increases the detail of the Milky Way and adds survey picking,
resolved galaxies, camera controls and optional reuse of rendered views.
The source remains compatible with the 323 root export names in 2.1.0.
There are ten additional root exports. Some helpers are available only
through their own package paths.

### Moving from 2.1.0

* `warpHeight` now evaluates the radial warp and twist described in the
  [Milky Way model](MILKY-WAY.md). Recheck any overlays that use the old
  model. Keep measured catalogue positions in their original frame.
* Existing seeds generate different images. The default galaxy now has
  169,000 stars including local layers. The lean preset has 47,000.
  The atlas, populations, dust integrator and sampling bounds changed.
  The minimum integration budget is now ten steps.
* `Stage.own()` immediately disposes resources passed to a closed stage.
  A disposal exception can reach the caller synchronously. Guard late
  asynchronous completions and handle disposal errors.
* `settled()` rejects an already cancelled request before creating a
  fence. Timeouts no longer need another animation frame.
* `patchMaterial` uses the shared material hook and deferred rehearsal.
  Cache keys change and the renderer can recompile existing variants.
* The fast return path in `createRestFrame` uses a full Stage, including
  its request counter and presentation state. A smaller host can still
  use the ordinary settling path. A stopped Stage must be started or
  drawn before frame-bound warm-up work can resume.

### Frame cost

The denser model costs more GPU time in motion. Reusing an unchanged
volume reduces the cost of a repeated draw. Applications can also stop
submitting idle frames where nothing moves. The [construction figures](MILKY-WAY.md#construction-and-memory)
cover the separate CPU and memory cost.

| View | 2.1.0 GPU mean | 2.2.0 GPU mean |
| --- | ---: | ---: |
| 1280 × 720, default, moving disc | 5.14 ms | 7.48 ms |
| 1280 × 720, default, interior | 9.88 ms | 11.77 ms |
| 1280 × 720, default, repeated still | 5.13 ms | 4.21 ms |
| 786 × 1704, lean, moving disc | 6.26 ms | 7.89 ms |
| 786 × 1704, lean, interior | 9.75 ms | 11.14 ms |
| 786 × 1704, lean, repeated still | 5.92 ms | 1.59 ms |

These are isolated engine measurements in Chrome with WebGL2 on one
laptop with integrated AMD graphics. Both presets use the same GPU.
The test alternated revisions on matching cameras, seed 173, Three.js
r187 and volume scale 0.625. Each row uses 60 completed timer queries
per version after six warm-up frames. The camera moves on each measured
frame of the first two paths. The last path deliberately submits the
same view again. No disjoint or pending queries were reported.

Use `node tools/measure-galaxy-frames.mjs` with the 2.1.0 Git history,
Chrome, esbuild and playwright-core. See the [rendering checks](docs/astronomical-scenes.md#reproducing-the-checks)
for the optional pixel comparisons and shader link checks. These are
separate from `npm test`. They do not measure an entire application,
physical phone performance, energy or cross-browser image quality.
