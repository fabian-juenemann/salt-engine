# Millions of stars from a catalogue

`StarField` draws a star catalogue that is too large for one buffer. It loads the stars a view needs, draws those that can be told apart one by one, and keeps the light of all others as a soft glow in the right place, with the right strength and colour. The number of drawn stars has a fixed limit. A catalogue of ten million stars therefore does not take ten times as long as one of one million, but up to twice as long, see [Cost](#cost).

## Use it

Pack the catalogue once. The table needs the columns `x`, `y`, `z`, `mag` (absolute magnitude) and `colour` (BP minus RP without reddening, or a temperature with `--colour=kelvin`). `--parsecs` is the length of one unit of the table in parsecs. The Sun, or whoever the catalogue was made from, stands at the origin.

```sh
node tools/star-pack.mjs stars.csv public/stars --parsecs=0.30660
node tools/star-pack.mjs --check public/stars
```

This writes `stars.head`, which the page loads first, and `stars.cells`, which it reads in pieces. The tool prints the size and the SHA-256 of both.

```js
import { loadStarField, starWhite } from 'saltkit-webgl/star-field';

const stars = await loadStarField('stars');
scene.add(stars.group);

function frame() {
  const { width, height } = renderer.getDrawingBufferSize(size);
  const pixel = 2 * Math.tan(camera.fov * Math.PI / 360) / (height / renderer.getPixelRatio());
  stars.update(camera, { width, height, pixelRatio: renderer.getPixelRatio(), eye, white: starWhite(ev100, pixel) });
  stars.prepare(renderer);
  renderer.render(scene, camera);
}
```

`eye` is the place of the camera in the unit of the file, as an array of ordinary JavaScript numbers. Pass it when the camera itself stays near the origin, as in a scene that spans light years and planets. Without `eye`, the matrices of the group and of the camera decide. Only the direction of the group matters then, together with its place and size.

`white` sets the exposure: the magnitude of a star whose light fills one CSS pixel with display white. `starWhite` derives it from the exposure value of [photometry.js](photometry.md) and the angle of a pixel.

| Call | What for |
| --- | --- |
| `stars.refining` | The picture still changes without motion: draw another frame. Ask after `prepare` |
| `update(…, { cut: true })` | A new shot. Nothing fades and no earlier frame has an influence |
| `stars.brightest(eye, 4)` | The strongest lights in the view, for `LensGlare` or a click |
| `fade: 0` | No fading in, for reduced motion |
| `onError` | Called for each cell that could not be read. The field asks again after `retry` milliseconds as long as frames are drawn |
| `stars.dispose()` | Cancels all requests and frees the graphics memory |

Render into a target with floating point colours and apply tone mapping at the end, as `LensPass` does. Drawing straight to the canvas works too, but there every star passes through tone mapping alone, so overlapping stars come out too bright.

## Choosing stars without a renderer

`saltkit-webgl/star-cells` performs the same octree selection in Node, a worker or a custom renderer, without Three.js or WebGL. Read the head with `readStarHead`, create a `StarChoice` with optional `StarLimits` (`stars`, `cells`, `glows`, `ramp`, `ahead`, `hold`), and call `select(eye, planes, floor, bright, cut)` for each view. `floor` and `bright` are apparent brightness limits as powers of two relative to magnitude 0 (from `magnitudeToLog`). Pass `planes` as inward plane normals through the eye, or `null` for all directions.

```js
import { StarChoice, magnitudeToLog, readStarCell, readStarHead } from 'saltkit-webgl/star-cells';

const head = await readStarHead(headBytes);
const choice = new StarChoice(head, { stars: 200000, cells: 1024, glows: 8192, hold: 1024 });
const white = magnitudeToLog(6);

choice.select([0, 0, 0], null, white - 11, white - 3, true);
for (const { id } of choice.wanted) {
  const slice = cellsBytes.subarray(head.offset[id], head.offset[id] + head.length[id]);
  choice.loaded[id] = await readStarCell(head, id, slice);
  choice.grown[id] = 1;
}
choice.select([0, 0, 0], null, white - 11, white - 3);
const top = choice.brightest([0, 0, 0], 4);
```

After `select`, `choice.wanted` lists missing cells to fetch and `choice.kept` lists loaded cells the view still needs. The first `choice.drawn` entries of `id`, `count`, `sprites`, `cut` and `weight` describe the chosen cells (`choice.stars` stars in total), and the first `choice.glows` groups of 12 numbers in `choice.glow` hold each glow's offset from the eye, spread (`xx`, `yy`, `zz`, `xy`, `xz`, `yz`) and RGB light. `choice.used` is the active limit and `choice.settled` is true once the limit has stopped moving. Use `openStarCell` and `unpackStarCell` to split checksum verification and decompression from unpacking.

## How the light stays complete

The packer sorts the stars into an octree. A cell holds the most luminous stars of its box that no larger cell holds, up to 2,048, most luminous first. For every cell the head stores the total light of the cell and of everything below it, the centre of that light and how far it spreads.

For each frame the CPU walks through the tree from the top. A star is drawn on its own from the limit `faint` on, 1/2048 of white by default. Over one doubling of its light it changes from glow to star, and the glow loses exactly what the star gains. A cell that is still on its way, or that has just arrived and fades in, is treated the same way. If more than `stars` stars or `cells` cells would be drawn, or if the view needs more cells than there are `slots`, the limit rises in the same frame until they fit, and comes back slowly.

A glow is a Gaussian with the extent of its cell in the view. The brightness of a cell from its centre alone would be wrong nearby, because light falls with the square of the distance. The glow therefore includes the second moments and uses the cells below as soon as a box is wider than two fifths of its distance. Close to a box the stars that are not drawn are added up one by one.

The largest error of the whole light, compared with the sum over every star in each colour, along four flights from the middle of a generated galaxy to 100,000 light years outside, 121 places each and three exposures:

| Stars in the file | Stars drawn at most | Largest error | Largest step between two places |
| ---: | ---: | ---: | ---: |
| 60,000 | 5,000 | 0.43 percent | 0.43 percent |
| 60,000 | 200,000 | 0.43 percent | 0.43 percent |
| 1,000,000 | 200,000 | 0.28 percent | 0.20 percent |

These numbers describe the choice. The graphics card adds a second error: it rounds down each time it adds light to a 16 bit pixel. From two million light years away thousands of stars share a pixel, and the first version lost a fifth of the light there. Now each faint star is rounded beforehand, some up and some down, to a step that its pixel can hold exactly, and the glow is summed in a small image of 32 bits. The bright stars still go straight into the image of the scene, which rounds down as well.

Measured on a Radeon 740M, as the light of the finished image against the sum over every star inside it, largest error of the three colours:

| Place | 1,327,749 real stars | 1,000,000 generated stars |
| --- | ---: | ---: |
| From the Sun outward to 63,000 light years, 7 places | 0.25 percent | 1.6 percent |
| Within the disc, 7 places | 0.12 percent | 0.27 percent |
| 32,000 to 250,000 light years outside | 0.22 percent | 0.41 percent |
| 500,000 light years outside | 0.48 percent | 0.87 percent |
| 1 million light years outside | 0.93 percent | 2.3 percent |
| 2 million light years outside | 2.0 percent | 4.7 percent |

From a million light years on, a galaxy covers so few pixels that the error passes 1 percent. Draw it as a picture of its own from there.

While cells arrive the light is only as good as the head. Seen from outside, the sum was within 2.5 percent before the first cell and within 0.4 percent after it. Inside a dense cloud nobody can know the light of the nearest stars before their cells are there, and the sum was wrong by up to a factor of ten in the test. Show a new place once `refining` is false, or load it behind a cut.

## How stars look

* **Brightness.** Absolute magnitude and distance give the light. The limit at the top is 65,504 times display white, the largest number that a floating point image of 16 bits can hold. No single star writes more than that into a pixel, and the glow of a cell ends at 1,023 times white. Where several stars together exceed the limit in one pixel, or several glows without `EXT_float_blend`, the graphics card decides. The Radeon 740M tested here keeps the largest number. There is no dust between the star and the camera: a catalogue seen from another place needs its own model for that.
* **Colour.** BP minus RP becomes an effective temperature through the relation for dwarfs of solar metallicity in [Mucciarelli, Bellazzini and Massari (2021)](https://arxiv.org/abs/2106.03882), equation 1, and the temperature becomes a colour through `kelvinColor` of `photometry.js`. The relation is calibrated from 0.39 to 1.50 with a scatter of 61 K. Beyond that it is only continued. The relation for giants in the same paper differs by less than 300 K there. For measured colours pass your own `palette` of 256 linear sRGB colours to `packStars`.
* **Shape.** Every star has the same point spread, a Moffat function with the exponent 2.5: a narrow core and a halo that falls slowly. Bright stars look larger because more of their halo rises above black, as in a photograph. The edge lies where the halo falls below 1/512 of white or at `reach` pixels, and the light beyond the edge is put back into the disc.
* **Faint stars.** From `exact` doublings below white on, a star is a single pixel in an image of its own with 16 bit floating point colours. A small filter spreads it over the neighbouring pixels. Its light does not change on the way across a pixel edge, so it never flashes, but its place moves in whole pixels. Many stars in one pixel add up correctly, see below.
* **At rest.** The point spread is the only smoothing of a star. Leave the materials to the field: [`steadyPoints` and `evenPoints`](steady-marks.md) are for points that have none. The shifted frames of a [`StillImage`](lens.md#a-still-image-at-rest) do not move the stars, so its mean does not widen them, and they are not chosen or drawn into their image again. Only its sharpening reaches them. The brightest pixel of a star grows by 10 to 17 percent while the picture settles, computed for single stars on black. This holds at the size of the display. When `LensPass` enlarges a smaller image, it takes the shift back for the whole picture. That moves the stars by up to half a pixel of the smaller image, and the mean widens them.
* **Exposure.** A star of magnitude 0 gives 133,334 lx times 10 to the power of -0.4 times 26.90. The first number is the solar constant for light in [Darula, Kittler and Gueymard (2005)](https://doi.org/10.1016/j.solener.2005.01.004), the second the G magnitude of the Sun in [Casagrande and VandenBerg (2018)](https://arxiv.org/abs/1806.01953). It treats the G band as if it were the sensitivity of the eye. That makes very red stars too bright, because most of their light lies beyond what the eye sees.

## Precision

Positions have 24 bits within their cell. The eye goes to the shader as whole steps of each cell plus a small rest, so the difference is formed without rounding. Stars that are close to the observer of the catalogue lie in deeper cells: the packer keeps the rounding below `tolerance`, 0.00002 radians by default, which is about a fortieth of a pixel in a view of 50 degrees at 1080p. This promise holds for the observer at the origin. From elsewhere the shift is larger for stars near the camera and far from the origin, but it does not change with motion, so no star trembles.

## Cost

Measured on a Radeon 740M, an integrated graphics chip, at 1920 by 1080 with at most 200,000 stars. The camera moved in every frame, so nothing was reused. Time of the graphics card per frame for `prepare` and the drawing in the scene, mean and 95th percentile of 21 frames in milliseconds:

| Stars in the file | From the Sun | Within the disc | Above the disc | From far outside |
| ---: | ---: | ---: | ---: | ---: |
| 10,000,000 generated | 7.9 / 10.2 | 4.4 / 4.7 | 3.0 / 3.1 | 2.9 / 3.4 |
| 1,327,749 real | 5.9 / 6.5 | 4.1 / 5.6 | 3.2 / 3.4 | 2.9 / 3.3 |
| 1,000,000 generated | 4.0 / 5.7 | 2.9 / 5.0 | 4.7 / 18.3 | 2.2 / 2.6 |
| 100,000 generated | 2.4 / 4.8 | 1.9 / 2.5 | 1.9 / 3.6 | 1.9 / 3.5 |

One sprite per star, whose size follows its light, took 10.3 to 15.4 ms for one million stars in the same frames. For 100,000 stars it took only 1.2 to 1.3 ms, so a small catalogue is better off with plain points. The aim of 2 ms was not reached with a million stars or more. The chip changes its clock with the load, so read these times as a comparison and not as a property of the code.

`update` took 0.3 to 1.5 ms on average for the real stars and 2.1 to 3.3 ms for ten million. Exact sums inside a cell and a wider border around the view have since added about 0.1 ms for the real stars. The view from the Sun is the most expensive one, because many cells lie around the camera and their glows and discs cover the most pixels. Lower `stars` first. With `stars: 100000, exact: 4` the parts of a frame added up to 1.6 to 2.9 ms in three views of generated stars, measured before the glow was summed in 32 bits. More of the light then turns into glow.

The memory on the graphics card is `slots` times 12 bytes times the stars of the largest cell, 25 MB by default, plus one full size image with 8 bytes per pixel and two small ones for the glow. A view at rest draws only the result. Without floating point targets the field draws the stars above 1/64 of white and leaves the glow out.

## Size of the download

| Stars | Head | Cells | Per star | Source |
| ---: | ---: | ---: | ---: | --- |
| 1,327,749 | 0.07 MB | 10.20 MB | 7.74 bytes | Real: luminous stars of Gaia DR4 with a distance known to 10 percent, part of the sky |
| 1,000,000 | 0.06 MB | 7.71 MB | 7.77 bytes | Generated |
| 10,000,000 | 0.60 MB | 72.0 MB | 7.26 bytes | Generated |

The number falls slowly as a file grows, because stars that lie closer together share more bits. It also depends on the choice of stars. 33,443 stars drawn at random from all Gaia sources with a known distance took 10.25 bytes each, 33,443 luminous ones 9.07. Expect about 8 MB for one million real luminous stars, and up to 10 MB for a random choice. For ten million, 72 to 85 MB is an estimate: no file of ten million real stars has been packed yet.

A page loads the head and only the cells of its views. In the file of ten million, one view asked for 5 to 10 MB. Serve both files as they are: they are already compressed, and byte ranges must refer to the stored file. Gaia data has its own licence, which goes with every file made from it.

## Format

All numbers are little endian. The head starts with 128 bytes:

| Byte | Type | Content |
| ---: | --- | --- |
| 0 | 4 characters | `SSTR` |
| 4 | u16 | Version, 1 |
| 6 | u16 | Bit 0: body and cells are compressed with raw deflate (RFC 1951) |
| 16 | u32 | Number of cells |
| 20 | u32 | Number of stars |
| 24 | u32 | Largest number of stars in a cell |
| 28 | u32 | Bytes per row of the cell table, 66 |
| 32 | f64 | Length of the cell file |
| 40 | 3 f64 | Low corner of the outermost box |
| 64 | f64 | Edge of the outermost box |
| 72 | f64 | Length of one unit in parsecs |
| 80 | f32, f32 | Logarithm (base 2) of the light at step 0, and per step |
| 88 | f32, f32 | Colour at step 0, and per step |
| 96 | 16 characters | Name of the colour scale: `bp_rp` or `kelvin` |
| 112 | f32 | Tolerance in radians |
| 124 | u32 | CRC-32 of the 124 bytes before it, followed by the body as stored |

The body holds the palette (256 times three f32, linear sRGB with a luminance of 1) and then the cell table column by column: level u8, children u8 (one bit per octant: 1 for the upper half in x, 2 in y, 4 in z), stars u16, bytes u32, CRC-32 u32, stars with everything below u32, brightest step with everything below u16, light 3 f32, centre of light 3 f32, spread 6 f32 (xx, yy, zz, xy, xz, yz). Centre and spread are in halves of the edge from the middle of the box. Cells are ordered level by level, and the children of a cell follow each other. Offsets, boxes and links follow from this order.

A cell stores its stars column by column: the high and the low byte of the upper 16 bits of x, y and z, the difference to the light step before it in two bytes (starting at 65,535 and falling), the colour step, and the lowest 8 bits of x, y and z. Large cells whose steps are fine enough without the last three columns leave them out. A star therefore takes 9 or 12 bytes before compression.

CRC-32 finds damage in transit. It does not protect against somebody who changes the files. Load the head with `integrity` and serve both files from a place you trust.

## Check it

`tests/star-field.test.mjs` compares the light of the choice with the sum over every star along four flights, with full and with small budgets, and while cells arrive from outside. Another test adds up dots, discs and glow in 240 random views, with the lines of the shaders themselves. The lines of the glow also run in numbers of 32 bits, down to a distance of almost zero. The file also covers damaged files, failed and cancelled requests, the search for the brightest stars and the arithmetic of the shader in single precision. The stars in these tests are generated.
