# Lane assistance

LaneAssist lets one driver switch between parallel lanes, reserves space for the whole manoeuvre and holds back a pedestrian signal until the crossing clears.

Use it for guided driving in a bus corridor or a busy forecourt. Cruise, queues, route planning and visibility use [ComfortTraffic](traffic-comfort.md) and [Traffic](traffic.md). This opt-in layer keeps one temporary vehicle slot during a lane change. Distances are in metres, speeds in metres per second and time in seconds.

```js
import {LaneAssist, lanePose} from 'saltkit-webgl/lane-assist'

const traffic = new LaneAssist({hz:60, smoothStops:true})
traffic.addLane('bus', [[0,0,0], [0,0,240]])
traffic.addLane('taxi', [[3.5,0,0], [3.5,0,240]])
traffic.pair('bus', 'taxi', {sections:[[20,80],[150,180]]})
traffic.crossing(['bus','taxi'], {at:120, width:6})
traffic.add({id:'shuttle', lane:'bus', distance:22, speed:8})
traffic.drive('shuttle', null, -1)

const sample = {}, pose = {}
function frame(dt, pedestrianButton) {
  traffic.request(pedestrianButton)
  traffic.advance(dt)
  lanePose(traffic.sample('shuttle', sample), 0, pose)
  return traffic.signal === 'red'
}
```

Position the vehicle origin at the rear bumper with its local nose pointing along +Z. Apply the yaw and pitch from the pose. For a centred model add half the length along the pose tangent. Keep the same output objects for every frame. Release the driver with `traffic.drive()` and the network with `traffic.dispose()`.

## Controls and constraints

- Pair two level straight lanes with the same direction, length and start plane. Both directions of the change are then available. Each lane belongs to at most one pair. Horizontal geometry can face any direction. Numeric vehicle ID `-1` is reserved.
- `drive(id, pedal, steer)` holds its inputs. Pass a null pedal for cruise, zero for coasting or a value from -1 to 1 for braking or acceleration. A negative steering request heads toward +X when travelling along +Z. Held steering can retry a blocked gap. The chosen change finishes after release.
- `sections` lists the inclusive distance intervals where a change may start. Allow the full `span` before obstacles. The default length of a change is 22.4 m. The car must be rolling at or above `minMergeSpeed` with space ahead and behind. Pass this threshold in m/s. Its default of `8/3.6` allows changes at 8 km/h in a slow queue. A fixed route, an intersection claim or braking can prevent a change. Replacing a route mid-change returns false.
- The four optional `fade` distances bound the rise and fall of steering trim. The maximum trim defaults to 0.312 m. The spring integrates travelled metres, so a stopped car cannot drift. A quintic curve and its derivative generate position and heading.
- `lanePose(sample, lag, out)` accepts either `sample(id)` or an active `at(i)` result after `view(eye)`. The merge and lateral records are borrowed until the next tick. Estimate substep motion with a small positive lag only on a straight segment. A route involving turns needs its own curve near joins. The nearest-vehicle budget uses lane coordinates.
- One optional `crossing(lanes, {at, width, stop, clear, amber})` manages a shared crossing across any number of lanes. Each participating lane needs a free stop line. Coordinate `at` is measured along each lane. Choose `stop` before the crossing and `clear` beyond it. Width defaults to 5 m and amber to 0.8 s. Keep those barriers under the control of this instance.
- `request(true)` schedules red for the next eligible tick. While amber, a committed vehicle can keep moving to leave the crossing. Wait for red before moving pedestrians. `request(false)` restores green on the next tick. A blocked exit can keep the signal amber.
- `legacy:true` replays the original Traffic approach model. The default approach comes from ComfortTraffic. Keep the same rate and options when restoring a recording.

## Work and checks

A merge attempt scans vehicles on its target lane. The temporary entry participates in both safety calculations and stays out of the visible slots. A pending stop scans participating lanes until secured. Test a narrow gap, cancellation, an occupied crossing and a view budget of one in `node --test spec/lane-assist.test.mjs`.
