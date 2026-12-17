# ScaleTrack and ChapterClock

Sample a multichannel path at absolute time, including smooth zooms that span many orders of magnitude.

## Ride from a building plan into a machine

The keys store seconds, distance, height and vertical field of view. A logarithmic channel interpolates ratios. Every value on that channel must be positive. For a zoom dial, use the button index in the time column.

```js
import {ScaleTrack, ChapterClock} from 'saltkit-webgl/scale-track'

const track = new ScaleTrack([
  [0, 900, 250, 47],
  [4, 8, 2, 45],
  [8, 0.08, 0.05, 32]
], {log:[0,1], rest:true})
const row = new Float64Array(track.size)
const clock = new ChapterClock([0,4,8])

function update(dt, loading) {
  const t = clock.tick(dt, loading).time
  const [radius, height, fov] = track.sample(t, row)
  camera.position.set(0, height, radius)
  camera.lookAt(0, 0, 0)
  camera.fov = fov
  camera.updateProjectionMatrix()
}
```

A key has 1 to 64 values after the timestamp. Supply up to 65,536 keys with finite values and strictly increasing times. `start`, `end` and `size` describe the path. Outside this interval the raw sample clamps to the nearest key. The shape-preserving cubic uses a [weighted harmonic mean](https://docs.scipy.org/doc/scipy/reference/generated/scipy.interpolate.PchipInterpolator.html) at interior joins. Flat spots and changes of direction get zero slope. `rest:true` also stops at the endpoints. Pass unwrapped angles if a channel crosses a full turn.

`ChapterClock` uses increasing boundaries starting at zero. Its last boundary is the end. `seek(seconds)` clamps to the track and updates `time`, `index`, `progress` and `done`. `next(dt, hold)` previews the time. `tick(dt, hold)` advances and returns the clock. A hold or `paused=true` keeps time fixed. The rate is a multiplier in [0,32]. Seek explicitly for reverse playback.

## Smooth a bend without storing previous frames

`track.sample(t, out, step)` uses seven symmetric samples spaced by `step` seconds. It applies the weights 1, 6, 15, 20, 15, 6, 1 divided by 64 to the values after log conversion. The samples share an interval search bound and accumulate directly in your output row. Pass your own output row to avoid allocating a result on every frame. The default step of zero uses a single evaluation.

This costs seven path evaluations and no extra draws. It is suitable for a known timeline. The window reaches three steps ahead and behind. A positive step rounds a control point and can shift the apparent height of a logarithmic zoom. Fade the step to zero near a hard key or match both sides of the cut with the same window. Sampling requires no frame history or warm-up. Never read a live input device in a future sample.

## Match a projected target across a cut

`curveJoin(start, end, sample, step)` captures six records, three at each side including the two endpoints. The default step is the span divided by 4,096. Return independent records because the join keeps them. A scalar sampler can return a number. For multiple channels, pass a projection function and an optional parameter to the returned sampler. The example joins a framing ratio as a gallery viewer changes the size of the viewport.

```js
import {curveJoin} from 'saltkit-webgl/scale-track'

const join = curveJoin(2, 3, t => t <= 2
  ? {offset: t, distance: 18 - t}
  : {offset: 1 + t / 4, distance: 11 - t})
const bearing = (p, width) => p.offset / (p.distance * width)
const slope = join(2.4, bearing, 1.25)
```

Use the join within the specified interval and your original samples outside it. One-sided finite differences estimate endpoint velocities and curvatures. The corrections can overshoot. Keep denominators away from zero and inspect the projected motion at both boundaries. This method interpolates a measured signal and does not infer collisions.

Run `node --test spec/scale-track.test.mjs spec/voyage-transitions.test.mjs` to check the numeric path, continuity at chapter boundaries, reverse seeking and projected motion on desktop and phone aspect ratios.
