# Small numeric helpers

Import these pure utilities from `saltkit-webgl/math` when a gameplay or preprocessing module needs no renderer.

| Function | Contract |
| --- | --- |
| `clamp(n, low = 0, high = 1)` | Clamp a finite value to ordered bounds. |
| `lerp(a, b, t)` | Linear interpolation. Values of t outside [0, 1] extrapolate. |
| `ramp(a, b, x)` | Normalize and clamp x between a and b. Equal endpoints define a step. |
| `smooth(a, b, x)` | Cubic smoothstep with the same endpoint convention. |
| `damp(value, goal, k, dt)` | Exponential approach with rate per second k and elapsed seconds dt. For a fixed goal, 30 and 120 steps converge equally over the same duration within rounding. |
| `random(seed)` | Return a deterministic number generator with a 32-bit seed. Keep independent streams per effect. Suitable for procedural visuals. |
| `TAU` and `MiB` | A full turn in radians and 1,048,576 bytes. |

```js
import {random, damp} from 'saltkit-webgl/math'
const rng = random(42)
const wind = damp(0, rng(), 2, 1 / 60)
```

See [definitions](../engine/math.d.ts).
