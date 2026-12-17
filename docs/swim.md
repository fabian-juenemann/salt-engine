# Walking into water

`Swim` extends [Walk](walk.md). Use one controller on land and in water, an unparented Y-up camera and a single [Input](input.md) sample per frame. Heights are world-space meters. The controller moves the camera and reports water crossings. Rendering and sound remain independent.

## An 8 x 15 m pool with stairs

This example assumes a configured stage with a camera and canvas. It creates collision geometry, so give the visible pool the same dimensions. The deck is 0.25 m above the water and the bottom is 2.35 m below it. Ten rises of 0.26 m connect them. The deck and floor form the first and last landings.

```js
import { Input } from './engine/input.js'
import { WalkWorld } from './engine/walk.js'
import { Swim } from './engine/swim.js'

const input=stage.own(new Input(stage.canvas,{touch:'split'}))
input.bind('dive',['KeyC','PadButton2','DiveButton'])

const bounds={minX:-4,maxX:4,minZ:-7.5,maxZ:7.5}
const world=new WalkWorld({ground:-2.35,surface:'pool tile'})
function slab(id,x0,x1,z0,z1,top=.25){
  world.block(id,{min:[x0,-2.35,z0],max:[x1,top,z1]},'tile')
}
slab('west',-6,-4,-9.5,9.5)
slab('east',4,6,-9.5,9.5)
slab('north',-4,4,-9.5,-7.5)
slab('south',-4,4,7.5,9.5)
for(let i=1;i<=9;i++){
  const z=7.5-.36*i
  slab('step'+i,-1.3,1.3,z,z+.36,.25-.26*i)
}
slab('left rail',-6.1,-6,-9.6,9.6,1.4)
slab('right rail',6,6.1,-9.6,9.6,1.4)
slab('far rail',-6,6,-9.6,-9.5,1.4)
slab('near rail',-6,6,9.5,9.6,1.4)

const player=stage.own(new Swim(stage.camera,{
  world,bounds,level:0,feet:{x:0,y:.25,z:8.5},
  onCross(underwater){
    stage.canvas.dataset.medium=underwater?'water':'air'
  }
}))
stage.start(dt=>player.update(input.frame(),dt))
```

Walk forward with W, an arrow key, the left stick or the left half of the touch surface. Turn with a drag, IJKL or the right stick. Walk down the center stairs and release movement to float. Hold C or gamepad button 2 to dive. Release to rise, or hold the `jump` action (Space or gamepad button 1) to rise faster. Rise wins if both are held. Swim back to the stairs to walk out. The tall sides need an exit such as steps or a ramp.

A native `<button type="button">Hold to dive</button>` can send the same action. Keeping canvas focus on touch lets a second finger keep steering. This example assumes a dedicated `button` removed with the scene.

```js
const hold=down=>input.set('DiveButton',Number(down))
button.style.touchAction='none'
button.onpointerdown=e=>{
  if(e.button!==0)return
  e.preventDefault()
  button.setPointerCapture(e.pointerId)
  hold(true)
}
button.onpointerup=button.onpointercancel=button.onlostpointercapture=()=>hold(false)
button.onkeydown=e=>{
  if(e.code==='Space'||e.code==='Enter'){e.preventDefault();hold(true)}
}
button.onkeyup=button.onblur=()=>hold(false)
```

## Other shores and tuning

- `level` is a number (default 0) or a function `(x,z) => height | null`. Use null for dry land. A nonfinite sample also means dry. Optional `bounds` restrict water to an inclusive XZ rectangle sampled at the capsule axis. Use `world.block` for solid, swept walls. A water boundary alone allows crossing.
- An oval shore can use `const r=(x,z)=>Math.hypot(.8*x,z)`, `new WalkWorld({ground:(x,z)=>Math.max(-3,.35*(r(x,z)-10))})` and `level:(x,z)=>r(x,z)<=10?0:null`. The sloped floor meets the water at the edge. For tides, read a frame-stable height in the sampler. Keep it cheap because motion may sample after each substep.
- Set `feet.y` for raised decks or to start afloat at `level + floatEye - eyeHeight`. Omitting Y starts on the sampled terrain. `floatEye` defaults to 0.18 m above calm water. Holding dive smoothly lowers the eye toward `diveEye`, initially 0.72 m above the feet. Capsule radius, bob and step clearance limit this tuck. Set `diveEye` equal to `eyeHeight` for fixed posture.
- The controller slows in waist-deep water, keeps momentum and floats without input. `swimSpeed` defaults to 1.55 m/s, with a 20 percent run boost. `diveSpeed` is the submerged descent speed of the capsule, initially 1.35 m/s. `riseSpeed` sets the passive ascent limit, initially 1 m/s. The eye also moves while tucking. The full upright capsule always collides, including under low ceilings. Narrow submerged passages need standing clearance.
- `mode` reports `dry`, `wade` on the bottom, `float` while drifting slowly, `swim` while moving freely, or `dive` while the eye is submerged. `immersion` is the fraction of body height below water. Read `eyeDepth` for signed water Y minus camera Y. Positive means underwater. Both `level` and `eyeDepth` are null outside the water field.
- `underwater` and `onCross(underwater,player)` use a small dead band (at most 1.8 cm each side) to keep near-surface noise from retriggering sound or fog. Events follow the final camera pose once per update. Construction, `teleport`, `sync` and `handoff` seed this state silently. Teleport resets the tuck. Sync retains it. Handoff from another swimmer transfers it within the new clearance.
- `pause()`, `dispose()`, `reducedMotion` and `droppedTime` work as for Walk. Pause input separately. Keep frames under 0.125 s. Long gaps discard excess time. Solid boxes use swept collision. The terrain and water samplers are discrete, so use solid boxes for thin barriers. There is no fluid solver, breath limit or moving-platform attachment.

Run `node --test spec/swim.test.mjs spec/walk.test.mjs` for pool, shore, collision, input and lifecycle checks.
