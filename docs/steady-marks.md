# Points and lines that keep their light in motion

A star a few pixels wide is a narrow light profile, and a point sprite reads it once per pixel. Whether a pixel centre meets the peak or misses it depends on where the star lies between the pixels. Its total light then changes with every small movement: a slow pan makes a field of constant stars flicker. A line one pixel wide has the same problem as stairs that crawl.

`saltkit-webgl/steady-marks` changes the shaders so that each pixel receives its share of the light. It needs no history, no extra pass and no motion vectors, so nothing can smear or double.

## Points

```js
import { steadyPoints } from 'saltkit-webgl/steady-marks'
// The fragment shader draws exp2(-11. * r2).
steadyPoints(material, { core: .849 / Math.sqrt(11) })
```

The call changes the material before its first draw and returns it. The profile, the size and the total light stay as the material wrote them. Four places are read in each pixel, half a pixel apart, and the sprite is drawn narrower by the width this adds. A star too small for the pixel grid is drawn at the smallest width that can be sampled, with the same total light.

`core` is the standard deviation of the bright core as a part of the sprite's radius: `1 / sqrt(2 * k)` for `exp(-k * r * r)` and `.849 / sqrt(k)` for `exp2(-k * r * r)`. The default of 0.3 suits most soft points. Name it for a sharp core in a wide halo. Where a shader multiplies both the colour and the alpha by the profile, the blended light follows its square, so double `k`. A core that is set too small makes the star softer than it need be, one that is set too large leaves some of the flicker.

Where the points of one layer differ, `core` may be the text of a GLSL `float` instead. It is read after `main()` of the vertex shader and may use its varyings and uniforms. A point with a core of `1.` counts as wide and stays as it is from 1.2 pixels on, for example a mark whose own shader sees to a thin ring.

The change of light over all places between the pixels, as half of the range, calculated from the arithmetic of the shaders:

| Profile | Before | After | Mean peak against before |
| --- | ---: | ---: | ---: |
| `exp2(-11 r²)` in a weak halo, 2.58 px | 35 % | 0.2 % | 0.84 |
| `exp2(-7.9 r²)` fading to the edge, 2.6 px | 21 % | 0.1 % | 0.96 |
| `exp2(-24.7 r²)`, 4.9 px | 12 % | 0.1 % | 0.98 |
| `exp(-9 r²)`, 1.3 px | 333 % | 0.3 % | 0.63 |

Measured on a Radeon 740M in a slow pan of 0.35 pixels per frame, the median over about 300 single stars. The standard deviation of the light over 18 frames, and the mean peak against the plain sprite:

| Sprite | Plain | Steady | `TAAU` at full size, plain sprites |
| --- | ---: | ---: | ---: |
| `exp2(-11 r²)` in a weak halo, 2.58 px | 17.7 % | 0.2 %, peak 0.84 | 7.4 %, peak 0.24 |
| the same, 1.2 px | 137 % | 0.2 %, peak 0.60 | 93 %, peak 0.08 |
| the same, 3.4 px | 3.7 % | 0.2 %, peak 1.00 | 3.9 %, peak 0.30 |

A turn of the camera gives `TAAU` exact motion vectors for every star, so better vectors would not help it here. In a sideways flight it does worse, because points without depth are followed at the distance of the background.

Sprites whose core is wider than 0.6 pixels take the old path with one reading. Smaller ones run `main()` four times, so measure a layer before you keep it. Mean GPU time per frame in moving views on the Radeon 740M, from separate runs:

| Layer | Plain | Steady |
| --- | ---: | ---: |
| Galaxy positions, a profile and a colour, at 803 MHz | 1.39 ms | 1.36 to 1.39 ms |
| 46,337 stars, at 1692 and 2015 MHz | 0.27 ms | 0.38 ms |
| Survey galaxies, with branches for photographs and models, at 803 MHz | 2.71 ms | 4.00 ms |

The view of the first row held few of the galaxies for half of the way. Pairs of frames from the same place at the same clock put the extra time at 2 to 5 %, from nine pairs per run.

