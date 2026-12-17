# Animation detail for crowds

Use `AnimationLOD` on a pool of [actors](./models.md) for one camera.
[Population](./population.md) can select a nearby set before instantiation.
The scheduler visits each registered root and skips expensive mixer work
for those outside the view. It owns `actor.root.visible` while attached.

```js
import { Sphere, Vector3 } from 'three'
import { AnimationLOD } from '../engine/animation-lod.js'

const lod = stage.own(new AnimationLOD({ maxUpdates: 32 }))
const motion = new Sphere(new Vector3(0, .95, 0), 1.25)
const tracks = people.map((actor, index) => {
  const track = lod.add(actor, motion)
  return track.play('Greet', { start: (index * .17) % 2, fade: 0 })
})

stage.use((_, dt) => {
  // Move the camera and roots first. Restore any IK offsets here.
  const stats = lod.update(dt, stage.camera)
  // Apply current-frame contacts after the scheduler.
  // Read stats.updated, stats.deferred or stats.poseBytes during profiling.
})

// From an interaction or simulation event
function listen(index) {
  tracks[index].play('Listen', { fade: .25 })
}
```

- Give each actor a conservative **local motion sphere** containing every
  clip, outfit and prop. The example uses metre-scale bounds for the sample
  GLB. The scheduler copies the sphere. It captures the current renderer
  list on registration. Detach and re-add after structural changes.
- Set `track.enabled = false` to hide the whole actor. Individual mesh
  visibility, ancestor visibility and camera layers are respected. An extra
  20 percent radius starts evaluation near screen edges. Offscreen shadow
  casters and secondary views need separate handling because hiding an
  actor excludes it from every pass.
- Call `lod.update(dt, camera)` once per rendered frame in place of
  `actor.update`. Use a perspective or orthographic camera with its projection
  matrix current. Move roots from simulation before culling. A hidden actor
  cannot bring itself back into view through an unsampled root-motion clip.
- Change clips through `track.play()`. Call `track.sync()` before manual mixer
  edits, face overrides, exact attachment queries or transfer to a different
  system. These immediate calls bypass the per-frame budget. Remove a track
  with `track.dispose()`. Disposing the scheduler restores original root
  visibility and detaches all actors. Their resources remain caller-owned.

## Timing and limits

The default `full` threshold is a projected diameter of 0.30 viewport heights.
These actors request an evaluation every frame. From `mid` (0.08) they request
`midHz` (30 Hz), below it `farHz` (12 Hz). A ten percent hysteresis band
reduces switching. Staggered initial deadlines spread groups over several
frames. The output levels are `full`, `mid`, `far` and `off`.

`maxUpdates` defaults to unlimited. A finite cap applies to scheduled pose
evaluations. Nearby and newly visible actors receive a priority bonus and
waiting actors gain priority each frame. New arrivals remain hidden until
their first fresh sample. A hard camera cut or undersized cap can therefore
delay appearance. Check `stats.deferred` and `track.pending` under load.
The stats object is reused. Interpolation and visibility checks still take
CPU time outside this cap.

Deferred seconds accumulate in `track.pending`. The next evaluation advances
the mixer once by that amount, including across hidden clip transitions.
The mixer's own clock and event dispatch wait for this call. Loop events
can be combined. Keep gameplay cues on the simulation clock.

With `smooth` enabled, two reusable numeric buffers interpolate animated glTF
positions, rotations, scales and morph arrays. Small quaternion arcs use
normalized linear blending. Larger ones use spherical interpolation. The
screen-size estimate skips subpixel rotation smoothing. Displayed motion
can lag by approximately a sampling period. Exact mixer outputs are restored
before each evaluation. Set `smooth: false` globally or as the third
argument `{ smooth: false }` to `add` for direct stepped poses. Material
tracks, custom or indexed tracks and IK are outside interpolation.

## Verification

Run `node --test spec/animation-lod.test.mjs` to compare with a continuously
updated GLB during crossfades, reverse playback and re-entry. Other checks
cover layers, changing projection, budget fairness, lifecycle and interpolation.

Run `node tools/animation-lod.mjs` to refresh
[`checks/animation-lod.json`](../checks/animation-lod.json). This CPU-only
test drives 192 independent mixers on one shared GLB. Node omits image
decoding. There are 12 close, 36 medium, 72 distant and 72 behind the camera.
Each profile takes every position in a five-round rotation. Each round warms
up for 60 frames and measures 80. The script synchronizes all actors and
checks elapsed mixer time outside each timed interval.

| Profile | Mean scheduled poses per frame | Median ms | p95 ms |
| --- | ---: | ---: | ---: |
| Every actor | 192 | 0.2273 | 0.4914 |
| Frustum only | 120 | 0.1717 | 0.3088 |
| Rate limits, stepped | 44.4 | 0.0682 | 0.3828 |
| Rate limits, smooth | 44.4 | 0.1269 | 0.4057 |
| Smooth with cap 32 | 32 | 0.1315 | 0.2808 |

These are local wall times for the camera, root matrices and animation logic.
Rendering, scene subtree updates, uploads and loading are excluded. Results
vary with system load. In this run the two pose buffers totalled 62,208 bytes
for 108 rate-limited actors. The cap raised the largest visible pending
interval from 66.7 to 83.3 ms.

## Source and rights

`anyRenderer` adapts the complete-culling loop from
[Galacean Engine v1.6.13, Animator.update, lines 175 to 187](https://github.com/galacean/engine/blob/39dcd8a49db3b1f01286b2bf0ec982662aa69a78/packages/core/src/animation/Animator.ts#L175-L187).
The adapter computes Three visibility and layer flags for each controlled
renderer. Motion spheres, rate scheduling, clock handling, priority and
pose smoothing are local additions. Copyright (c) 2020 - present Ant Group.
The complete [MIT notice](https://raw.githubusercontent.com/galacean/engine/39dcd8a49db3b1f01286b2bf0ec982662aa69a78/LICENSE)
is retained at the top of `engine/animation-lod.js`. Preserve it in redistributions.

The pinned source SHA-256 is `d81b73108b37b08f8e162a3ba284a0f24372e167df8f64f611c1c5f853804b27`.
The license SHA-256 is `fabc1236d6d0e9bc85a45d810b66f5c01fd5003a7470582b05a4e13ed84f61d5`.
