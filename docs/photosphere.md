# A flyby of the Sun

`Photosphere` draws a luminous star in three scene draws. A spherical photosphere writes depth. An optically thin corona and bundles of magnetic strands add light behind and above the visible limb. The star carries its own repeating 3D convection field. It needs no downloaded image, simulation history, environment map or extra render target.

## Skimming the limb

This view enters the corona, looking tangentially past the most active region. Time 22 seconds puts the brightest arcade on the right of the disc. Change the camera and its parents before sampling. The star uses the resulting world transforms.

```js
import { Stage, LensPass } from 'saltkit-webgl'
import { Starfield } from 'saltkit-webgl/cosmos'
import { Photosphere } from 'saltkit-webgl/photosphere'

const canvas = document.body.appendChild(document.createElement('canvas'))
canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%'
const stage = new Stage({ canvas })
const { camera } = stage
camera.near = .002
camera.far = 104
camera.fov = 60
camera.updateProjectionMatrix()

const lens = stage.own(new LensPass(stage.renderer, {
  bloom: .24, threshold: 1.28, sharpness: .16
}))
stage.pass = lens
const sky = stage.own(new Starfield({ count: 16000, dust: .28 }))
const sun = stage.own(new Photosphere({ radius: 1, hdr: lens.hdr }))
stage.scene.add(sky.group, sun.root)
function fly(seconds = 0) {
  const z = -.08 * Math.sin(seconds * .45)
  camera.position.set(1.105, .10, z)
  camera.lookAt(.65, .10, z - 1)
  sun.sample(22 + seconds, camera, { height: stage.dimensions.y })
}
fly()
await Promise.all([stage.warmup(), lens.warmup(stage)])
stage.start((dt, seconds) => fly(seconds))
```

Keep the perspective camera **outside the opaque body**. The centre of `sun.root` is the centre of the star. The geometric radius in local units is `sun.radius`. The atmosphere extends to 1.42 radii. Use uniform scale on parent groups. Set the far plane beyond the rear of the shell. With astronomical distances, move the world origin close to the camera to preserve transform precision. The brightest arcade is near local +X and slightly toward -Z. Rotate `sun.root` to put it on another trajectory.

For a distant view, try camera position `[0, 0, 9]`, direction `[-.185, .018, -1]` and `shade: .947`. Optional [LensGlare](glare.md) can receive a local light at the centre with radius 1, colour `0xffcd88` and intensity 11. Multiply its strength by a smooth transition from 0 at three radii to 1 at eight radii. The extended disc then fills the frame without a second, star-shaped highlight at its centre. The star supplies visible emission. Illuminate other surfaces independently, using the star's world position and a consistent intensity scale.

## Controls and resource lifetime

`sample(time, camera, options)` takes absolute seconds. Reverse playback and jumps are deterministic. Each call samples the same field and the same paths. Changing the camera does not rebuild either. To keep overrides for future calls, set the corresponding properties on the instance. Values passed in `options` apply only to that sample.

| Setting | Default | Effect |
| --- | ---: | --- |
| `radius` | 1 | Positive local radius. Construction only. |
| `seed` | 917 | Integer controlling the field, spicules and individual strand paths. Construction only. |
| `temperature` | 5772 | Colour temperature in kelvin, 1667 to 25000. The [photometry](photometry.md) tint has unit luminance. |
| `intensity` | 1 | Linear emission multiplier, 0 to 65504. Use about .35 to 1.35 for an ordinary exposure sweep. Zero leaves a dark occluder. |
| `shade` | 1 | Blend from a bright near-white continuum at 0 to the detailed amber palette at 1. |
| `activity` | 1 | Magnetic activity, 0 to 2. At 0, spots and arcades disappear and a quiet corona remains. |
| `hdr` | true | Keep linear highlights for a floating-point scene target. Set false for a bounded output to an 8-bit linear target. |
| `lean` | false | At construction, choose a smaller field and fewer strands. At sample time, change the number of shader taps for the current assets. |
| `height` | 1080 | Vertical scene resolution for subpixel filaments. Sample only. |

