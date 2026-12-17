# Input and camera controls

Create one `Input` per canvas. Sample once at the beginning of the game step. The stage owns disposal. This example assumes a configured `stage`, a short list of `pickables`, and a native button labeled Select.

```js
import { Vector2 } from 'three'
import { Input, CameraRig, defaultBindings } from './engine/input.js'

const input = stage.own(new Input(stage.canvas, {
  label: 'Explore the room with WASD. Look with IJKL. Enter selects.',
  touch: 'split',
  bindings: { ...defaultBindings, select: [...defaultBindings.select, 'SelectButton'] }
}))
const rig = new CameraRig(stage.camera, {
  mode: 'explore', speed: 3, damping: 12,
  collide(from, to) { to.x = Math.max(-6, Math.min(6, to.x)) }
})
const center = new Vector2()
selectButton.onclick = () => input.pulse('SelectButton')
stage.start(dt => {
  input.frame()
  rig.update(input, dt)
  if (input.pressed('select')) {
    const hit = input.pick(stage.camera, pickables, input.pointer.tap ?? center)
    if (hit) selectObject(hit.object)
  }
})
```

## Actions

| Query | Meaning |
| --- | --- |
| `value(name)`, `down(name)` | Strongest bound value in 0 to 1, and whether it is positive. |
| `input.active` | At least one mapped control has a nonzero device value, including keyboard and pointer changes since the last frame. Read `pressed()` for short pulses. |
| `axis('left', 'right')` | Right minus left in -1 to 1. |
| `pressed(name)`, `released(name)` | Edges since the previous sample. A short tap can produce both. Repeated reads in the same frame are stable. |
| `bind('jump', ['KeyE', 'PadButton1'])` | Replace one action. Pass `[]` to unbind. Save the JSON-safe `input.bindings` snapshot and restore via the constructor. An explicit bindings map replaces the defaults. |
| `set('Stick', value)`, `pulse('SelectButton')` | Send a mapped token from an external control. A pulse begins and ends between samples. |
| `reset()`, `pause(flag)` | Clear all holds, edges and motion. Pause also stops event handling and releases pointer lock. Use `pause(false)` to resume. |

Use physical `KeyboardEvent.code` names. Mouse holds are `Mouse0` to `Mouse4`. `Pointer` combines primary mouse, pen and non-stick touch holds. Check `pointer.cancelled` when handling release to distinguish interrupted gestures. `Tap` fires on a primary click or touch with at most eight CSS pixels of travel. `WheelUp` and `WheelDown` are pulses.

The default controls cover WASD or arrows for movement, IJKL for looking, plus and minus for zoom, Shift to run, Space to jump, Enter or tap to select and Escape to pause. Gamepads use the first connected slot by default. Choose `gamepad: 1` for the second slot or `false` to disable. Bind `PadButton0`, `PadAxis0-`, `PadAxis1+` and similar tokens by index. The first two stick pairs share a rescaled radial `deadzone` of 0.16. Use `new Input(null)` and `frame([pad])` for deterministic tests.

## Pointer and camera

- `pointer.x/y` are local CSS pixels, `u/v` are fractions from top left and `ndc` is a Three.js vector with Y up. Use a borderless canvas. Render resolution and display density are independent. `pointer.tap` retains the last tap's NDC for one frame even if the pointer moves. Copy vectors you need to keep.
- `hover: false` detaches idle pointer movement tracking. Use it for games that only need clicks, touch, drag and locked view control. Coordinates then describe the latest sampled gesture. Leave hover enabled for previews that follow the cursor.
- `pick(camera, roots, ndc?)` returns the nearest visible, in-range intersection or `null`. It defaults to the last tap in this sample or the pointer when inside. Supply a mesh, group or array. Keep roots small since picking updates world transforms and raycasts descendants.
- `delta.x/y` accumulate drag or locked movement. `delta.wheel` is pixel-scaled, positive down. `delta.pinch` is the log of the ratio of new to old finger spacing. Apply these deltas once, without another multiplication by frame time.
- The default `touch: 'orbit'` uses one finger to turn and two for turn plus pinch. In `'split'` mode a left-half start creates a virtual stick with a 56 CSS pixel `touchRadius`. A simultaneous right drag turns. The stick sends `TouchX-`, `TouchX+`, `TouchY-` and `TouchY+`. Use `touch: false` for native page gestures.
- `CameraRig` is optional. Its default `'orbit'` mode turns around a mutable Three.js `target` vector, limits distance to 0.3 through 200 and zooms with wheel, pinch or keys. `'explore'` walks horizontally. Use an unparented Y-up camera. Call `sync()` after another system moves the camera. `damping: 0` gives immediate response. The optional `collide(from, to)` callback edits the proposed eye in place. The origin is the orbit target or previous eye. Both vectors are borrowed.

## Ownership and accessibility

Click or Tab to focus. The canvas receives a tab stop when missing. Existing labels and tab order survive disposal. Provide visible keyboard instructions, native menu buttons and a focus indicator. Modified shortcuts, text fields, Tab and browser zoom stay available. Set `preventDefault: false` to allow native wheel, key and touch behavior. Blur, page hiding and hidden documents clear held inputs. If pointer capture fails, window listeners track the two active contacts through an off-canvas release. Request `await input.lock()` only from a user gesture and keep drag available if it returns false. Call `unlock()` to exit.

When pausing the stage, also pause input and resume both from a native button. Pass `onControl: enabled => { input.pause(!enabled); if (enabled) rig.sync() }` to a director. For fixed-step physics, read edges once per game frame and queue them until a simulation tick consumes them. Call `input.dispose()` yourself when outside a stage.

For on-demand rendering, wake the stage on device events. Keep requesting frames while `!input.paused && (input.active || rig.moving)`. The rig reports true until its yaw, pitch or orbit distance finishes damping. Continue polling a connected gamepad since stick movement has no equivalent DOM event. Call `frame()` on each requested frame. An idle sample scans no action bindings. Drag coordinates still use current canvas bounds to account for layout changes.

Run `node --test spec/input.test.mjs` and `node tools/check-input.mjs`. Chrome tests use desktop and touch emulation with simulated gamepads and pointer lock.
