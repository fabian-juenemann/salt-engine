# Persistent terrain edits

`TerrainScars` adds shallow depressions, raised rims, soil stains and continuous wheel grooves to a road sampler. The original ground stays editable. The same height function feeds vehicle contacts, optional vertex updates and any other world-space query. The module has no runtime imports, timers, GPU allocations or worker requirements.

Use metres, world XZ coordinates and +Y up. Use [TrailField](./nature.md) for temporary prints that erode with weather. Choose `TerrainScars` for persistent changes at selected locations. Use [RunoffField](./runoff.md) if water must move between cells. A terrain edit leaves water, grip and surface type under the control of the underlying road.

## Set up a drivable patch

Use TerrainScars to share persistent wheel grooves, raised rims and soil stains between road contacts and partial terrain mesh updates. The following ES module expects a running [Stage](./runtime.md) called `stage` and a [Lighting](./lighting.md) called `light`. It adds one terrain mesh, a contact simulation and a draw-time sync hook. The caller supplies the visible car, camera and driver input. Call `car.advance(dt, controls)` in the simulation step. Use `car.sample(pose)` for the visual pose. If the scene draws on demand, request a frame after each edit.

```js
import {DynamicDrawUsage, Mesh, PlaneGeometry, Uint8BufferAttribute} from 'three'
import {RoadSurface} from 'saltkit-webgl/road-surface'
import {TerrainScars, updateScarGrid} from 'saltkit-webgl/terrain-scars'
import {Vehicle} from 'saltkit-webgl/vehicle'

export function yard(stage, light) {
  const base = new RoadSurface({material: 'dirt'})
  const land = new TerrainScars(base, {cellSize: 1, maxScars: 4096, maxLinks: 32768})
  const grid = {columns: 161, rows: 161, x: -4, z: -4, stepX: .05, stepZ: .05}
  const geometry = stage.own(new PlaneGeometry(8, 8, 160, 160))
  geometry.rotateX(-Math.PI / 2)
  const count = geometry.getAttribute('position').count
  geometry.setAttribute('scar', new Uint8BufferAttribute(new Uint8Array(count), 1, true))
  const material = light.surface({
    color: 0x997e5e, roughness: .88, wet: true,
    vertexHeader: 'attribute float scar; varying float vScar;',
    world: 'vScar = scar;',
    fragmentHeader: 'varying float vScar;',
    paint: 'base *= mix(vec3(1.), vec3(.54,.42,.33), vScar); rough *= 1. - .18*vScar;'
  })
  const mesh = new Mesh(geometry, material)
  stage.scene.add(mesh)
  land.stamp({x: .78, z: 1.3, radius: .72, depth: .075, rim: .016, edge: .64, seed: 53})
  updateScarGrid(geometry, land, grid, 'all')
  for (const name of ['position', 'normal', 'scar']) {
    const attribute = geometry.getAttribute(name)
    if ('setUsage' in attribute) {
      attribute.setUsage(DynamicDrawUsage)
      attribute.clearUpdateRanges() // New geometry only. Its first upload sends everything.
    }
  }
  land.consumeDirty()
  const car = new Vehicle({ground: land})
  stage.use(() => {
    if (land.dirty) {
      updateScarGrid(geometry, land, grid)
      land.consumeDirty()
    }
  })
  return {base, land, mesh, car}
}
```

The exposed-soil attribute costs one byte per vertex in this example. The caller owns `light` and disposes its materials through `light.dispose()` at shutdown. The extra shading reuses the ground draw. Raising terrain also changes silhouettes and shadows. Invalidate application-owned caches that include this patch. Keep the vehicle inside the visible patch or refresh nearby chunks. The analytic contact field extends outside the mesh.

## Place a mark

`stamp({x,z,radius,depth,rim,edge,seed,strength})` places a depression. `track({x,z,toX,toZ,radius,depth,rim,strength,lane})` draws a continuous segment with rounded ends. A valid insertion returns `true`. Values outside the supported ranges throw. All numeric controls must be finite.

