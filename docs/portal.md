# A window into another scene

`Portal` owns a rectangular surface and a separate camera and color/depth target. Use a standard Three.js WebGL renderer with a perspective or orthographic camera. This setup assumes a configured stage in the first world and an independent `otherScene` containing the objects to show.

```js
import { Object3D } from 'three'
import { Portal } from './engine/portal.js'

const exit = new Object3D()
exit.position.set(6, 1.5, 2)
otherScene.add(exit)
const gate = stage.own(new Portal({
  exit, size: [2, 3], width: 384, height: 512
}))
gate.entry.position.set(0, 1.5, -4)
stage.scene.add(gate.entry)

let otherEpoch = 0
const detach = stage.use(({ renderer, camera }) => {
  gate.capture(renderer, otherScene, camera, otherEpoch)
})
```

The entry's local **+Z** faces the viewer. The exit's local **+Z** points **into** the visible part of the second world (opposite of a standard Three.js camera's `-Z` look direction - rotate `exit.rotation.y = Math.PI` if your destination geometry sits along `-Z`). Rotate either anchor to aim it. Set `size` in entry-local units. Keep the owned `mesh` fixed under `entry`. Both anchors can have rotated, translated and uniformly scaled parents. A nonuniform, sheared or singular world frame disables capture. A ratio of two means a meter of travel becomes two meters after crossing.

## Walking through a portal

The [Windwechsel example](../examples/portal.js) joins two independent scenes. Its local UI uses German labels. Take the orange ball with E, move forward with W or choose **Zum Steg**, then place it on the pier's empty stand with E. Use **Zum Hof** to walk back. The wheel keeps turning in the other scene. Enable **Ton ein** to hear the shore through the opening and footsteps on stone or wood.

Drag to turn or use the arrow keys. On touchscreens, drag the left half to walk and the right half to look. P pauses and R restarts. The guided route uses [NavGrid](navigation.md) with the same obstacle footprints as the walking controller. Manual movement cancels guidance. With reduced motion enabled, the route buttons change rooms immediately and the background animation stops.

The matching gates have equal scale and face local +Z in each room. The example predicts the last two centimetres of approach to avoid clipping the entry at the eye. A successful `nextWalk.handoff(previousWalk, mappedFeet, yaw + Math.PI, pitch)` keeps the stride and momentum. [Hands](interaction.md) attaches the ball to a camera socket during transport. A foreground pass keeps the carried object visible when the camera crosses the wall. The two stands remain part of their respective worlds.

The shore and wheel emitters live on the pier. For a listener in the yard, first use the reverse portal's `point()` to put the emitters into yard coordinates. Pass that position and the entry anchor to [Soundscape](../engine/soundscape.js) through its `portal` option. On the pier, use the direct position. This approximation bends the final audible path toward the opening. It does not simulate diffraction over the entire aperture.

## Updating and cost

- Call `capture` before the main draw. Increment `otherEpoch` when the destination's geometry, lights, materials or animation change. Alternatively call `gate.invalidate()`. Changes to the main camera, viewport dimensions, destination scene or either frame invalidate the view automatically. `capture` is true for a fresh draw. Check `ready` to distinguish a valid cached view from an unavailable one.
- Visibility uses the physical viewport, parent visibility, layers, front side and the clipped projected polygon. A fully offscreen aperture costs no secondary draw. A wall hiding the portal from the viewer does not automatically suppress the pass. **Important distinction:** `gate.enable(false)` renders the portal as a closed door showing the solid `fallback` color; set `gate.entry.visible = false` (in addition to `enable(false)`) when you want the portal mesh completely invisible / open before activation.
- On leaving a world, `trim()` shrinks an inactive target to a one-pixel placeholder and invalidates the old image. The next visible capture reallocates storage. It returns false for a busy, bound, already minimal or disposed target. Keep the allocation across short occlusions to avoid repeated reallocations.
- `minPixels` defaults to 16 square pixels. `resolution` defaults to one target pixel per source pixel. Target dimensions round up in 32-pixel increments with delayed shrinking. The width and height caps default to 512 each and also respect the device limit. `pixels` reports the projected opening before the filter margin. `bytes` estimates color and depth storage. `hdr: true` uses half-float color and needs a compatible framebuffer.
- One portal capture can run per renderer at a time. Nested calls return false. Add `exclude: [object]` or call `gate.exclude(object)` for mirrors, other portal surfaces or helpers that must stay hidden in the destination pass. Use `layers` for a destination camera bit mask. The pass reuses shadow maps. Refresh them separately when needed.
- The second scene is clipped just inside the exit by `bias`, default 0.001 destination units. The entry mesh itself obeys the source camera's near plane. Keep this plane close enough for the intended approach and switch scenes deliberately when crossing. Reversed-depth, XR array cameras, recursive rendering and WebGPU are outside this module.

## Picking and crossing

The source and destination positions below are world coordinates. Use `gate.ray` when a raycast in the source world hits `gate.mesh` first. The final parameter limits source travel so a nearer object can block the interaction.

```js
import { Raycaster } from 'three'

const remote = new Raycaster()
function pickThrough(localRaycaster, hit, targets) {
  if (!gate.ready || hit?.object !== gate.mesh) return null
  if (!gate.ray(localRaycaster.ray, remote.ray, hit.distance)) return null
  remote.camera = gate.camera
  remote.layers.mask = gate.camera.layers.mask
  return remote.intersectObjects(targets, true)[0] ?? null
}
```

`crosses(previous, current, margin)` detects a front-to-back segment inside the rectangle. The optional margin shrinks each edge in source world units. The game decides when and how to switch worlds. Use `point(position, out)` for a new position, `vector(velocity, out)` for rotated and scaled motion and `matrix(object.matrixWorld, out)` for a full pose. Convert world results to parent space before assigning local transforms. Normalize a mapped direction if it must remain a unit vector. `transform` and `crop` are borrowed matrices or bounds. The helper does not move physics bodies, transfer ownership or mix audio.

Call `detach()` when leaving the stage task. `gate.dispose()` detaches and releases the owned mesh, material and target. The two anchor objects and both scenes remain the caller's.

## Provenance and checks

The entrance-local X/Z turn adapts [Three.js r187 webgl_portal.renderPortal](https://github.com/mrdoob/three.js/blob/r187/examples/webgl_portal.html#L169-L189), covered by the [Three.js MIT license](https://raw.githubusercontent.com/mrdoob/three.js/r187/LICENSE) in `NOTICE.txt`. A single world matrix now transforms cameras, rays and poses. The local implementation clips the source quad in homogeneous coordinates, crops the projection to its visible bounds and reuses `ViewTarget` and `clipProjection` from [planar.js](../engine/planar.js). This supports partially visible openings and separate scenes.

Run `node --test spec/portal.test.mjs` and `node tools/check-portal.mjs`. The [browser result](../checks/portal.json) covers a synthetic second world at 640 by 384. Pixel reads check the exit clipping plane, left/right placement, foreground boundary, partial view, orthographic view and content refresh. Timings are warm offscreen batch averages for a few colored panels. They exclude the main draw and cannot predict a full game scene.

Run `node tools/check-portal.mjs --walk` to bundle and test the walkthrough independently. The [walkthrough result](../checks/portal-walk.json) records headless desktop and emulated phone interaction, transfers, pickup, activation, return, pause, reset, reduced motion and a WebGL fallback. Browser audio output is muted. The check observes emitter and control state.
