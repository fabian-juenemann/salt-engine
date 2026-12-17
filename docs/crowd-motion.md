# Looping routes and gestures

Drive synchronized oval routes, foot contacts and local social cues from an absolute clock, including after a replay seek.

## A pair of skaters

This optional module evaluates lightweight rows without creating meshes or clocks. Both skaters use the same pace along one reference lane and cover different distances in the curves.

```js
import {walkLane,advanceLane,contactClock} from 'saltkit-webgl/crowd-motion'

const pair = [2.4, 3.6].map(r => walkLane({
  end:12, centre:4, r, guide:3, period:36,
  span:8, slow:.16, stride:1.55, beats:4, amplitude:.35
}))
const clock = contactClock({offset:0})
function place(seconds, figures) {
  pair.forEach((lane,i) => {
    advanceLane(lane,seconds)
    figures[i].position.set(lane.x,0,lane.z)
    figures[i].rotation.y = Math.atan2(lane.sin,lane.cos)
    figures[i].userData.phase = clock.posePhase(lane.phase)
  })
}
```

`walkLane(options)` constructs an oval along X with turn centers at `±end` and lateral coordinate `centre`. Distances are world units and durations are seconds. Defaults are `end=20`, `centre=0`, `side=1`, `r=1`, `guide=r`, `period=90`, `stride=1.2`, `height=1`, `delay=0` laps, `offset=0` cycles, `beats=8`, `amplitude=0`, `slow=.25` and `span=πr/2+2.5`. Set `side=-1` to mirror the route. The solver rounds the stride count and adjusts row height for a closed loop. Use that returned scale for planted shoes.

`advanceLane(row,seconds)` writes position, heading sine and cosine, turn, speed and phase. A positive lane radius and non-overlapping turn windows are required. Moderate pace variation keeps distance monotone. These are geometric paths. Handle crowd avoidance and terrain independently.

## Foot support

`contactClock({sample:.125,contact:.11,offset:1/6})` retimes two equal half cycles. When preparing a [pose atlas](crowd-pose.md), call `bakePhase(frame/steps)` to sample the source clip. During playback `posePhase(row.phase)` supplies the inverse map including the offset. Include `glsl` in the vertex header and call `posePhase(cycle)` on the same unshifted cycle. For other support timing choose a sample and a contact strictly between 0 and .5.

`laneFoot(row,forward,out,index,phase,lead,lateral=0)` writes a signed normalized vec4 into a 16-bit instance column. Supply the interpolated forward support point in rig space, the shifted physical phase for that foot and the forward station at contact. Add half a cycle for the other foot. `lateral` is the remaining correction across the shoe. The rolling support interval assumes toe release at phase .61. Keep each translation within one world unit. Larger values saturate.

Include `laneFootGLSL` for `footDelta(localXZ,arc,vec2(width,height))` and `footRotationDelta(arc)`. Add the weighted position delta to the foot, easing its weight to zero up the leg. The rotation helper returns the correction relative to identity. A positive fourth component encodes a backward orientation. Reuse that decoder for the shoe shadow.

## Encounters and expression

`LaneSweep(threshold=128)` indexes rows by X once per update. It keeps small groups in original order. After `update(rows)`, `window(lo,hi)` returns the same object with candidate bounds `[start,end)` into `rows`. Below the threshold the entire list is a candidate. `passingGlance(row,sweep)` applies heading, side, lateral separation, turn and partner checks. A raw array works too. Sorting costs O(n log n) in the usual case. Dense groups sharing one X coordinate can still require quadratic work. This effect is an acknowledgement between walkers, with no collision response.

```js
import {gestureCues,LaneSweep,passingGlance} from 'saltkit-webgl/crowd-motion'

const sweep = new LaneSweep()
const cue = gestureCues({wave:[[0,.3,.8,1.1]], nod:[[1,1.1,1.15,1.4,.4]]})
function sample(rows, seconds) {
  sweep.update(rows)
  for (const row of rows) {
    cue(row,(seconds + row.offset*4) % 4)
    row.look = passingGlance(row,sweep)
  }
}
```

`gesturePulse(t,a,b,c,d)` uses smooth attack and release. `gestureCues(channels)` compiles named event arrays with attack start, attack end, release start, release end and optional weight 1. Calling the returned function overwrites those keys on the target row. Overlapping weights add and can exceed one.

## Checks

Run `node --test spec/crowd-motion.test.mjs spec/quay-people-motion.test.mjs`. Compare both shoes and pose phase immediately before and after the loop. Check the same times in reverse order. A contact sound should stay aligned even when the actor is behind the camera.
