# Terrain grids

Build dense paths and coarse outskirts in one indexed mesh, then place objects on the rendered triangles.

## Usage

Use terrainAxis(edges, steps, density = 1) to split strictly increasing coordinates. Each interval gets its rounded segment count times density with a minimum of one segment. terrainIndex(axis, x) maps a world coordinate to a clamped fractional sample index via binary search. gridBilerp(data, x, y, width) interpolates row-major scalar data at fractional indices, including the last row and column. It returns NaN outside. Both hot queries assume valid arrays.

terrainGrid(xs, zs, height, options) creates owned geometry from a function or row-major elevations. X runs fastest. UVs are world XZ before model transforms. Set uv or normals to false to skip either attribute. terrainSample(xs, zs, geometry, options) returns a local XZ height query using the mesh diagonal. Its outside value defaults to negative infinity. Keep positions and axes aligned. A changed height is immediately readable, while normals and cached bounds need rebuilding.

An optional shade attribute name adds one normalized byte per vertex. Call the resulting sampler's shade(x, y, z, radius, power = .82) while placing static roots. The vertical distance weight defaults to .57 and the byte floor to 58. Multiply the vertex tint by the attribute in a material. Repeated imprints accumulate.

```js
import {PerspectiveCamera} from 'three'
import {terrainAxis,terrainGrid,terrainSample,terrainSpan,trimSubmerged} from 'saltkit-webgl/terrain-grid'
const xs = terrainAxis([-30,-2,2,30],[8,32,8])
const zs = terrainAxis([-18,12],[48])
const bed = terrainGrid(xs,zs,(x,z) => .04*x + .01*z)
const top = terrainSample(xs,zs,bed,{shade:'rootLight'})
top.shade(1,top(1,2),2,1.3)
trimSubmerged(bed,-.2,[-25,-15,-3,10])
const fit = terrainSpan(bed,xs.length,{up:.04,down:.12})
const camera = new PerspectiveCamera(50,1,.1,80)
camera.position.set(0,2,5)
camera.updateMatrixWorld()
fit(camera,{x:720,y:720})
bed.dispose()
```

## Costs and checks

trimSubmerged(geometry, level, [minX,minZ,maxX,maxZ]) removes only faces strictly inside an opaque rectangle and below its level, before upload and grouping. Leave safety room for deformation. Positions remain available even under the water. Transparent surfaces require the underlying geometry.

terrainSpan(geometry, width, options) precomputes [frustum boxes](https://threejs.org/docs/pages/Frustum.html) per band. The returned function takes an updated camera, drawing-buffer size and optional model matrix. It controls one [draw range](https://threejs.org/docs/pages/BufferGeometry.html) and retains holes inside the visible interval. Defaults are 10 rows, 8 columns, 2 pixels of padding, and zero up and down deformation. Include all shader motion in those bounds. Rebuild after vertex edits or retriangulation. Run separately before each distinct view and reserve the range for this helper. The caller disposes the geometry.

Run `node --test spec/terrain-grid.test.mjs` for the CPU checks.