The last layer took 3.78 ms with four readings of the bare profile instead of the whole `main()`, so the branches are only a small part of the extra time. A fit to the frame times puts about 0.6 ms on the 97,319 points themselves, wherever they are, and the rest on the readings. Such a layer suits `evenPoints`.

The material must be a `ShaderMaterial` with additive or normal blending and one colour output, and any `discard` must stand inside `main()`. With normal blending it must be transparent. Pixels without light are discarded. The four readings are added up as `main()` writes them, so it must write linear light. A shader that ends with `#include <tonemapping_fragment>` or `#include <colorspace_fragment>` does so in a linear target such as that of a [`LensPass`](lens.md), but not straight on the canvas. Other materials are refused with a `TypeError`. `steadyCore(material)` returns the core in use, 0 if each point has its own, or `null`.

Each call of this module gives the material a new `uniforms` object with the same values in it, so another material that shared the old one is not changed. Change a value where you like, but add or replace a uniform in `material.uniforms` as it is after the call. Copy a material before the call and not after it, because `clone()` gives the copy values of its own.

## Many points

```js
import { evenPoints } from 'saltkit-webgl/steady-marks'
// The fragment shader draws vLight * exp2(-11. * r2).
evenPoints(material, { light: 'vLight', core: .849 / Math.sqrt(11) })
```

`evenPoints` works in the vertex shader alone. What the pixel grid adds to a Gaussian or takes from it is known from its width and its place between the pixels, so the vertex shader divides the light by it. It also draws small points a little wider and moves them by at most a tenth of a pixel along each axis, so that the middle of their light on the pixels follows the point more closely. The fragment shader, its readings and the values between both stay as they are.

`light` names the `float` or `vec3` varying that multiplies the whole light of a point. `core` describes that whole light, not only its bright middle. Where one Gaussian does not fit, name several as `[share, core]` with shares of the light that add up to 1. The narrowest one sets the smallest width of the whole point, so a small point with a sharp core in a wide halo is drawn much softer. `steadyPoints` suits it better.

Where the points of one layer differ in their profile, `core` may be the text of a GLSL value instead, `vec4(share, core, share, core)` with shares that add up to 1. It is read after `main()` of the vertex shader and may use its varyings and uniforms. A part with a share of 0 has no say in the width. A point with `vec4(1., 1., 0., 1.)` counts as wide and stays as it is from 1.3 pixels on, unless it is smaller than `least`.

`least` is a size of the sprite in pixels. Smaller ones are drawn at this size with the same light, which lowers their peak. Without it they are drawn at a standard deviation of 0.3 pixels. That is sharper than four readings: the peak of a point much smaller than a pixel is 9 to 30 % higher than with `steadyPoints`, depending on the profile. Name a size to give a layer the look it had.

The material must add its light, and its light must not depend on the size of the sprite in pixels.

Calculated from the text of the shader for `exp2(-11 r²)` without a halo, as half of the range of the light over all places between the pixels:

| Size | Plain | Even | Mean peak against plain | Middle of the light off its place, plain and even |
| --- | ---: | ---: | ---: | ---: |
| 2.15 px | 88 % | 0.1 % | 0.78 | 0.22 and 0.11 px |
| 2.58 px | 46 % | 0.1 % | 0.82 | 0.16 and 0.07 px |
| 3.5 px | 7 % | 0.1 % | 0.94 | 0.05 and 0.03 px |
| 4.4 px | 0.7 % | 0.1 % | 1.00 | 0.01 and 0.01 px |

The light stays even, but a pixel is still read once, so the shape of a very small point changes more between the pixels than with four readings. Take `steadyPoints` for a few bright points and `evenPoints` for a crowd. Points wider than 0.65 pixels in the standard deviation and points beyond the edge of the picture skip the arithmetic.

Measured on a Radeon 740M at 800 MHz and 1920 x 1080. All versions were drawn in turn at the same places of one path, on one page. The time is the mean per frame for the layer alone. The other values are the standard deviation of the light of a single point while the picture moves by 0.35 pixels per frame:

