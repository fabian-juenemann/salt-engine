# Strip ground and trails

StripGround shares an open route and its lateral height profile between mesh generation, ground contact and moving marks.

## A snowy footpath

The path below rises toward a shelter. Its center is slightly higher than its shoulders. A pair of poles can leave separate trails in a red-channel mask.

```js
import {StripGround, StripTrail, routeAt, stripOffset, stripX} from 'saltkit-webgl/strip-ground'
import {StripMask} from 'saltkit-webgl/strip-mask'

const ground = new StripGround({
  width: 3,
  path: [[0,0,1,'snow'], [2,24,3,'snow'], [-1,60,8,'gravel']]
}, {
  height: (line, d) => line.y - 0.02 * Math.min(3, d*d),
  material: (line, d, z, half) => Math.abs(d) <= half ? line.material : 'grass'
})
const mid = routeAt(ground, 24)
const right = stripX(mid, 1)
const contact = ground.sample(right, 24)
const marks = new StripMask({width:96, height:1024, spanX:6, spanY:60, partial:true})
const station = {}
const poles = new StripTrail({
  lanes: 2, spacing: 0.05, step: 0.04, gap: 1.5,
  stamp(x,z,power) {
    const line = routeAt(ground,z,station)
    marks.dab(3 + stripOffset(line,x),z,power)
  }
})
poles.move(0, right, 24)
poles.move(0, right, 24.2, 0.7)
poles.reset(0)
```

Use the same chart to sample the texture, with UVs `[(3 + d) / 6, z / 60]`. Call `marks.flush(renderer)` once before the first draw and `marks.dispose()` at teardown. The pole positions and terrain sampler remain usable without any renderer.

## API and limits

- Each knot is `[x,z,height,material]`. Use two or more knots, strictly increasing Z and a [road material](road-surface.md). The path is borrowed and should stay stable. `routeAt({path},z,out)` uses binary search and shape-preserving Hermite interpolation. It clamps beyond the endpoints and reports center X, height Y, slope `dx` along Z, yaw in radians and the surface starting at that knot. Reuse an output object in hot loops.
- `stripOffset(line,x)` projects the sideways displacement onto the local perpendicular. `stripX(line,offset)` gives its inverse at the same Z. This chart assumes a single centerline X for each Z. Use [RoadLoop](road-loop.md) for a closed course or a path that doubles back.
- `new StripGround({path,width,wetness}, {height,material,water,step})` validates the path. Width is the full width in world units. The optional profile functions for height and material receive `(line,offset,z,halfWidth)`. The defaults use the centerline values. The optional water function receives `(x,z,wetness)` and returns depth in meters. Updating `wetness` clamps it to zero through one.
- `ground.sample(x,z,out)` fills height, world X and Z derivatives and surface properties. It samples three centerline stations and evaluates the height profile five times, with a default finite difference step of 0.085. It reuses internal scratch objects. Keep the callbacks synchronous and avoid retaining their station objects. Pass the sampler to [TerrainScars](terrain-scars.md) for persistent depressions.
- `new StripTrail({lanes,spacing,gap,step,stamp,segment})` allocates two coordinates per lane. The defaults are one lane, 0.54 minimum travel, a break at 6 and 0.25 maximum stamp spacing. `move(lane,x,z,strength,tag)` establishes an anchor on the first sample. Accepted moves call the optional `segment(x,z,toX,toZ,strength,lane,tag)` once, then `stamp(x,z,strength,lane,tag)` at evenly spaced points including the end. The return value counts stamps. Strength zero advances silently. `reset(lane)` lifts one tool and `reset()` lifts all.

The trail retains no mark history. The caller owns any mask, scar layer or drawing commands. Work per accepted move scales with the distance divided by step. A gap prevents costly interpolation after a jump.

## Checks

Run `node --test spec/strip-ground.test.mjs spec/strip-geometry.test.mjs spec/vehicle.test.mjs`. Inspect material changes at knots, compare the sampled slopes with the mesh, and check that tools leave no connecting line after a lift or teleport.
