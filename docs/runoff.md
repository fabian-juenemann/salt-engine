# Rain on terrain

`RunoffField` tracks water balance on a rectangular height grid. Each adjacent pair of cells shares one flux. The sum of all outgoing fluxes cannot exceed the available volume. A roof catchment fills its own storage first and discharges the overflow to a chosen cell. The water budget separates rain, manual additions, ground storage, retention, drainage, evaporation, and infiltration.

`RunoffLayer` draws terrain and water in a single pass. `Rain` can sample the red channel of the same texture for local rainfall and the green channel for current water depth. All three components can be imported separately. The numerical core requires neither Three.js nor a browser.

## Small example

The surface measures 12 by 8 m, with cell centers 10 cm apart. All lengths are in meters, times in seconds, and volumes in cubic meters. Multiply volume by 1,000 for liters. One millimeter of rain over one square meter equals one liter.

```js
import {RunoffField} from 'saltkit-webgl/runoff'
import {RunoffLayer} from 'saltkit-webgl/runoff-layer'
import {Rain} from 'saltkit-webgl/rain'
import {Lighting} from 'saltkit-webgl/lighting'

export function yard(stage) {
  const pitch = .1
  const grid = new RunoffField({width:120, height:80, cellSize:pitch, origin:[-6,-4]})
  const bed = (x,z) => .022 * x * x - .048 * z
  for (let i=0; i<grid.depth.length; i++) {
    grid.terrain[i] = bed(-6+(i%120+.5)*pitch, -4+(Math.floor(i/120)+.5)*pitch)
  }
  grid.invalidate()
  grid.catchment({bounds:[-4,-3,0,-1], outlet:[-.15,-.85], film:.0002, delay:.2})
  grid.drain(.05,3.95,.016,.005)
  grid.pour(.05,-.85,.001)

  const light = stage.own(new Lighting())
  const layer = stage.own(new RunoffLayer(grid, light, {color:0x917456, maxDepth:.4}))
  const roof = (x,z) => x>=-4 && x<=0 && z>=-3 && z<=-1
  const rain = stage.own(new Rain({
    min:[-6,-4], max:[6,4], tilt:[0,0], bottom:-.3, height:7,
    field:layer.texture, depthScale:layer.maxDepth,
    ground:(x,z) => roof(x,z) ? 3 : bed(x,z),
    onTerrain:(x,z) => !roof(x,z)
  }))
  stage.scene.add(layer.mesh, rain.mesh)
  const step = 1/30
  let pending = 0
  stage.start((dt,t) => {
    pending += dt
    while (pending >= step) {
      grid.step(step, 32/3600000, 0, .000001)
      pending -= step
    }
    layer.update(.8)
    light.setTime(t)
    rain.update(dt, 1, null, stage.dimensions.y)
  })
  return grid
}
```

The calling project supplies a suitable camera position and visible roof geometry. If you already have a game loop, fold the body of the callback passed to `stage.start` into it. This example runs at 32 mm/h. In the technical lab, rainfall and drying are heavily accelerated so overflows and weir adjustments become visible within a few seconds.

## Contracts and cost

- `origin` is the lower XZ corner of the grid. Cell index is `ix + iz * width`. `grid.index(x,z)` returns -1 outside the half-open range. `skyAt(index)` measures the still-exposed fraction of the cell.
- Register `catchment` areas before the first rain, ordered from the highest roof down to the lowest leaf. `cover` is the intercepted fraction within the rectangle. Any partially overlapped grid cell contributes its exact covered area fraction. `film` is the retained film thickness. `delay` controls exponential drainage and `drip` sets the smallest released volume. `last` is the volume released during the last step; `last / dt` gives the mean discharge in m^3/s.
- `step(dt, rain, evaporation, infiltration)` accepts either a scalar rate in m/s or a per-cell array of rates for each argument. With [local weather](fronts.md), pass the rate **above** the roof; `fronts.force(grid, rainArray, dryArray)` computes that exact input. The field accounts for canopy and roof cover itself, so deducting it twice would remove water from the system. On the array path, the ground and any reservoirs above the same cell share that cell's evaporation rate. For independent microclimates, feed a separate `Reservoir` instance directly.
- A drain removes at most `rate` m^3 per second. `lip` is the water depth retained above the local terrain. The outer boundary of the grid is closed, so provide drains or infiltration under continuous rain. `balance().error` is reported in m^3; small rounding residuals are expected over many steps.
- Edits to `terrain` require calling `layer.syncGround()`, or `grid.invalidate()` when running without graphics. After writing directly to `depth`, the water balance only stays valid if external additions are accounted for separately; `pour` tracks added volume automatically.
- `Rain.bind(ground)` reassigns the static impact height function. `layer.heightAt(x,z,false)` returns the ground triangle height in local meters; omitting `false` adds the quantized water column shown on screen. Queries outside the field clamp to the nearest edge. When `depthScale` is active, let the texture supply the water depth rather than adding it twice; below 1.5 mm of visible water, this path suppresses horizontal splash rings. `soilSplash` from 0 to 1 scales the radius and opacity of impacts above the base plane. When `depthScale` is positive, the displayed impact height tracks the water surface; exclude static hits on leaves or roofs with `onTerrain`. Over a 6 m span, quantization is roughly 0.18 mm. Optional impulses to `RippleField` only fire for impacts on the lower reference plane.
- `layer.update` passes local rain intensity between 0 and 1. A scalar value is reused without re-scanning the grid; a mutable input buffer is checked for changes, and only modified bytes trigger a GPU upload. A contiguous texture uses 4 bytes per cell-38,304 bytes without mipmaps for a 114 x 84 grid-excluding additional geometry, shadow, and reflection buffers.
- The display encodes the square root of relative water depth in 8 bits. Depths above `maxDepth` are clamped only visually. Flow components are stored centered at 128 in the B and A channels. Oblique light path length through the water column is approximated via Snell's law for absorption. Ground and water share one mesh; visible objects beneath a refractive surface require a separate water pass.
- Flow is a damped approximation of local surface-level equalization. It does not solve 3D fluid flow, hydraulic jumps, or pressurized conduits. Fluxes represent water height transferred per substep rather than velocity measurements. Under large time jumps, `maxSteps` limits spatial propagation. For interactive use, step around 1/30 or 1/60 s.

