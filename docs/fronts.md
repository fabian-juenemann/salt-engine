# WeatherFronts

A moving shower can leave one end of a street dry while rain falls at the
other end. `WeatherFronts` caches cloud cover, rain, wind, shelter, local
wind-wave drive and drying potential on a horizontal CPU grid. Movement,
audio and water systems can read the same weather without a renderer.

## Place a passing shower

```js
import { WeatherFronts } from 'saltkit-webgl/fronts'
import { WeatherCycle } from 'saltkit-webgl/weather'
import { RunoffField } from 'saltkit-webgl/runoff'

const cycle = new WeatherCycle()
const fronts = new WeatherFronts({
  min: [-32, -32], max: [32, 32], resolution: 33, seed: 42,
  cells: [
    { x: -26, z: -3, radius: 14, depth: 8, vx: 1.6, vz: 0.2, rain: 0.84 }
  ],
  shelters: [
    { x: 0, z: 0, width: 4, depth: 8, height: 4 },
    { x: 8, z: 6, width: 2, depth: 7, height: 2, porosity: 0.55, roof: 0.25 }
  ]
})

const field = new RunoffField({
  width: 128, height: 128, cellSize: 0.5, origin: [-32, -32]
})
field.catchment({ bounds: [-2, -4, 2, 4], outlet: [2.5, -4.5] })
field.catchment({ bounds: [7, 2.5, 9, 9.5], cover: 0.25, outlet: [9.25, 4.25] })

const rain = new Float64Array(field.depth.length)
const evaporation = new Float64Array(field.depth.length)
const material = new Float32Array(field.depth.length).fill(1)
material[field.index(4, 1)] = 0.45

function tick(seconds, dt) {
  fronts.update(seconds, cycle.sample(seconds))
  fronts.force(field, rain, evaporation, material)
  field.step(dt, rain, evaporation)
}

tick(15, 1 / 60)
const shore = fronts.sample(4, 1)
```

`update` takes absolute local seconds. A given time, seed, configuration
and input frame yield the same field regardless of earlier calls. Negative
time supports preroll. The water simulation has its own history. Replay
its steps or restore its state when seeking. A pause can reuse the grid.
`revision` increases on rebuild and `time` records the last requested time.

`sample(x, z)` bilinearly interpolates four nodes in constant time. Outside
the rectangle it clamps to the nearest edge. The next call reuses its
result. Pass a persistent object as the third argument for each consumer
that needs to keep its own reading. `dry(x, z, factor)` reads one channel
without changing that result.

## Interpret the field

| Reading | Use |
| --- | --- |
| `windX`, `windZ`, `wind` | Signed direction of travel and normalized magnitude. A positive X wind puts shelter on the positive X side. |
| `cloud`, `skyRain`, `rain` | Cloud cover, incoming rain and ground rain in [0,1]. |
| `shelter` | Fraction of local wind removed. Zero means exposed. |
| `wave` | Local wind-wave drive in [0,1]. Scale short wind waves with this value. Keep distant swell and impact ripples separate. |
| `drying`, `evaporation` | Normalized drying potential and potential evaporation in metres per second. |
| `skyRainRate`, `rainRate` | Incoming and ground rain in metres per second. |

Use **one interception model per water balance**. A ground-only receiver
takes `rainRate`. A `RunoffField` with its own catchments takes
`skyRainRate` so its roofs can retain and release the intercepted volume.
`force` uses that second convention. It fills caller-owned Float32 or
Float64 arrays at runoff cell centres, ordered by increasing X then Z.
Each array holds exactly `width * height` values. Inputs and outputs
must occupy disjoint ranges. This path leaves the accounting of roof
coverage to `RunoffField`. The short slanting rain shadow from `rainRate`
is therefore absent from that water balance.

The optional drying factor is a nonnegative scalar or one factor per cell.
The default is 1. For a separate surface reservoir, pass
`fronts.dry(x, z, 0.45)` to its evaporation input to model slower drying.
Use stored water to cap the actual loss. Runoff catchments share the
ground evaporation map at their footprints. A separate reservoir can
represent a rooftop with different exposure.

## Tune the weather

- Coordinates use metres with Y up. Angles use radians. Positive `yaw`
  rotates local +X towards world -Z. Construction copies the geometry.
- Both grid endpoints are included. `resolution` ranges from 2 to 513.
  The default 33 nodes over 64 metres give two-metre spacing. Resolve
  important eaves with multiple nodes. Narrow and rotated footprints
  use approximate area coverage, so thin details can blur.
