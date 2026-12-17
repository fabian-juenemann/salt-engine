# Traffic command replay

TrafficReplay records changes to the driver's controls and pedestrian signal, then reconstructs a running LaneAssist fleet with a small JSON checkpoint.

Use this optional module for save games or repeatable traffic tests. The archive grows with changes in input. The [pose recorder](physics.md) is a better fit for scrubbing a short clip instantly.

```js
import {LaneAssist} from 'saltkit-webgl/lane-assist'
import {TrafficReplay} from 'saltkit-webgl/traffic-replay'

function start() {
  const net = new LaneAssist({hz:60, seed:18, smoothStops:true})
  net.addLane('shuttle', [[0,0,0],[0,0,210]])
  net.crossing(['shuttle'], {at:95})
  net.add({id:'bus', lane:'shuttle', distance:20, speed:8})
  return new TrafficReplay(net, {ids:['bus'], version:1})
}

let live = start()
live.drive('bus', .5)
live.request(true)
live.advance(1/30)
const json = JSON.stringify(live.snapshot())

async function restore(json, signal) {
  const candidate = start()
  let keep = false
  try {
    keep = await candidate.replay(JSON.parse(json), signal, {maxTicks:216000})
    if (keep) {
      live.dispose()
      live = candidate
    }
    return keep
  } finally {
    if (!keep) candidate.dispose()
  }
}
```

## Recording

Start with a populated [LaneAssist](lane-assist.md) before its first tick. Pass a fixed list of IDs, including every vehicle once. The default order is the sequence of numeric IDs from zero to vehicle count minus one. The recorder owns the fleet. Use it as the sole writer until disposal.

- `drive(id, pedal, steer)` and `request(red)` return false on invalid input. A null pedal holds cruise. The recorder rounds pedal input to eighths and steering to -1, 0 or 1. Call `drive()` to release. Changes on the same tick collapse to the last state. A pending command survives saving even before the next tick.
- `advance(dt)` advances the fleet with fixed steps and returns residual seconds for `lanePose`. At most eight steps run per call by default. Display frames may run faster or slower. Query the visible slots on `live.traffic` after the update.
- `read()` scans every vehicle to compute a 32-bit consistency check, mean speed in km/h and counters. Keep it off the render path. `snapshot()` includes the check, version, tick count, remaining seconds, signal change ticks and a copy of command rows. Each row stores tick, vehicle slot, pedal eighths and steering. Slot -1 releases the driver.
- `dispose()` releases the recorder and its traffic. A saved snapshot is independent.

## Restoring

Recreate exactly the same lanes, vehicle order, tick rate, seed, options and starting conditions. Increase `version` if these change. A missing version denotes version 1. Use `validTrafficReplay(data, {vehicles, hz, maxTicks})` to check the shape first. Set a tick budget and limit input bytes when accepting outside data. The default tick limit is the largest safe integer.

Use `replay(data, signal, {maxTicks})` on a fresh instance. Leave it exclusively to the replay until completion. The operation yields after about six milliseconds, checking the time every 128 ticks. It returns false for invalid data, incompatible version, excess ticks or a divergent final hash. An [aborted signal](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/throwIfAborted) rejects the promise. Keep the current world running until the candidate succeeds.

Reconstruction costs the original number of simulation ticks. The hash checks selected, quantised state and can miss changes. It provides no authentication. Restore unrelated camera, weather and input settings separately. Dropped wall time belongs to the original session.

Run `node --test spec/traffic-replay.test.mjs spec/lane-assist.test.mjs` to compare update rates, interruption, expired budgets, historical versions and saves inside a lane change.