## Memory and compute cost

The base grid uses 32 bytes per cell for four `Float64` values: terrain height, water depth, and flux across the two edges in the positive X and Z directions. Once the first effective catchment is added, 8 bytes per cell are allocated for the exposed sky fraction. Each cell-to-catchment mapping adds 12 bytes for cell index and weight. `grid.bytes` totals these typed arrays; JavaScript objects, external weather maps, and graphics data are separate.

Each cell only caps the water it emits itself. For flow opposite the grid direction, the neighbor to the right or below determines the limit. Once a row is computed, every edge of the previous row is finalized, and only then are its depths updated. This removes the scratch grid for outflow scale factors, cutting memory use on a 2,048 x 2,048 grid (without catchments) from 160 to 128 MiB. The alpha channel of the RGBA8 texture still holds the centered Z-direction flux.

### CPU benchmark in the source workspace

`node tools/check-runoff-cpu.mjs` compares the previous and current solvers on two independently stepped fields given identical inputs. After two warm-up pairs, it runs twelve measured pairs in alternating order. The table reports median wall time per `step` call and savings from summed main-thread CPU time across all twelve pairs. Windows samples this CPU time in coarse ticks. Measurements come from Node.js 24.19.0 on a Ryzen 5 PRO 7540U and can be affected by background system load. Individual readings are stored in `checks/runoff-cpu.json`.

| Case | Grid | Substeps per call | Previous (ms) | Current (ms) | CPU saved |
|---|---:|---:|---:|---:|---:|
| Two catchments | 114 x 84 | 1 | 0.197 | 0.150 | 19.0% |
| Dry, active | 1,024 x 1,024 | 1 | 9.16 | 7.93 | 11.2% |
| Partially wet | 1,024 x 1,024 | 6 | 68.62 | 51.59 | 23.5% |
| Flooded | 1,024 x 1,024 | 1 | 12.05 | 8.68 | 25.0% |
| Dam break | 1,024 x 1,024 | 12 | 363.49 | 268.25 | 26.8% |
| Flooded | 2,048 x 2,048 | 1 | 53.72 | 38.07 | 27.8% |

The small grid has two overlapping catchments and floor drains. The dry grid is activated before each step with `invalidate()`; with no input, a quiescent field skips work. In the mixed case, roughly 40% of cells stay wet. In the dam-break case, the weir drops by 1.5 m after warm-up; over the next 6.6 simulated seconds, downstream volume increased by 18.53 m^3. Even a single substep at 2,048 x 2,048 cells exceeds the entire 30 fps frame budget on this machine. For real-time scenes, bound the simulated area and measure step time on target hardware.

The benchmark compares depths and both flux arrays byte-for-byte after every pair, along with the full water balance and reservoir/drain states. The largest absolute balance residual in both variants was roughly 1.23 x 10^-8 m^3. `node --test spec/runoff-cpu.test.mjs` additionally verifies 1,280 steps with changing weather data and 360 steps of the rainhouse scene individually, comparing all four texture channels in CPU memory. It does not measure browser or GPU time.

## Verification in the source workspace

`node --test spec/flow.test.mjs spec/weather.test.mjs` covers saddle overflow, time-varying catchments, retention film, weir opening, rain distribution, and skipping unchanged texture uploads. `node tools/check-runoff.mjs --long` verifies the full application in local Chrome; `--mobile` emulates touch and a small viewport on the same laptop. The optional "Rain House" example and its textures are included in the lab. The core algorithm and open-source foundations are documented in [Provenance](provenance.md) and `NOTICE.txt`.
