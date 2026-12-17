# Travel camera

Blend camera roll from a map view into a standing view and keep one background panorama aligned through coordinate changes.

## Inspect a climbing wall

Assume a Y-up scene and an unparented perspective camera. The two up axes must both project onto the image during the transition. Place the camera slightly off centre before starting a turn away from a directly overhead view.

```js
import {Vector3} from 'three'
import {aimBetween, Panorama} from 'saltkit-webgl/travel-camera'

const target = new Vector3(0, 2, 0)
const north = new Vector3(0, 0, -1)
const up = new Vector3(0, 1, 0)
const ridge = new Panorama(ridgeTexture, {yaw:0.31})
scene.add(ridge.root)

function frame(progress) {
  camera.position.set(4, 32 - progress * 26, 3 + progress * 11)
  aimBetween(camera, target, north, up, progress)
  ridge.set(0.7).update(camera)
}
```

`aimBetween(camera, target, fromUp, toUp, weight, roll=0)` interpolates the signed angle of the two projected up directions around the optical axis. Weight is in [0,1]. Roll is an extra local rotation in radians. A parallel active up vector has no image direction. Such a target or a coincident camera position throws. Antiparallel projections have two equally short paths. Add an intermediate direction for deliberate long rotations. The function mutates and returns the camera. It allocates no per-frame vectors and keeps no time history.

`Panorama` accepts a borrowed equirectangular Three.js texture. Set `pitch`, `yaw`, `roll` in radians or keep the zero defaults. The default sphere uses 72 horizontal segments and 48 rows. Choose 3 to 512 segments and 2 to 256 rows at construction. The mesh begins hidden. `set(gain, turn=0, frame=null)` takes linear brightness, an added yaw and an optional world-frame quaternion. Gain zero hides the sphere and skips position work. Call `update(camera)` after adjusting the camera and far plane.

For one visible panorama, budget one background draw and the supplied map. It writes no depth. Attach `root` to an untransformed scene, and move that same root to the next scene when changing coordinate systems. The sphere follows the eye at 78% of the far distance. Use a conventional perspective frustum with a much smaller near distance. A panorama provides no nearby parallax. Use a separate geometry layer for objects that should pass the camera. `dispose()` detaches the sphere and frees its geometry and material. Release the texture yourself when all consumers are done.

See [Three.js Object3D](https://threejs.org/docs/pages/Object3D.html) for the camera orientation and parent-space conventions. Run `node --test spec/travel-camera.test.mjs spec/voyage-transitions.test.mjs` for roll, seek, visibility and translated-camera checks.
