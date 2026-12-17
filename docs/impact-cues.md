# Impact cues

Record a fixed-step physics take once and replay its contacts as timed sound events, surface rings and reversible camera motion.

## A coin spinning into a tray

Use a dedicated physics world. The bake advances it synchronously. An existing stage can own the returned PoseTrack. Assume the display object is named `coin`.

```js
import {Physics} from 'saltkit-webgl/physics'
import {bakeImpacts,ImpactRings} from 'saltkit-webgl/impact-cues'

const sim = new Physics({hz:60,threshold:.5})
sim.add({shape:'plane'})
const body = sim.add({shape:'cylinder',radius:.1,height:.02,mass:.08,
  position:[0,.78,0],angularVelocity:[1.2,0,3]})
const {poses,hits} = bakeImpacts(sim,[body],{seconds:3,maxBytes:65536})
sim.dispose()
stage.own(poses)
const waves = new ImpactRings(hits,{count:2,speed:1.6})
stage.use(() => {
  const t = stage.time % 3
  poses.sample(t).read(0,coin.position,coin.quaternion)
  waves.seek(t)
})
```

`bakeImpacts` records full ticks up to `seconds`, rounding down to the last complete step. It rejects a pose budget that would overwrite the beginning. Pose storage uses 29 bytes per item per sample, eight bytes per timestamp and a staging frame. Copied impact events are separate and default to at most 2,048. `interval` is the minimum time between accepted contacts across selected bodies, 0.032 s by default. Positions are sampled body centres. `dropped` reports simulation seconds lost to substep limits and `omitted` counts events beyond the hit limit. Existing world callbacks still run. Dispose the world when done.

`ImpactRings` borrows sorted contacts. `seek(worldTime, still)` updates a reused array of Vector4 values with XZ centre, radius and strength. Give `rings` to a surface shader and use the fourth component to ignore inactive slots. Up to 64 slots are supported. Each sample finds the newest contact by binary search. `still:true` clears strength without discarding history.

## Map contacts to a retimed shot

```js
import {TimeTrack} from 'saltkit-webgl/time'
import {impactTimes,ImpactCamera} from 'saltkit-webgl/impact-cues'

const track = new TimeTrack([{at:1,world:.35,sound:.7}])
const cues = impactTimes(track,hits,0,6)
const cameraPulse = new ImpactCamera(stage.camera)
stage.use(() => {
  const first = cues[0]
  cameraPulse.seek(first ? stage.time - first.at : -1,.25)
})
```

`impactTimes(track,hits,start,end)` maps each event to its first crossing in the monotone world clock, excluding the start and including the end. The output contains `hit`, seconds relative to start and `soundScale`. Schedule these once in a Director clip. Keep one-shot sounds separate from scrubbing. This setup operation takes 26 bisection steps per contact and changes its current borrowed frame.

Apply `ImpactCamera.seek(elapsed,strength,distance)` after the base pose. A negative elapsed time or strength zero removes the effect. The optional distance controls forward travel. Disable camera motion for reduced-motion preferences. No effect is active until explicitly sampled.

Run `node --test spec/impact-cues.test.mjs spec/replay.test.mjs`. Inspect the first and last samples and reverse over a contact. For the camera transform conventions see [Three Object3D](https://threejs.org/docs/pages/Object3D.html).
