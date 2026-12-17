# Scan geometry

Decode a bounded SSB1 scan with smooth lighting across UV charts and optional point-cloud reveals from the original welded positions.

Use `saltkit-webgl/scan-geometry` for this compact projection-atlas format. For ordinary glTF or GLB files use the model loader. Importing the module performs no fetch, decode or draw.

## Reveal an archaeological fragment

```js
import { Mesh, MeshStandardMaterial } from 'three'
import { decodeScanGzip, scanPoints } from 'saltkit-webgl/scan-geometry'

const response = await fetch('./fragment.ssb.gz', { signal })
if (!response.ok || !response.body) throw Error('Missing fragment')
const { geometry, positions } = await decodeScanGzip(response.body)
const stone = new MeshStandardMaterial({ color: 0xb4977a, roughness: 0.81 })
const shard = new Mesh(geometry, stone)
const plane = { value: 0.04 }
const power = { value: 0.6 }
const dots = scanPoints(positions, { plane, power, axis: [1, 0, 0] })
shard.add(dots)
scene.add(shard)

function close() {
  dots.dispose()
  shard.removeFromParent()
  stone.dispose()
  geometry.dispose()
}
```

Move `plane.value` through local X and request a frame on each change. Set `dots.visible=false` when done. `power` controls additive brightness. `scale` is an optional point-size uniform. The sweep borrows the welded Float32Array and the uniform objects. The mesh remains intact. A custom surface shader can compare the same plane with the local position for a coordinated reveal.

## Decoder and layout

- `decodeScan(buffer,options)` consumes an ArrayBuffer or view, including a slice. `decodeScanGzip(stream,options)` expects gzip bytes and a browser with [DecompressionStream](https://developer.mozilla.org/en-US/docs/Web/API/DecompressionStream). For an HTTP body already decoded by the browser use `decodeScan(await response.arrayBuffer())`. Handle cancellation on the fetch.
- SSB1 is little-endian. The 24-byte header stores the four ASCII magic bytes, square atlas side, coordinate divisor, vertex count, face count and chart count as six 32-bit words. Store coordinates as successive signed 16-bit XYZ deltas with wraparound per component. Divide the accumulated signed values by the divisor.
- Every chart begins with four unsigned 16-bit values for U axis, V axis, resolution and triangle count, followed by two Float32 atlas offsets. U and V are distinct coordinate indices in 0 through 2. Multiply the chosen coordinates by the resolution, add the offsets and divide by the atlas side. Face corners are unsigned 16-bit index deltas accumulated modulo 65536 across charts.
- The decoder computes normals and optional packed relief on the welded topology before duplicating render vertices for UV seams. UVs use two normalized Uint16 values, following [Three BufferAttribute semantics](https://threejs.org/docs/pages/BufferAttribute.html). Final indices use 16 bits for up to 65535 render vertices and 32 bits above that.
- `mask(x,y,z,index)` enables local smoothing with a weight from zero to one. The defaults are six passes, strength 0.355 and maximum displacement 0.0008 per coordinate per pass. UVs preserve the original projection. Keep the step small in the source units. Without a mask the original positions are retained.
- `relief:false` skips the four-byte `saltRelief` attribute. The default uses `surfaceRelief` with four passes and gain 2.9. Advanced material patches may insert `scanGradientGLSL` once in a fragment shader and call `uneven(position,normal,height)` with a shared coordinate frame and height units.

## Cost and checks

The stream validates the 24-byte header before allocating the declared payload. Limits are 65535 input vertices, 200000 faces and at most one chart per face. The largest inflated payload is 4,793,234 bytes. The decoder also needs temporary index, smoothing and relief arrays. The point sweep is optional and costs one additional draw while visible. Release the geometry separately.

Run `node --test spec/scan-geometry.test.mjs spec/relief.test.mjs`. Check that shared edges retain identical normals across a UV seam. Test a truncated stream and a bad chart index. Verify that point count equals the input vertex count even where triangles use different texture charts.
