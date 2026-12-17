# Shared lens views

Reuse a single post-processing chain across split views and control focus, camera travel and sampling without allocating a render target per camera.

## Compare two workshop stations

On an existing stage with a perspective camera, a second perspective camera and a LensPass, install the following pass before the first render.

```js
import {LensViews, setLensSamples} from 'saltkit-webgl/lens-views'

setLensSamples(stage.renderer,lens,4)
const panes = new LensViews(stage.renderer,lens,({camera}) => {
  lens.focus = camera === stage.camera ? 1.4 : 4
})
const views = [
  {camera:stage.camera,rect:[0,0,.5,1]},
  {camera:second,rect:[.5,0,.5,1]}
]
stage.pass = {main:lens.main,render() {
  panes.render(stage.scene,views,stage.time)
}}
```

`setLensSamples` queries supported WebGL 2 sample counts on the actual colour format and DEPTH_COMPONENT24. It selects the largest common count above one within the limit and device cap. Zero disables multisampling. Configure it once before allocation. MSAA costs extra storage, resolve bandwidth and often more GPU time.

`LensViews` borrows the renderer and lens. A prepare callback receives the transient LensStage and a split flag. Call `single(scene,camera,dimensions,time)` for ordinary single-camera rendering. `render(scene,views,time)` accepts normalized top-left rectangles on the canvas. Each view clears its own image. It uses renderViews for physical scissors and restores the original viewport. Equal fractions share a target even across an odd seam. The smaller side can resample one extra pixel. Unequal fractions can resize the lens each draw. Split mode cuts temporal history between cameras. Prefer independent passes for persistent TAA or exposure adaptation. Refresh glare in the prepare callback. `pick(camera,roots,x,y)` casts from view-local NDC after applying sourceNDC. Use pickView first for a full-canvas pointer.

## Focus and arc travel

`focusPull(from,to,t)` interpolates reciprocal distance. Start and end clamp to 0.01 world units and the blend clamps to 0 through 1.

```js
import {OrbitGlide, focusPull} from 'saltkit-webgl/lens-views'

const move = new OrbitGlide(rig)
move.move([2,1.3,4],[0,1,0],{duration:1,arc:[0,.9,0],roll:.04})
stage.step = dt => {
  input.frame()
  move.update(dt,input.active)
  rig.update(input,dt)
  move.orient()
  lens.focus = focusPull(1.4,4,move.progress)
}
```

Use an unparented CameraRig in orbit mode. The world-space arc peaks midway. A duration of zero snaps. Interrupt on manual movement to retain the current pose. `orient()` applies absolute roll after rig updates. Keep requesting frames while `moving` is true and update your own subject animations independently.

Run `node --test spec/lens-views.test.mjs spec/views.test.mjs`. Compare both views at odd dimensions, cuts and fractional DPR. [WebGL sample queries](https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/getInternalformatParameter) and [Three viewport control](https://threejs.org/docs/pages/WebGLRenderer.html) cover the underlying operations.
