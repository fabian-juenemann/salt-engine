# Extended brightness with LensPass

Use `HDROutput` when a WebGL2 scene should send highlights above reference white to a compatible WebGPU canvas. `LensPass.hdr` alone describes the internal scene buffer. The browser, OS, compositor and display decide how bright the final image appears.

## Minimal brightness chart

Use a secure origin, including local development on localhost. Put the WebGL canvas inside a positioned container. The optional second canvas fills the same box. Pointer and keyboard handling stay on the original canvas.

```html
<div id="view" style="position:relative;width:100%;aspect-ratio:16/9">
  <canvas style="display:block;width:100%;height:100%"></canvas>
</div>
```

In a bundled module, use a shared copy of Three.js. This chart has five unlit panels with increasing scene-linear intensities. The center panel is reference white. The two on the right can exceed white in the extended path. Set `linear: true` for this chart so the Stage's default ACES curve does not compress it.

```js
import { Stage } from 'saltkit-webgl/runtime'
import { LensPass } from 'saltkit-webgl/lens'
import { HDROutput } from 'saltkit-webgl/hdr'
import { Color, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three'

const view = document.querySelector('#view')
const canvas = view?.querySelector('canvas')
if (!view || !canvas) throw new Error('Missing brightness chart canvas')
const stage = new Stage({ canvas, linear: true, adaptive: false, continuous: false })
const output = stage.own(new HDROutput(stage.renderer))
stage.pass = stage.own(new LensPass(stage.renderer, { output, bloom: null }))
stage.camera.position.z = 3
const tile = stage.own(new PlaneGeometry(0.55, 1))
for (const [i, level] of [0.125, 0.5, 1, 2, 4].entries()) {
  const color = new Color(level, level, level)
  const material = stage.own(new MeshBasicMaterial({ color }))
  const panel = new Mesh(tile, material)
  panel.position.x = (i - 2) * 0.61
  stage.scene.add(panel)
}
stage.start()
export function stop() { stage.dispose() }
```

Keep the output and lens on the same renderer. Register the output first so it can recompose SDR while the lens is still alive. Use `view.requestFullscreen()` in a user gesture to include both canvases. Making only the WebGL canvas fullscreen switches back to SDR.

## Operation

- Omit the output to leave the entire module out of a tree-shaken build. With the module attached, the standard final shader runs while WebGPU starts, on SDR displays, and for render targets such as photo captures.
- `canvas` can be a dedicated, unconfigured second HTML canvas. Position it directly over the WebGL canvas. The output controls its buffer dimensions, visibility and pointer handling. With no option it creates and removes its own overlay. During setup it checks the automatic overlay against a connected source once. If their bounds disagree it keeps SDR with reason `canvas`. Keep both elements aligned during any subsequent CSS changes. The original canvas stays in layout and its opacity is temporarily set to zero.
- `maxPixels` defaults to 3,840 × 2,160. Larger buffers use SDR until the drawing buffer fits again. A disabled HDR scene target, a non-sRGB WebGL drawing buffer or a non-sRGB renderer output also uses SDR.
- `enabled` defaults to true. Set `output.enabled = false` to release the WebGPU resources and immediately restore SDR. Set it to true to start a new capability check. WebGL restoration and changes to the display query also refresh the output.
- `await output.ready` resolves to a boolean for the current setup attempt. Rendering can start before it resolves. A static stage that already drew in SDR receives a frame request when the pipeline becomes ready. `output.active` becomes true after submission of the first extended frame. `output.displayHigh` exposes the CSS hint. None of these properties measures luminance.
- Read `output.reason` for the current state and `output.error` for an available browser error. `display`, `webgpu`, `adapter` and `configuration` identify capability limits. `size`, `ldr`, `fullscreen` and `color-space` indicate reversible guards. After `device-lost`, `gpu-error` or `transfer`, call `await output.refresh()` to retry. The output avoids automatic device request loops.
- Use one full-frame, opaque presentation pass. Keep overlays and other UI in the container. While active, the hidden WebGL drawing buffer contains transfer data. Capture photos through an offscreen render target. Disable the output before switching to a different presentation pass. `dispose()` releases textures, the dedicated device, listeners and the auto-created canvas.

## Signal and cost

