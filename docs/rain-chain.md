# Rain chains

Animate a stack of falling streams and deterministic droplet groups with one shared cylinder and one seed buffer.

## An overflowing tower fountain

Attach the stream mesh once and feed normalized flow and the receiving water level from your simulation. This opt-in effect needs a Lighting instance and the same scene clock used by other Salt surfaces.

```js
import {RainChain, dropGeometry} from 'saltkit-webgl/rain-chain'

const stream = new RainChain(light, {
  origin: [2, 2.8, -1], links: 4, spacing: 0.45, gap: 0.24, radius: 0.025
})
scene.add(stream.mesh)
function tick(dt, discharge, poolY) {
  stream.update(dt, discharge, poolY)
}
const seeds = dropGeometry([90, 45], {seed: 21, segments: [5, 4]})
```

`origin` gives the first outlet. Each link begins `spacing` lower. `gap` is the visible thread before the next cup. The last stream ends at `poolY` in local coordinates. `radius` sets the initial full-flow radius. The shader narrows each accelerating stream and adds ripples. The host can supply a trusted `shade` snippet for matching highlights. The chain describes water only. Model bowls and channels separately.

`update(dt,rate,landing,spray)` uses seconds and a normalized target flow. The optional fourth parameter controls a second envelope for a splash shader. `stream.flow` is a borrowed Vector4 with smoothed flow, smoothed spray and landing height in XYZ. `response` controls settling per second, default 12.7. Very low flow hides the chain. Call `stream.dispose()` to detach it and release owned resources.

## Droplet groups

`dropGeometry(count,{seed,segments,attribute})` returns an InstancedBufferGeometry of unit spheres. A scalar count supplies four deterministic random values per instance. An array supplies three random values and the zero-based group number in W. For the example, groups 0 and 1 might mean falling and rebounding. In a separate `light.surface` use `vertexHeader: 'attribute vec4 drop;'` and move each sphere in `deform` using its seed and `saltTime`. Attach it as a Mesh. Disable frustum culling for a shader-expanded cloud or provide a conservative bound. Dispose the geometry and its material separately.

## Cost and checks

Each optional pool costs one sphere template plus 16 bytes per drop. The chain uses one open cylinder template indexed by `gl_InstanceID`. There are no per-link transform uploads. GPU vertex work still scales with instance count and tessellation. Begin with a small pool and compare silhouette, overdraw and draw calls. Run `node --test spec/rain-chain.test.mjs`.
