# Weather, water and materials in Salt

Use these optional modules from an installed Salt SDK. Start with one weather clock, one simulation update per tick and a single owner for each GPU or audio resource. World coordinates use metres, Y up. Durations use seconds and angles use radians. Each recipe assumes the objects named in the host contract are available.

## Host contract

The caller owns a Stage named `stage`, its `scene`, and a Lighting instance named `light` unless the example creates its own. `lean` selects reduced geometry or shading. `reduced` suppresses flashes and camera sway. An AudioContext named `ctx` is created or resumed after user input. For contacts, use X and Z from the cursor hit on the actual terrain. Keep the listener and strike origin in the same coordinate system.

Call `salt_examples` with `gale` or `winter` for complete camera, simulation and sound examples. Use `salt_get` or the CLI to read a recipe and inspect the corresponding module declarations. Examples use external media only where the host supplies it. The basic water, funnel, snow and storm routines work without downloads. The local lab adds an optimized tugboat, trees and ground textures.

## Budget and quality

For a first frame, prepare shaders before motion, limit warm-up to visible effects and retain one shared noise resource. Test camera cuts, rapid pointer input, muted playback, hidden tabs and graphics context restoration. Report the smallest internal render target separately from the canvas. Never interpret a CPU submission time as whole-device utilization. Use hardware GPU timers only where available. Start with a simple profile if capability signals are missing.

The marine scene is an artistic weather simulation. The vessel motion samples a height field and the atmospheric shading is approximate. Use a physics solver for collision dynamics. No neural rendering model or particular GPU vendor is required.

## Recipe index
- `sea-rotate-surge` covers steer a waterspout over a moving sea.
- `sea-five-point-hull` covers follow waves with a hull, foam and bow spray.
- `sea-distance-roar` covers spatialize a moving storm on an audio budget.
- `wake-local-ripples` covers leave short tracks in a local wave grid.
- `storm-volume-density` covers integrate density through a rotating vapor field.
- `boat-route-and-audio` covers synchronize a curved route with a spatial engine and hull sounds.
- `wet-paint-orm` covers transfer packed glTF material detail into metal flakes and rain.
- `storm-common-clock` covers drive illumination, lightning, particles and delayed thunder together.
- `snow-live-deformation` covers drive snow, footprints, drifting and the surface from one bed.
- `snow-traction-sound` covers share snow contacts between tyres, terrain and ice sounds.
- `weather-layered-ground` covers make a wind field visible at ground level and near lamps.
- `instance-static-stand` covers batch repeated trees and props without cloning textures.
- `device-resolution-feedback` covers lower pixel cost only when the frame needs it.

## Steer a waterspout over a moving sea

A moving wind column should disturb the ocean, throw spray and remain aligned with its cloud base.

Use one Vortex and one Swell. Give the same instances to the ocean and the director. Reuse the noise texture from Lighting. Register the effects once. Advance the director once per simulation tick.

```js
import {Vortex} from 'saltkit-webgl/vortex'
import {Swell} from 'saltkit-webgl/swell'
import {StormSea} from 'saltkit-webgl/storm-sea'
import {Funnel} from 'saltkit-webgl/funnel'
import {Supercell} from 'saltkit-webgl/supercell'
import {FoamCrown} from 'saltkit-webgl/foam-crown'
import {VortexDebris} from 'saltkit-webgl/vortex-debris'
import {SeaFront} from 'saltkit-webgl/sea-front'
const vortex = new Vortex({x:14,z:-83,height:34,radius:3.74,topRadius:16,leanX:-7})
const swell = new Swell({height:0})
const sea = new StormSea(light,{vortex,swell,lean})
const opts = {noise:light.noise}
const effects = [new Supercell(vortex,opts),new Funnel(vortex,opts),
  new FoamCrown(vortex,opts),new VortexDebris(vortex,{count:lean?430:1200})]
for(const effect of [sea,...effects]) scene.add(stage.own(effect).mesh)
const ocean = new SeaFront({sea,vortex,swell,effects,wet:1,sun:light.uniforms.saltSun.value})
const launch = () => ocean.launch({z:-76,bearing:Math.PI/2,height:2.86,width:5.7,speed:10.4})
const tick = (dt,frame) => ocean.set(frame).step(dt)
```

The fast path shades one continuous shell. A shared vapor texture enables volume integration. Cost follows screen coverage. Start without debris on constrained devices. A launch replaces the previous crest, so let it leave the shot first.

Check the base at water level and from above. Drag the core across the camera. Set intensity to zero, confirm the effects stop drawing, then restart without new shader programs.

## Follow waves with a hull, foam and bow spray

A ship should roll and pitch at the same time that its bow meets a wave.

Pass a SeaTrail into StormSea at construction. Sample the sea after updating it. Use a world-space hull with the bow facing local positive Z. Keep the spray mesh outside the vessel transform.

