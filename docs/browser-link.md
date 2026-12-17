# Redraw on interaction

For a turn-based game, object viewer or editor, set `continuous: false`. Stage draws its initial frame. BrowserLink then calls `stage.request()` on relevant events. Repeated changes before a frame share a draw. Stage retains its own frame rate, resolution and quality settings.

This example expects a canvas with a CSS size, an input of type range and a button with the ID `close`.

```js
import { IcosahedronGeometry, Mesh, MeshNormalMaterial } from 'three'
import { Stage } from 'saltkit-webgl/runtime'
import { Input, CameraRig } from 'saltkit-webgl/input'
import { BrowserLink } from 'saltkit-webgl/browser-link'

const canvas = document.querySelector('canvas')
const angle = document.querySelector('input[type="range"]')
if (!canvas || !(angle instanceof HTMLInputElement)) throw Error('Missing canvas or angle')
const stage = new Stage({ canvas, continuous: false, offscreen: true })
stage.camera.position.z = 4
const shape = new Mesh(stage.own(new IcosahedronGeometry(1, 1)), stage.own(new MeshNormalMaterial()))
stage.scene.add(shape)
const input = stage.own(new Input(canvas, { gamepad: false, hover: false, label: 'Drag to rotate. W and S zoom.' }))
const rig = new CameraRig(stage.camera)
stage.own(new BrowserLink(stage, {
  controls: [angle],
  hover: false,
  whileActive: () => !input.paused && (input.active || rig.moving)
}))
stage.start(dt => {
  input.frame()
  rig.update(input, dt)
  shape.rotation.y = angle.valueAsNumber * 0.01
})
document.querySelector('#close')?.addEventListener('click', () => stage.dispose(), { once: true })
```

## Keep layout work together