Use `hdr: lens.hdr` with a [LensPass](lens.md). The direct rendering path also honours the renderer's tone mapping and output colour space. The shader reserves headroom for overlapping filaments by limiting each layer before additive blending. Very large `intensity` values saturate. For sharp transitions, control exposure and bloom separately.

`sun.bytes` includes the full mip chain and the geometry buffers. At default settings this is 3,066,544 bytes, or 1,393,028 in lean mode. The CPU keeps its upload data for context restoration. Browser and driver allocations are additional. Construct once before playback. `stage.own(sun)` arranges cleanup on stage disposal. Call `sun.dispose()` yourself if you own the instance. This detaches the root and releases its materials, geometry and field.

## How the image is made

The opaque sphere uses a continuous 3D domain, with no polar chart or longitude seam. Three periodic turbulence channels advect fine cellular layers. A fourth channel holds the difference between the two closest seed distances. Its dark lanes and bright granules take visual cues from [Inouye Solar Telescope observations](https://nso.edu/telescopes/dkist/first-light-cropped-image/). Groups of [sunspots](https://science.nasa.gov/sun/facts/) sit at selected magnetic footpoints. A view-dependent falloff models [limb darkening](https://science.nasa.gov/image-article/apod-2003-july-29-orange-sun-simmering/).

The corona estimates the emitting column near each ray's closest approach to the sphere. The full profile also samples either side of the tangent. Streamers follow a footpoint on the tangent circle. A single additional mesh carries 3D magnetic loops and much shorter radial spicules. Every filament has its own tangent, width, phase and radiance. Its cross-section widens below one pixel and proportionally loses brightness. The loops and the inward flow of luminous knots follow the appearance of [NASA's observations of coronal rain](https://science.nasa.gov/svs/sdo-sees-fiery-looping-rain-on-the-sun/) and [magnetic arches](https://science.nasa.gov/photojournal/magnetic-field-arches/). The warm colours combine visible and ultraviolet imagery as an artistic treatment. Heights, periods and brightness are chosen for a short cinematic flyby.

The local ray and 3D field strategy adapts the MIT-licensed [Three.js volume example](https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/webgl_volume_cloud.html#L74-L121). The paths use [ImprovedNoise](https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/jsm/math/ImprovedNoise.js) from the same package. See `NOTICE.txt`. No observation imagery or external shader asset is bundled.

## Verification

Run `node --test spec/photosphere.test.mjs` for independent distance checks, strand geometry, local eye position, repeatability, resource counts and disposal. `node tools/review-photosphere.mjs` renders seven 1920 × 1080 views, compares direct output and the lens chain, checks the linear intensity response, and verifies that the same seek produces the same pixels. It writes `checks/photosphere.json` plus `checks/photosphere-*.jpg`. Use `--frames` for images only or `--bench` for timings without screenshots.

The GPU comparison rotates direct, lens and lean lens draws through 24 rounds after warmup. The moving-camera check records 72 consecutive browser frame intervals at native cadence. These numbers include the sky and one star. Measure the complete journey separately when adding planets, clouds or extra passes.

One 1920 × 1080 run on AMD Radeon graphics (device 0x15BF, ANGLE D3D11) gave the following GPU times. The lens used packed HDR, bloom and sharpening. Lens glare was attached and faded to zero at this distance.

| Flyby path | Median GPU | 95th percentile GPU |
| --- | ---: | ---: |
| Direct | 4.30 ms | 4.46 ms |
| Lens | 6.72 ms | 6.95 ms |
| Lean with lens | 5.78 ms | 6.07 ms |

The moving check averaged 60.00 frames per second over 1.20 seconds. Its slowest one-second window contained 59 frames. A repeated seek matched pixel for pixel. Constructing the full star took 182 ms once, outside the measured frames. These are measurements of the small test scene on one device.