```js
import {SeaMotion} from 'saltkit-webgl/sea-motion'
import {SeaTrail} from 'saltkit-webgl/sea-trail'
import {BowSpray} from 'saltkit-webgl/bow-spray'
import {StormSea} from 'saltkit-webgl/storm-sea'
const size = {length:22,beam:8}
const motion = new SeaMotion(size), trail = new SeaTrail(size)
const sea = stage.own(new StormSea(light,{swell,trail}))
const spray = stage.own(new BowSpray({...size,count:720}))
scene.add(sea.mesh,spray.mesh)
const wake = {}
function sail(dt,t,x,z,yaw,speed,windX,windZ){
  swell.step(t)
  sea.update(t,{windX,windZ})
  const s = motion.step(dt,sea,x,z,yaw,speed)
  hull.position.set(x,s.y,z)
  hull.rotation.set(s.pitch,yaw,s.roll,'YXZ')
  Object.assign(wake,s,{speed,windX,windZ})
  trail.update(t,wake)
  spray.update(t,wake)
}
```

Five samples and damped angles approximate a rigid vessel. The optional trail changes the sea shader. This is a visual controller with no rigid-body collision response.

Send a crest broadside and then head-on. Verify the sign of roll and pitch. Stop on flat water and check that the splash instances disappear. Reset motion after teleporting.

## Spatialize a moving storm on an audio budget

Wind and thunder should move with the viewer and with the storm rather than play as one loop.

Create one audio context on a gesture. Use the same StormFront frame as the flash. Distance in metres divided by 343 gives the propagation estimate in seconds. Use a separate continuous voice for the vortex.

```js
import {VortexAudio} from 'saltkit-webgl/vortex-audio'
import {StormAudio} from 'saltkit-webgl/storm-audio'
const thunder = new StormAudio(ctx,{volume:.47})
const roar = new VortexAudio(ctx,{volume:.26})
thunder.start()
roar.start()
function updateAudio(t,frame,distance,pan,intensity){
  thunder.update(frame)
  roar.update(t,{distance,pan,intensity,wet:1,speed:40})
}
const stop = () => { roar.dispose(); thunder.dispose() }
```

Muted or hidden scenes should suspend a private context. Never suspend a shared context for other scenes. Allow output headroom for voices and music. Hardware latency is additional.

Compare a 115 m strike and a 1000 m strike. Expect roughly 2.58 s between their propagation times. Check stereo peaks at both extremes and silence after disposal.

## Leave short tracks in a local wave grid

A small boat crosses a bounded canal or lake and the ripples need to interact with other contacts.

Share one RippleField for the water patch. Move each emitter before updating the grid once. Keep the speed, grid spacing and tick rate within the solver stability limit.

```js
import {RippleField} from 'saltkit-webgl/ripples'
import {HullWake} from 'saltkit-webgl/hull-wake'
const field = new RippleField({size:96,span:12,hz:30,speed:.84,displacement:true})
const wake = new HullWake(field,{length:2.4,beam:1.2,spacing:.2})
function drift(x,z,dt){
  wake.move(x,z,dt)
  if(field.awake) field.update(dt)
}
```

A fixed local grid costs CPU time and texture transfers only while awake. Use SeaTrail for analytical ocean shading. A local wave grid must be connected to the receiving water material.

Compare equal paths sampled at 30 and 120 Hz, cross the sponge border, then stop. Expect a return to sleep. Reset the emitter before reusing it for another boat.

## Integrate density through a rotating vapor field

A translucent funnel looks like overlapping sheets, especially in close-ups.

Generate one repeating 3D density texture at scene setup. Reuse it across funnels. Omit it on constrained devices and supply the shared Lighting noise map for the lighter procedural path.

```js
import {vaporNoise} from 'saltkit-webgl/vapor-noise'
import {Funnel} from 'saltkit-webgl/funnel'
const vapor = lean?null:stage.own(vaporNoise({size:48,seed:421}))
const funnel = stage.own(new Funnel(vortex,{noise:light.noise,vapor}))
scene.add(funnel.mesh)
function tick(t,intensity,flash){
  vortex.step(t,intensity)
  funnel.update(t,{sun:light.uniforms.saltSun.value,intensity,flash,wet:1})
}
```

The 48 cubed density texture is 108 KiB at level zero and about 123 KiB with mipmaps. Ray integration costs more than the fast path at high screen coverage. Procedural noise is generated on the CPU once.

Inspect near, overhead and backlit views. Check the edges in motion, compare median GPU time and verify that the texture owner releases it exactly once.

## Synchronize a curved route with a spatial engine and hull sounds

A boat needs a continuous turn rate, consistent water response and sound tied to speed and impact.

Build a route once in the horizontal XZ plane and move by distance. Feed the same pose to the hull response and sound. Create audio after a user gesture.

