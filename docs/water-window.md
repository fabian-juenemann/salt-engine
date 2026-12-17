# Water reflection windows

Limit a horizontal mirror capture to rows reachable by water, accounting for camera roll, surface tilt and mip filtering.

## Usage

waterRows(camera, rows, padY = 0, border = 2) gives the upper water boundary in bottom-origin target rows. padY is a nonnegative UV allowance and border is in pixels. Use current world and projection matrices.

WaterWindow borrows one PlanarReflection and controls its [render target scissor](https://threejs.org/docs/pages/RenderTarget.html). Set front to the largest world Z reached by water, or omit it for an unbounded plane. maxRoughness must cover the filtered roughness of all receivers and defaults to .68. margin adds a displacement allowance in world units, default .002. fit(camera, slope = 0) uses the maximum horizontal normal length divided by normal Y, including ripples and wind.

```js
import {PerspectiveCamera} from 'three'
import {PlanarReflection} from 'saltkit-webgl/planar'
import {WaterWindow} from 'saltkit-webgl/water-window'
const camera = new PerspectiveCamera(48,16/9,.05,110)
camera.position.set(0,1.7,9)
camera.updateMatrixWorld()
const mirror = new PlanarReflection({width:512,height:288,distortion:.26})
const fountain = new WaterWindow(mirror,{front:3,maxRoughness:.34})
const visible = fountain.fit(camera,.23)
console.log(visible,fountain.coverage)
fountain.enabled = false
mirror.dispose()
```

## Costs and checks

Call fit immediately before capture. Skip capture on false. A broader window invalidates a cached crop. The caller still manages changing scene epochs. Disable with enabled = false to release the crop before reusing the mirror. Off-axis views, inverted cameras and unsupported planes fall back to full height. Keep the camera rigid and perspective for the optimization.

coverage is the captured height fraction. [WebGL scissoring](https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/scissor) reduces fragment work while retaining the whole render target and scene traversal. Compare along a shoreline with and without cropping, especially with a low eye and strong disturbances.

Run `node --test spec/water-window.test.mjs` for the CPU checks.
