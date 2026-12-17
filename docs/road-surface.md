# Ground under each tyre

`RoadSurface` returns the ground height, slope and driving properties at world XZ. Supply it as a vehicle's `ground`, or call `sample` for terrain vertices and wheel effects. Coordinates are in metres with +Y up. The sampler runs on the CPU without a renderer or a physics dependency.

## A road through a meadow

```js
import {RoadSurface} from 'saltkit-webgl/road-surface'

const ground = new RoadSurface({
  material: 'grass',
  slope: [0, 0.02],
  zones: [
    {path: [[0,-40],[0,20],[8,60]], width: 6, feather: 0.6,
     material: 'asphalt', lift: 0.04, crown: 0.055},
    {rect: [-5,8,5,12], material: 'gravel', feather: 1},
    {circle: [1,10,1.4], lift: -0.02, water: 0.02}
  ]
})
ground.wetness = 0.45
const tyre = {spin: 0}
const contact = ground.sample(1, 10, tyre)
```

The gravel crossing retains the raised road underneath. The circle lowers it by up to 2 cm and adds the same depth of water. At its centre the wheel touches gravel with full wetness. Each wheel needs its own output object if you retain multiple samples. The call returns the same object and preserves fields such as `spin`.

For an agent, serialize the constructor argument as ordinary JSON. Keep the global wetness timeline alongside replay inputs. The constructor snapshots the recipe. No frame counter, random seed or wheel ID enters the calculation.

## Compose a recipe

| Key | Meaning |
| --- | --- |
| `material` | Defaults to `asphalt`. Choose a name from `Object.keys(roadSurfaces)`. |
| `height`, `slope` | Base plane Y = height + slope[0] × X + slope[1] × Z. Both default to zero. A slope of 0.02 is a 2% grade. |
| `wetness`, `water` | Global dampness clamped to 0 through 1 and standing water depth clamped at zero metres or above. Both default to zero. Set `ground.wetness` as weather changes. |
| `grid` | Optional height offsets in metres, added to the plane. |
| `zones` | Ordered patches. Each overrides only the contact fields it supplies. Relief adds to earlier layers. |

Give each zone one footprint. X grows along a row of terrain data and Z along successive rows.

| Footprint | Geometry |
| --- | --- |
| `rect: [xmin,zmin,xmax,zmax]` | Axis-aligned rectangle with increasing bounds. Corner weights are products of the two edge ramps. |
| `circle: [x,z,radius]` | Disc with positive radius. |
| `path: [[x,z], ...], width: 6` | Polyline with full width in metres and round caps. Supply at least two points with distinct consecutive positions. |

- Set `material`, `wetness`, `water` and signed `lift` as needed. A zone with only `wetness: 0` shelters the ground from global rain. Also set `water: 0` to clear standing water inherited from a lower layer.
- `feather` is a positive transition distance inside the edge. It defaults to 0.45 m and shrinks to fit the footprint. Height and numeric properties change continuously. The label switches at half weight. Use continuous `grip`, `side` and `loose` for tyre forces and particles.
- Paths also accept a raised centre in metres, such as `crown: 0.06`. For two static depressions use `ruts: {spacing: 1.6, width: 0.32, depth: 0.035}`. Spacing is measured between tyre centres. Both channels must fit within the path without overlap. Width is the full width of one channel.
- Path distance uses the nearest segment. At a sharp inside turn two segments can be equally close. The first wins ties, so a slope can change direction there. Author gentle bends and extend ends beyond the driven section to hide the rounded caps. Keep the vehicle's distance per tick small relative to narrow features.

## Read the contact

`ground.sample(x,z,out)` writes `height`, `dx` and `dz` plus the properties below. The upward unit normal is the normalized vector `(-dx,1,-dz)`. Use the same height on rendering and physics paths. Rebuilding geometry at a lower detail level leaves the sampling grid intact.

If another system already knows the height, call `roadContact(material,wetness,out,water)`. It defaults to dry asphalt and leaves existing height and slope alone. Omitting `out` creates an object in either API.

| Fields | Interpretation |
| --- | --- |
| `material`, `wetness`, `water` | Local label, effective wetness and standing water depth in metres. In these presets a 2 mm film reaches full wetness. |
| `grip`, `side`, `rolling` | Dimensionless longitudinal friction, lateral friction and rolling resistance for the vehicle solver. |
| `roughness`, `loose`, `softness` | Normalized texture, free particles and softness. Useful for suspension sound, dust and track strength. These fields alone leave the geometry unchanged. |

