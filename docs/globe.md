# Globe, GroundTiles and MoonMaterial

Use `Globe` for Earth-sized fly-ins in a Three.js WebGL 2 scene. It takes one draw and an external perspective camera. `MoonMaterial` shades a conventional UV sphere. Both provide linear HDR output to `LensPass` and also work with Three's normal screen tone mapping. There is no request, clock or camera controller inside either object.

## Minimal approach to Berlin

The texture files and their credits are in [the voyage media](../examples/media/voyage/space/space.json). Serve them and [the regional layers](../examples/media/voyage/ground/geo.json) from local URLs. The imports below use the repository layout.

```js
import * as T from 'three'
import {Globe, MoonMaterial} from '../engine/globe.js'

const base = './media/voyage/'
const geo = await (await fetch(base + 'ground/geo.json')).json()
const loader = new T.TextureLoader()
const borrowed = new Set()

async function load(file, colour = false, global = true) {
  const texture = await loader.loadAsync(base + file)
  if (colour) texture.colorSpace = T.SRGBColorSpace
  if (global) texture.wrapS = T.RepeatWrapping
  borrowed.add(texture)
  return texture
}

const sun = new T.Vector3(1, .52, .6).normalize()
const small = false
const suffix = small ? '-2k.webp' : '.webp'
const [day, surface, clouds] = await Promise.all([
  load('space/earth-day' + suffix, true),
  load('space/earth-surface' + suffix),
  load('space/earth-clouds.webp')
])
const globe = new Globe({
  day, surface, clouds, sun, lean: small, projection: geo.projection
})
scene.add(globe)
const {east, up, south, radius} = globe.frame
const tiles = await Promise.all(geo.levels.slice(0, 3).map(async level => ({
  ...level, texture: await load('ground/' + level.file, true, false)
})))
globe.setTiles(tiles)
```

`sun` points from Earth towards the sun in world coordinates. Pass the same mutable `Vector3` to the Moon. The controls are independent of Three scene lights. Earth radius is one world unit. At identity, +X is Greenwich on the equator, +Y north and -Z 90° east. `globeFrame({latitude, longitude})` returns the same basis as `globe.frame`, with degrees positive east and north. The quaternion maps local +X east, +Y up, +Z south. One radius is 6,378,137 metres in this spherical Mercator convention.

## Hand off to the ground

Use the same field of view, aspect, framing and tone mapping in both scenes. For an unrotated unit globe, the following function takes local east, up and south offsets in metres. In the oblique case `altitude` is measured above the tangent plane through the pin.

```js
const smooth = (a, b, x) => {
  const t = T.MathUtils.clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
function fly(x, altitude, z, seconds, cameraGain) {
  camera.position.copy(up).multiplyScalar(1 + altitude / radius)
    .addScaledVector(east, x / radius)
    .addScaledVector(south, z / radius)
  camera.up.copy(south).negate()
  camera.lookAt(up)
  camera.near = altitude / radius * .012
  camera.far = Math.max(16, 2 * altitude / radius)
  camera.updateProjectionMatrix()
  globe.time = seconds
  globe.cameraGain = cameraGain
  globe.cloudOpacity = .87 * smooth(180000, 900000, altitude)
  globe.groundMix = 1 - smooth(55000, 220000, altitude)
}
fly(8300, 51200, 11200, 12, tiles[2].gain)
```

Pass one common `cameraGain` curve to both scenes. For the supplied pyramid, start at 1 and ease to the last level's gain over the flight. The value in the final call above illustrates a neutral handoff on the third layer. At `groundMix=0` the projection is spherical. Positive values ease the texture coordinates and depth from spherical Mercator to the pin's tangent plane and fade lighting and atmosphere into unlit colour. Use this only for downward views near the pin. At 1, each fragment inside a tile sees the same linear colour as the ground shader. The actual globe silhouette and analytical ray picking stay spherical.

In the metre-scale scene a single reference plane for this cut can be set up as follows.

