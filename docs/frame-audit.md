# Measuring delivered intervals

Use one `FrameAudit` per continuous run. Each `tick` accepts a monotonic time in milliseconds. Use `add` for an already measured interval in milliseconds. A background suspension or intentional pause calls for a new run. Include every unexpected hitch during the route. Measure startup separately and record the time until a usable image.

```js
import {FrameAudit, frameAudit} from 'saltkit-webgl/frame-audit'

const run = new FrameAudit(24000)
for (const timestamp of [0, 16.7, 33.3, 83.3]) run.tick(timestamp)
const report = run.report({minFps: 30, tolerance: 2 / 3})
const offline = frameAudit(run.intervals())
console.log(report.max, offline.overTolerance)
```

`samples` counts consecutive intervals. The first timestamp seeds the clock. A capacity of 24,000 covers 100 seconds at 240 Hz. `discarded` counts overwritten entries. `duration`, `budget`, `worstStart` and all percentiles are milliseconds. `fps` uses total delivered intervals divided by elapsed time. `minFps1s` counts completions in each full sliding second, open at the left endpoint and closed at the right. It is null for shorter traces. `overBudget` counts all intervals beyond the exact target. `overTolerance` and `longestRun` use the additional declared tolerance, useful for rounded timestamps.

When the browser runs a callback every refresh but a game only renders on demand, count completed game frames separately. A list of rAF times represents browser scheduling. It does not measure scanout. `stage.afterDraw` times CPU submission. GPU queries resolve later and can arrive in batches. Store each new sample using the counter and ring index, as in [check-pool](../tools/check-pool.mjs). Report query coverage and avoid assigning a query to the same callback that read it. Keep timer collection independent of an intentional 30 Hz pacing experiment.

See [types](../engine/frame-audit.d.ts), [tests](../spec/frame-audit.test.mjs) and [adaptive resolution](./budget.md).