```js
import {SeaRoute} from 'saltkit-webgl/sea-route'
import {SeaMotion} from 'saltkit-webgl/sea-motion'
import {HullAudio} from 'saltkit-webgl/hull-audio'
const path = new SeaRoute({points:[[-19,-25],[2,-16],[9,-44],[-22,-55]],speed:2.5})
const motion = new SeaMotion({length:22,beam:8})
const audio = new HullAudio(ctx,{volume:.22})
audio.start()
const voice = {}
function travel(dt,t,sea){
  const p = path.step(dt)
  const pose = motion.step(dt,sea,p.x,p.z,p.yaw,p.speed)
  Object.assign(voice,pose)
  voice.speed = p.speed
  voice.rpm = 380+Math.abs(p.speed)*60
  audio.update(t,voice)
  return pose
}
```

The route and motion object return mutable state. Keep one per vessel. Dispose audio and route on exit. A visible physical engine model still requires a separate propulsion simulation.

Traverse the closing seam. Verify continuous heading and stable speed. Compare engine idle, slam and silence after mute.

## Transfer packed glTF material detail into metal flakes and rain

A detailed vehicle loses roughness, wet highlights or metal when its glTF materials are replaced.

Reuse the original textures. Read a packed occlusion, roughness and metallic texture once when the texture object is shared. Use UV space on a moving hull and choose just one wet surface response.

```js
import {gltfCoat} from 'saltkit-webgl/gltf-coat'
import {flakeCoat} from 'saltkit-webgl/flake-coat'
import {rainFilm} from 'saltkit-webgl/rain-film'
const maps = gltfCoat(sourceMaterial)
const paint = flakeCoat({...maps,wet:false},{strength:.08,gloss:.12,wetness:0})
const finish = lean?paint:rainFilm(paint,{uv:true,strength:.72})
const material = light.surface(finish)
light.uniforms.saltWet.value=.65
light.uniforms.saltRain.value=.7
```

This bridge expects static materials sharing a UV set and transform. Anisotropic normal scale, separate UV channels and animated UV transforms need explicit hooks. The shader adds work on covered pixels. Keep source textures leased until the replacement materials leave the scene.

Inspect dry and wet paint in motion. Confirm a single sampler for packed ORM. Check for normal seams at UV boundaries and stable distant highlights at reduced internal resolution.

## Drive illumination, lightning, particles and delayed thunder together

A storm must feel spatial and timed across materials, sky and audio.

Create the lamp before Lighting and bind the sky once. Use the same StormFront frame for light and sound. Relative strike coordinates are measured from the listener. Set reducedMotion from user preference to suppress the flash.

```js
import {StormFront} from 'saltkit-webgl/storm-front'
import {StormLight} from 'saltkit-webgl/storm-light'
import {stormSky} from 'saltkit-webgl/storm-sky'
import {SkyBolt} from 'saltkit-webgl/sky-bolt'
import {Lighting} from 'saltkit-webgl/lighting'
const front = new StormFront({initial:'thunderstorm',radius:620,reducedMotion:reduced})
const key = new StormLight({power:6.5,elevation:.32})
const light = stage.own(new Lighting({lamp:key}))
const sky = stage.own(light.sky({stars:false}))
const clouds = stage.own(stormSky(sky.material,{cloudAltitude:85}))
const bolt = stage.own(new SkyBolt({width:.39}))
stage.scene.add(sky,bolt.mesh)
const origin = {x:0,z:0,height:99}
function weather(dt,t,audio){
  const f = front.step(dt)
  origin.x = stage.camera.position.x
  origin.z = stage.camera.position.z
  light.setTime(t)
  light.uniforms.saltRain.value = f.rain
  key.update(f)
  clouds.update(f,f.cloud)
  bolt.update(f,origin)
  audio?.update(f)
}
```

Use the optional maritimeSkyGLSL in the sky shader slot for an open ocean. A full sky shades many pixels. Control its cost through the internal pixel budget. Audio needs a user gesture.

Switch to calm, then back to thunderstorm. Check zero flash in reduced motion, strike bearing, timing in metres divided by 343 and silence while hidden.

## Drive snow, footprints, drifting and the surface from one bed

An artist or a player should shape the terrain and immediately reveal the ice below it.

Attach one mutable bed to one cover. Feed world x and z from ground hits. Reset each path on pointer down or teleport, then update only dirty areas after the fixed weather step.