```js
const top = tiles[2]
const plane = new T.Mesh(
  new T.PlaneGeometry(top.meters, top.meters),
  new T.MeshBasicMaterial({map: top.texture})
)
plane.rotation.x = -Math.PI / 2
plane.material.color.setScalar(globe.cameraGain / top.gain)
groundScene.add(plane)
groundCamera.copy(camera)
groundCamera.position.set(8300, 51200, 11200)
groundCamera.up.set(0, 0, -1)
groundCamera.lookAt(0, 0, 0)
groundCamera.near = 51200 * .012
groundCamera.far = 51200 * 40
groundCamera.updateProjectionMatrix()
lens.cut() // if using LensPass, clear motion history on a coordinate-system switch
```

The camera footprint must remain in the inner 64% of the tile side for a single plane to match. For larger footprints reproduce the blend with the next coarser tile. Keep all relevant layers alive until the camera crosses the cut. For a rolled camera premultiply its globe-space quaternion by `globe.frame.quaternion.clone().invert()` instead of calling `lookAt` on the local camera.

## Loading, controls and ownership

- `setMaps({day, surface, clouds})` changes only supplied maps. Pass `null` to unbind. `day` is an equirectangular sRGB image. `surface` is linear RGB with night emission in red, water coverage in green and elevation divided by 8,500 metres in blue. `clouds` is a linear red opacity proxy, or a cloud reflectance with the option below. Supply north-up images and flip the rows exactly once. `TextureLoader` does so by default. Keep mipmaps enabled.
- `new Globe({cloudAlbedo})` reads `clouds` as a reflectance. Store `r / cloudAlbedo` in red, where `r` is the share of light that the cloud alone reflects and `cloudAlbedo` the largest value in the map. The colour space of the texture decides how it is read. Encode the values with the sRGB curve and set `texture.colorSpace = SRGBColorSpace` to keep fine steps in thin cloud. The GPU then decodes each texel before it averages them, so the curve takes no light from broken cloud in the distance. The average counts every texel of the map alike, not the area on the globe. Between 88 and 90 degrees of latitude, half of the rows cover a quarter of the area. Brightness can change with distance as well, because the light that a cloud scatters is not linear in its reflectance. That difference is largest against the sun. WebGL 2 needs four channels for this, 43 MiB with mipmaps for a 4096 by 2048 map. A linear texture with one channel takes a quarter of that and shows steps in thin cloud at eight bits. A square root or any other curve in a linear texture is wrong. Choose a value from .001 to .98. The default 0 keeps the opacity proxy. With reflectances the clouds brighten with thickness, dim the ground and the city lights beneath them, shade their own flanks and scatter light forwards when backlit. Set `cloudOpacity` to 1 for the measured amount. Cover the poles in the map, because the polar crossfade belongs to the opacity proxy.
- `cloudGap: {latitude, longitude, inner, outer, amount}` clears the clouds around a place, for example under a map with labels. The radii `inner` and `outer` are degrees of arc, 16 and 32 by default. Clouds are absent up to `inner` and complete from `outer`. Both lie between 0 and 90, and `outer` is at least .01 wider. Each cloud asks for its own place, so a cloud beside the gap keeps its shadow inside it. Animate `globe.cloudGapAmount` from 0 to 1, or replace the gap with `setCloudGap(gap)`. Pass `null` to remove it. Without a gap the amount stays 0.
- `setTiles([{texture, meters, gain, mix}, ...])` takes zero to three nested sRGB Web Mercator squares, widest first. They all share the construction pin. Width is the full side length measured at the pin. Start a newly loaded tile at `mix: 0`, then call `setTileMix(index, fraction)`. The outer 18% of each edge feathers into coarser imagery. Decode once, divide each linear colour by its gain, blend coarse to fine and multiply by the shared camera gain. Unload the widest map only when its successor fully covers the view. Pin latitude must lie within ±85.05112878° for tiles.
- `time` is elapsed seconds. `wind` controls the ocean slope variance in m/s, default 4.5. `sunPower` scales direct light, `airPower` adjusts in-scattering, `nightPower` controls city brightness. `cloudOpacity` and `groundMix` range from zero to one. `lean: true` omits the detail texture, terrain normals and fine cloud edge lighting.
- `new MoonMaterial({day, height, sun})` accepts `space/moon.webp` in sRGB and `space/moon-height.webp` in linear red. Use `new T.SphereGeometry(.2724, 192, 96)` for a Moon at the Earth's scale. Set `relief`, `sunPower` and `earthshine` independently. The displacement map supplies a normal perturbation. Geometry stays spherical.
- Remove objects, call `globe.dispose()` and `moonMaterial.dispose()` and free the Moon geometry when done. Dispose the texture set once all borrowers have released it. These objects never mutate or dispose supplied maps. Use independent instances for different views. Only positive uniform globe scaling, conventional perspective depth and cameras above the surface are supported. The cloud layer is a shell 6 km up that is drawn from above only. It fades out while the camera sinks from 30 to 10 km, so nothing is drawn from inside or below it. Use a scene of your own under a cloudy sky.

