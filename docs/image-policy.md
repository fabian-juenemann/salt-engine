# Image scheduling for an unknown browser

Use a single device budget per renderer and share a bank between the active scene and the next one. This is the policy used in Heimwärts, Nordflug and Küstenwald. It does not depend on brand or driver strings.

```js
import { features } from 'saltkit-webgl/capabilities'
import { DeviceBudget } from 'saltkit-webgl/device-budget'
import { ImageBank } from 'saltkit-webgl/image-bank'
import { imagePolicy } from 'saltkit-webgl/image-policy'

const { canvas, renderer, dimensions } = stage
const gl = renderer.getContext()
const caps = features(canvas, {context:gl})
const budget = stage.own(new DeviceBudget(caps, {
  width:dimensions.x, height:dimensions.y, targetFps:36, pressure:true
}))
const bank = stage.own(new ImageBank({
  bytes:budget.limits.textureBytes, ...imagePolicy(budget,caps)
}))
stage.onActivity = live => budget.setActive(live)
stage.afterDraw = s => {
  budget.usage({texture:bank.pool.used + bank.pool.reserved})
  budget.frame(s,gl)
}
```

Compose existing callbacks if the stage already has a lifecycle handler. The app supplies its own geometry and audio estimates. A budget is a scheduling limit. Decoded pixels retained for recovery, driver allocations and the rest of the tab can take additional memory.

1. With unknown thread count, data saving, low profile or at most two reported GiB, allow one load at a time. Missing RAM with many reported cores permits at most two, and only one worker.
2. With at least eight reported threads and eight GiB, allow up to three jobs and two workers. An extra load can use the main decoder. A queue always permits one necessary request. Use `budget.canLoad` and `limits.preloads` before optional work.
3. Reassess whenever a job starts. Active CPU pressure, insufficient headroom or memory pressure reduce concurrency. Worker failure falls back to the same bytes. Inspect `bank.decodeReport()` for transfers and errors. End every lease and dispose the bank. Idle workers retire after eight seconds.
4. For a changing light rig, call `warmDevice` with the destination lights present and `shadows:true` when the next draw uses shadows. Target the actual pass. The flag is restored before a pending compile resolves. Driver specialization and first shadow allocation can still affect the first draw.
5. Check every transition, including jumps over intermediate chapters. On a tight device reduce map dimensions before reserving both scenes. Count the geometry of `stream.incoming` while it is ready. Image memory shared by two leases is billed once by the pool.

Use `node tools/check-cadence.mjs run-name` from the development checkout to record the full 110-second trajectory. The report lists long intervals and individual handovers. Do not equate percentages of a frame budget with system utilization. Prefer [WebGL memory estimates](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices#budget_vram_conservatively) and [time measurements](https://developer.playcanvas.com/user-manual/optimization/mini-stats/) over renderer models.