```js
import {SnowBed} from 'saltkit-webgl/snow-bed'
import {SnowCover} from 'saltkit-webgl/snow-cover'
import {SnowBrush} from 'saltkit-webgl/snow-brush'
import {SnowWalk} from 'saltkit-webgl/snow-walk'
import {SnowClock} from 'saltkit-webgl/snow-clock'
import {SnowDrift} from 'saltkit-webgl/snow-drift'
const bed = new SnowBed({size:13,cells:lean?160:240,base:-.18,ice:.18,depth:.18})
const cover = stage.own(new SnowCover(bed,light,{skirt:.18}))
stage.scene.add(cover.mesh)
const path = new SnowWalk(bed,{stride:.48,depth:.08})
const brush = new SnowBrush(bed,{mode:'sweep',radius:.36,depth:.20})
const clock = new SnowClock(bed,{drift:new SnowDrift(bed),period:.25,maxCatchup:.5})
function tick(dt,windX,windZ){
  clock.step(dt,{windX,windZ,snowfall:.000011})
  return cover.sync()
}
```

Terrain memory and triangle count scale quadratically in cells. Keep dense snow near the viewer and use a cheaper static mesh farther away. Avoid simulating missed hours when returning to the tab.

Follow the same path with few and many pointer events, then call sync again with no changes and expect zero updated vertices. Check volume and bed height before and after the edit.

## Share snow contacts between tyres, terrain and ice sounds

Traction and audio should follow the actual terrain a wheel or character touches.

Sample before pressing the surface. Trigger one crack on entry to exposed ice at a meaningful load. Spawn sounds only when the context is running and enforce a short cooldown.

```js
import {SnowRoad} from 'saltkit-webgl/snow-road'
import {iceCrack} from 'saltkit-webgl/ice-crack'
const road = new SnowRoad(bed)
const sample = {}
let next = 0
function press(x,z,t,ctx){
  const hit = road.sample(x,z,sample)
  if(hit.ice>0 && hit.snow<.006 && t>=next && ctx?.state==='running'){
    iceCrack(ctx,ctx.destination,{thickness:hit.ice,volume:.17})
    next=t+.3
  }
  road.contact(x,z,{radius:.12,depth:.025,compact:.76})
  return hit
}
```

The returned contact is reused. Copy it to keep a history. Avoid a new audio voice for every wheel every frame.

Compare bare ice, compressed snow and the underlying road. Verify the visual indentation matches the contact location.

## Make a wind field visible at ground level and near lamps

Wind needs visible motion cues and lamps need depth in blowing snow.

Place local scattering on the emitter. Use a single shared gust vector throughout flakes, loose snow and warm mist. Pass the drawing buffer height each frame.

```js
import {Spindrift} from 'saltkit-webgl/spindrift'
import {HaloVolume} from 'saltkit-webgl/halo-volume'
const drift = stage.own(new Spindrift({count:80,radius:9}))
const halo = stage.own(new HaloVolume({position:lampPoint,radius:.9,color:0xff9f50}))
stage.scene.add(drift.mesh,halo.mesh)
function update(t,windX,windZ,snow){
  drift.update(t,{windX,windZ,intensity:snow,ground:.2,pixels:stage.dimensions.y})
  halo.update(t,{windX,windZ,intensity:.4+snow})
}
```

Use local volumes only where they are visible. A transparent mesh can shade the same pixels repeatedly when very close to the camera.

Check parallax on a lateral move and overlap against the opaque lamp. Toggle the drift to verify the GPU cost.

## Batch repeated trees and props without cloning textures

A backdrop contains many copies of one static, multi-part model.

Use the same model lease for every placement in a spatial group. Supply the catalog bounds and desired world height in metres. Keep the original buffers alive until all groups release them.

```js
import {modelStand} from 'saltkit-webgl/model-stand'
const placements = [{x:2,y:0,z:-5,height:7,yaw:.72},{x:4,y:0,z:-6,height:6}]
const stand = stage.own(modelStand(actor.root,entry.bounds,placements))
stage.scene.add(stand.group)
```

Batch per spatial region. One enormous batch can defeat frustum culling. Animated skins need a separate rig.

Count draws for one and many repeated placements. Check feet on terrain and confirm that removing one stand keeps other stands intact.

## Lower pixel cost only when the frame needs it

A custom render loop needs a bounded internal resolution without an engine-imposed frame ceiling.

For Stage use its adaptive option. In a separate loop pass measured frame intervals and available CPU and GPU timings. Apply a changed scale only at a frame boundary.

```js
import {ResolutionBudget} from 'saltkit-webgl/runtime'
const budget = new ResolutionBudget({target:44,minScale:.62,maxScale:1})
const sample = (ms,gpu,cpu,refresh) => budget.sample(ms,gpu,cpu,refresh)
```

A target is a policy input. A browser, display, thermal limits or a busy main thread can prevent it from being met. Resizing re-creates dependent render targets.

Record minimum and maximum drawing-buffer size, p99 and longest frame, then compare against fixed native resolution at the same camera pose.

## Sources and permissions

The package notice and the gale example credits contain third-party permissions and attribution. They cover the specified components only. The local media library is separate from the SDK archive.
