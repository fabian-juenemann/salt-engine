# Interaction

`Panel3D` and `Hands` are independent. Both work without a render loop. The panel allocates a canvas texture on its first attachment or explicit render. Hands use ordinary Three.js objects or bones as sockets.

## A control panel on a mesh

Use a mesh with ordinary UVs and a material that samples a color map. Here `screen` is the mesh, `stage` owns the scene, and `input` is the game's [Input](input.md). Call `updatePanel()` once after `input.frame()` while interacting with the screen.

```js
import { Panel3D } from './engine/interaction.js'

const panel = stage.own(new Panel3D([
  { id: 'Light', onChange: on => light.visible = on },
  { id: 'Call', type: 'momentary', onChange: held => intercom(held) },
  { id: 'Level', type: 'slider', min: 0, max: 2, step: 0.1, value: 1,
    onChange: level => light.intensity = level }
]).attach(screen.material))

input.bind('contact', 'Pointer')

function updatePanel() {
  const start = input.pressed('contact')
  const held = input.down('contact')
  const end = input.released('contact')
  if (start || held || end) {
    const uv = input.pick(stage.camera, screen)?.uv
    if (start) panel.pointer('down', uv)
    if (held) panel.pointer('move', uv)
    if (end) panel.pointer(input.pointer.cancelled ? 'cancel' : 'up', uv)
  } else if (panel.captured() !== null) {
    panel.pointer('cancel')
  }
  panel.render()
}
```

- Controls fill equal rows by default. Give a control `rect: [x, y, width, height]` in fractions from top left. `hit(uv)` converts raw Three.js UVs to this space and returns the last enabled control under the pointer. Use untransformed UVs.
- A toggle commits on release over the same control. Momentary buttons release even outside. A slider keeps ownership across other controls, clamps to its range and restores its starting value on cancel. For multiple independent pointers, pass each DOM pointer ID as the third argument to `pointer`. Route all moves and releases to the owning panel, including misses with `null` UV. The example uses one combined pointer.
- In panel mode forward `panel.key(event.code, event.type === 'keydown')` from the focused canvas, leaving browser shortcuts alone. Up and Down move focus. Left, Right, Home and End adjust sliders. Space or Enter press and release buttons. Escape cancels. Avoid moving the camera with the same input. Call `panel.cancel()` on blur, pause and exit. Provide native buttons and range inputs alongside 3D controls for screen readers. Use `panel.set(id, value)` and the panel option `onChange(id, value, source)` to keep them in sync.
- `render()` returns false while clean. Multiple changes before rendering produce one texture update. The default canvas is 512 by 256. Supply `draw(ctx, panel)` for custom graphics, then call `invalidate()` if external drawing data changes. Use `attach(material, 'emissiveMap')` for another texture slot or `attach(shader.uniforms.display, 'value')` for a shader sampler. `dispose()` restores slots still owned by the panel and releases its texture. Materials and earlier maps remain yours.

## Context actions and hand occupancy

Register an object root once per actor. `context(hit?.object)` walks up from a raycast child and returns a proposed action or `null`. It changes no state. Use its `kind`, `object`, `hand` and `socket` to show a prompt.

```js
import { Matrix4 } from 'three'
import { Hands } from './engine/interaction.js'

const hands = stage.own(new Hands({ right: rightBone, left: leftBone }, {
  world: stage.scene,
  onEnd: action => updatePrompt(action.state)
}))
hands.add(lantern, {
  hand: 'right', grip: new Matrix4().makeTranslation(0, -0.08, 0),
  use: () => toggleLamp()
})
hands.add(door, {
  carry: false,
  use: action => pushHandle(action.hand),
  alternate: () => callForHelp()
})

function reach(hit) {
  const action = hands.begin(hit?.object)
  if (action) playReach(action, action.commit, action.cancel)
}
```

- `trigger(object)` acts immediately. `begin(object)` reserves the object and hand before the optional `onBegin(action)` hook. In the example the game supplies `playReach`, which calls `commit()` at contact or `cancel()` if interrupted. Only the first call settles an action. `onEnd` sees `committed` or `cancelled`. Hooks are synchronous. There are no timers.
- Automatic actions pick up a free item, use a held item with a use callback, or drop a held item without one. A fixed control uses `carry: false`. Busy preferred hands fall back to another free socket in declaration order. With no free socket an explicit `alternate` runs with `hand` and `socket` both null. Without it the action is unavailable. Specify `'pickup'`, `'use'` or `'drop'` as the second argument to request only that action.
- `busy('right')` includes pending reservations. `held('right')` returns the carried object or `null`. Use `drop('right')` for immediate release. Concurrent actors cannot reserve the same registered object. Register a single interaction root for each portable object.
- Pickup preserves the world pose by default. A `grip` matrix instead specifies the full local pose under the socket. Dropping preserves the current world pose under `world`, the original parent when omitted, or no parent for `null`. Prefer uniformly scaled socket ancestors. When exact preservation requires shear, the local matrix stays authoritative with `matrixAutoUpdate` disabled. Suspend external physics writes while carrying.
- `cancel()` stops pending reaches. `remove(object)` cancels and releases one item. `dispose()` releases everything, preserving user-owned meshes, bones and materials. If the drop parent is singular or cyclic, teardown detaches the item with its world matrix intact.

Run `node --test spec/interaction.test.mjs` for capture, reparenting, cancellation and ownership cases. `node tools/check-input.mjs` exercises real canvas drawing and UV input in headless Chrome.
