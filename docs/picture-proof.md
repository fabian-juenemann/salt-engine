# Same picture, less time

Three modules answer one question about a change: does the picture stay as good, and how much time does it save?

| Module | What it does | Where it runs |
| --- | --- | --- |
| [reference-image](../engine/reference-image.js) | Draws the picture a view would have with 256 samples in every pixel | Page with a Stage |
| [picture-distance](../engine/picture-distance.js) | Tells how far a picture is from another, still or moving | Node, worker or page |
| [ab-timing](../engine/ab-timing.js) | Says faster, slower, same or cannot tell | Node or page |

```js
import {ReferenceImage} from 'saltkit-webgl/reference-image'
import {pictureDistance, pictureFrom} from 'saltkit-webgl/picture-distance'

const release = stage.hold()
const gl = stage.renderer.getContext()
stage.draw(1 / 60, 1000 / 60)
const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, pixels = new Uint8Array(4 * w * h)
gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels) // in the task that drew the frame
const reference = new ReferenceImage(stage, {samples: 256})
const truth = await reference.take({each: () => new Promise(requestAnimationFrame)})
const {distance, worst, stars} = pictureDistance(truth, pictureFrom(pixels, w, h, {flip: true}))
console.log(distance, worst, stars.lost)
reference.dispose()
release()
```

## The reference

Each sample is one whole frame of the engine with the projection moved by a part of a pixel. The mean is taken in the linear light of the display, after glow and tone mapping and before the sRGB curve. A mean taken before tone mapping is another picture: small stars fall into the toe of the curve.

The picture also moves by up to three whole pixels between samples and is moved back before it is added. So noise that is fixed to the screen averages out, for example dither or the steps of a volume. Three pixels at the edge have fewer samples.

One sample costs one frame. `each` returns control after every `block` of samples, so the GPU is never blocked for longer than that. The frame script of the Stage does not run meanwhile: time and camera stand still. The canvas has to keep its size, otherwise `take` rejects. Turn off effects that use earlier frames, or the samples mix. `take({from: 0, to: 128})` and `take({from: 128, to: 256})` give two halves. Their distance tells how settled the reference is, and a difference of that size means nothing.

**Limit:** everything in the picture has to follow `camera.projectionMatrix`. A shader that fills the screen and computes rays of its own, for example a black hole, stays where it is while the samples move. Its part of the reference is then smeared, and every sharp picture looks wrong beside it. Two halves agree with each other all the same, so they do not show this fault. To test a view, add a few pixels to the projection, draw, and see whether every part of the picture moved with it:

```js
const p = stage.camera.projectionMatrix
p.elements[8] -= 2 * 4 / w // the picture moves 4 pixels to the right
stage.camera.projectionMatrixInverse.copy(p).invert()
stage.draw(0, 0) // compare, then stage.camera.updateProjectionMatrix() takes it back
```

Such a shader follows when it takes its rays from `projectionMatrixInverse`. Otherwise move its centre by the same amount: a picture that goes right by x pixels has its centre 2x / w further right in clip space, and up by y pixels 2y / h further up.

## The distance

`flipMap` follows FLIP (Andersson, Nilsson, Akenine-Möller, Oskarsson, Åström, Fairchild 2020, [doi 10.1145/3406183](https://doi.org/10.1145/3406183)). It removes what the eye cannot see at the given pixels per degree, compares the colours, and raises the difference where only one picture has an edge or a point. One change: the paper divides the achromatic channel by 100 to reach 0 to 1, this code by 116, the value of white.

`poolMap` gives several numbers, because a mean hides a lost star and a maximum hides a soft veil. The paper recommends the weighted median (`median`). `distance` is the fourth-power mean. This is our own choice. It puts these cases in the order of the eye, see the [tests](../tests/picture-distance.test.mjs):

| Case | distance | worst |
| --- | --- | --- |
| Identical | 0 | 0 |
| Red up 3 %, blue down 3 % | 0.027 | 0.06 |
| Moved by half a pixel | 0.037 | 0.21 |
| One of 80 stars missing | 0.082 | 0.36 |
| Twice as soft | 0.119 | 0.41 |

Nobody sees that a whole picture sits half a pixel further left, yet every edge differs. `pictureDistance` measures a common shift, takes it back and returns it as `shift`. Look at it: a large shift is a fault of its own.

`MotionDistance` takes consecutive frames with the reference of each. It returns `sharpness` (1 has all fine detail), `false` detail (fine detail beyond the reference or against it, as a share; softness alone is not counted fully), `flicker` in steps of 255, `shimmer` of single stars and `lag` in frames.

## The time

The clock of a GPU follows heat and load. Milliseconds of two runs do not compare. Draw A and B in short blocks in the order of `abOrder`, and time a small fixed drawing beside every block.

```js
import {abOrder, compareTimes} from 'saltkit-webgl/ab-timing'

const rounds = []
for (const order of abOrder(8)) {
  const round = {a: [], b: []}
  for (const side of order) round[side].push(await drawBlock(side)) // {frames: [ms], probe: [ms]}
  rounds.push(round)
}
const {verdict, change, low, high} = compareTimes(rounds)
console.log(verdict, change, [low, high])
```

`change` is B against A. The frames of one round share their clock, so each round counts as one value. The interval is that of Student's t for so few values: four rounds need a large change, eight or more are better. Without a clear result the verdict is `cannot tell`. Compare a build with itself first: it must not say faster or slower. The verdict uses the middle frame of every block and does not see single slow frames, so compare the `p95` for those. Queries that a browser answers with zero are left out.

Timer queries do not nest, so the Stage must not run its own. Create it without `measure` and call `stage.quality(1)` before the timing. This fixes the resolution, frees the queries of the Stage and stays so after a lost context.
