# Build one GLB from a group of shelf models

Use `tools/atlas/combine.mjs` at authoring time when several **static** pieces always appear together and reuse the same texture files. A café counter can share wood, hardware and normal maps while its hinged flap remains independently movable. Keep distant pieces or mutually exclusive LODs in separate loads. Packaging them together would pin them together.

## Fast path

Run from the development project with the offline atlas tools installed and the approved local library present. These tools stay outside browser bundles.

```sh
node tools/atlas/combine.mjs --coffee
node tools/atlas/combine.mjs --coffee --out=counter.glb
node tools/atlas/combine.mjs home/coffee-bar-counter home/pastry-display-case
node tools/atlas/combine.mjs --recipe=parts.json --library=dist/assets --out=shop.glb
```

The first command prints a JSON report. Only `--out=...glb` requests a file. Existing files are never overwritten. Bare keys all use their original origins. For useful placement provide an array in `parts.json`.

```json
[
  {"id":"counter","key":"home/coffee-bar-counter"},
  {"id":"corner","key":"home/coffee-bar-counter-corner","at":[0.95,0,0]},
  {"id":"flap","key":"home/coffee-bar-counter-flap","at":[-0.6,0.95,0]},
  {"id":"display","key":"home/pastry-display-case","at":[0,0.957,0]}
]
```

```js
import {combineModels, coffeeCounter} from './tools/atlas/combine.mjs'

const kit = await combineModels(coffeeCounter, {library:'dist/assets'})
console.log(JSON.stringify({sha256:kit.sha256, bounds:kit.bounds, ...kit.stats}))
if (kit.stats.memory > 80 * 1024**2) throw Error('Split the kit')
```

Use `kit.bytes` as the generated GLB. The result also includes `parts` with placement IDs and individual world bounds, `credits` with source digests and licenses, and `stats` with source and output costs. The source totals count each model key once. Repeating a key creates independent node trees sharing geometry and materials. `savedBytes` may be negative if the pieces share little and metadata outweighs the savings.

## Placement and runtime

Each item supports `key`, `id`, `at`, `rotate`, and `scale`. Coordinates use metres with Y up. Rotation is an XYZ Euler triple in degrees. Scale is one positive number. Missing transforms are identity. Use unique IDs with letters, digits, hyphens or underscores. Defaults are `part-1`, `part-2` and so on.

Each ID names a wrapper at the source origin. All original child names, local transforms and pivots remain below it. The coffee flap origin is its hinge. In a loaded [Salt actor](models.md) rotate `actor.root.getObjectByName('counter_flap').rotation.z = -Math.PI / 2` to swing it up. For repeated keys select the wrapper first and look up a descendant by `userData.name`. Three can suffix duplicate imported labels. Changing a shared material affects every part using it.

Copy the matching decoder resources when `stats.ktx` or `stats.meshopt` is true. Use the same Basis and Meshopt setup as the model catalog. Keep `credits` with the packed GLB. The GLB also contains source references in `extras.saltSources` and each wrapper has `extras.saltPart`. A viewer needs variant support to switch a preserved `KHR_materials_variants` set.

## Verification and limits

The offline tool reads a v1 `<pack>/pack.json` or the portable v1 `catalog.json`. It checks matching key, local filename, CC0 license, byte length and SHA-256. Use a trusted shelf. Inputs are embedded GLBs with one scene and static triangle geometry. Rejection cases include linked path escapes, unknown extension requirements, Draco, skinning, animation clips, morphs and pre-instanced geometry. Repeated static parts and static cameras are supported. Keep individual GLBs at most 64 MiB with at most 128 MiB of decoded geometry. A job accepts up to 256 parts and 100,000 placed nodes, with a combined input file and geometry limit of 192 MiB. Split larger kits by area.

The builder reopens the actual output, verifies texture digests, material bindings, world bounds, placement matrices, named parents, decoded vertex attributes and indexed triangle winding. Meshopt can cyclically rotate the corners of a triangle. Byte equality is enforced for image payloads. Geometry is checked after decoding. The builder parses KTX2 metadata offline. A separate fixture test also runs the shipped Basis transcoder on the CPU. Browser upload, driver allocation and visual fidelity remain runtime concerns.

## Coffee fixture measurement

On the Ryzen 5 PRO 7540U laptop with Node 24.19.0, `node tools/atlas/combine.mjs --coffee --repeat=11` produced the same SHA-256 on all 11 passes. The command includes disk-reserve checks, local reads, assembly, encoding and output verification. In one run under concurrent work the median elapsed time was 222.38 ms. Node consumed 1,344 ms of user CPU time and 360 ms of system CPU time across the batch, averaging 154.91 ms per call. CPU totals exclude the separate Python disk check. Timing depends on load and warm caches.

| Metric | Four distinct source files | Combined GLB |
|---|---:|---:|
| File bytes | 6,932,124 | 1,883,304 |
| Embedded KTX2 images | 12 | 3 |
| Encoded image bytes | 6,727,036 | 1,681,759 |
| Decoded geometry bytes | 425,372 | 425,372 |
| Conservative texture budget in bytes | 268,435,464 | 67,108,866 |
| Total catalog budget in bytes | 268,860,836 | 67,534,238 |
| Materials | 5 | 2 |
| Triangles | 13,956 | 13,956 |
| Primitive draws | 5 | 5 |

This saves 72.83% of file bytes and 74.88% of the catalog reservation. The shelf charges each image `ceil(width * height * 16 / 3)` bytes to budget for RGBA8 and mipmaps. Actual CPU and GPU allocations depend on the transcode format, driver and sharing. No frame-rate change was measured by this test.

The fixture test also transcoded every one of the three 2048 × 2048 images and all 12 mip levels per image with the same Basis JS and WASM implementation used by [Three KTX2Loader](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/KTX2Loader.js). The total output payloads were 8,388,648 bytes in BC1, 16,777,296 bytes in BC7 and 67,108,860 bytes in RGBA8. These are three alternative targets for the same images. The loader selects a supported target at runtime. The six-byte difference between the RGBA8 payload and the catalog estimate comes from rounding the mip-chain allowance per texture.

## Reused components

The tool uses [glTF-Transform mergeDocuments](https://github.com/donmccurdy/glTF-Transform/blob/main/packages/functions/src/document-utils.ts), [unpartition](https://github.com/donmccurdy/glTF-Transform/blob/main/packages/functions/src/unpartition.ts) and [dedup](https://github.com/donmccurdy/glTF-Transform/blob/main/packages/functions/src/dedup.ts) for the graph, single binary buffer and exact resource reuse. Image comparison uses matching MIME, dimensions and bytes. Material and mesh labels are protected during deduplication. Mesh deduplication is skipped when variants could differ. [Meshoptimizer](https://github.com/zeux/meshoptimizer/tree/master/gltf) handles compressed geometry. The tool preserves cooked precision and skips another geometry quantization, filtering or hierarchy-flattening pass. Salt supplies the placement contract, integrity checks, budget accounting and readback verification.

Run `node --test spec/asset-combine.test.mjs` for independent Salt and Three checks. The optional coffee cases require the home pack.

