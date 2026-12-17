# Selective material loading

loadMaterialSet reserves only the requested image channels, shares matching views and releases the whole set on failure.

## A glazed ceramic display

The display needs one colour view and a smaller normal view. Supply your own catalog and material ID. A bank can serve several displays.

```js
import { ImageBank } from 'saltkit-webgl/image-bank'
import { MaterialLibrary } from 'saltkit-webgl/material-library'
import { loadMaterialSet, materialChannel } from 'saltkit-webgl/material-set'

export const bank = new ImageBank({ bytes: 16 * 1024 * 1024 })
export async function glaze(catalog, id, signal) {
  const lib = await MaterialLibrary.open(catalog)
  try {
    return await loadMaterialSet(bank, [
      materialChannel(lib, id, 'color', 768, 'surface'),
      materialChannel(lib, id, 'normal', 384, 'detail')
    ], { parallel: 2, signal })
  } finally { lib.dispose() }
}
```

Bind `set.maps.surface` to the colour sampler and `set.maps.detail` to normal mapping. Stop using both before `set.dispose()`. Release `bank` with `bank.dispose()` after the final set. The example uses the library only to resolve file URLs and sizes. An already open library works across many calls.

## Select and budget

- `materialChannel(library, id, channel, limit, key)` uses the source aspect ratio, caps the longest side and never enlarges a channel. It accepts a bare ID or the `material/` prefix. Colour defaults to sRGB. Normal and ARM data stay linear. Each helper request repeats on both axes with anisotropy 4. Set a distinct role key for each channel from the same material.
- Direct requests need `key`, `file` and `width`. Defaults are square images, sRGB, no repeat and anisotropy 1. Duplicate roles for the same file and colour and repeat settings use the largest compatible dimensions. Conflicting roles fail before loading starts. Different keys with identical views can share one bank texture. The largest requested anisotropy applies to all of its users.
- The optional `parallel` limit ranges from 1 to 16 and defaults to 3. Smaller values can ease decoder peaks. An `ImageBank` worker queue can impose a tighter limit. An abort signal affects in-flight work. After success, release explicitly. The standard [createImageBitmap options](https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap) describe decoder resizing.
- `set.bytes` estimates unique RGBA8-equivalent mip chains in that set. Shared textures can appear in more than one set's estimate. Inspect `bank.report()` for pooled reservations. Browser decoding and driver allocations can add overhead.

Run `node --test spec/material-set.test.mjs` to check view identity, source resolution, cancellation, failure during acquisition and reservation release.
