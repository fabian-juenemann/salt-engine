# Compact trajectory comparisons

GhostLap stores a bounded pose history and uses binary searches to compare motion by time or by distance.

## Compare two conveyor journeys

This example records a package that stops for inspection. Use elapsed seconds, monotone distance in metres, Euler angles in radians and signed speed in m/s.

```js
import { GhostLap, ghostTime, sampleGhost, validGhost } from 'saltkit-webgl/ghost-lap'

const tape = new GhostLap({ hz: 5, capacity: 64 })
const box = { x: 0, y: 1, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 2 }
tape.take(box, 0, 0)
tape.take({ ...box, z: 4, speed: 0 }, 2, 4)
tape.take({ ...box, z: 4, speed: 0 }, 3, 4)
tape.take({ ...box, z: 8 }, 5, 8, true)
export const record = tape.save(5, [2, 3])
export const pose = {}
if (validGhost(record, 8)) sampleGhost(record, 1, pose)
export const atStation = ghostTime(record, 4)
```

The halfway sample in the first interval has Z = 2. At the repeated four-metre mark the time lookup selects the later sample, 3 seconds.

## Ownership and limits

- `take(pose, time, progress, finish)` copies at most one sample per call and returns whether it wrote. Call at a steady simulation cadence and mark the last sample with `true`. Record an explicit start at zero. Missed intervals after a long jump are skipped. Track the furthest distance reached if the actor can reverse.
- Create the recorder only for a session that can set a record. A passive tour or replay can skip this allocation. The default 4,500 slots use 162,000 bytes for nine Float32 values per pose. At 15 samples per second this covers roughly five minutes. `reset()` reuses the buffer. `save(seconds, splits)` copies a JSON-ready result rounded to four decimal places. An overflow or a recording shorter than two poses retains timing with an empty trajectory.
- Validate a persisted record once with `validGhost(record, length, limits)` before playback. The default limits are 135 m/s average speed, one hour, 4,500 slots and 10,000 absolute units for pose fields. Pass a matching capacity for larger tapes and `splitCount` when the number of splits is fixed. Keep incompatible layouts separate in storage.
- `sampleGhost(record, seconds, out)` interpolates into reusable output using shortest-arc yaw. It returns false for missing samples, negative time and times at or beyond the finish. `ghostTime(record, metres)` returns a clamped time or null. Both searches are logarithmic and need no second physics simulation. The same separation of stored state and display interpolation is discussed in [Snapshot Interpolation](https://gafferongames.com/post/snapshot_interpolation/).

Run `node --test spec/ghost-lap.test.mjs` for angular wrap, stops, malformed records and capacity exhaustion.
