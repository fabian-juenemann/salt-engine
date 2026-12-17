# Model catalog

ModelCatalog leases shared glTF assets from a versioned catalog with explicit memory budgets, decoder policy and lifetime management.

For a parts configurator, search the catalog for a handle and attach an instance only after its lease is ready. Different actors share immutable render buffers.

```js
import {ModelCatalog} from 'saltkit-webgl/model-catalog'

const library = await ModelCatalog.open(catalogURL, {
  renderer, bytes: 72 * 2 ** 20, idleBytes: 0, workers: 1
})
const lease = library.acquire(selectedKey)
try {
  const part = (await lease.ready).instantiate()
  scene.add(part.root)
  try { renderer.render(scene, camera) }
  finally { part.dispose() }
} finally {
  lease.release()
  library.dispose()
}
```

## Decoder policies

- `ktx2:'gpu'` is the default. Provide a WebGL renderer when using KTX2 textures. The catalog loads its Basis transcoder from `basis/` relative to the catalog, unless `decoderURL` overrides it. One to four workers are allowed.
- `ktx2:'rgba'` selects uncompressed output for CPU samplers. The first RGBA8 colour mip is exposed as `map.image.data` without another copy. This still needs the transcoder and can use substantially more memory than GPU compression. Budget for decoded pixels and check `report()`.
- `ktx2:'geometry'` skips Basis decoding for locked-down previews. It removes texture bindings that have no ordinary source and retains material factors and available image fallbacks. Inspect `library.get(key).ktx` and disclose potential omissions in preview reports. Meshopt geometry decoding remains independent.

## Cost and checks

Use `new ModelCatalog(data, absoluteURL, options)` for prefetched metadata. Entries use lowercase `pack/id` keys. A lease holds its asset until `release()`. Dispose actor instances first. `trim()` evicts idle assets. Defaults are 160 MiB total and 8 MiB idle. Estimates cover asset buffers. Browser allocations can exceed those estimates. Budget exhaustion can reject requests.

Run `node --test spec/model-catalog.test.mjs`. Check that concurrent leases use one request, a geometry-only preview retains material factors, and the software colour map shares the original mip bytes.
