# StripMask

StripMask paints shadows, narrow trails and other scalar fields in a local chart and can upload changed rectangles once per frame.

## A damp band around a ceramic pot

The horizontal chart coordinate runs up the pot, and the vertical coordinate follows its circumference. Match the mesh UVs to those axes. The mark crosses the UV seam.

```js
import {StripMask} from 'saltkit-webgl/strip-mask'

const glaze = new StripMask({
  width: 192, height: 4096,
  maxTexture: renderer.capabilities.maxTextureSize,
  spanX: 30, spanY: 72, wrapY: true, mipmaps: true
})
glaze.capsule(12, 69, 3, 6, 1.8, 0.75)
glaze.ellipse(16, 3, 2, 4, a => 220 * a * a)
const uniforms = { damp: { value: glaze.texture } }
```

Read `texture2D(damp, uv).r` in a fragment shader. Call `glaze.dispose()` when its last material stops using it.

## API and ownership

- `new StripMask({width,height,maxTexture,channels,spanX,spanY,wrapY,mipmaps,partial,name})` creates a linear-filtered unsigned-byte DataTexture. Dimensions clamp independently to `maxTexture`, default 2048. Read `width` and `height` for the allocated size. Spans default to these values. The first sample center is half a texel from the origin. Both axes clamp by default. Optional `wrapY` repeats the second axis at any height.
- `ellipse(x,y,rx,ry,ink)` and `capsule(x,y,dx,dy,radius,ink,minLengthSquared)` paint a maximum into red. The segment ends at `(x+dx,y+dy)`. Use a signed displacement across the seam. Wrapped radii and longitudinal displacement may cover at most one period each. The projection denominator has a floor of 0.0001 chart units squared by default.
- `ink` is a strength from 0 to 1, default 1, or a function of `(coverage,along)` returning a byte from 0 to 255. Coverage falls quadratically with distance from the center. Along runs from 0 to 1 on a segment and is zero for an ellipse. `dab(x,y,strength)` paints a small impression over at most nine texels.
- `channels` accepts 1, 2 or 4. Extra channels share the upload and retain their previous values during stamps. Write them through `data`, then call `invalidate()` to request a full upload. `clear()` zeros all channels. Use `clear(0)` to erase red alone. The mask owns `texture` and its upload callback.

## Dynamic uploads and cost

Only `partial:true` creates a CPU source view and four rectangles. The source and destination reference the same byte array. After the first full upload, call `mask.flush(renderer)` just before the first draw that reads it each frame, including a mirror pass. One renderer owns the dynamic texture. On context restoration call `mask.invalidate()`. Clearing and manual invalidation take the full-upload path on the next draw.

```js
const marks = new StripMask({
  width: 128, height: 4096, partial: true,
  maxTexture: renderer.capabilities.maxTextureSize
})
function onContact(u, v, strength) {
  marks.dab(u * marks.width, v * marks.height, strength)
}
function beforeDraw() {
  return marks.flush(renderer)
}
```

`flush` returns the bytes submitted in partial copies. It returns zero during idle frames and when a full upload is pending. Adjacent rows share a rectangle. More than four separate marks can include unchanged pixels. Each [Three.js region copy](https://threejs.org/docs/pages/WebGLRenderer.html#copyTextureToTexture) uses the CPU view, which also works for R8 and RG8. [Three.js r187 component ranges](https://raw.githubusercontent.com/mrdoob/three.js/r187/src/renderers/webgl/WebGLTextures.js) assume four channels.

The base image costs `width * height * channels` bytes on the CPU and the same nominal texture payload on the GPU. A 128 by 4096 single-channel image uses 512 KiB per copy. GPU padding varies. Mipmaps add storage and regenerate on the final copy of each flush. Prefer them for static fields. Without `partial`, a changed field uploads in full. Without a mask instance there is no allocation or render hook.

## Checks

Run `node --test spec/strip-mask.test.mjs spec/strip-geometry.test.mjs`. Compare the first and last rows of a wrapped field, check the unchanged packed channel and verify that repeated idle flushes submit zero bytes. For device testing, compare the same mark before and after context restoration.
