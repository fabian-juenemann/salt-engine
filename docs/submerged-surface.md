# Looking up through a water surface

Use `saltkit-webgl/submerged-surface` for a diving camera that sees the sun through a moving Snell window and the submerged world reflected outside it.

## A research drone below an offshore station

This example adds a surface to an existing [stage](runtime.md). Place the submerged legs of the station on reflection layer 7 in addition to the main layer. Use metres, Y up, a perspective camera and a WebGL 2 renderer.

```js
import { Lighting } from 'saltkit-webgl/lighting'
import { SmoothCaustics } from 'saltkit-webgl/caustics'
import { Underwater } from 'saltkit-webgl/underwater'
import { DiveField } from 'saltkit-webgl/dive-effects'
import { SurfaceWind, SubmergedSurface } from 'saltkit-webgl/submerged-surface'

const wind = stage.own(new SurfaceWind({seed:63}))
const light = stage.own(new Lighting({filter:wind, haze:0}))
const focus = stage.own(new SmoothCaustics(light, {
  bounds:[-12,-12,12,12], depth:10, size:256, grid:80
}))
const sea = stage.own(new Underwater({focus}))
const sheet = stage.own(new SubmergedSurface(new DiveField(sea), {
  grid:80, width:320, height:180, reflectionLayer:7
}))
stage.scene.add(sheet.mesh)
stage.camera.position.set(0,-3,3)
stage.camera.lookAt(0,0,0)
stage.use(({camera,renderer,scene,time},dt) => {
  camera.updateMatrixWorld()
  light.setTime(time)
  sheet.update(camera,time,true)
  sheet.project(renderer)
  sheet.capture(renderer,scene,camera)
})
```

The final `true` in `sheet.update` explicitly chooses the cheaper path for this drone. It keeps the sky, wave normals and Fresnel transmission, replaces the mirror with underwater fill and adds three scattering samples per shaded surface or bed pixel. Change it to `false` for the normal path with a mirrored scene and supply `sea` as the [LensPass](lens.md) atmosphere for volumetric shafts. Select only one scattering path per frame.

## Contracts

1. `SurfaceWind` generates one repeating 128 × 128 RGBA texture. Two channels contain short-wave slopes, one contains grain and the last carries a broad cloud mask. The map costs 87,380 texture bytes including mipmaps, excluding driver alignment. Its `seek(seconds)` runs inside `sheet.update`. Use the same wind as the lighting filter for consistent sun transmission. For `combineSun(wind,other)`, pass `{wind}` explicitly to the sheet. With no wind filter, the sheet creates and releases its own slope map.
2. `SubmergedSurface` borrows a [DiveField](dive-effects.md) backed by a projected [Caustics](caustics.md) volume. It shares the wave clock, refractive index and extinction. The shader blends both Fresnel polarizations around the [critical angle](https://pbr-book.org/4ed/Reflection_Models/Specular_Reflection_and_Transmission) using screen derivatives. Edit the linear `sky`, `haze` and `disc` colors to match the environment.
3. Call `update(camera,seconds,economy)` after finalizing the camera matrices. The shader uses a cubic grid centered on the eye. `inner` and `extent` set the near and outer half-span in metres. The visibility test includes wave displacement, camera roll, aspect, zoom and view offsets. The mesh hides above the still water level. For free movement across the interface, use `WaterSurface` with `Waterline`.
4. `project(renderer)` replaces `focus.update`. Economy mode uses a minimum interval of 0.069 seconds by default. Camera cuts and changed illumination can still trigger fresh work. `capture(renderer,scene,camera,epoch)` renders the shared reflection layer when visible. It reuses an unchanged camera and epoch. The default epoch is `focus.count`. Increment a separate epoch if reflected actors animate independently. Call `mirror.invalidate()` after an asynchronous model swap or context restoration.
5. For a custom bed shader, use `sheet.receiver.header` in the fragment stage and share `sheet.receiver.uniforms`. `saltBottomLight(p,n)` returns filtered direct light with a soft edge at the projected footprint. Multiply by diffuse response. `saltBottomMedium(radiance,p)` applies eye attenuation and the optional economy beam once. Positions and normals are world space.

## Budget and checks

The mesh uses `2 * grid²` triangles and a position-only buffer. The default 512 × 320 target costs 1.25 MiB for color plus depth. Its mirror needs a second scene draw when refreshed. `sheet.bytes` adds the grid, target and any internally owned wind texture. The borrowed caustic field and lens have independent costs. Call `sheet.dispose()` before releasing borrowed inputs. Importing the module creates no texture.

Run `node --test spec/submerged-surface.test.mjs`. Roll the camera 90 degrees while looking near the horizon and check that the surface remains visible. Hold the view, simulation and epoch stationary and confirm `mirror.count` stops increasing.
