# Ripple height and velocity

Use `RippleField.displace` for an initial bulge or depression. Use `impact` for a moving disturbance such as a swimming stroke. Both take world coordinates on the XZ plane, a positive radius and a signed amount. The default radius is 0.14 m and the default amount is 0.008 m.

```js
import { RippleField } from 'saltkit-webgl/ripples'

const ripples = new RippleField({
  size: 192, span: 16, hz: 60, speed: 1.55, damping: 0.972,
  displacement: true, heightRange: 0.076, range: 0.55
})

ripples.displace(-1.5, 0, 0.312, -0.035)
ripples.impact(0.5, 2, 0.258, 0.00552)
ripples.update(0)
```

The example lowers the surface near one point and adds an upward impulse near another. Call `update(dt)` once per frame with elapsed seconds before updating [caustics](caustics.md) and the [waterline](waterline.md). An update with zero seconds packs queued changes without advancing time. Call `ripples.dispose()` at teardown.

## What changes in each cell

The solver stores the current and previous heights. Their difference divided by the fixed step is the discrete vertical velocity.

- `displace(x, z, radius, metres)` shifts both heights by the same amount, preserving existing velocity to the precision of the two float buffers. On still water the first motion comes from the curvature of the new surface.
- `impact(x, z, radius, strength)` shifts the current height alone. A 0.005 m change at 60 Hz adds 0.30 m/s of vertical velocity before damping and propagation. Recheck strengths when changing the simulation rate.
- Both use a raised cosine with its peak at the centre and a minimum radius of 1.05 cells. A centre between samples produces a smaller peak on the grid. A call returns `true` if an interior height changes. Multiple edits share one packed upload on the next update.

The `displacement` constructor option includes height and curvature in the texture. Both methods also work with the default two slope channels, which leave the visible waterline level.

`heightRange` sets the signed packing limit in metres. A propagating wave can exceed that range internally. At such a cell, input in the same direction has no effect. Opposing input shifts the wave toward the range by the requested amount, stopping at the opposite limit. Check peak absolute values in `ripples.height` when combining several sources.

The [regression test](../spec/ripple-displacement.test.mjs) combines a moving wake with five taps per second for two seconds. At 112 and 192 cells per side the peaks were about 5.93 cm and 6.14 cm. At each resolution the height buffers and packed bytes matched exactly for 60 and 120 Hz display updates with the same 60 Hz simulation.