| Field | Meaning |
| --- | --- |
| `x,z` and `toX,toZ` | World centre or segment endpoints within ±10,000,000 m. |
| `radius` | Outer radius including the lip, from .0001 to 100,000 m. A groove's full footprint spans twice this radius. |
| `depth` | Centre depth in metres, from zero to `maxDepth`. Choose zero together with zero rim to paint only. |
| `rim` | Maximum height of the raised lip in metres, from zero to `maxRim`. Defaults to zero. |
| `strength` | Exposed soil mask from zero to one. Defaults to one. It leaves geometry unchanged. |
| `edge` | Irregularity from zero for a circle to one for pronounced distortion. Defaults to .5 for stamps. |
| `seed` | Unsigned 32-bit pattern key for stamps. Zero, the default, derives an angle from the centre. |
| `lane` | Optional slot 0 to 15 for joining straight tracks. Omit for independent segments. |

Depth and lip heights are relative to the sampled road. A circular stamp's bowl reaches the base height at .7 radii. Its lip peaks at approximately .863 radii. Two seeded angular harmonics draw parts of the edge inward and keep the whole mark inside its radius. Centre and outer edge have zero added slope. Adjacent depressions take the deepest cut and overlapping lips take the highest lip. A smooth gate suppresses lips inside a channel. This keeps repeated passes from accumulating depth. At a tie between intersecting surfaces the height stays continuous and the selected gradient can change abruptly.

## Feed the wheels

Use `land` as `Vehicle` ground from the start. Read `land.sample(x,z,out)` with a reusable object. It returns height, `dx` and `dz` slopes, the full road contact, the exposed-soil value `scar` and the signed height change `offset`. Existing scratch fields are retained except those owned by the sampler. Set `base.wetness` for rain. The vehicle's idle check sees both this signal and the edit revision on the next fixed step.

The following hook assumes the `car` and `land` returned by `yard`. After reset, assign `car.afterStep = recordWheels(car, land)` or call the returned function from your existing `afterStep` hook. A moving wheel leaves a mark every 20 cm of travel on soft ground. The mark appears in contacts on subsequent steps. Start a new hook after a teleport. The example uses a fixed brush width so that adjoining straight grooves can merge.

```js
export function recordWheels(car, land) {
  const previous = car.state.wheels.map(w => ({x: w.x, z: w.z, soft: w.grounded && w.softness >= .25}))
  let full = false
  return function record() {
    if (full) return
    for (let lane = 0; lane < 4; lane++) {
      const w = car.state.wheels[lane], p = previous[lane]
      const soft = w.grounded && w.softness >= .25
      if (soft && p.soft) {
        const dx = w.x - p.x, dz = w.z - p.z
        if (dx*dx + dz*dz < .04) continue
        if (!land.track({x: p.x, z: p.z, toX: w.x, toZ: w.z, lane,
          radius: .17, depth: .018, rim: .003, strength: .8})) {
          full = true
          return
        }
      }
      p.soft = soft
      p.x = w.x
      p.z = w.z
    }
  }
}
```

A lane holds the last accepted segment for that wheel. Exact endpoint contact, collinearity, forward direction and matching radius, depth, rim and strength allow an extension. Curves, retracing and different brush settings create new entries. The feature never rounds a bend into a straight line. Tiny steering changes can prevent merging. Stop recording, save or explicitly reset when space runs out. Old marks stay in place.

## Update the visible mesh

`updateScarGrid(geometry, land, layout, bounds)` writes only changed samples. The result is a count of vertices changed in any of the supplied attributes. The helper keeps pending update ranges for chunks that have not rendered yet. Once the queue reaches 64 ranges per attribute, the next separate write combines the pending regions. This trades more transfer for bounded queue growth.

* Vertex `i + j * columns` must lie at world XZ `[x + i*stepX, z + j*stepZ]`. Dimensions count vertices. The optional `y` is the mesh's world translation. XZ origins and y default to zero. Signed spacings default to 1 and `stepX`. Use an axis-aligned mesh at unit scale.
* Supply a separate `Float32` position attribute with three components and optionally a matching normal attribute. The optional scalar `scar` attribute may use `Float32` or normalized `Uint8`. The helper assumes it owns attribute writes. Schedule unrelated writes separately.
* Pass `'all'` for a new or repositioned chunk, `null` to skip, or a `{minX,minZ,maxX,maxZ}` rectangle to restrict the work. The default is `land.dirty`. Update every affected chunk before calling `land.consumeDirty()`. The dirty rectangle is the union since the previous consumption. The helper tracks up to 16 separate regions behind that rectangle. Keep the original bounds object to preserve those regions. Copying it or exceeding the limit requests the full union. If the underlying heights change independently of the marks, pass the affected base rectangle or `'all'`.
* `mergeGapBytes` is the maximum unchanged gap in bytes that may join two queued writes for one attribute. Use a nonnegative integer. The default of zero minimizes extra transfer. Try a value just above one row of positions if many tiny WebGL calls dominate. This can upload more unchanged data. Compare frame timing on the target device.
* The helper expands existing mesh bounds conservatively. Recompute bounds after a large reset if tighter culling matters. Sampling uses exact road slopes. The visible mesh linearly interpolates vertex heights. Start with at least six vertex intervals across the narrowest groove. Use finer spacing for a close rim. Check at wheel contact height for clipping.

