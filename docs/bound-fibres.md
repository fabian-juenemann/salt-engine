# Hair bound to one joint

Attach short hair, eyebrows or a furry patch to a skinned character. The
optional [BoundFibres](../engine/bound-fibres.js) wrapper places instanced
ribbons from [Fibres](../engine/fibres.js). Its geometry is private to the layer.
It does not edit the actor, its texture or its skeleton.

```js
import { PortraitLight } from '../engine/dermis.js'
import { BoundFibres } from '../engine/bound-fibres.js'

// Use a fully loaded actor in its neutral, metre-scale bind pose.
// Replace these mask coordinates with your own inspected mesh patch.
const body = actor.root.getObjectByName('Body')
const head = actor.root.getObjectByName('Head')
const patch = new BoundFibres(body, head, new PortraitLight(), {
  guides: 1600, followers: 2, segments: 8, seed: 3702,
  blend: true, coil: true,
  dark: [.005, .003, .002], lightest: [.05, .025, .014], gloss: .2,
  mask: ({ position: p, normal: n }) => Number(p.y > 1.777 && n.y > .48),
  style(s, next) {
    const length = .012 + .008 * next()
    s.guide.copy(s.normal).multiplyScalar(length)
    s.bow.set(.005, -.002, -.007)
    s.width = .0013
    s.curl = .0028
    s.turn = 8.5 * (next() < .5 ? 1 : -1)
    s.spread = .0017
    s.separation = -.11
  }
})
patch.detail = .8
// At teardown, release each layer before the actor.
patch.dispose()
```

Use a shared `PortraitLight` or six matching light uniforms. Tune the linear
RGB colours and gloss to your lights. For a transparent canvas `blend: true`
draws once with standard alpha blending, depth testing and no depth writes.
Intersecting strands share one draw, so their individual depth order is
approximate. The default uses coverage with MSAA. Set `msaa: false` for
a dithered fallback in an opaque pass without MSAA.

## Authoring

- Supply an attached Three.js `SkinnedMesh`, one of its joints, triangle
  positions, normals and UVs. Create the layer after any geometry rewrite.
  Use uniform positive actor scale. Every root follows one joint. Avoid
  patches crossing a joint boundary. Weight blending and cloth collision
  are outside this helper.
- A mask returns a density from 0 to 1 from mesh-local position, normal
  and UV. Each triangle is weighted by its area and sampled density.
  The initial coverage estimate uses its corners and centre. A thin mask
  that misses all four cannot be sampled. Refine the geometry or widen
  the mask. Empty and extremely sparse patches throw before attachment.
- The style callback receives reusable scratch vectors. Set `guide` and
  `bow` in mesh-local units. The centreline is
  `root + t * guide + t² * bow` before wind and curl. Set `width` for the
  root ribbon, `inset` for depth under the surface, `tone` in [0,1] and
  `curl` with `turn` in radians. `coil: true` winds around the growth axis.
  `spread` is the maximum follower offset in the tangent plane.
  Negative `separation` gathers tips. Use small offsets near boundaries.
- Set `detail` between 0 and 1 from projected size. It changes the drawn
  instance count with a gradual width fade. Guides remain distributed over
  the patch as followers drop out. Setting zero hides the layer. The full
  backing buffers stay allocated until disposal.
- Use `dynamic: true` for a small patch affected by facial expressions.
  Call `follow()` after the mixer and any CPU position writes and when
  making the patch visible again. It samples current triangle positions
  by barycentric coordinates, preserving per-hair offsets. It updates just
  the root attribute when a root has changed. Guide direction stays in
  the joint frame. Set `padding` for the largest expected deformation.
  The default is .017 mesh units.

Each layer permits at most 65,535 ribbons and 1,048,576 combined ribbon
segments. The transient sampler accepts up to one million vertices and
one million triangles. It allocates 4 bytes per source vertex and 12 per
triangle for the build. `bufferBytes` reports retained geometry and optional
typed binding buffers. This count excludes engine objects and driver storage.

## Reference and provenance

The [actor lab](./adult.md) includes an authored hairline, a temple fade,
expressive brows and a goatee in [crop.js](../examples/actors/crop.js).
Run `node --test spec/bound-fibres.test.mjs` to check area distribution,
joint transforms, face tracking, reset stability and cleanup.

The tangent basis and follower offset construction adapt AMD TressFX
[v4.1.0, TressFXAsset.cpp](https://github.com/GPUOpen-Effects/TressFX/blob/ba0bdacdfb964e38522fda812bf23169bc5fa603/src/TressFX/TressFXAsset.cpp#L34-L59)
and [GenerateFollowHairs](https://github.com/GPUOpen-Effects/TressFX/blob/ba0bdacdfb964e38522fda812bf23169bc5fa603/src/TressFX/TressFXAsset.cpp#L158-L219).
This implementation uses the skin normal, seeded disk samples and quadratic
guides with analytical tip separation. No AMD binary or runtime is required.
Keep the MIT notice included in `engine/bound-fibres.js` when redistributing.
