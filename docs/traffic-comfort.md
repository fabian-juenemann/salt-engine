# Smooth traffic stops

Use `ComfortTraffic` for vehicles that approach a light, a queue or a route end. It extends [Traffic](traffic.md) and keeps its fixed clock, right of way and lane reservations. One world unit here is one metre.

```js
import {ComfortTraffic} from 'saltkit-webgl/traffic-comfort'

const road = new ComfortTraffic({
  hz: 60, smoothStops: true, coast: 2.1, jerk: 3.3, headway: 0.9, gap: 2
})
road.addLane('quay', [[0, 0, 0], [110, 0, 0]], {limit: 12})
road.add({id: 7, lane: 'quay', distance: 20, length: 4.5, speed: 10})
const armed = road.barrier('quay', 80)
const pose = {}
for (let tick = 0; tick < 600; tick++) {
  road.advance(1 / 60)
  road.sample(7, pose)
}
if (armed) road.barrier('quay')
```

Check `armed` before displaying red. A rejected line overlaps occupied or reserved space. Wait for clearance and try again. In the example the rear bumper stops at 73.5 m, leaving the nose at 78 m and a 2 m gap. Continue advancing after clearing the line to pull away. In a game, pass elapsed seconds to `advance` once per frame. Use `dispose()` when unloading.

## Choose a driver

| Option | Default | Effect |
| --- | --- | --- |
| `smoothStops` | `false` | Enable earlier braking, a finite roll to zero and extra queue clearance. Existing traces use the original controller by default. |
| `coast` | 2.1 m/s² | Desired deceleration. The driver caps it at `braking` and uses at most 0.6 seconds of `jerk` for planned stops. |
| `jerk` | 3.9 m/s³ | Desired maximum change in acceleration per second. A smaller value requires more preview distance. |

- A planned stop can be a red light, a route end, a dead end, a blocked exit or a slow queue. Preview extends one lane ahead on an unambiguous or explicitly planned link with a single incoming road. A committed turn can still finish after a closure.
- With smoothing enabled, following uses `headway + 0.3` seconds for speed matching, up from `headway + 0.1`, and anticipates 0.2 seconds of closing speed. A stationary queue aims for about 0.25 m beyond `gap` per follower. Allow space for this when placing a crossing. The setting affects moving traffic too.
- Sudden hazards, contested merges, tight initial spacing and short approaches can exceed the jerk target. A safe movement proposal from the lane solver is always an upper bound. An accepted late red can still trigger a hard brake. This is a game simulation of spacing along lanes.
- Store `smoothStops`, the other driver settings, seed, lane order and the tick of each input with a replay. Preserve `false` for older traces. Use the same logical `hz` and check `stats.droppedTime`. The draw rate can vary. Reconstruct from the start or an application checkpoint that preserves controller state. A pose alone omits acceleration and reservations.

## Measure the stop

Read speed once per logical tick. At 60 Hz, acceleration is `(speed - previousSpeed) * 60` and jerk is `(acceleration - previousAcceleration) * 60`. Initialize acceleration to zero. Accumulate `stats.hardBrakes` after each advance. This counter detects emergency interventions and can remain zero during a visibly rough stop.

The following CPU traces use the example settings over 45 simulated seconds. The four-car case extends the lane to 210 m, puts the line at 180 m and starts the cars at 120, 100, 80 and 60 m. Rest means the first zero speed that persists through the trace. The final roll begins when speed first falls below 0.03 m/s.

| Observation | Default driver | With `smoothStops` |
| --- | ---: | ---: |
| Lead car peak absolute jerk | 187.0 m/s³ | 3.3 m/s³ |
| Lead car time to rest | 6.73 s | 8.30 s |
| Fourth car time to rest | 33.10 s | 16.03 s |
| Fourth car final roll | 16.88 s | 0.30 s |

The lead car brakes earlier and takes longer to arrive. The followers settle sooner. These measurements describe this fixture. Run `node --test spec/traffic-comfort.test.mjs` to check spacing, jerk, rest, emergency stops and deterministic replay.

## Implementation notes

The low-speed controller accounts for the fact that the lane solver advances using the new speed. It models future speeds by `v(k) = v(0) * (1 - k/N)²`, solves for the remaining tick count from the available distance and applies only the next step. It replans from live positions without allocating or storing future samples. The response and clearance constants are tuning choices for game traffic.

The [IDM description](https://traffic-simulation.de/info/info_IDM.html) explains modelling a red light as a stationary obstacle. [SUMO's EIDM guide](https://sumo.dlr.de/docs/Car-Following-Models/EIDM.html) discusses jerk reduction in car following. These are conceptual references. Salt uses its own discrete controller and has no runtime dependency on either simulator.

