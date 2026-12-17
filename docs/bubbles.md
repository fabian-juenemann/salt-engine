# Underwater air pockets

Use `BubbleWake` for diver breath, a brief disturbance or a small underwater vent. One draw uses the same immutable instancing layout as the [particle system](./fx.md). A bounded array of world-space emission points and ages controls the animation. Inactive emitters hide the mesh. Water simulation and the sound of the breath remain separate.

```js
import {BubbleWake} from 'saltkit-webgl/bubbles'

export function addBubbles(stage) {
  const bubbles = stage.own(new BubbleWake({
    level: 0, groups: 4, particles: 31, delay: 0.39, life: 5.38,
    spread: 0.136, radius: [0.0011, 0.00597]
  }))
  stage.scene.add(bubbles.mesh)
  stage.use((s, dt) => {
    bubbles.update(dt, s.dimensions.y, 1)
    if (bubbles.active) s.request()
  })
  return point => {
    if (bubbles.emit(point)) stage.request()
  }
}
```

Pass a world position below `level`. The source position is copied. The mesh belongs at the scene root with an identity transform. The shader uses the world's positive Y axis, metre-scale geometry and a perspective camera. Calibrate `absorption` against the [water](./water.md). Set the direction toward the main light with `bubbles.source.set(x,y,z).normalize()`. Use an illumination gain of zero for a hidden emitter. A zero timestep freezes existing events. Call `clear()` when teleporting to a new shot.

Each group has a fixed number of particles. A full pool returns false on another emission. It never relocates an existing puff. A group is available again after `life` seconds, including the staggered `delay`. Choose the group count for the highest release rate. A longer life is useful in deep water. Specify `distance` to fade distant pockets early. The visible cost depends on covered pixels, emission count and the camera's proximity. The lab assigns this detail layer to its primary camera and leaves secondary views untouched.

The model approximates speed relaxation, expansion with decreasing depth, wobble and an optical rim. Bright arcs are analytic highlights. It does not sample a second refracted view through each air pocket, collide with arbitrary submerged objects or conserve the gas volume. The crop uses the still plane. Hide it gradually if a nearby wave fills the lens. [Waterline](./waterline.md) can supply that weight.

`bytes` counts 16 bytes of normalized seeds per particle, the indexed quad, and 16 bytes of point data per group. It excludes program storage, driver alignment and the framebuffer. All 7,200 simulation steps in the [buffer check](../spec/bubbles.test.mjs) leave the particle attributes at their initial upload version. See [types](../engine/bubbles.d.ts).
