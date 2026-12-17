# Tactile 3D Grab & Drag (`saltkit-webgl/grab`)

Turn any Three.js mesh or group into a weighted, physical 3D control - a rail slider, ground-plane drag, rotational dial, or push button - with desktop pointer capture, touch, keyboard fallback, forgiving hollow-frame hit boxes, `WorldWarp` alignment, explicit `screenAxis`, hover glow, detent ticks, live `velocity`/`speed` readouts (for `IndustrialFoley.scrape()`), and normalized `0..1` progress that plugs directly into a visitor-driven `Director`.

## Quick Start

```js
import { GrabRig } from 'saltkit-webgl/grab'

const grab = stage.own(new GrabRig({
  camera: stage.camera,
  domElement: stage.canvas,
  warp,                        // optional WorldWarp instance so picking & dragging track bent space
  hintAfter: 4,
  onHint: () => showHint('Drag the gantry or use Arrow keys')
}))

const handle = grab.add(gantryGroup, {
  mode: 'rail',               // 'rail' | 'plane' | 'dial' | 'button'
  axis: [0, 0, -1],           // world slide axis
  min: 0, max: 14,            // meters along axis
  weight: 0.45,               // 0 = instant, 0.7 = heavy mechanical inertia
  hitBox: true,               // default true: AABB fallback catches hollow frames & thin handles
  hitPadding: 0.15,           // meters of extra forgiving hit margin
  pixelsPerRange: 340,        // optional: exact pixel drag span for full min..max travel
  screenAxis: 'up',           // optional: lock screen drag direction ('up'|'down'|'left'|'right'|[sx,sy])
  detents: [0, 0.33, 0.66, 1],
  snap: false,
  hoverEmissive: 0x26160c,
  keys: ['ArrowUp', 'ArrowDown'],
  onDetent: () => { shake.impact(0.16); foley.hit('latch', 0.7) }
})

// Inside stage.start(dt):
grab.update(dt)
foley.scrape(handle.speed, { material: 'steel' })
// Read handle.progress (0..1) or drive Director directly:
// new Director(clips, { driver: () => handle.progress * 12, driverDamping: 8 })
```

## Modes

- **`rail`**: Slides along a 3D `axis` between `min` and `max` meters relative to initial position. Projects from the object's base/pivot below camera eye level so grabbing tall handles above eye height never flips direction; set `screenAxis: 'up'` (or `'right'`, etc.) and `pixelsPerRange` for guaranteed uniform drag feel.
- **`plane`**: Drags in 2D across a plane with `normal` (default `[0, 1, 0]`) clamped by optional `bounds: { minX, maxX, minZ, maxZ }`.
- **`dial`**: Rotates around `axis` between `min` and `max` radians. Supports both rim-orbit dragging and center-click linear drag.
- **`button`**: Toggles `value` (`0` / `1`) on pointer press and fires `onPress(state, handle)`.

## Deterministic Seeking, Scrubbing & Cleanup

- Call `handle.setProgress(p, true)` (or `handle.setValue(v, true)`) to snap immediately during `Restart` or `capture.mjs` `--scrub`:
  `window.__saltScrub = p => { handle.setProgress(p, true); film.scrub(p * duration); };`
- Pass `stage.own(grab)` so all pointer and keyboard listeners clean up automatically on `stage.dispose()`.
- Ensure HUD text overlays (`#caption`, `#hint`) use `pointer-events: none` so they never block pointer hits on the `<canvas>`.