When HUD changes leave the canvas in place, run `input.frame()` before writing HUD styles. Group the writes afterward. A position sample may need the canvas bounds, and a geometry read between pending style changes can [force extra layout work](https://web.dev/articles/avoid-large-complex-layouts-and-layout-thrashing).

Run `node tools/check-browser-link.mjs --layout` for the CPU-only test in `checks/browser-link-layout.json`. It changes the width of a 180-cell grid twice per iteration and reads its final geometry in every case. Median time per iteration across nine blocks of 64 synthetic moves fell from 2.09 ms with input between the writes to 1.06 ms with input first. A test version without continuous coordinate updates took 1.08 ms. The production version kept all 64 samples and the same final layout. If a change moves the canvas, sample its current geometry. Translating only the canvas by 80 pixels moved the local pointer from 89 to 9 at the same client position.

## What wakes the scene

- The canvas receives keys, wheel, pointer events for mouse, touch and pen, and focus changes. Releases and cancellations for a drag that began here also count outside the canvas. Passive listeners leave browser defaults to the game and [Input](./input.md).
- A capture request [can still be pending](https://www.w3.org/TR/pointerevents3/#dom-element-haspointercapture) when `hasPointerCapture()` returns true. Window movement listeners stay active until `gotpointercapture` confirms all contacts. A trusted [loss of capture](https://www.w3.org/TR/pointerevents3/#the-lostpointercapture-event) while buttons remain down restores them. Leaving the document without capture, releasing, losing focus or hiding the page clears the contact. Salt Input cancels tap recognition for the interrupted drag. A buttonless mouse or pen move can recover a missed release.
- `hover` defaults to true. Set it to false on both Input and BrowserLink if free movement and leaving the canvas have no visible effect. The pointer move listeners then attach only during drag or pointer lock.
- `controls` accepts elements or containers with bubbling `input` and `change` events. A script setting a range value [may emit neither event](https://developer.mozilla.org/en-US/docs/Web/API/Element/input_event). Call `stage.request()` directly after programmatic changes, asset arrivals and custom button actions.
- `whileActive` is a predicate checked after the game step when another frame would otherwise be unnecessary. Return true while an action is held or motion is settling. Sample `input.frame()` once in the game step. A wake after a long idle gap starts with zero elapsed time. A held key then advances on subsequent frames. Games with ongoing physics, animation or gamepad polling can keep `continuous: true`.

The adapter schedules no independent animation frames or timers and reads no layout bounds. Stage handles visibility, optional viewport intersection, sizing and context recovery. BrowserLink uses one independent `stage.hold()` across overlapping [page transitions, freeze and resume](https://developer.chrome.com/docs/web-platform/page-lifecycle-api). A [restored page](https://web.dev/articles/bfcache) can redraw without restarting a stopped game or unpausing its menu. Each browser decides whether to cache a page.

By default a top-level window waits for focus and suspends on blur. Iframes can draw before focus. Set `suspendOnBlur` explicitly to override either default. `link.suspended` describes only this link's hold. Use `stage.own(link)` or call `link.dispose()` to detach listeners, remove the optional frame task and release that hold.

## Timing

Pass `onLatency: ms => samples.push(ms)` to sample once per affected frame. Timing starts at the first qualifying [event timestamp](https://developer.mozilla.org/en-US/docs/Web/API/Event/timeStamp) and ends at the link's pre-render task after the game step. It includes event dispatch and game update time. GPU work, composition and display scanout occur later. Suspensions and resets invalidate pending samples. With `onLatency` alone, the stage task is installed only for a pending sample. The link calls no timer when this option is omitted.

For browser input-to-rendering measurements, pass `onPaint: (ms, eventName) => record(ms, eventName)`. This option uses a [PerformanceObserver for event timing](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceEventTiming). It does not install a stage task or schedule frames. It matches trusted, discrete input delivered to the link by event name, original timestamp and target when exposed. Only the latest 32 candidates within the current stage epoch are eligible. Multiple events can share a paint.

Observation starts on a qualifying discrete event. Visibility loss, page navigation, freeze and focus loss disconnect it. A manually paused stage ignores new demand and disconnects on the next received event or observer delivery. The link leaves the application's `stage.onActivity` callback intact. The next eligible event resumes observation without an idle polling loop.

The [Event Timing specification](https://www.w3.org/TR/event-timing/) measures up to the next rendering update of the document and rounds durations to the nearest 8 ms. The lowest reporting threshold is 16 ms. Pointer motion, wheel input, synthetic DOM dispatch and fast interactions do not produce these samples. Unsupported browsers or restricted observers can return no samples. Missing values cannot be counted as zero or used to estimate the full latency distribution. A document update cannot establish which image reached the display. For display scanout and panel response, measure externally.

Run `node spec/browser-edge-paint.test.mjs --paint-browser` for actual Chrome inputs on a Canvas 2D stage with WebGL disabled. The fixture injects 26 ms of handler work to cross the reporting threshold. Its readings exercise the observer and do not estimate normal game latency.

Run `node --test spec/browser-link.test.mjs` and `node tools/check-browser-link.mjs`. The latter records browser measurements in `checks/browser-link.json`.

## Waiting for a warmup submission

Use [browserSettled](./browser-settled.md) once after submitting a warmup draw. The standalone subpath works in development and in the 1.1 package. This browser module also re-exports the same function in 1.1. The lab adapter exposes it as `settled`.

```js
import {browserSettled} from 'saltkit-webgl/browser-settled'
const uploaded = await browserSettled(stage.renderer, {signal, timeout: 1200})
```

## What the tests cover

The [Three.js on-demand example](https://threejs.org/manual/pages/rendering-on-demand.html) and [MapLibre repaint API](https://maplibre.org/maplibre-gl-js/docs/API/classes/Map/#triggerrepaint) illustrate sharing a redraw across changes. Chrome can [align continuous events to the frame](https://developer.chrome.com/blog/aligning-input-events), but redraw requests also need to work for discrete keys and bursts from scripts. Direct timestamps cover wheel and pointer movement, which [PerformanceEventTiming omits](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceEventTiming). Keep detailed stroke paths in the input layer with [coalesced pointer events](https://developer.mozilla.org/en-US/docs/Web/API/PointerEvent/getCoalescedEvents) where supported.

On the local AMD integrated GPU, headless Chrome 158 rendered a fixed 1920 × 1080 scene with uncapped Stage pacing. Over about 0.80 seconds, continuous mode requested 50 animation callbacks and drew 49 frames. After settling, on-demand mode issued zero requests and drew zero frames. Both paths produced the same full-frame checksum. This counts work avoided. No power sensor was sampled.

The same run coalesced 201 range events into one redraw. Free movement with hover disabled caused no layout reads or draws. A drag continued all 400 pixels after capture loss and ended cleanly on outside release, missed release followed by movement, blur or page navigation. Run `node tools/check-browser-link.mjs --capture` to isolate these cases. Chrome's [input emulation](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Input.pdl) also exercised simultaneous mouse and pen events. Both devices reported pending capture. Only the pen received confirmation, and the mouse still updated outside the canvas before release.

The contact test in `spec/browser-link.test.mjs` dispatches 500 two-finger gestures with confirmed capture and hover disabled. Updating all five dynamic listeners at all six contact transitions would issue 15,000 browser calls. Updating only listeners whose state changed issued 3,500 additions and 3,500 removals. Each gesture ended with no dynamic listeners attached.

The `--buttons` check compares four listener and binding combinations over 20 blocks of 7,500 synthetic DOM moves each. With default bindings, median dispatch went from 4.43 to 2.65 microseconds. With two mouse bindings it went from 3.32 to 2.36 microseconds. Most of the saving came from removing both window movement callbacks while the canvas owned capture. Indexing the active buttons reduced the number of token lookups from five to zero or two. The smaller lookup cost alone had little effect on whole-event timing. These measurements exclude native input delivery.

An embedded scene drew before first focus. With `offscreen: true`, its frame count stayed at 6 while outside the viewport and advanced to 7 on return. [Page visibility](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API) alone cannot detect every CSS-hidden iframe. Use an explicit hold for a covered scene whose [viewport intersection](https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API) remains unchanged.

The small input sample gave a median of 13.0 ms for 12 desktop events and 30.1 ms for 5 touch events under phone emulation. These are local timing examples. The tests also exercise 30, 60, 90, 120 and 144 Hz callback sequences with a requested 30 fps cap. For scenes competing with substantial main-thread work, see the [worker comparison](./worker-stage.md).
