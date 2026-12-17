# Rig preparation and framing

Prepare a private glTF rig for baking, compress relative expressions and follow the actor with a camera or a projected skeleton overlay.

## Preparing a mechanical puppet

The module is opt-in. The host supplies a private `puppetUrl`, an optional abort signal and a `capture` function that consumes the current pose. Preserve the editable original for live animation.

```js
import {loadModel} from 'saltkit-webgl/models'
import {configureRigBake,rigBakePause,saveRig} from 'saltkit-webgl/rig-tools'

const asset = await loadModel(puppetUrl,{
  signal,
  configure: loader => configureRigBake(loader,{morphs:['Open','Close']})
})
const actor = asset.instantiate()
const arm = actor.root.getObjectByName('Lever')
const skin = actor.root.getObjectByName('Casing').skeleton
const restore = saveRig(actor.root,skin)
const pause = rigBakePause(signal,4)
try {
  for (let frame=0; frame<16; frame++) {
    await pause()
    arm.rotation.z = .5*Math.sin(frame*Math.PI/8)
    actor.root.updateMatrixWorld(true)
    skin.update()
    capture(frame)
  }
} finally {
  restore()
  actor.dispose()
  asset.dispose()
}
```

- `configureRigBake(loader,{morphs:[],baseOnly:true})` registers a [GLTFLoader plugin](https://threejs.org/docs/pages/GLTFLoader.html) before parsing. It removes animations and node weights. The default also drops standard normal, occlusion, emissive and metallic-roughness textures. Extension textures can remain. `retainRigMorphs(meshJSON,names)` keeps a complete ordered set of position targets. If any target is missing, it removes the set. Use this destructive filter only on a private loader for a bake.
- `saveRig(root,skeleton)` returns a reusable restore function for local bone position, quaternion and scale. The snapshot takes 80 numeric bytes per bone plus references. Use a `finally` block. The caller owns any non-bone transforms and expression weights.
- `rigBakePause(signal,budgetMs=12)` checks cancellation at cooperative boundaries and yields via [scheduler.yield](https://developer.mozilla.org/en-US/docs/Web/API/Scheduler/yield) or a zero-delay timer. One long native allocation can exceed the requested interval.
- `takeRigMaps(root,into=new Set())` detaches and deduplicates base color maps. Call it only when the full material tree belongs to the bake. The caller must dispose the returned textures after their last consumer and close exclusively owned image bitmaps. `resizeRigMap(map,limit=512,signal)` resizes an oversized private bitmap before upload. It preserves aspect ratio, skips the operation if Three caching is enabled or bitmap conversion unavailable, and closes the old image after successful replacement. Peak memory briefly includes both images.

## Expressions and small surface marks

`packRigMorph(vertices,source,{range:.02,count:vertices.length,offsets:[]})` packs [relative glTF position offsets](https://github.com/KhronosGroup/glTF-Tutorials/blob/main/gltfTutorial/gltfTutorial_018_MorphTargets.md) into three normalized signed bytes per vertex. Supply a position attribute or choose one by source ID for disjoint regions. Each optional offset repeats the compact section starting at that destination vertex. Out-of-range deltas saturate. In a shader multiply by the same range before adding a weighted displacement. With metre units the default step is about 0.157 mm.

`pigmentGLSL` is an inline fragment body. Supply continuous `vec2 cell` coordinates derived from rest UVs. It declares `float pigment` using derivative-filtered procedural spots. Scope the snippet inside its own block to isolate temporaries, then use the mask to tint a surface. Evaluate it outside divergent branches.

## Portrait inspection

```js
import {RigView,rigProjection} from 'saltkit-webgl/rig-tools'

const shot = new RigView(camera)
const overlay = rigProjection(puppet)
shot.center = 1.2
shot.span = .7
shot.fov = 28
shot.follow(0,puppet.position)
camera.updateMatrixWorld(true)
puppet.updateMatrixWorld(true)
overlay.update(camera,960,540)
const changed = overlay.nodes.filter(n => n.changed)
```

`RigView` expects a perspective camera in world coordinates. It fits a vertical span of 2 units around height 1 by default. Set `destination` for tracking heading, `yaw` and `pitch` for orbit, `bank` for damped extra pitch, and `depth` along `anchor` to displace the center. Angles are radians except camera `fov` in degrees. `ignoreBank` and `ignoreDepth` preserve the damping state across framing modes. Defaults are `speed=2.48` radians per second, `turnResponse=5.4`, `response=9` and `floor=.09`. `follow(dt,subject)` cuts immediately at zero delta. `gaze(x,y)` returns a reused target offset in the camera plane.

`rigProjection(root)` visits bones in parent-first order. Update matrices once before projecting. `update(camera,width,height)` reports how many rounded screen positions changed. Each record contains `bone`, optional `parent`, `x`, `y` and `changed`. A bone line may need a new endpoint even when only its parent changed. The pass is linear and omits depth clipping. Avoid it when the overlay is hidden.

## Checks

Run `node --test spec/rig-tools.test.mjs`. Verify an interrupted bake leaves the original bone palette intact. Compare expression extremes and frame height after a camera cut. Repeating an unchanged projection should return zero.
