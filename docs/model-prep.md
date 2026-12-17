# Model preparation

Resize exclusively owned embedded bitmaps once before a model's first upload and place actors by their catalog bounds.

## Prepare a museum exhibit

Use a fresh private ModelAsset from an acquired catalog lease. Hold the lease throughout preparation and actor use. Choose a cap from the nearest intended camera view. Keep the original resolution for close inspection.

```js
import {reduceModelImages, groundModel} from 'saltkit-webgl/model-prep'

const lease = catalog.acquire(key)
const asset = await lease.ready
const report = await reduceModelImages(asset, 768, {signal})
signal.throwIfAborted()
const actor = asset.instantiate()
const entry = catalog.get(key)
if (entry.bounds) groundModel(actor.root, entry.bounds, [2, 0.6, -3], 1.2, 0.3)
scene.add(actor.root)
console.log(report.resized, report.savedImageBytes)
```

`groundModel(root,bounds,at,height,yaw)` sets a uniform scale, XYZ placement and Y rotation in radians. The catalog's local minimum Y lands at `at[1]`. It leaves the original horizontal pivot in place. Supply upright unscaled bounds with positive height. No geometry scan is required. Dispose the actor and release the lease on teardown or failure.

## Ownership and cost

`reduceModelImages(asset,maxEdge,{signal})` is an explicit, destructive quality choice for private assets. Use before any rendering and only when this model owns the source bitmaps. Keep externally shared images, cached assets and assets loaded with `closeImages: false` out of this operation. Existing live actors, the Three.js global cache and unavailable bitmap APIs cause a no-op. A previously uploaded texture cannot be identified reliably. Never resize after upload.

The helper visits every scene, including material arrays. It processes one bitmap at a time with [createImageBitmap](https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap), keeps aspect ratio to the nearest pixel and skips compressed, data and manual-mip images. Replacements update all aliases found in this model and close the old bitmap once. If a browser rejects resampling or returns a different size, the original stays. Abort retains finished changes and releases a late result. A new copy can coexist briefly with the old one.

`resized` counts bitmaps. `savedImageBytes` estimates texture storage across unique Sources, including generated mips. The catalog's load-time reservation remains conservative. This does not measure driver allocations or reduce download bytes. Compare the nearest view and a context restore with uncapped images. Run `node --test spec/model-prep.test.mjs spec/portal-scenery.test.mjs`.
