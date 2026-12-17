# Windscreen

`createWindscreen` registers two physical wiper arms, a thin film and instanced refracting drops to one curved window in local space.

## Use

Opt in when a camera can look through a cab window. The rig follows its parent, so turning a driver's head does not slide the water across the image. A train cab can use a shallow bow.

```js
import {createWindscreen} from 'saltkit-webgl/windscreen'
const glass = createWindscreen({root:trainCab, width:1.9, height:1, lean:true,
  pane(style,u,v,p) { p.set(.95*u, 1+v, 1.4-.08*u*u) }
})
function tick(dt,rain,speed) { glass.update({dt,rain,speed}) }
```

`root` is an optional Three object. Otherwise attach `glass.group` yourself. Local +Y is up, +Z points out, +X is the seated viewer's left. The default chart is 1.5 m wide, .84 m high and upright at z=0. `pane(style,u,v,out)` writes a point in metres with signed horizontal coordinate from -1 to 1 and height from 0 to 1. Allow slight extrapolation for edge rings and blade parts. Keep the cross product of increasing U and V pointing out. `lift(point,h,x,y,style)` moves each blade vertex out from the pane by h metres. It defaults to a +Z offset. X and Y are chart metres.

`wipers` accepts two tuples `[pivotX, innerRadius, outerRadius, sweepLimit]`. Angles start at -X and increase toward +Y in radians. Both pivots share `base` (.017 m) and `park` (.038 rad). Check custom clearances over a full sweep. `style` selects a shape, defaults to 0 and must be passed on each update when overriding the initial setting. Changing it refits static glass and bead frames. `lighting` borrows live Salt uniforms. `seed` and `count` control the repeatable droplet field.

## Cost and checks

Call `update({dt,time,speed,rain,evening,style})` once per frame. Use seconds, m/s and unit weather values. `dt` takes precedence over elapsed `time`. Each step is clamped to 0..1 s. The last wipe survives rain changes. `stroke` reports +1 outward, -1 returning or 0 parked. `strokeDuration` is half a cycle. `clear()` drains the film without changing the motor. `dispose()` detaches the group and releases owned geometry and materials. Do not dispose the borrowed environment through this rig.

A dry pane draws glass and the wiper pair. Water adds one [instanced draw](https://threejs.org/docs/pages/InstancedBufferGeometry.html) with 7376 drops by default, 3776 in `lean` mode, or 1..65536 by request. Each drop has 52 attribute bytes. Lean mode also reduces grid density and skips the environment picture. Refraction samples a sky approximation. It cannot resolve objects behind the glass. Hide the rig outside the cabin. Compare parked blade versions and the same wet sweep at 30 and 144 Hz with `node --test spec/windscreen.test.mjs spec/quay-windscreen.test.mjs`.
