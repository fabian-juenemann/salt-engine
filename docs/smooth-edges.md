# Smooth edges for single objects

A view without multisampling shows steps along the rim of every solid object. Multisampling the whole view costs memory and time for every pixel, also where only stars or a sky stand. `SmoothEdges` draws a few opaque objects with several samples per pixel into a target of the size that they cover, and lays this picture into the view with its coverage as alpha.

```js
import { SmoothEdges } from 'saltkit-webgl/smooth-edges'
const smooth = new SmoothEdges(model, { bounds: new Sphere(new Vector3(), 1.2), order: -9 })
scene.add(smooth.picture)
smooth.attach(scene)
// at the end
smooth.dispose()
```

* `bounds` is a sphere around the objects in the frame of `model`. Anything outside of it can be cut off.
* `order` is the `renderOrder` of the picture. What stands behind the objects has to be drawn before it, lines, glow and labels after it.
* The view gets the depth of the objects, so later draws are hidden behind them. Their colour comes from the picture.
* The picture lies at the front of `bounds`. An opaque object of the scene that reaches into the sphere in front of the objects is painted over. Keep `bounds` tight, or draw such an object with them.
* The target follows the size on the screen. It is made with half as much room again in both directions, up to the size of the view, so that an approach makes a new one only a few times. It shrinks after 90 draws in which a quarter of it was enough, and is given back after 90 draws without a use for it, for example with the objects out of view. When the scene itself is no longer drawn, nothing counts these draws. Call `release()` then. The next draw makes a new target.
* `enabled = false` draws the objects in the ordinary way.
* The device is asked once whether it can draw a half float target with several samples. WebGL 2 leaves that open. Where it cannot, the objects are drawn in the ordinary way.

The objects are drawn on their own, so the lights, the environment and the fog of the scene do not reach them. The constructor refuses materials that need lights. Bring the light in the shader, as with `ShaderMaterial` or `MeshBasicMaterial`. While the scene has fog, or an override material, objects that would take it are drawn in the ordinary way. The same holds in mirrors and probes and in passes that put their own materials on the meshes.

The meshes and their materials are found once, in the constructor. They have to be opaque, with vertices at `position`: the draw for the depth knows no skinning, no instances, no displacement and no logarithmic depth. A shader that reads `gl_FragCoord` sees pixels of the smaller picture. Three things are not supported today. A viewport or scissor set by hand on the renderer while it draws into a render target is lost, so set them on the target itself. An open mesh with a single-sided material hides what stands behind its unseen side. Lines, points and sprites inside `model` are drawn twice, so keep them outside of it. The colours are averaged before the tone curve, so a rim against something many times brighter keeps a trace of a step.

A target of 800 by 600 pixels with 4 samples takes about 29 MB: 12 bytes for each sample and 12 for the finished picture. The gain and the cost depend on the device. Compare both ways with `enabled` on the slowest one.

## With a still image

[`StillImage`](lens.md) shows the mean of shifted frames once a view rests. These frames keep the four samples. Its sharpening takes the extra softness back, so a rim at rest looks as it does in motion. Calculated over 250 directions of a rim and of strips thinner than a pixel:

| Picture | Steepest step of a rim | Unevenness along a strip of 0.12 px |
| --- | ---: | ---: |
| In motion, 4 samples | 0.71 | 108 % |
| At rest, 13 frames of 4 samples | 0.69 | 24 % |
| At rest, 13 frames of 1 sample | 0.79 | 52 % |

One sample in each frame would make the rim a little sharper at rest than in motion, and a very thin strip twice as uneven. Lines have their own way in [`steadyLine`](steady-marks.md). Keep them outside of `model`.

## Checks

```sh
node --test tests/smooth-edges.test.mjs
```