`roadSurfaces` and each profile are frozen. The dry coefficients, saturated `wetGrip` and `wetRolling`, film response and wet softening are **gameplay assumptions**. Tune them against the desired feel. They are unsuitable for predicting real-world braking distance. The query has no speed, tyre load or slip inputs. Leave speed-dependent effects to the vehicle model. A water patch keeps its authored depth until the surface is replaced. Use [runoff](runoff.md) for a changing water field.

## Height grid and live tracks

A 3 × 3 patch with a 30 cm mound can use `grid: {columns: 3, rows: 3, origin: [-2,-2], step: 2, heights: [0,0,0, 0,0.3,0, 0,0,0]}`. The origin is the first sample, default [0,0]. The step is positive and defaults to 1 m. Supply at least 2 × 2 samples. The constructor takes a Float32 copy, four bytes per height. Cubic interpolation shares slopes between cells. Reflected boundary samples bring the outward derivative to zero before clamping. Sharp height changes can overshoot between samples.

Static ruts cost no texture storage. To make a second vehicle feel fresh tracks in a level snow patch, pass this function as `ground`. It adds signed displacement and its two finite differences to the sampler.

```js
import {RoadSurface} from 'saltkit-webgl/road-surface'
import {TrailField} from 'saltkit-webgl/trails'

const snow = new RoadSurface({material: 'snow'})
const marks = new TrailField({size: 128, span: 8, depth: 0.02})
marks.tire(0, -2, 0, 2, {width: 0.28})
function ground(x = 0, z = 0, out = {}) {
  const p = snow.sample(x, z, out)
  if (!marks.active) return p
  const h = marks.cell
  p.height += marks.displacement(x, z)
  p.dx += (marks.displacement(x+h, z) - marks.displacement(x-h, z)) / (2*h)
  p.dz += (marks.displacement(x, z+h) - marks.displacement(x, z-h)) / (2*h)
  return p
}
```

Restrict the five extra displacement queries to a nearby active patch. Stamp completed wheel segments once per simulation tick after all wheel reads. Update erosion on the same clock, apply the matching trail material to the mesh and call `marks.dispose()` at unload. Do not duplicate the same grooves in both layers.

## CPU checks

The base sampler reuses its scratch state and creates no lists, objects or vectors in the query loop when given a mutable output. Zone bounds reject distant footprints before a segment search. A long polyline still scans each segment inside its bounds. For a large map split the world into local recipes, keeping matching heights and overlap at tile boundaries.

Run `node --test spec/road-surface.test.mjs` to check analytic gradients against height differences, continuity, deterministic resampling, input validation and caller-owned outputs. The optional benchmark runs as follows in PowerShell.

```powershell
$env:SALT_BENCH_ROAD = '1'
node --test spec/road-surface.test.mjs
Remove-Item Env:SALT_BENCH_ROAD
```

One Windows run on Node 24.19.0 measured 44 ns per flat query and 214 ns per mixed query. Each number is the median of seven warmed batches of 200,000 calls using one output object and an integer checksum. The mixed case uses 65 × 65 heights, a three-segment crowned track with ruts, gravel and a puddle. This microbenchmark excludes live tracks, vehicle integration and rendering. Repeat locally before choosing a fleet size.

## Design references

[Project Chrono's terrain interface](https://api.projectchrono.org/classchrono_1_1vehicle_1_1_ch_terrain.html) groups height, surface normal and friction in a location query. [PhysX vehicle components](https://nvidia-omniverse.github.io/PhysX/physx/5.5.0/docs/Vehicles.html) let a road provider supply per-wheel planes and friction separately from the tyre model. Salt exposes the two height derivatives to recover that local plane.

[Jolt's wheel friction callback](https://jrouwe.github.io/JoltPhysics/class_vehicle_constraint.html) distinguishes longitudinal and lateral friction. In browser physics, [Rapier's JavaScript vehicle controller](https://rapier.rs/javascript3d/classes/DynamicRayCastVehicleController.html) exposes wheel-side friction tuning and [cannon-es heightfields](https://github.com/pmndrs/cannon-es/blob/master/src/shapes/Heightfield.ts) provide local height and normal queries. These interfaces informed the design. Salt's coefficients, layered footprints and interpolation code are independent.
