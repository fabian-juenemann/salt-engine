# WakePool

`WakePool` stores points, short ribbon segments or animated quads in fixed memory and updates only the changed records after the initial upload.

Import from `saltkit-webgl/wake-pool`. A pool attaches one initially hidden object to an optional Three.js parent. It has no animation loop. The caller chooses when to emit, how to shade and when to call `flush`. Examples assume a WebGL `Stage` called `stage`.

## Show live sensor readings

The following example maintains a changing list of measurements. Supply an iterable named `sensors` whose entries have numeric `x`, `y`, `z` and boolean `online`. Call `refresh` after changing their values.

```js
import {PointsMaterial} from 'three'
import {WakePool} from 'saltkit-webgl/wake-pool'

const markers = stage.own(new WakePool({
  parent: stage.scene, capacity: 96, padding: 0.1,
  material: new PointsMaterial({size: 0.08, color: 0xaaffcd}),
  ownMaterial: true
}))
function refresh() {
  markers.clear()
  for (const s of sensors) if (s.online) markers.point(s.x, s.y, s.z)
  markers.flush()
}
refresh()
```

This rewrites a dense prefix. Six visible readings take 168 bytes of changed data. An empty set hides the object. Skip `refresh` while the readings are unchanged. For trails, keep appending instead and call `flush(time)` every simulation frame, including frames without emissions. At capacity the oldest slot is reused. Physical slot order remains fixed across a wrap, so ordinary alpha blending has no per-particle depth sort.

A CPU simulation can also write directly into `markers.data` and call `markers.flush(time, count)`. Pack seven floats per point in XYZ and plume XYZW order. This replaces any queued writes with the first `count` complete records. A zero count hides the batch. Keep `padding` unset for this path unless recomputing the bounds is worth a pass over those positions.

## Animate a steam vent

A shader can reconstruct the path from the emission record. This example writes 24 quads per simulated second and amortizes the rate across frames. Emitters share the same simulation clock as the shader. The oldest time carried through a long gap is bounded.

