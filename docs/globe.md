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

- `setMaps({day, surface, clouds})` changes only supplied maps. Pass `null` to unbind. `day` is an equirectangular sRGB image. `surface` is linear RGB with night emission in red, water coverage in green and elevation divided by 8,500 metres in blue. `clouds` is a linear red opacity proxy. Supply north-up images and flip the rows exactly once. `TextureLoader` does so by default. Keep mipmaps enabled.
- `setTiles([{texture, meters, gain, mix}, ...])` takes zero to three nested sRGB Web Mercator squares, widest first. They all share the construction pin. Width is the full side length measured at the pin. Start a newly loaded tile at `mix: 0`, then call `setTileMix(index, fraction)`. The outer 18% of each edge feathers into coarser imagery. Decode once, divide each linear colour by its gain, blend coarse to fine and multiply by the shared camera gain. Unload the widest map only when its successor fully covers the view. Pin latitude must lie within ±85.05112878° for tiles.
- `time` is elapsed seconds. `wind` controls the ocean slope variance in m/s, default 4.5. `sunPower` scales direct light, `airPower` adjusts in-scattering, `nightPower` controls city brightness. `cloudOpacity` and `groundMix` range from zero to one. `lean: true` omits the detail texture, terrain normals and fine cloud edge lighting.
- `new MoonMaterial({day, height, sun})` accepts `space/moon.webp` in sRGB and `space/moon-height.webp` in linear red. Use `new T.SphereGeometry(.2724, 192, 96)` for a Moon at the Earth's scale. Set `relief`, `sunPower` and `earthshine` independently. The displacement map supplies a normal perturbation. Geometry stays spherical.
- Remove objects, call `globe.dispose()` and `moonMaterial.dispose()` and free the Moon geometry when done. Dispose the texture set once all borrowers have released it. These objects never mutate or dispose supplied maps. Use independent instances for different views. Only positive uniform globe scaling, conventional perspective depth and cameras above the surface are supported.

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

Run `node --test spec/ground-tiles.test.mjs` to check uniform sharing, reverse transitions, resource ownership and invalid replacements.

## Method and limits

The shader intersects rays with the unit sphere and writes projected depth. It uses a 160 by 40 transmittance table integrated on the CPU for Rayleigh, aerosol and ozone extinction, a two-layer source approximation and both halves of a tangent ray for the rim. It does not solve multiple scattering or simulate real-time weather. The cloud shell and its shadow sample separate offsets for a nominal height of 6 km. A polar crossfade samples the same cloud imagery in an orthogonal projection to avoid pinching. The elevation and daytime data come from different sources. Night lights are relative emission. Treat this as a visual model.

The design follows the [atmospheric optical-depth method](https://developer.nvidia.com/gpugems/gpugems2/part-ii-shading-lighting-and-shadows/chapter-16-accurate-atmospheric-scattering), [Bruneton's transmittance discussion](https://ebruneton.github.io/precomputed_atmospheric_scattering/atmosphere/functions.glsl.html), [Cox-Munk slope variance](https://amt.copernicus.org/articles/13/6889/2020/index.html) and the [USGS Lunar-Lambert photometric model](https://isis.astrogeology.usgs.gov/8.1.0/Application/presentation/Tabbed/photemplate/photemplate.html).

Retain [space credits](../examples/media/voyage/space/CREDITS.txt) and follow the [regional source terms](../examples/media/voyage/ground/CREDITS.txt), including visible Copernicus attribution when applicable.

## Verification

Run `node --test spec/globe.test.mjs` for projection and ownership tests. Run `node tools/check-globe.mjs` for a serialized headless Chrome run at 1920 × 1080. The checker uses only local files, verifies input hashes and compares both oblique and vertical handoffs against an independent metre-scale plane. `--quick` runs a short timing probe. `--visual` skips timing and writes images. The normal report includes GPU timer distributions and a separate end-to-end orbit case with the lens and stars.
