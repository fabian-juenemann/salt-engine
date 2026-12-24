# Sky light

`createSkyLUT()` draws the sky of an Earth-like planet from a few small images, after [Hillaire 2020](https://sebh.github.io/publications/egsr2020.pdf). This page describes how it treats light that is scattered more than once, and how far it is from an exact calculation.

```js
import { createSkyLUT } from 'saltkit-webgl/sky-lut'
const sky = createSkyLUT(renderer, { sunDirection: [.8, .2, 0], sunIntensity: 10 })
sky.update()
```

## Air

All lengths are in kilometres, the ground lies at 6360 and the top of the air at 6460. The values are those of the [published code of Hillaire](https://github.com/sebh/UnrealEngineSkyAtmosphere) and of [Bruneton's precomputed scattering](https://github.com/ebruneton/precomputed_atmospheric_scattering).

| Part | Per km at the ground, rgb | Height |
| --- | --- | --- |
| Air (Rayleigh) | scattering .005802, .013558, .0331 | falls by e in 8 km |
| Haze (Mie, Cornette-Shanks, g .8) | scattering .003996, absorption .000444 | falls by e in 1.2 km |
| Ozone | absorption .00065, .001881, .000085 | tent from 10 to 40 km |

Up to version 2.2.0 the absorption of the haze was .0044, ten times too large.

## Light scattered more than once

The usual shortcut keeps one number for each height and sun elevation, the mean of the scattered light, and treats it as if it came evenly from everywhere. Near the horizon and at low sun it does not. The images here also hold where the light comes from: its first and second moments along the zenith and towards the sun. Air scatters by `1 + cos²`, so these moments give its share exactly. For the haze they give the first two terms of its phase. Five rgb values fit into four RGBA16F images of 32 x 32 texels. One more row holds the sky light that falls on the ground.

They are solved in five passes over 64 rays each when the air changes, never when only the sun moves. The sky view reads them once for every two of its 20 steps. Light on the ground is added up over the sky above it, with what the ground gives back, so a lit ground agrees with its sky at every sun height and for every albedo from 0 to 1. Without `EXT_color_buffer_float` one 8-bit image keeps the mean only.

`sample()`, `aerialAt()`, the harmonics and the horizon ring use a coarser copy on the CPU. Solving it takes about 23 ms on the development laptop after a change of the air (7 ms before). A move of the sun costs the same as before.

## Against an exact calculation

The reference is a backward Monte Carlo calculation of all orders of scattering in spherical air with a ground of albedo .3. It reproduces the 24 radiances of test problem 2 of [DISORT](https://github.com/nolanlad/DISORTpy) within its noise (at most .3 %). The table compares 11 directions, from the zenith to 10 degrees below the horizon, in three colours. Values are percent of the exact radiance.

| Sun | Before: mean, median, worst | Now: mean, median, worst |
| ---: | --- | --- |
| 60° | 6.0, 4.5, 15 | 1.3, 1.3, 3.3 |
| 30° | 7.4, 6.3, 20 | 1.2, 1.3, 3.0 |
| 10° | 9.2, 7.7, 24 | 1.7, 1.5, 3.7 |
| 3° | 11.2, 8.1, 32 | 1.5, 1.4, 2.8 |
| 0° | 10.4, 7.1, 29 | 1.4, 1.3, 3.0 |
| -3° | 7.8, 5.6, 28 | 2.3, 1.5, 11 |

The table holds for the air values above, for the images as well as for the reference. The values themselves are less certain: the Rayleigh optical depth of the whole air column is 13, 12 and 9 % above table 3 of [Bodhaine et al. 1999](https://reef.atmos.colostate.edu/~odell/at721/resources/rayleighOpticalDepth.pdf) at 680, 550 and 440 nm. They stay as published by Hillaire and Bruneton, so that pictures can be compared with theirs.

Limits: at -3° the reference itself is only certain to about 2 to 4 % in the dark half of the sky. At -6° its noise reaches 20 %, and the images are probably too bright there. Clouds, polarisation, refraction and a real spectrum are left out.

A packed scene image (R11G11B10F) stores blue in steps of up to 3 % and cuts off the rest. In a clear sky that shows as bands and takes away about 1.5 % of the blue. The sky pass adds noise from zero to one step before it writes there, which keeps the mean and hides the steps.
