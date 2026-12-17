# Lamp batches

Draw many depth-tested halos or mist beams with one additive mesh per effect and a common animation clock.

## Example

A warehouse has one row of indicator lights and two scanning beams. Supply a repeating noise texture with useful red-channel variation. Attach the returned meshes to your scene. Animate uniform values in seconds.

```js
import {lampHalos, lampShafts} from 'saltkit-webgl/lamp-batch'

const time = {value: 0}
const halos = lampHalos([[0, 3, 0, 1, 0.45, 0.16, 0.4], [2, 3, 0, 1, 0.45, 0.16, 0.4]])
const beams = lampShafts([
  [0, 3, 0, -6, -2, 0, 0.08, 0.65, 0xffba70, 0.4],
  [2, 3, 0, -4, -2, 0, 0.05, 0.32, 0xffba70, 0.2]
], {noise, time, sweep: [0.6, 0.2]})
scene.add(halos, beams)
function animate(seconds) {
  time.value = seconds
  halos.material.uniforms.gain.value = 0.8 + 0.2 * Math.sin(seconds)
}
```

`lampHalos(rows,{gain,renderOrder})` takes local XYZ, linear RGB and a positive radius per row. `lampShafts(rows,{noise,time,sweep,renderOrder})` takes XYZ, a displacement vector, start and end radii, Three.js colour and linear intensity. Omit `sweep` to preserve direction. A sweep rotates all horizontal axes from local negative X at the supplied radians per second and phase. Use rigid transforms. Radii are in world units.

## Cost and limits

Both are optional. Four vertices and six indices per lamp share one material. The vertex shader expands the footprint and orients each section to the camera. Off-axis beams fade toward axial views. The default order is 5 for shafts and 8 for halos. A material uses one transparent pass, reads depth and never writes it. Occlusion relies on opaque depth that has already been drawn.

These meshes depict luminous air. Illuminate nearby surfaces separately. Large overlapping quads still cost fragment work. Group lights by room and hide entire inactive groups. Automatic frustum culling is disabled because CPU centres alone omit expanded edges. Remove each mesh and dispose its geometry and material on teardown. The noise texture and clock remain yours. Check visible draw calls and walk behind a solid column. Run `node --test spec/lamp-batch.test.mjs`.
