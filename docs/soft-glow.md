# Soft glow

Use `SoftGlow` when a small, bright object moves against a dark background. It filters light already present in the camera image. [LensGlare](glare.md) adds lens reflections and starbursts for chosen emitters. Both can run on one [LensPass](lens.md).

```js
import { LensPass } from 'saltkit-webgl'
import { SoftGlow } from 'saltkit-webgl/soft-glow'

// Given an existing stage and perspective camera.
const lens = stage.own(new LensPass(stage.renderer, { bloom: .21, threshold: .51 }))
stage.pass = lens
const glow = stage.own(new SoftGlow({ lean: false }).attach(lens))
await lens.warmup(stage)
```

Attach once, before warmup. There is no per-frame API. The default profile uses a six-texel binomial filter along each axis and four bands. `lean: true` uses four texels and blends three bands. Both profiles follow the drawing buffer through resolution changes. To pause, set `lens.bloom = 0`. Set it back to a positive gain to resume. A camera constructed with `bloom: null` omits the required highlights image.

`detach()` and `dispose()` restore the camera shaders and release all four private targets. One instance can be attached to a different lens after detaching. If managing resources manually, dispose the glow before the lens. Camera disposal also releases the glow. Attach or remove LensGlare in either order. The adapter checks both display shaders and the existing extraction kernel before installation. It targets this version of Salt and needs rechecking if those shader blocks change.

## Why the sun looked square

With the original camera at 36.35 seconds, the square stayed visible with LensGlare disabled. Setting bloom to zero removed it. A synthetic sun against black showed the same behavior. The sparse extraction missed small emitters at some pixel positions. Coarse hardware mip levels then enlarged rectangular cells into the visible halo.

1. The filter samples a footprint up to eight texels wide per axis using 16 bilinear reads at roughly one fifth of the scene dimensions. A tapered overlap keeps adjacent footprints connected during motion.
2. Each side of the borrowed highlights image is a multiple of 16. Four smaller images halve the dimensions exactly, even for an odd or portrait viewport. Each reduction uses normalized positive weights. Automatic mip generation on the borrowed target is suspended using [Three.js texture controls](https://threejs.org/docs/pages/Texture.html).
3. Cubic B-spline reconstruction uses four bilinear reads per band. The result overwrites the initial extraction image after reduction. The original final display pass takes one sample there. Geometry runs once. The five added draws all target small images.

An 8-bit camera uses square-root storage for the reconstructed gradient, then converts it back in the same final read. If an atmosphere is configured, its existing highlight headroom is retained. Very small, faint lights may quantize to zero on 8-bit hardware. Prefer the default HDR camera for those. This is a spatial effect. It cannot reconstruct an emitter already missing from the source image, and content beyond the screen edge does not contribute.

For memory estimates, add `glow.bytes` to `lens.bytes` after rendering at the intended size. The former counts the four private images. The latter includes the aligned primary image with its existing mip storage. At 1920 x 1080 the packed profiles use 101,660 extra private bytes for lean and 119,000 for full. With alignment included, the net increase over the stock camera is 67,568 bytes for lean and 154,560 for full. Repeated frames reuse the same images.

## Reproduce the comparison

Run from the project checkout. The browser check uses a shared GPU lock. Without a mode it runs the scene, probe and timer in separate sessions. Add `--scene`, `--probe` or `--perf` for one section.

```sh
node --test spec/soft-glow.test.mjs spec/glare.test.mjs
node tools/check-soft-glow.mjs
node tools/check-soft-glow.mjs --phone
node tools/check-soft-glow.mjs --fhd --probe
node tools/check-soft-glow.mjs --fhd --perf
node tools/check-soft-glow.mjs --ldr --probe
```

Files appear in `checks/soft-glow-*`. Look at `wide-36_35-stock`, `wide-36_35-full`, `wide-no-glare` and `wide-no-bloom` with that prefix and a `.jpg` extension. They use the actual solar shot with the incident settings held fixed at bloom .25, threshold .51 and glare light intensity 11. The tests also capture 34.5 and 35.6 seconds.

The probe uses a synthetic sun at 35 solar radii and a 52-degree vertical field of view. Stars are present in the screenshots and timing run. The profiles use black behind the sun for measurement. The test samples the red display channel at 96 angles per ring, from three pixels outside the rounded-up radius to just under 110 pixels, before JPEG encoding. The reported spread is the root of summed angular variances divided by summed squared ring averages, averaged over six screen positions. A smaller value indicates a rounder halo. The JSON also includes relative fourth-harmonic amplitude and the swing of a radius-weighted brightness sum across positions. The radius-zero HDR case deposits a fixed amount of light across up to four adjacent pixels.

## Measurements

The test ran in headless Chrome 158 on integrated AMD Radeon graphics via ANGLE D3D11. The phone row emulates a mobile viewport on the same GPU. The CPU cost of extra draw calls and the complete voyage frame time are outside this timing measurement.

| Viewport and camera | Stock spread | Lean spread | Full spread | Stock GPU ms | Lean GPU ms | Full GPU ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1366 x 768 HDR | 22.83% | 1.96% | 1.05% | 1.366 | 1.231 | 1.312 |
| 1920 x 1080 HDR | 17.92% | 1.81% | 0.85% | 2.591 | 2.456 | 2.535 |
| 390 x 844 HDR | 37.14% | 2.21% | 1.11% | 0.454 | 0.446 | 0.448 |
| 1366 x 768 LDR | 32.71% | 2.84% | 2.14% | n/a | n/a | n/a |

The GPU columns show median elapsed time for the synthetic star image and complete camera chain, including display conversion. The test rotates the six possible orders and records 30 samples per profile with `EXT_disjoint_timer_query_webgl2`. Readback is outside timing. At 1080p the 95th percentiles were 2.634, 2.486 and 2.672 ms respectively. Time differences near a few hundredths of a millisecond can vary between runs. On tile-based mobile GPUs, test the extra target switches on the device.

At 1366 x 768 HDR, the one-pixel emitter's halo brightness swing, measured as the range divided by mean, fell from 490% to 3.46% lean and 1.14% full. The point probe checks motion across a sparse set of screen positions. Different scene content, emitter brightness and sampling phases can give different results.

## Implementation references

The multiscale design draws on [Three.js UnrealBloomPass](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/postprocessing/UnrealBloomPass.js) under [MIT](https://github.com/mrdoob/three.js/blob/dev/LICENSE) and the pyramid described in [Physically Based Bloom](https://learnopengl.com/Guest-Articles/2022/Phys.-Based-Bloom). [Sigg and Hadwiger](https://developer.nvidia.com/gpugems/gpugems2/part-iii-high-quality-rendering/chapter-20-fast-third-order-texture-filtering) explain combining positive cubic weights into paired linear fetches. The new shaders are original implementations. Salt's existing camera includes an adapted [pmndrs Kawase kernel](https://github.com/pmndrs/postprocessing/blob/a1f103559d15cf56cbcbb15d4373711b09418f3f/src/materials/glsl/convolution.kawase.frag) under [Zlib](https://github.com/pmndrs/postprocessing/blob/a1f103559d15cf56cbcbb15d4373711b09418f3f/LICENSE.md). Existing attributions remain in [NOTICE.txt](../NOTICE.txt).