```js
import {ShaderMaterial} from 'three'
import {WakePool, wakeVertexGLSL} from 'saltkit-webgl/wake-pool'

const clock = {value: 0}
const mist = stage.own(new WakePool({
  mode: 'quads', capacity: 48, padding: 4, parent: stage.scene,
  ownMaterial: true,
  material: new ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: {trailTime: clock},
    vertexShader: wakeVertexGLSL + `
      void main() {
        float t, life;
        if (wakeAlive(t, life)) wakeSprite(t, life, true, false);
      }`,
    fragmentShader: `
      varying vec4 vInk, vShape;
      void main() {
        float h = max(0., 1. - dot(vShape.xy, vShape.xy));
        gl_FragColor = vec4(vInk.rgb, vInk.a * h * h);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
}))
let credit = 0
const stop = stage.use(({time}, dt) => {
  clock.value = time
  credit += Math.min(dt, 0.15) * 24
  while (credit >= 1) {
    credit -= 1
    mist.quad(0, 0, 0, time - credit / 24, 0.16, 0.82, 0, 1.7,
              0.68, 0.78, 0.84, 0.24, 0, 0.48, 0.6, 0)
  }
  mist.flush(time)
})
```

Call `stop()` before manually disposing the vent. When the stage owns both task and resource it releases them on stage shutdown. Disable an emitter by stopping new writes while continuing to advance its clock and flush until hidden. Call `clear()` on a rewind or teleport.

## Records and shaders

Pass a Three.js `material` to the constructor. The pool owns its geometry. By default the caller retains ownership of the material, including its textures. Set `ownMaterial: true` to dispose the material with the pool. Textures stay with their owners. Without a `parent`, attach `pool.object` yourself.

| Mode | Record | Geometry payload |
| --- | --- | --- |
| `points` (default) | `point(x,y,z,a,b,c,d)` sets `position` and optional `plume` vec4, default zeros | 28 bytes per slot |
| `ribbon` | `segment` writes four positions and four `trace` triples of start time, strength and signed edge | 108 bytes per slot, 120 above 16,383 slots |
| `quads` | `quad` or `segment` occupies one instance. Two stable normalized random vec4 attributes come from `particleBatch` with `seed` default 197 | 80 bytes per slot plus 60 shared bytes |

`capacity` defaults to 256 and accepts 1 through 1,000,000. The table counts geometry arrays once. The browser may keep a CPU copy as well as a GPU allocation. A transparent double-sided material may require two passes. Choose `forceSinglePass` only if both faces blend correctly in the scene.

- `segment(x,y,z, u,v,w, ax,ay,az, bx,by,bz, start,strength, duration,phase)` takes two centres followed by their half-width vectors. Reuse the end and half-width as the next start to avoid cracks. Stop joining when contact is lost. For ground marks, raise the centres slightly and match both half-widths to the slope.
- In `ribbon` mode `duration` and `phase` are unused. The caller shades the signed edge and age in the shader. In `quads` mode provide positive strength and a positive finite duration or finite pool `life`. Strength is packed with a negative sign to identify a strip. Phase starts at zero cycles by default.
- `quad(x,y,z,start, vx,vy,vz,duration, r,g,b,alpha, kind,size,drag,stretch)` writes four vec4 attributes `trailA` through `trailD` in that order. Use finite numbers, positive duration, linear RGB, nonnegative opacity, diameter, drag and streak time. The material decides how to map a kind to movement and appearance.

The optional `wakeVertexGLSL` chunk declares the attributes, float `trailTime` and two varyings. In `main`, call `wakeAlive(t,life)` first. It rejects unborn and expired records and supplies age in seconds plus normalized age. Use `wakeSprite(t,life,foggy,tumbling)` for a rising cloud, a rotating chip or a velocity-aligned streak. The helper uses metres, Y up, a perspective camera, drag and gravity of 9.81 m/s² for falling particles. It limits projected cloud diameter near the camera, softens small sprites and rejects those behind the eye or beyond 82 metres. The fragment receives linear RGBA in `vInk` and local XY, kind and a seed in `vShape`.

For mixed strips branch on `trailC.w < 0.` and call `wakeRibbon(life,cyclesPerMetre,style,ink)` with a float style and linear vec3 ink. It fades by 38 metres and puts signed lateral position, pattern phase, -1 and style in `vShape`. Use a double-sided material when travel can reverse. To change the projection, distances or physics, supply your own vertex shader with the same attributes.

## Scheduling and checks

- `flush(time = 0)` publishes writes and returns visibility. In points and ribbon modes `life` bounds the time since the last written batch, default Infinity. Set it at least as long as the shader fade. In quads mode the latest submitted end time controls the whole batch. A stale record can stay in the draw range until expiry or overwrite. The shader handles individual expiry.
- Frustum culling is opt-in. Set `padding` to a safe extra radius for all motion and widths. The bounds track recent groups of origins, including both ends of a segment. Older groups retire after their longest possible life. With infinite life, clear periodically or use the dense prefix approach.
- `clear()` hides and discards records. `reset()` also zeros cumulative counters. `dispose()` detaches and releases the pool. Use one renderer per pool. Do not retain object or array references after disposal.
- `count` counts occupied slots, `head` identifies the next slot, `pending` counts flushed records awaiting upload and `emitted` counts all flushed writes. `bytes` counts arrays. `lastUploadBytes` and cumulative `uploadBytes` count newly marked data. First use and context restoration can upload entire buffers.
- After the first upload, one uninterrupted run or two wrapped runs are submitted via [Three.js interleaved buffer update ranges](https://threejs.org/docs/pages/InterleavedBuffer.html). These ranges use components. [WebGL bufferSubData](https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/bufferSubData) uses destination byte offsets. Skipping a draw keeps older dirty records until upload.
- Run `node --test spec/wake-pool.test.mjs`. The tests record Three.js uploads through a CPU test double, exercise all three demos and check idle visibility. Compare actual GPU frame times separately in your own scene.
