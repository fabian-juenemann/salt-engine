# Stable exposure on fast camera paths

Use TravelLens in a driving game, flight, space journey or a long shot where ordinary motion exceeds two scene units in one frame.

```js
import { TravelLens } from 'saltkit-webgl/travel-lens'
const lens = stage.own(new TravelLens(stage.renderer, {
  maxSpeed: 125,
  autoExposure: true,
  temporal: { history: .81, jitter: .58, compact: true }
}))
stage.pass = lens
// Call this at a real cut, teleport, change of view or respawn.
function onCameraCut() { lens.cut() }
```

Choose `maxSpeed` in world units per second, including relative motion of the camera rig. Use the fastest expected continuous camera movement with a little headroom. It is not a limit on the player. A value of zero retains [LensPass](lens.md) behavior. The normal distance guard stays at two units until `maxSpeed × elapsed seconds` is larger. Backwards time, a gap above 135 ms, a changed camera or scene, large turns and intentional cuts still invalidate history. Resizes reset spatial data.

The extra check makes no GPU calls and allocates no new frame buffers. The optional temporal and exposure passes have their own costs. A compact HDR history uses two six-byte targets per pixel, about 23.73 MiB together at 1920 × 1080. Start with exposure alone if memory or GPU time is tight. Confirm the cost in `lens.bytes`, `stage.report()` and a repeatable camera path. A renderer without WebGL 2 needs its own [Canvas fallback](fallback.md).

To reproduce the camera guard check in the development checkout, compare the following two commands. Frames step at a simulated 30 Hz. Per-frame exposure readback makes this a stability test, not a throughput measurement.

```sh
node tools/check-nordflug.mjs --legacy --label=legacy --ev --at=227 --rate=30 --width=1280 --frames=80 --modes=on
node tools/check-nordflug.mjs --label=travel --ev --at=227 --rate=30 --width=1280 --frames=80 --modes=on --steady
```

Use `node tools/check-nordflug.mjs --label=timing --at=4 --rate=60 --frames=180` to compare like-for-like render paths with no readback. The renderer is stepped once per browser callback. Report actual frame intervals separately from the fixed simulation rate.
