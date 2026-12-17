# Lighting and loading fish schools

Use `saltkit-webgl/school-effects` to share underwater lighting across procedural schools and swap in detailed moving models without interrupting their trajectories.

## A hatchery feeding station

The hatchery has a [stage](runtime.md) with a camera aimed at a tank. One sensor near the feeder creates expanding disturbances. The dense stock uses procedural bodies and an optional pose cache. Moving the sensor changes both the luminous pulse and the avoidance response.

```js
import { Vector3 } from 'three'
import { FishSchool } from 'saltkit-webgl/flock'
import { Underwater } from 'saltkit-webgl/underwater'
import { DiveField } from 'saltkit-webgl/dive-effects'
import { schoolPoseRenderer, shadeSchool } from 'saltkit-webgl/school-effects'

const sea = stage.own(new Underwater({level:2, depth:5}))
const field = new DiveField(sea,{slots:2})
const cacheRenderer = schoolPoseRenderer(stage)
const stock = stage.own(new FishSchool({
  count:384, size:.18, radius:2.1, sectors:16, cacheRenderer
}))
shadeSchool(stock,field,{reflectionLayer:6})
stage.scene.add(stock.root)
const sensor = new Vector3(1.7,-.1,.4)
function feed() {
  const local = stock.root.worldToLocal(sensor.clone())
  if (stock.disturb(local,.9)) field.emit(sensor)
}
stage.use(({time,camera,dimensions},dt) => {
  sea.seek(time)
  field.update(dt,.4)
  stock.setLight(sea.direction,1,0)
  stock.update(dt,camera,dimensions.y)
})
feed()
```

## Optional detailed animals

Use a separate small [FishSchool](flock.md) for close trajectories. Each URL must satisfy the [fish-kit mesh contract](swim-school.md). The application supplies the model, camera and the same lighting as the tank. The following extension uses a local asset and loads the Meshopt decoder only for this group.

```js
import { Lighting } from 'saltkit-webgl/lighting'
import { loadSchoolModels } from 'saltkit-webgl/school-effects'

const light = stage.own(new Lighting({haze:0}))
const pair = stage.own(new FishSchool({count:2, size:.52, radius:1.55}))
shadeSchool(pair,field,{reflectionLayer:6})
stage.scene.add(pair.root)
const actors = stage.own(loadSchoolModels(stage,pair,[
  {url:'./stock.glb', indices:[0,1], bitmap:1}
],{
  light,sea,replace:true,reflectionLayer:6,
  meshopt:async () => (await import('three/addons/libs/meshopt_decoder.module.js')).MeshoptDecoder
}))
stage.use(({camera,dimensions},dt) => {
  pair.update(dt,camera,dimensions.y)
  actors.update(camera,dimensions.y)
})
```

- Call `shadeSchool(school,field,options)` once before rendering. It patches each shared material variant, removes duplicate local haze and moving light bands, and borrows [DiveField](dive-effects.md) uniforms. Use `wakeDensity` to tune wake attenuation. `reflectionLayer` adds only body meshes to the reflection. The procedural sector selection still follows the primary view.
- Pass `schoolPoseRenderer(stage)` only as `cacheRenderer` to dense schools. Reuse it for that stage. The adapter exposes private pose scenes for cleanup on [context loss](https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/isContextLost). It preserves the renderer's public methods. The underlying [FishSchool](flock.md) falls back to direct instancing without supported floating-point targets. Small schools can omit the option.
- `loadSchoolModels(stage,school,entries,options)` groups indices by URL request. Give each index to one entry and group all animals of a species together. `replace:true` requires full coverage. The first successful update disables the original body layer masks while preserving the wake. Disposal restores those masks. With the default `replace:false`, the caller controls procedural visibility. Use it with trajectories whose procedural bodies are already hidden.
- `actors.ready` resolves to true after all groups load and warm up, or false on cancellation or failure. Inspect `actors.stats.error`. Keep advancing the school once per step. `actors.update(camera,height,{low,reflect})` samples its current clock. Set `reflect:true` for a secondary camera to keep off-screen animals in the shared instance list. `low` uses the configurable `lowDetail` factor, default 0.32. For a school without wakes after replacement, use `pair.advance(dt)` instead of computing invisible procedural LODs.
- The optional `bitmap` setting requests the original atlas at 0, half dimensions at 1 or quarter dimensions at 2 where supported. Transfer size stays the same. Each visible batch of at most eight animals takes one draw per pass. Track `stats.bytes`, `draws` and `triangles`. Supply a cancellation `signal` or call `dispose()` to detach actors and release model data. The stage, school, light, water and decoder remain caller-owned.

Run `node --test spec/school-effects.test.mjs spec/swim-school.test.mjs`. Cancel while the decoder is loading and verify the procedural bodies remain intact. Check a reflected pair behind the primary camera, then release the actors and confirm the original layers return.
