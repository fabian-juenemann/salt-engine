# Space-as-a-Material World Deformation (`saltkit-webgl/world-warp`)

Bend, curl, fold, twist, wave, or curve an entire Three.js scene into a tiny planet in 5 lines - with recomputed lighting normals, bent `PCFShadowMap` shadows, `InstancedMesh` support, `LensPass` compatibility, full 360 deg+ smooth curl without `NaN` artifacts, and an exact CPU mirror `warp.point(vec3)` so `GrabRig`, labels, and cameras stay aligned with the warped world.

## Quick Start

```js
import { PlaneGeometry } from 'three'
import { WorldWarp } from 'saltkit-webgl/world-warp'
import { solveWarpCamera, applyCameraPose } from 'saltkit-webgl/camera-guide'

// Ground plane sizing tip: make width >= radius * 8 (e.g. 260m for radius 32m) with 80-112 segments
// so high-strength curls never expose raw mesh side edges against the sky!
const groundGeo = new PlaneGeometry(260, 260, 96, 96)

const warp = stage.own(new WorldWarp({
  mode: 'curl',          // 'curl' | 'fold' | 'planet' | 'twist' | 'wave' | 'pinch'
  strength: 0,           // animate 0 -> 1 smoothly (e.g. from GrabRig progress or Director sample)
  pivot: [0, 0, -12],    // hinge origin in world space
  radius: 34             // curvature radius in meters
}))

// Patch all MeshStandardMaterial / MeshPhysicalMaterial meshes + shadow casters in one call!
// Mark skyboxes or HUD meshes with mesh.userData.noWarp = true to exclude them.
skyMesh.userData.noWarp = true
warp.apply(stage.scene)
window.__saltWarp = warp // lets capture.mjs measure screen framing at warped world coordinates!

// Inside Director sample(t) or stage.start(dt):
warp.strength = handle.progress
// Query exact bent world coordinate on CPU:
const bentPos = warp.point([0, 2, -30])
// Optional curved-space / over-the-top camera tracking without gimbal flip:
// applyCameraPose(camera, solveWarpCamera({ warp, anchor: [0, 0, -24], mode: 'over-the-top' }))
```

## Stacking with `RealitySwap`, `applyTriplanar`, and `makeSign3D.setText()`

- All three shader hooks compose safely on the same `MeshStandardMaterial`: `applyTriplanar(mat)` -> `warp.apply(stage.scene)` -> `swap.apply(stage.scene)`.
- `RealitySwap` evaluates `origin`/`radius` in **pre-warp** world space so blueprint grid lines bend cleanly alongside the curled geometry without swimming.
- `makeSign3D.setText()` automatically detects an attached `WorldWarp` and preserves `frustumCulled = false` and bent `customDepthMaterial` on newly built letter meshes.
- Pass `hemi` into `applyLook('bleached-noon', { rig, lens, fog, weather, hemi })` so upside-down curled ground surfaces receive warm bright bounce instead of dark brown undersides.

## Keeping `GrabRig` Aligned in Warped Space

Pass `warp` directly to `GrabRig` so raycasting and screen-space rail drags match the bent geometry:

```js
const grab = stage.own(new GrabRig({ camera, domElement: canvas, warp }))
```

## Modes (Exact Geometry & Riding Rigid Objects)

- **`curl`**: Continuous architectural overhead curl lifting the ground plane smoothly along a circle of radius `radius` past `pivot.z` (full 360 deg halo ring at `2 * Math.PI * radius` when `maxAngle: 0`, so pushed objects travel overhead and arrive behind the visitor - or pass `maxAngle: Math.PI * 0.48` to cap as a crisp vertical wall! **Art-direction tip:** curling lifts the ground plane behind your subjects, replacing the sky backdrop - give hero subjects strong tonal or color contrast against the ground!).
- **`fold`**: Hinged planar fold pivoting cleanly upward past `pivot.z`.
- **`planet`**: Wraps flat ground radially around `pivot` into a full 3D sphere of radius `radius / strength` - closes seamlessly at the antipode distance `Math.PI * radius`, full circumference `2 * Math.PI * radius`. **Tip:** wide warped meshes squeeze toward the far pole; call `warp.carry(rigidObj, distanceAlongMinusZ)` (or `warp.frame(point)`) to carry rigid `noWarp` characters, statues or signs cleanly around the whole planet without distortion!
- **`twist`**: Helical tunnel twist around Z past `pivot.z`.
- **`wave`**: Monumental architectural ground swell (advance `warp.time += dt`).
- **`pinch`**: Gravitational sinkhole funnel pulling toward `pivot`.
