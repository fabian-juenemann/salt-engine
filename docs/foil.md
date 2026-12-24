# Foil and thin lines

Creased foil, solar cells and grilles have detail that is far smaller than a pixel from most distances. Sampled at one point per pixel it flickers when anything moves. Both tools here return the mean over the pixel.

```js
import { FOIL_GLSL, foilMap, releaseFoilMap } from 'saltkit-webgl/foil'
const map = foilMap()
const material = new ShaderMaterial({ uniforms: { map: { value: map } }, vertexShader, fragmentShader: FOIL_GLSL + main })
// at the end
material.dispose(); releaseFoilMap(map)
```

## Foil

`foilMap({ size = 512, seed = 1 })` is a tile of flat facets with sharp creases, four sizes on top of each other. It is made in about 0.1 s on a laptop, without a download, and shared between all callers with the same settings. That is too long for one frame. While a page draws, run `foilMapSteps()` with the same settings: a generator that stops after every millisecond or so, and whose last value is the texture. A texel holds the slope in R and G, the squared slope in B and the height in A. Its mipmaps average both moments of the slope.

`vec3 saltFoil(sampler2D map, vec2 at)` returns the mean slope in `xy` and in `z` the variance of the slopes that this pixel hides. The root mean square of the slope is `FOIL_SLOPE`, a third. Multiply the slope by the depth `k` of the creases and add the variance to the roughness:

```glsl
vec3 f = saltFoil(map, at);
vec3 n = normalize(normal - k * (f.x * tangent + f.y * bitangent));
float alpha2 = clamp(alpha * alpha + k * k * f.z, 0., 1.); // squared GGX width, twice the variance per axis
```

Near the foil every facet has its own sharp highlight. Far away the same foil is a soft sheen of the same brightness. Read the map at two scales with a turn between them when the tile would show on a large surface. This is the method of [Olano and Baker, LEAN Mapping, 2010](https://doi.org/10.1145/1730804.1730834).

## Lines

`float saltLines(float x, float period, float width, float footprint)` returns which share of a footprint is covered by lines of `width` on every multiple of `period`. It is an exact mean, not a smoothed edge. A line thinner than a pixel turns into a fainter one, and many of them come close to an even tone of `width / period`.

A mean over a box is not enough for a whole row. At 1.5 periods per pixel the share still swings between two thirds and four thirds of its mean, which shows as moiré. Fade a row to its mean tone before two lines share a pixel:

```glsl
float calmLines(float x, float period, float width, float w) {
  return mix(saltLines(x, period, width, w), width / period, smoothstep(.2, .42, w / period));
}
float w = length(vec2(dFdx(at.x), dFdy(at.x)));
float line = calmLines(at.x, .0745, .0008, w);
```

Keep `x` small. A float at 100 has steps of 0.000008, and lines seen closer than that show them. Take the derivatives outside of branches. Multiply two directions for dots and use `1. - (1. - a) * (1. - b)` for a grid. `lineShare()` is the same function on the CPU for tests and for the mean tone of a distant level of detail.

The means are over a box as wide as the footprint. A surface seen at a shallow angle has one long and one short footprint. Each direction of lines uses its own.

## Checks

```sh
node --test tests/foil.test.mjs
```