Salt preserves the selected [renderer tone curve](https://threejs.org/docs/pages/WebGLRenderer.html#toneMapping) through diffuse white. For each channel `b` is the usual tone-mapped value clamped to 0 through 1, and `e` is the positive part of the exposed scene value above 1. For positive `e`, Salt adds `e² / (e + e² / 3 + 1 - b)`. When the tone curve still has room below white, this addition starts with zero slope. With a linear curve it simplifies to `e / (1 + e / 3)`. The shader clips negative input channels before tone mapping. As in the standard lens path, `NoToneMapping` ignores the renderer's exposure setting. LensPass exposure still applies.

Output approaches four linear units of reference white. The primaries remain sRGB. The shader applies the extended sRGB transfer function once because the presentation canvas declares `colorSpace: 'srgb'`. The approach preserves excess brightness, with no wide-gamut conversion or absolute mastering in nits.

The final WebGL shader maps reference white exactly to code 184. It spends 16 extra codes below 0.04 sRGB to reduce near-black error. A matched premultiplied RGBA source carries two fractional bits per channel in the spare alpha byte. An opaque-only or straight-alpha WebGL context uses eight-bit codes with alpha 255. `transportBits` reports the selected precision after setup. In either case `copyExternalImageToTexture` captures the WebGL canvas into a reusable `rgba8unorm` texture before the browser can discard its drawing buffer. One WGSL triangle uses a single unfiltered load per pixel, restores the extended sRGB values and writes opaque `rgba16float` with `toneMapping.mode = 'extended'`.

The transport is four bytes per pixel. `output.bytes` estimates one four-byte texture plus one eight-byte output surface, about 23.73 MiB at 1,920 × 1,080. This excludes the scene, extra swap-chain buffers, browser copies and driver alignment. A full copy plus decode can move about 20 bytes per pixel before composition. The live code never reads pixels into JavaScript. The browser may perform additional transfers internally.

The implementation follows [WebGPU color conversion and matching encodings](https://www.w3.org/TR/webgpu/#color-space-conversion-elision), the [external image copy contract](https://developer.mozilla.org/en-US/docs/Web/API/GPUQueue/copyExternalImageToTexture) and [Chrome's extended canvas configuration](https://developer.chrome.com/blog/new-in-webgpu-129). [The CSS dynamic-range media feature](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/dynamic-range) reports a capability. A display can still have HDR disabled.

## Verification

From the engine development checkout run `node --test spec/hdr.test.mjs`, then `node tools/check-hdr.mjs --require-webgpu`. Drop the last flag on machines without WebGPU. The standard check records the browser, display hint, pixel comparisons, transfer precision, context restoration and frame statistics in `checks/hdr.json`. Use `--quick` for just the functional checks without replacing the timing report.

The local headless Chrome 158 run reported an AMD ANGLE D3D11 renderer and a hardware AMD RDNA-3 WebGPU adapter. Its unmodified display query was false. The native output therefore stayed in SDR, matching the ordinary lens byte for byte in three 65,536-byte comparisons with no tone curve, linear tone mapping and ACES. The diagnostic supplied a positive display hint to exercise the real adapters on this system. Only the pixel test adds a copy-source usage flag to read the actual WebGPU surface.

The adapter-pending path also matched all 65,536 SDR bytes. With extended output enabled the diagnostic compared all 32,768 bytes of an encoded WebGL buffer and its WebGPU copy. Every byte matched, including 3,570 pixels with at least one channel above alpha. The [WebGPU premultiplied copy rules](https://www.w3.org/TR/webgpu/#dom-gpucopyexternalimagedestinfo-premultipliedalpha) preserve these values when source and destination agree. Live presentation needs no CPU readback.

| Linear input | SDR byte | Extended sRGB surface value |
|---:|---:|---:|
| 0 | 0 | 0 |
| 0.25 | 137 | 0.53711 |
| 0.5 | 188 | 0.73486 |
| 1 | 255 | 1 |
| 2 | 255 | 1.27539 |
| 4 | 255 | 1.49023 |
| 16 | 255 | 1.72266 |

Across three 4,096-pixel ramps, ten-bit transport produced 943, 647 and 957 distinct output values. The eight-bit control produced 247, 175 and 240. Both stayed monotonic. Root mean square error in encoded values was 0.00075 versus 0.00256. Relative linear error can be larger near black. For intended values at least 0.001, the ten-bit path reached 0.69% at p95 and 1.80% worst case. Quantization can still appear in a smooth gradient.

The five GPU comparisons in `checks/hdr-curves.json` guided the choice of transfer curve. Assigning white to code 192 without a separate shadow range yielded 732 distinct values on the linear 0 to 1 ramp. The selected curve trades 85 of those for lower worst-case relative error, down from 4.83% to 1.80%. On the eight-bit path the same change reduced this error from 19.96% to 7.08%.

An ideal CPU model of a square-root RGB multiplier proposed by Neon had 111 descending steps, encoded RMS error 0.00147 and worst relative error 3.80% on the same inputs. The measured straight-alpha transfer also changed individual encoded colors when residuals were present. Salt uses matched premultiplication and reserves the full-precision path for that configuration. These shaders are independent implementations.

The diagnostic proves that the WebGPU surface contains extended values before composition. A physical HDR monitor, projector, other browsers and panel luminance were not measured.

The transition test sweeps 1,024 samples each of gray, warm and cool highlights. It compares linear-light slopes across the 1/32 interval on either side of input 1 in the strongest channel. Across all seven tone curves, every output channel through input 1 matched the previous implementation. For ACES the largest absolute difference between the two slopes went from 0.973 to 0.095. For AgX it went from 1.004 to 0.110. The measured linear and unmodified paths were identical across the full sweep. This comparison measures smoothness, with no claim of calibrated color accuracy.

## Timing the optional pass

The 13 December 2026 run moved a highlight through a packed linear scene with ACES and no bloom. Each block used 12 warmup frames and 60 measured frame callbacks at fixed resolution. The second resolution reversed the order of the variants. A normal frame used two WebGL draws. The extended path added a WebGPU triangle.

| Buffer | Path | Mean CPU submission | Median WebGL | Mean WebGPU decode | Frame spacing p95 |
|---|---|---:|---:|---:|---:|
| 1,920 × 1,080 | Plain lens | 0.40 ms | 1.20 ms | N/A | 16.9 ms |
| 1,920 × 1,080 | Attached, disabled | 0.39 ms | 1.22 ms | N/A | 16.9 ms |
| 1,920 × 1,080 | Previous extension | 0.54 ms | 2.03 ms | 0.68 ms | 16.9 ms |
| 1,920 × 1,080 | Extended, ten-bit | 0.53 ms | 2.14 ms | 0.69 ms | 16.9 ms |
| 1,920 × 1,200 | Plain lens | 0.25 ms | 1.30 ms | N/A | 16.9 ms |
| 1,920 × 1,200 | Attached, disabled | 0.25 ms | 1.33 ms | N/A | 16.9 ms |
| 1,920 × 1,200 | Previous extension | 0.50 ms | 2.24 ms | 0.75 ms | 16.9 ms |
| 1,920 × 1,200 | Extended, ten-bit | 0.49 ms | 2.31 ms | 0.73 ms | 17.0 ms |

These are separate clocks. The WebGL timer is read asynchronously and some trailing samples were still pending. SDR queries showed occasional spikes above 17 ms. Keeping that timer open across the WebGPU submission raised its 1,080p mean to 16.33 ms. The output calls `stage.endGpu()` immediately before transfer to avoid including those waits. [WebGPU timestamps](https://developer.chrome.com/blog/new-in-webgpu-121) cover the decode pass only. The copy and the OS compositor are outside that measurement.

In 16 extra frames per resolution, the p95 delay from the start of the JavaScript draw to a WebGPU queue completion callback was 9.1 ms at 1,080p and 10.0 ms at 1,200p. That delay includes scheduling and synchronization. Frame spacing measures JavaScript callback arrivals. Neither metric certifies a display frame rate for a full scene.

Run `node tools/check-hdr.mjs --sdr` for a separate 1,080p comparison with 90 samples per block in alternating order. In `checks/hdr-sdr.json` each trace issued a single `drawElements` and `drawArrays` pair without a transfer. All four frames tested for parity matched across 8,294,400 bytes each. Median WebGL times were 1.19 to 1.21 ms. Both paths showed asynchronous timer spikes.

The standalone module measured 13,552 bytes as source, 9,675 bytes minified and 3,925 bytes gzipped. In `checks/hdr-module.json`, the bundler excluded it from a control importing just `Stage` and `LensPass`. Adding `HDROutput` to that bundle cost 9,674 minified bytes or 3,343 more bytes after gzip.

One test changed the display hint while a small offscreen target was active. Its fractional viewport, scissor box and scissor switch survived the change. The restored SDR image matched all 65,536 bytes of the reference. This fallback runs when presentation stops.

The browser check also exercised the code block above, source-only fullscreen, a deliberately destroyed WebGPU device, an injected failed transfer and real WebGL context loss through the test extension. It checked the combined packed lens with auto exposure, temporal history, bloom and a camera cut. In the static-stage check, the first extended frame was followed by zero further draws over five idle animation callbacks.
