# prime-shadows

## Prepare directional shadow programs before the reveal

Use warmDevice with a camera, shadows and a retained owner. For separate preparation pass the real scene, camera and render target to primeShadows.

```js
import {primeShadows} from 'saltkit-webgl/prime-shadows'
const lease = await primeShadows(renderer, group, {scene, camera, target, signal})
console.log(lease.count)
const release = () => lease.dispose()
```

## Cost and checks

Keep the lease alive through the first use. Depth variants cost link time and program storage. Unsupported shadow modes can return zero.

Compare p99 and the slowest reveal frame. Abort once, confirm the prior target and shadow state and check the lifetime count after release.