- The ambient frame accepts `flow: { x, z }`, `rain`, `cloud`, `day` and
  optional `humidity`. Magnitude is capped at one. Without a frame the
  air is still and clear in daylight. If omitted, `cloud` follows `rain`.
  Ambient rain provides the minimum incoming intensity. Use a dry
  baseline to keep rainfall restricted to moving cells.
- Each cell starts at `x, z`. Its cloud ellipse has half-axes `radius`
  and `depth`, with a smaller, smoothly varying rain core. `depth`
  defaults to `radius`. Independent `vx, vz` in metres per second let
  fronts cross. They continue beyond the grid without wrapping. The
  centre moves linearly, so a change of ambient wind cannot jump it
  across the map. `cloud` and `rain` peak at 1 by default. Overlap fills
  a fraction of the remaining headroom. `gust` defaults to 0.3 times
  rain and follows the track. A stationary cell follows ambient flow
  with a seeded heading in calm air. Set `gust: 0` for a passive cloud.
- Shelters use full `width` and `depth`. A solid building defaults to
  `porosity: 0`. Higher values pass more wind. `roof` intercepts a
  fraction of vertical rain and defaults to one minus porosity. Wind
  shelter extends up to seven object heights and weakens sideways.
  Slanting rain recovers sooner. Turning wind moves both wakes.
- Maximum `rainRate` defaults to 0.00002 m/s (72 mm/h). Maximum
  `dryRate` defaults to 0.000001 m/s (3.6 mm/h) before material scaling.
  Sun and air movement increase evaporation. Cloud, overhead cover,
  rain and humidity reduce it. At humidity 1 the potential is zero.

## CPU cost

`bytes` counts the eight Float32 channels per node, excluding JavaScript
objects and caller-owned buffers. Steady updates and reads reuse storage.
Update cost grows with grid area and the clipped footprints of cells
and shelters. Dense, overlapping wakes can still be expensive. A lower
weather resolution can drive a finer runoff field.

Run `node --test spec/fronts.test.mjs` for correctness and
`node spec/fronts.test.mjs --bench` for an optional CPU comparison.
One local run on a Ryzen 5 PRO 7540U with Node 24.19.0 used four moving
showers, 24 warm-up pairs and 120 measured pairs per row. Timings are
median / p95 milliseconds. Each pair alternated the order of the two
ways to produce the same two Float64 rate arrays for 128 by 128 cells.

| Weather nodes | Shelters | Grid bytes | Update | Full sample loop | Bulk force |
| --- | ---: | ---: | ---: | ---: | ---: |
| 17 × 17 | 4 | 9,248 | 0.020 / 0.077 | 0.988 / 1.476 | 0.111 / 0.209 |
| 33 × 33 | 12 | 34,848 | 0.137 / 0.219 | 1.283 / 1.706 | 0.172 / 0.261 |
| 65 × 65 | 32 | 135,200 | 0.963 / 1.295 | 1.380 / 1.747 | 0.227 / 0.318 |

The maximum absolute difference in these aligned grids was zero. Off-grid
coordinates can differ by floating-point rounding. Bulk reads interpolate
only the needed channels and share endpoints between adjacent cells.
These timings exclude water integration, rendering and GPU work. The
standalone ES2022 bundle measured 8,431 bytes minified and 3,766 bytes
with gzip level 9.

Run `node --expose-gc --test-name-pattern="warm storage trace" spec/fronts.test.mjs --memory`
to isolate the optional storage trace. Each of 1,024 measured iterations
updates the grid, writes 4,096 pairs of rates and makes 256 paired point
and material queries. The local run recorded no garbage collection events
during that interval and no growth in ArrayBuffer storage. JavaScript
heap use still varies with engine optimization and other work in the process.

## Design references

The example of local showers and sheltered water comes from the
[Edge interview on weather systems](https://www.gamesradar.com/edge/gtavi-cover/).
The [Nebraska Forest Service discussion of windbreaks](https://nfs.unl.edu/how-windbreaks-work/)
informed the height and permeability controls.
[NOAA's account of wind waves](https://www.noaa.gov/jetstream/ocean/waves)
explains the role of fetch, and the [FAO overview of evaporation](https://www.fao.org/4/x0490e/x0490e04.htm)
describes the effects of radiation, humidity and wind. The formulas and
coefficients here are original real-time approximations for art direction.
They omit vertical flow, air temperature, wave travel time and wave history.
