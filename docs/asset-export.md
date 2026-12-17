# Export an authored object to GLB

Use `saltkit-webgl/asset-export` to turn a visible, static Three object tree into a self-contained glTF 2.0 binary. Call `await exportAsset(root, options?)` once after assembling geometry. It returns a `Uint8Array`. The module performs no file I/O and registers no global shims. Keep input resources alive and unchanged until the promise settles. The caller retains ownership.

## Generate, verify, then save in Node

```js
import {writeFile} from 'node:fs/promises'
import {Mesh, MeshStandardMaterial} from 'three'
import {makeGeometry} from 'saltkit-webgl/asset-geometry'
import {exportAsset} from 'saltkit-webgl/asset-export'
import {parseModel} from 'saltkit-webgl/models'

const block = new Mesh(
  makeGeometry({shape:'box', size:[0.18, 0.06, 0.12], bevel:0.005}),
  new MeshStandardMaterial({color:'#b76f39', metalness:0.8, roughness:0.27})
)
block.name = 'CopperBlock'
block.position.y = 0.03
const bytes = await exportAsset(block)
const asset = await parseModel(bytes)
const actor = asset.instantiate()
try {
  if (!actor.root.getObjectByName(block.name)) throw Error('Missing block')
  await writeFile('copper-block.glb', bytes, {flag:'wx'})
  console.log(JSON.stringify({bytes:bytes.length, memory:asset.memory}))
} finally {
  actor.dispose()
  asset.dispose()
  block.geometry.dispose()
  block.material.dispose()
}
```

Run in an empty output directory. `wx` refuses to overwrite an existing asset. The [geometry guide](asset-geometry.md) lists more shape recipes. [Model loading](models.md) covers placement and ownership of the exported object.

## Preserve original texture bytes

In Node provide `options.images` as a `Map<Texture, Uint8Array>` containing **every** mapped texture. Node Buffers work. The image bytes are supplied by the caller and copied verbatim. This path checks file signatures and does not decode or validate pixels. Use trusted PNG, JPEG or WebP files. A viewer needs `EXT_texture_webp` to decode embedded WebP images. In browsers either supply the same map or omit it to let Three encode already decoded, canvas-readable images.

```js
import {readFile} from 'node:fs/promises'
import {BoxGeometry, Mesh, MeshStandardMaterial, Texture, RepeatWrapping, SRGBColorSpace} from 'three'
import {exportAsset} from 'saltkit-webgl/asset-export'

const map = new Texture()
map.colorSpace = SRGBColorSpace
const normalMap = new Texture()
const arm = new Texture()
const images = new Map()
for (const [t, file] of [[map, 'color.jpg'], [normalMap, 'normal.jpg'], [arm, 'arm.png']]) {
  t.wrapS = t.wrapT = RepeatWrapping
  t.repeat.set(2, 1)
  images.set(t, await readFile(file))
}
const material = new MeshStandardMaterial({
  map, normalMap, aoMap:arm, roughnessMap:arm, metalnessMap:arm,
  roughness:1, metalness:1
})
const tile = new Mesh(new BoxGeometry(2, 0.08, 1), material)
const bytes = await exportAsset(tile, {images})
```

Keep the default `flipY=true` when passing original image files used on conventional Three geometry. Salt writes the flip as a required `KHR_texture_transform` and adjusts the derivative normal convention. For maps already using glTF UVs, use `flipY=false`. Without explicit tangents, that orientation expects a negative `normalScale.y` and a positive `normalScale.x` of equal magnitude. Supply the same packed texture object for metalness and roughness. Its channels are red occlusion, green roughness, blue metalness. Use sRGB only on base color and emissive maps. PNG/JPEG/WebP readback needs image decoding support in the loading environment. In Node the portable untextured example above works without a DOM.

## Input boundaries

- Preserve local transforms, including manual matrices and pivots. Parent transforms outside `root` are excluded. Use simple unique names for round trips. Three may sanitize names on import. Plain JSON `userData` becomes glTF extras. `options.copyright` is an optional attribution string.
- Use visible Mesh, InstancedMesh, Object3D, Group or Scene with full triangle draw ranges and finite, non-singular transforms. Use standard float position, normal, tangent and UV attributes. Vertex colors also accept normalized unsigned 8-bit or 16-bit components. Enable `vertexColors` for color attributes. Material arrays require valid geometry groups. The exporter handles standard PBR, common physical factors including clearcoat, and unlit basic materials. Texture transforms support offset and repeat.
- Reuse the same geometry and material objects. Three shares their accessors and mesh definitions. Use `InstancedMesh` for repeated details. The viewer needs `EXT_mesh_gpu_instancing`, and per-instance RGB uses Three's `_COLOR_0` convention. Active count is exported. Unused capacity is excluded. Salt omits exact identity transform channels while retaining at least one transform channel per batch.
- Export the asset subtree. Lights, cameras, animation, skinning, morphs, shader materials, shear, reflected instances and unsupported map slots are rejected with a path such as `root.children[2].material.displacementMap`. Bake custom surface effects into standard PBR channels first. Runtime settings such as shadows, scene lighting, visibility layers, callback logic and audio belong in the scene recipe.

## Upstream reuse and checks

[Three r187 GLTFExporter](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/exporters/GLTFExporter.js) writes the hierarchy, geometry, material factors, texture metadata, sampler state, extensions and instance accessors. Its default binary and data URI sinks need `FileReader`. This module registers a per-export plugin that collects the writer's padded chunks and frames a single GLB in memory. An optional image sink embeds encoded bytes directly. Neither path changes Three's global prototypes. The writer hooks depend on r187's internal buffer layout. Re-run the tests before upgrading the Three peer.

The instance optimization follows the [glTF-Transform instance pass](https://github.com/donmccurdy/glTF-Transform/blob/main/packages/functions/src/instance.ts). Salt reads the min/max values already generated by Three to detect exact identities. This retains tiny nonzero changes and avoids adding the offline toolkit to browser bundles. For 10,000 copies of a unit box differing only by translation, the test fixture uses one 12-byte translation vector per copy plus shared geometry and metadata. This is a file size optimization. A running Three instance can still use a full 4x4 matrix.

Run `node --test spec/asset-export.test.mjs` in the development project. The tests verify untextured readback through Salt, typed image byte ranges, deterministic concurrent export, failure paths and multibatch compaction. When the offline atlas tools are installed, an independent [glTF-Transform reader](https://github.com/donmccurdy/glTF-Transform/blob/main/packages/core/src/io/platform-io.ts) also checks the textured GLB.

