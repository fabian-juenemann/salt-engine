# photographic

## Keep detail on a bright horizon

Grade once at the final SDR output. Apply bounded luminance detail after temporal accumulation so it cannot feed back into history. Set sharpness to zero to skip the four neighbor reads.

```js
import {photographicOutput,sharpenLens} from 'saltkit-webgl/photographic'
import {LensPass} from 'saltkit-webgl/lens'
const output = photographicOutput({toe:.36,shoulder:.79,exposure:1.13})
const lens = sharpenLens(new LensPass(renderer,{hdr:true,output,sharpness:.65}))
```

Call `sharpenLens` before the first compile. This changes the final material on the passed LensPass. The optional parameters include white balance in kelvin, dither from 0 to 1, toe from 0 to 0.5 and shoulder from 0 to 1. Dispose the lens when its owner leaves.

## Cost and checks

sRGB output uses the existing final pass. This adds arithmetic and supports no neural reconstruction. The example is a starting point for the flight camera.

Capture matching stills and moving sequences. Inspect dark clipping, sky highlights, saturation, fine structures, shimmer and median GPU time in both test orders.