## Reuse the same image on flat ground

`GroundTiles` from `saltkit-webgl/globe` shades a local XZ plane with one to three concentric square images. This also works independently of the planet. For example, a museum map can glide from a site plan into a detailed gallery floor with one draw. Supply decoded textures with their intended colour space and a shared centre. The image top is north, local -Z. Set metres to the full width of each square.

```js
import {Mesh, PlaneGeometry} from 'three'
import {GroundTiles} from 'saltkit-webgl/globe'

const layer = new GroundTiles({tiles:[
  {texture:site, meters:160},
  {texture:gallery, meters:40, gain:1.04, mix:0}
]})
const width = layer.meters
const floor = new Mesh(new PlaneGeometry(width, width).rotateX(-Math.PI / 2), layer)
scene.add(floor)
function zoom(fraction) {
  layer.setTileMix(1, fraction)
  layer.cameraGain = 1 + 0.1 * fraction
}
```

The same `GlobeTile` layout and gain calibration work on the globe and the plane. Keep the largest image first, with a texture and mix 1. Each smaller image blends over the coarser one. Missing inner textures have zero contribution. `setTiles` updates the bindings in place with the same number of layers. Resize the geometry separately if the outer width changes. `innerCore` controls the full-weight radius of the third image as a fraction of its side. It defaults to 0.325 and accepts 0 to 0.497. Widen it temporarily to cover the corners of a banking camera before releasing the two outer layers. `mist` adds edge haze at strengths from 0 to 1. Supply linear RGB in a Three.js Vector3 as `mistColor`. The output is linear for a subsequent display pass.

Reuse `layer.fragmentHeader` in a WebGL 2 surface and spread `layer.uniforms` into that material's [uniform table](https://threejs.org/docs/pages/ShaderMaterial.html). The same handles follow every gain and weight update. Supply east and north in metres at the image centre's elevation. For example, intersect a ray with the original floor plane when blending a raised roof into a photograph. Compute both UV derivatives before any divergent branch.

```glsl
vec2 p = worldPosition.xz * vec2(1., -1.);
vec2 dx = dFdx(p), dy = dFdy(p);
if (showModel < 1.) {
  vec3 photo = saltGroundColour(p, dx, dy);
  colour = mix(photo, colour, showModel);
}
```

