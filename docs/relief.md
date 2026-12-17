# Compact relief for scanned surfaces

Use `saltkit-webgl/relief` to separate a form's broad shading direction from small concave and convex details. This optional CPU step runs while loading a static indexed mesh. It leaves source positions, normals, triangles and materials untouched. A finished field costs four bytes per rendered vertex. The scan example uses 369,200 bytes for 92,300 texture chart vertices.

## Recipe

```js
import { surfaceRelief } from 'saltkit-webgl/relief'

const g = sculpture.geometry
if (!g.attributes.normal) g.computeVertexNormals()
const field = surfaceRelief(g, { passes: 3, blend: .62, gain: 4 })
g.setAttribute('surfaceField', field)
```

Read the normalized attribute in a vertex shader. These lines assume ordinary static transforms and a view-space lighting model.

```glsl
attribute vec4 surfaceField;
varying vec3 vBroad;
varying float vBend;

// In main()
vBroad = normalMatrix * (surfaceField.rgb * 2.0 - 1.0);
vBend = (surfaceField.a * 255.0 - 128.0) / 127.0;
```

Use `normalize(vBroad)` in the fragment shader. For instance, blend 35 percent of this direction into the original normal for soft diffuse lighting. Keep more of the original direction for grazing highlights. `max(-vBend, 0.0)` locates grooves. `max(vBend, 0.0)` locates ridges. A planar neighbourhood encodes 128 in the alpha byte. Keep groove attenuation modest if the source photo already contains dark occlusion.

## Options and bounds

| Option | Default | Effect |
| --- | --- | --- |
| `passes` | `3` | Integer from 0 to 8. Each pass diffuses normals by one ring of adjacent triangles. Zero preserves the incoming directions before packing. |
| `blend` | `.62` | Neighbour weight per pass, from 0 to 1. |
| `gain` | `4` | Signed bend contrast from 0 to 32. Zero disables the bend signal. |
| `remap` | absent | A nonempty `Uint16Array` or `Uint32Array`. Each entry points from a final vertex to the corresponding source vertex. |

Use an indexed triangular `BufferGeometry` with unsigned indices and finite position and normal triples. If a texture atlas duplicates vertices along seams, compute on the connected geometry before splitting. Supply `remap` in the final chart order. Attach the returned attribute to the split geometry. Repeated indices in the mapping receive identical packed values. Disconnected layers remain independent even if they overlap in space. Preserve intended hard edges by keeping their topology separate.

The signed one-ring displacement is projected onto the input normal and divided by total adjacent edge length. Uniform unit changes preserve this ratio. Tessellation density, boundaries, winding and author-supplied normals affect it. A zero-length normal falls back to local positive Y. This estimate carries no physical thickness or light transport information. Recompute after changing shape or topology. Posed meshes require matching deformation of the broad normal.

Cost grows linearly with triangle count times passes. Temporary typed arrays use about 45 bytes per source vertex. Dispose the geometry with its other GPU attributes. See `examples/scan.js` and `examples/scan-light.js` for an integration with texture charts and moving studio light.

Run `node --test spec/relief.test.mjs` for topology, packing, seam and validation checks.
