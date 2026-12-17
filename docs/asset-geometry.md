# Asset geometry

Import `makeGeometry` from `saltkit-webgl/asset-geometry`. Give it one JSON part and an optional `{detail: 1}`. It returns a fresh indexed Three.js `BufferGeometry` with `position`, `normal`, `uv`, a bounding box and a bounding sphere. TypeScript exports `GeometryPart` and `GeometryOptions`.

Use metres, XYZ order and Y up. Primitive dimensions are full extents, radii are half diameters. Primitives are centred at the local origin. Paths, endpoints, profiles and outlines retain their own coordinates. Extra fields such as `name`, `position` and `material` stay on the input object. Apply them at the mesh level. Dispose of the geometry after its last use.

```js
import { makeGeometry } from 'saltkit-webgl/asset-geometry'

const plank = makeGeometry({
  shape: 'box', size: [1.8, 0.06, 0.32], bevel: 0.008, segments: 3
})
const brace = makeGeometry({
  shape: 'beam', a: [-0.6, 0, 0], b: [0, 0.7, 0], radius: 0.025
})
const vase = makeGeometry({
  shape: 'lathe',
  profile: [[0, 0], [0.09, 0], [0.12, 0.06], [0.06, 0.2], [0.07, 0.22]]
}, { detail: 0.75 })
```

## Shape fields

Use exactly one `shape` per part. Values after `=` are defaults. All dimensions must be finite JSON numbers. Use decimal points and include the leading zero in JSON.

| shape | Fields | Local construction |
| --- | --- | --- |
| `box` | `size=[1,1,1]`, `bevel=0` | Width, height, depth. Rounded edges stay inside the box. Bevel must be less than half the smallest side. |
| `wedge` | `size=[1,1,1]`, `bevel=0` | Triangular ramp rising toward +X. Bevel rounds the front and back rims as for extrude. |
| `sphere` | `radius=0.5` | Poles at ±Y. |
| `cylinder` | `radius=0.5`, `height=1`, `top=radius`, `bottom=radius` | End radii at +Y and -Y. One may be zero. Both nonzero ends are capped. |
| `cone` | `radius=0.5`, `bottom=radius`, `height=1` | Closed base, apex at +Y. |
| `capsule` | `radius=0.25`, `height=4*radius` or `length` | Height includes both hemispheres and must be at least twice the radius. Alternatively set the straight section length, zero or greater. |
| `torus` | `radius=0.5`, `tube=radius/4` | Major radius to the tube centre, smaller tube radius. Axis +Z. |
| `plane` | `size=[1,1]` | Width and height in XY, front +Z. |
| `disc` | `radius=0.5` | Filled XY circle, front +Z. |
| `ring` | `radius=0.5`, `inner=radius*0.65` | Flat XY ring, front +Z. Inner radius strictly between zero and outer radius. |
| `beam` | `a`, `b`, `radius=0.05` | Capped rod between two distinct XYZ endpoints. |
| `tube` | `path`, `radius=0.05`, `closed=false` | Smooth centripetal Catmull-Rom path through at least two XYZ points. Ends are open. A closed loop needs at least three points. |
| `lathe` | `profile` | Two or more `[radius,y]` points revolved around Y. Trace the outside from bottom to top. Zero radius is allowed only at the ends. |
| `extrude` | `outline`, `depth=0.1`, `bevel=0` | Simple XY polygon, at least three corners, either winding, no holes. Front and back lie at ±depth/2. Bevel must fit the polygon and stay below depth/2. |

These JSON parts make an arched handle, a hanging tag and a tapered pot body. Supply one array entry per call.

```json
[
  {"shape":"tube","path":[[-0.2,0,0],[-0.16,0.2,0],[0,0.28,0],[0.16,0.2,0],[0.2,0,0]],"radius":0.012},
  {"shape":"extrude","outline":[[-0.05,0],[0.05,0],[0.05,0.1],[0,0.14],[-0.05,0.1]],"depth":0.012,"bevel":0.002},
  {"shape":"cylinder","top":0.14,"bottom":0.1,"height":0.22}
]
```

## Textures and path rules

UVs lie in [0, 1]. A rounded box has six charts with arc-length compensation. Extruded caps use planar coordinates and the sides share a perimeter chart. On a lathe, U wraps around Y and V follows profile distance. A profile turn greater than 60 degrees splits the normals for a crisp rim. Use an endpoint on the axis to close a lathe end. On a tube, U follows sampled path length and V wraps around the cross-section.

Avoid coincident neighbours, immediate reversals and collinear outline corners. A repeated closing point is optional on outlines and closed tubes. Repeat the first lathe point to close a hollow profile. Profiles and outlines cannot cross themselves. Use a smaller tube radius on tight bends. Keep non-adjacent tube runs apart. The generator checks local face orientation but does not detect every possible 3D self-intersection.

## Resolution and bounds

`detail` ranges from 0.125 to 4. It multiplies segment counts and rounds to the nearest integer, subject to the minimum. The following limits apply to input counts before scaling.

| Shape | `segments` | Other controls |
| --- | --- | --- |
| Curved solids, lathe, disc, ring | 3 to 256 around the axis, default 32 | Beam defaults to 16. Sphere and capsule use about one quarter of this count per hemisphere, minimum two. |
| Torus | 3 to 256, default 40 | `radialSegments` from 3 to 128, default 12 |
| Tube | One per path span to 1024, default eight per span capped at 1024 | Same `radialSegments` as torus. Bends may add steps up to a total of 4096. |
| Rounded box, wedge, extrude | 1 to 32, default 2 | Controls bevel sampling. Wedge and extrude with zero bevel keep flat sides. |
| Plain box, plane | 1 to 64 per face axis | Undivided by default at every detail level. |

Each input path, profile or outline has at most 256 points, counting any closing copy. Coordinates lie between -100000 and 100000. Positive input dimensions range from 0.00001 to 100000. Zero bevel disables rounding. Keep small parts near their local origin for Float32 precision.

The generator rejects requests above 65,535 vertex entries or 100,000 triangles per part before allocating mesh buffers. Limit the total number of parts separately when importing untrusted documents. Errors identify the invalid field or shape. Reduce detail or split a complex model into reusable parts if a request exceeds the budget.

## What this reuses from Three.js

The implementation uses the existing Three.js dependency. `BoxGeometry` supplies indexed face grids, including the grid reshaped for a bevel. `CylinderGeometry` builds cylinders, cones and beams. `PlaneGeometry`, `CircleGeometry`, `RingGeometry` and `TorusGeometry` supply their respective primitives. `TubeGeometry` transports frames along a `CatmullRomCurve3` with extra samples near tight bends. `ShapeUtils` handles polygon winding and cap triangulation for extrusions and wedges.

Spheres, capsules and lathes share a custom surface of revolution to keep pole triangles, profile creases and UV seams consistent. A plain Three.js `BufferGeometry` holds the final attributes and indices, so serialisation retains the actual bevels and beam endpoints.