### Compare transfer size with browser call count

For the grid in `yard`, place `land.stamp({x:-2,z:-2,radius:.4,depth:.065,rim:.01,seed:43})` after the initial upload. The table counts the WebGL writes for that edit using Three.js r187 WebGLAttributes with CPU stand-ins for the buffers. The full position, normal and mask arrays occupy 648,025 bytes. These counts describe the requested writes. GPU time and driver traffic require a real browser measurement.

| `mergeGapBytes` | `bufferSubData` calls | Requested bytes |
| --- | ---: | ---: |
| 0 | 45 | 4,199 |
| 256 | 31 | 6,290 |
| 2048 | 3 | 56,450 |

## Save, restore and budget

`JSON.stringify(land)` stores version 1 and numeric mark records with trailing defaults omitted. Store the base road, weather and vehicle pose separately. Pass `JSON.parse(text)` to `land.restore(data)`. Restore validates a temporary index against the destination's budgets and then swaps the state. Invalid snapshots and exhausted budgets throw before replacing existing terrain. Peak CPU storage during restore includes both indexes and the parsed records. Reset and restore make the old occupied extent dirty so removed shapes can be erased.

| Option | Default | Scope |
| --- | --- | --- |
| `cellSize` | 4 m | Index cell side, .01 through 65,536 m. Smaller cells shorten local lists but consume more links. |
| `maxScars` | 8,192 | Mark slots, zero through 262,144. A lane extension reuses its slot. |
| `maxLinks` | 65,536 | References from index cells to marks, zero through 1,048,576. A long diagonal visits a narrow corridor. |
| `maxDepth` | .6 m | Per-mark maximum depression, zero through 100,000 m. |
| `maxRim` | .2 m | Per-mark maximum lip, zero through 100,000 m. |

A mark returns `false` before changing state if it needs more slots or links than remain. A completely empty brush and a stroke shorter than 1e-8 m in summed absolute XZ travel also return `false`. `reset()` releases the index arrays. `bytes` counts typed-array capacity for marks, cells, links and lanes. It excludes JavaScript object overhead, the base ground, scene geometry and GPU or driver memory.

Queries outside the global bounds skip the index. Other queries look up one cell and evaluate candidate marks. Overlapping many marks in one cell still costs time proportional to the local list. Compare `land.cells`, `land.links` and `land.bytes` on a representative route before choosing the final cell size.

The source workspace includes `node --test spec/terrain-scars.test.mjs` and an optional CPU-only workload via `node spec/terrain-scars.test.mjs --bench`. The fixture uses 8,192 scattered edits, including long-lived grooves and irregular soil patches. It reports typed-array storage separately from serialized bytes and compares contact samples in occupied and empty regions. Measure rendering and transfer times separately in the receiving project.

## Design references

The distinction between vertical height edits and full mesh sculpting follows the design comparison with [Super Terrain](https://github.com/vibe-stack/super-terrain). The same query serves gameplay and rendered normals, a pattern also used by [Babylon.js Dynamic Terrain](https://github.com/BabylonJS/Extensions/blob/master/DynamicTerrain/documentation/dynamicTerrainDocumentation.md). The sparse corridor index, polynomial profiles, analytic gradients and persistence format here are original.

The mesh helper follows the component ranges in [Three.js BufferAttribute](https://threejs.org/docs/pages/BufferAttribute.html) and preserves outstanding writes for the [Three.js WebGL upload path](https://github.com/mrdoob/three.js/blob/dev/src/renderers/webgl/WebGLAttributes.js). The [BufferGeometry reference](https://threejs.org/docs/pages/BufferGeometry.html) explains why position changes require updated bounds.