The shader uses [explicit texture gradients](https://docs.gl/el3/textureGrad) and skips weights at or below 0.00001. A transition can still read every active layer. All maps stay resident until the owner releases them. `layer.dispose()` frees the material and clears the borrowed texture handles. Release the geometry and texture leases separately.

## Method and limits

The shader intersects rays with the unit sphere and writes projected depth. It uses a 160 by 40 transmittance table integrated on the CPU for Rayleigh, aerosol and ozone extinction, a two-layer source approximation and the same two layers on both halves of a tangent ray, so that the rim continues the disk by day and in twilight. It does not solve multiple scattering or simulate real-time weather. Clouds and their shadows lie at a nominal height of 6 km. A reflectance map is read exactly where the view ray and the ray to the sun meet that shell, each with its own texture gradients. Where a gap leaves no cloud at one of these points, that read is skipped. The opacity proxy skips its reads and its procedural detail in the same way, separately for the view and for the shadow. Within 3.6 degrees of a pole their extent in longitude is limited, because the full extent would make the GPU blur the latitudes. A map that is continuous across the pole is drawn closer to its true mean this way. Unrelated values along the last rows would flicker. A ray that just misses the ground still crosses the shell, so the near side of the layer stands up to 6 km above the edge of the ground and thins out upwards, as tops of different heights would. This strip writes the depth at which the ray enters the shell. The ground and clear air at the rim write the depth of the ground and of the tangent. That depth of ground or air alone decides whether the clipping planes remove a pixel. A cloud in front of the near plane writes the depth of that plane and never takes the air behind it away. The far side of the layer is left out, so the strip dims the stars behind it once. The air on the far half of such a ray fades in over the lowest 5 km, because no eye below the edge sees it. That keeps the brightness continuous from the disk into the rim. The opacity proxy uses small-angle offsets instead and crossfades to an orthogonal projection at the poles to avoid pinching.

With `cloudAlbedo` the light that reaches the ground is `D (1 - S) + M (1 - O)`, with direct sunlight `D`, light of the sky `M` and the reflectance of the layer in two places, `S` towards the sun and `O` straight above. The ground returns `A (1 - R) / (1 - R A)` of it for a ground reflectance `A` of at most 1 and the reflectance `R` where the view crosses the layer. The cloud adds `R` times its own light. Once the sun is below the horizon `D` is zero and the cloud towards the sun no longer counts. For an even layer in even light this equals [equation 12 of Atmospheric Measurement Techniques 13, 3909](https://amt.copernicus.org/preprints/amt-2020-149/amt-2020-149-manuscript-version2.pdf). The exchange `1 - R A` holds for light that is even around a place. City lights are not, so they lose the share `R` and nothing comes back. The model omits absorption and any dependence on the sun's height. `cameraGain` changes the brightness of the ground, never `A`. The relief on thick cloud assumes tops up to 12 km. That relief is an illustration and changes only the light on the cloud. The disk and the strip above its edge use the same function for it, so a bank keeps its lit flank across the edge of the ground. It reads the map a second time, up to 17 km towards the sun and also across a pole. This step follows the light and is then projected onto the sphere, so it is about 8.6 km long with the sun 60 degrees up. The lean profile has no relief on either side. No detail is added to the reflectance itself, so clouds turn soft when the camera comes closer than the map resolves. The opacity proxy still adds procedural detail near the ground.

Past the terminator the planet's shadow rises by half the squared angle times the radius. Only air above it is lit. The upper of the two layers takes its light from rays that passed no lower than 15 km, which reddens the last glow. The lower layer and the clouds take the light that arrives at 6 km. Its rays pass lower, 4.7 km above the ground when the sun stands 1.1 degrees below the horizontal, and touch the ground at 2.5 degrees. The ocean glint uses a normal distribution of wave slopes with the variance of Cox and Munk, `3e-3 + 5.08e-3 U` for a wind `U` in m/s, as printed in [equation 12 of a comparison with IASI](https://arxiv.org/abs/2210.05456). Patches of wind and ripples are procedural and keep the mean wind. They fade towards the poles, where the map projection would stretch them into rays.

The elevation and daytime data come from different sources. Night lights are relative emission. Treat this as a visual model.

The design follows the [atmospheric optical-depth method](https://developer.nvidia.com/gpugems/gpugems2/part-ii-shading-lighting-and-shadows/chapter-16-accurate-atmospheric-scattering), [Bruneton's transmittance discussion](https://ebruneton.github.io/precomputed_atmospheric_scattering/atmosphere/functions.glsl.html), [Cox-Munk slope variance](https://amt.copernicus.org/articles/13/6889/2020/index.html) and the [USGS Lunar-Lambert photometric model](https://isis.astrogeology.usgs.gov/8.1.0/Application/presentation/Tabbed/photemplate/photemplate.html).

Retain [space credits](../examples/media/voyage/space/CREDITS.txt) and follow the [regional source terms](../examples/media/voyage/ground/CREDITS.txt), including visible Copernicus attribution when applicable.

## Verification

Run `node --test tests/globe-clouds.test.mjs` for cloud reflectance, twilight, atmosphere and resource checks. Browser timing and visual checks are separate from this CPU test.
