# Photo-textured fish in a school

Use `saltkit-webgl/swim-school` for a small foreground group following [FishSchool](flock.md) trajectories. One clock drives the body and fins through local disturbances and formation changes. A shared [Lighting](lighting.md) surface receives the same refracted light and attenuation as the rest of the [underwater scene](underwater.md).

## One species on three trajectories

The application supplies a WebGL stage, a compatible local GLB and a camera aimed at the school. The example uses the gold bream from the optional aquarium demo. Copy that model into the application's public files first.

```js
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { FishSchool } from 'saltkit-webgl/flock'
import { Lighting } from 'saltkit-webgl/lighting'
import { Underwater } from 'saltkit-webgl/underwater'
import { loadModel } from 'saltkit-webgl/models'
import { bindSchoolModels, schoolBitmap } from 'saltkit-webgl/swim-school'

const school = stage.own(new FishSchool({count:3, size:.48, radius:2.1}))
const light = stage.own(new Lighting())
const sea = stage.own(new Underwater({level:3.35}))
await MeshoptDecoder.ready
const model = stage.own(await loadModel('./sparus-aurata.glb', {
  meshopt:MeshoptDecoder, configure:schoolBitmap(1)
}))
const fish = stage.own(bindSchoolModels(school, model, {
  light, sea, indices:[0,1,2], eye:[126,237,33,20,-.73]
}))
stage.scene.add(fish.root)
stage.use(({camera,dimensions},dt) => {
  school.advance(dt)
  sea.seek(school.elapsed)
  fish.update(camera,dimensions.y)
})
stage.start()
```

Only add `fish.root` to the scene when the same trajectories have a photographic model. Drawing `school.root` as well would show duplicate animals. Advance each school once per step, then call `update` for each species. The binding follows the world transform of the school and can sit beside its hidden root. `school.disturb(localPoint,radius)` changes the course and increases the tail beat during evasive turns. Use `update(camera,height,{cull:false})` when several views must share one set of instances. The optional `detail` factor from 0 to 1 controls the fine scale highlights.

## Model contract and limits

- Supply one static indexed mesh facing +X with normals, UVs, optional vertex colour and an alpha-tested colour map. The decoded mesh needs `_fin` and `_piv` vectors and a `userData.swim` record containing `length`, `snout`, `freq`, `lambda`, `amp` and `flat`. The [source fish kit](https://huggingface.co/datasets/rxr1/world-fish-glb) is CC0. The demo uses locally repaired models with seated fin roots and fitted eyes. Each eye setting identifies an existing iris on the 1024 × 640 atlas using centre, radii and rotation. Leave it out to disable the local corneal highlight.
- `schoolBitmap(1)` requests a 512 × 320 decode through [ImageBitmapLoader](https://threejs.org/docs/pages/ImageBitmapLoader.html). Reserve it for animals up to about 226 projected pixels long. `schoolBitmap(2)` targets 256 × 160 for animals up to about 96 pixels. Flat species retain the larger mip to preserve pale undersides. For close shots, omit the decoder option. The transfer size is unchanged. Check `model.memory.images` on the target device because browsers may fall back to the full image.
- The model is shared across consecutive groups of up to eight instances. Each draw uses 120 vertex-uniform vectors for the spine and fins. `stats.bytes` includes the model, transforms and motion arrays. Count the same asset only once across bindings. `stats.draws` covers a single pass. Disposing a binding releases its actor and instancing resources. The caller owns the asset, school, light and water.
- The body follows an articulated centreline with a travelling turn and a firmer head. This follows the observed increase in [tail-beat frequency with speed](https://pmc.ncbi.nlm.nih.gov/articles/PMC8634626/). Poses are visual approximations. The CPU raycaster sees the original mesh. This module targets the photographed bony fish. [Swim motion](swim-motion.md) covers the separate +Z marine models.
