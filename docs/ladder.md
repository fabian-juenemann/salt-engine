# Climbing between two levels

`Ladder` takes control of one [Walk](walk.md) or [Swim](swim.md) for a short climb. Enter from either side. The view keeps its heading and pitch while stride, lean and a tucked swimming pose ease away. The component adds no geometry, event listeners or animation loop.

## Poolside example

Use a stage with a camera and canvas, plus a native `<button id="ladder" hidden>Climb</button>`. The floor is 2.35 m below the water. A narrow box makes the ladder solid during ordinary walking and swimming.

```js
import { Input } from './engine/input.js'
import { WalkWorld } from './engine/walk.js'
import { Swim } from './engine/swim.js'
import { Ladder } from './engine/ladder.js'

const world=new WalkWorld({ground:-2.35})
world.block('deck',{min:[4.25,-2.8,-8],max:[8,.25,8]},'tile')
world.block('rails',{min:[3.916,-1.715,-.31],max:[4.458,1.063,.31]})

const input=stage.own(new Input(stage.canvas,{touch:'split'}))
input.bind('climb',['KeyE','PadButton3'])
const rig=stage.own(new Swim(stage.camera,{
  world,radius:.19,feet:{x:3.72,y:-1.44,z:.12},
  level:(x,z)=>x<4.25&&Math.abs(z)<8?0:null
}))
const ladder=stage.own(new Ladder(rig,{
  bottom:[3.63,-1.44,0],top:[4.78,.25,0],pass:['rails']
}))

const button=document.querySelector('#ladder')
let shown
button.onclick=()=>{
  stage.canvas.focus({preventScroll:true})
  ladder.start()
}
stage.own({dispose(){button.onclick=null}})
stage.start(dt=>{
  input.frame()
  if(input.pressed('climb'))ladder.start()
  if(!ladder.update(dt))rig.update(input,dt)
  const way=ladder.available
  if(way!==shown){
    shown=way
    button.hidden=!way
    if(way)button.textContent=way==='down'?'Climb down':'Climb up'
  }
})
```

- Supply world-space foot positions as XYZ triples or points. Both anchors must clear every box. The upper one needs support. The lower one may float in sufficiently deep water. For a calm exit use `waterLevel - eyeHeight + floatEye`.
- `available` is `'up'`, `'down'` or `null`. The nearer anchor must be within `reach` horizontally and vertically, each 0.95 m by default. `start()` checks again and returns a boolean. Only one ladder may claim a rig at a time.
- `update(dt)` consumes seconds and returns true through the final climb frame. For several ladders use `if(!ladders.some(l=>l.update(dt)))rig.update(input,dt)`. Pause the rig or suspend the stage to freeze the climb. An external teleport takes precedence.
- The approach aligns with the entry. The main path rises vertically above the lower anchor and crosses horizontally to the upper anchor, or runs in reverse. Only these two legs skip the IDs in `pass`. Other actors still collide with the rails.
- If a new obstacle cuts off the route, `returning` indicates a retreat. If neither way is clear, `blocked` indicates a wait. After a successful `cancel()`, keep calling `update(dt)` to retrace the path smoothly. Cancellation returns false when the path is obstructed, the request is already pending or the rig is inactive. A new obstacle during a requested retreat pauses it.
- Use `rig.teleport(...)` for a deliberate cut to another location. `dispose()` releases ownership synchronously. It tries the approach, the current pose and a reachable exit in order. If all three are obstructed, the rig reports `stuck`. Move it to a clear spawn before resuming.

## Cost and limits

The default `speed` is 1.55 m/s averaged over a leg. Each nonzero leg takes at least 0.16 s. Smooth acceleration and braking give a peak of 1.5 times the average. Like Walk, the controller accepts at most 0.125 s of motion per call.

An inactive update takes constant work. Distant ladders skip collision and terrain queries. A nearby ladder filters world boxes to its approach and climb area once per world revision. It tests that subset along up to five straight legs. For large worlds, index both anchors by walking sector and check nearby candidates. Keep the active ladder and both landings loaded until the climb ends. See [streaming](streaming.md).

On one Node 24 run with 64 static boxes, two near the path, the median of five batches of 25,000 active updates was about 0.0005 ms per call without rendering. Moving any box invalidates the region and requires another scan. Adding Ladder to an existing Swim bundle cost about 1.9 kB gzip with minified ES2022 and external Three.js.

The capsule sweeps cover the full length of each leg against boxes. Terrain callbacks are sampled at intervals of at most 6 cm up to 256 intervals per leg. Use boxes for thin barriers. The path assumes static, upright landings. Moving platforms, hand animation and coordination between multiple people on a ladder belong to the game.

Run `node --test spec/ladder.test.mjs` for both directions, camera continuity at 8 to 240 Hz, irregular timing, obstructions, ownership and recovery.