| Layer | Points | Plain | Four readings | Even |
| --- | ---: | ---: | ---: | ---: |
| Galaxy positions, map | 300,017 | 3.69 ms, 10.4 % | 4.49 ms, 0.2 % | 3.90 ms, 0.8 % |
| The same, brighter | 300,017 | 3.77 ms, 4.3 % | 4.24 ms, 0.2 % | 3.94 ms, 0.8 % |
| Stars near the Sun | 46,337 | 0.86 ms, 61 % | 1.22 ms, 0.2 % | 0.74 ms, 0.5 % |
| Star map | 46,337 | 0.66 ms, 278 % | 2.10 ms, 0.2 % | 0.83 ms, 0.5 % |
| Stars in a film | 46,337 | 0.71 ms, 46 % | 1.77 ms, 0.4 % | 0.78 ms, 0.3 % |
| A swarm | 26,000 | 0.18 ms | 0.56 ms | 0.27 ms |

Only two single points could be followed in each view of the galaxies, and none in the swarm. The times of the plain stars near the Sun spread widely, with a 95th percentile of 3.3 ms, so the lower mean of the even ones is no gain over them. The total light of the even layers was up to 1.4 % higher than with four readings. The stars were measured without `least` and had a peak 17 to 25 % higher than with four readings. With it they cover more pixels, and that time has not been measured.

An earlier run gave 3.86 ms for the galaxy positions with four readings. Its shader also had a `discard` that the application does not have, so use the values above.

## With a still image

[`StillImage`](lens.md) shows the mean of shifted frames once a view rests. That mean covers the pixel already. Its frames therefore read steady points once, leave even points in their place and draw steady lines with a hard edge, so nothing is smoothed twice. Only a point too small for 13 frames is drawn wider there, with the same light. Even points from 0.3 pixels in the standard deviation on are drawn as plain ones, so a finished picture is the same with and without them. Where `least` or a narrow part of the light sets a larger smallest width, smaller points keep it in the finished picture too, so that nothing jumps when a view comes to rest. This needs no call. Draw at least one live frame of a view before it settles, as `createRestFrame` and `stage.request(2)` do. The first frame of a view that was not on the canvas yet, also after `lens.cut()`, another size or a lost context, may belong to a movement. It keeps its live look and counts for one of the 13 frames. What is drawn inside `beginCapture()` and `endCapture()`, such as a mirror, and the picture of another `LensPass`, with or without a `StillImage` of its own, keep their live look in such a frame. The arithmetic for a sprite of 2.58 pixels gives a mean peak of 0.53 of its light in one pixel, against 0.47 with both and 0.63 in motion.

## Lines

```js
import { steadyLine } from 'saltkit-webgl/steady-marks'
const band = steadyLine(new THREE.LineLoop(geometry, material), { width: 1 })
scene.add(band)
```

`steadyLine` takes a `Line`, `LineLoop` or `LineSegments` and returns a mesh that draws it as a band. Every pixel gets the part of it that the band covers. The width is in pixels of the render target. Below 1 the line stays one pixel wide and becomes fainter, in a still image too.

The mesh takes over the material. It must be a transparent `ShaderMaterial` with straight alpha and additive or normal blending whose vertex shader reads the place from `position` in its own text and not through `#include <begin_vertex>`. Other materials and a `RawShaderMaterial` are refused with a `TypeError`. Several lines may share one material and then have the same width. Instances, other attributes, uniforms and the callbacks of the line continue to work, and so does a `clone()` of the band. The band has the part of the geometry that `drawRange` names at the time of the call. The card clips the band as it clips any mesh, so a piece that starts beside or behind the camera and ends far away loses nothing, and a gradient along it stays in place. Where both ends of one piece lie on opposite sides of the picture, each more than 128 times its width or height from the middle, a value along the piece is right in the middle of the picture and off by up to about 0.2 % of its whole range at the edge. No gradient shows that, but dashes come out too short, so divide a long dashed line into pieces. The vertex shader runs for both ends of each piece. Dispose the returned geometry and the material when the line is no longer needed. Two pieces overlap a little where they meet, so keep the angle between them small, as in a circle of 128 pieces or more.
