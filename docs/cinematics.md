# Camera Paths, Audio, and Time (`Director`, `CameraTrack`, `TimeDomains`)

These building blocks in `saltkit-webgl` operate in seconds. `CameraTrack` drives position, target, and lens. `Director` keeps film time, captions, cues, and choice gates in sync. `TimeTrack` computes world clocks even after a seek, letting the camera keep moving while the world stands still.

## Quick Run Without a Browser

The ESM snippet below requires the installed package and the same Three.js installation as the rest of your project. No renderer is needed for this test.

```js
import { PerspectiveCamera } from 'three'
import { CameraTrack, Director } from 'saltkit-webgl'

const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 200)
const path = new CameraTrack([
  { at: 0, eye: [0, 2, 8], look: [0, 1, 0], focalLength: 32, curve: 'paced', ease: 'linear' },
  { at: 2, eye: [3, 2, 6], look: [0, 1, 0], focalLength: 44 },
  { at: 3, eye: [1, 1, 3], look: [0, 1, 0], focalLength: 50, cut: true }
])
const film = new Director({
  wide: {
    duration: 4, camera: path,
    cues: [{ at: 1, fire: () => console.log('Cue reached') }],
    captions: [{ at: 1, end: 2.5, text: 'The wind shifts.' }],
    gates: [{ at: 2, id: 'way', choices: { stay: null, up: 'high' } }]
  },
  high: {
    duration: 2,
    camera: [{ at: 0, eye: [0, 8, 1], look: [0, 1, 0], fov: 50 }]
  }
}, {
  camera,
  onControl: free => console.log('Free camera', free),
  onCaption: text => console.log(text)
})
film.play('wide')
film.advance(3)
console.assert(film.time === 2 && film.waiting === 'way')
film.release('way', 'stay')
film.advance(1)
console.assert(camera.position.z === 3)
film.seek(2).pause(false)
film.release('way', 'up')
console.assert(film.key === 'high')
film.dispose()
```

## Which Method Fits?

| Call | Behavior |
| --- | --- |
| `play(id, offset)` | Starts a clip. Without an offset, cues at zero fire as well. A positive offset behaves like `seek(offset)`. |
| `advance(dt)` | Crosses cues forward in chronological order and stops at the next gate or clip end, discarding excess time at that boundary. While waiting at a gate, advances the idle timer for `hintAfter` and `autoAfter`. |
| `pause(true)`, `pause(false)` | Pauses and resumes both the director and its attached mixer. The mixer pauses its entire audio context. |
| `release(id, choice)` | Resumes a waiting clip. Without choices, `release(id)` is enough. A clip name branches to that clip; `null` continues the current clip. Returns `false` if paused, if the id does not match, or if the choice is unknown. |
| `seek(seconds)` | Clamps time to the clip duration and updates continuous state, captions, and still-active sounds. Replays cues marked `state: true` in chronological order; one-shot `cue.fire` callbacks are skipped (warning via `console.warn` when `warnOnSeekSkip` is enabled). Landing directly on a gate waits for input. |
| `skip()` | Samples the final pose once, ends the clip with `skipped=true`, and follows `next`. With `skippable:false`, the clip remains active. |
| `stop()` | Drops the active clip, keeps the displayed pose, and returns control. |
| `restart()` | Restarts the most recently selected clip from zero. To restart a branching film from the beginning, play the opening clip explicitly. |
| `dispose()` | Stops playback and clears clip references. Camera, input, renderer, and mixer remain owned by the caller. |

Keep mutable continuous state in `clip.sample(seconds, director)` so a pure function of clip time supports repeated seeking. One-shot events belong in `cue.fire`. Starting in v1.3.2, `Director` adds seek-safe state cues, skip warnings, and timed gate prompts:

- **`cue.state: true`** - Mark discrete state-setting cues (such as lighting switches or visibility toggles) with `state: true`. On `seek()` and `play(id, offset)`, `Director` replays every `cue.fire(director, cue)` with `state: true` up to the target timestamp in chronological order.
- **`warnOnSeekSkip`** - Enabled by default (`true` in `DirectorOptions` and mutable on the `Director` instance). Whenever `seek()` skips one or more one-shot `cue.fire` callbacks (cues without `state: true`), `Director` logs a `console.warn` reminder and records the skipped count in `director.lastSeekSkipped`. Pass `warnOnSeekSkip: false` to silence the warning.
- **Timed gate hints and auto-release** - In addition to `enter` for showing choice UI, a gate accepts `hintAfter` (idle seconds at the gate before calling `onHint(director, gate)` once) and `autoAfter` (idle seconds before calling `onAuto(director, gate)` and automatically releasing the gate using `autoChoice`, or the first key of `choices` if `autoChoice` is omitted).

When `onControl(true)` fires, camera ownership returns to the application, which decides which inputs to unlock. Branching via `next` or a gate choice triggers `onFinish` for the outgoing clip.

`onCut(id, time, reason)` signals a discontinuity with `play`, `seek`, `cut`, or `skip`, allowing a temporal filter to discard its frame history. A large `dt` crossing multiple cuts only needs one invalidation for the new frame. Simulation and clip logic run once per frame even when rendering multiple views.

## Path and Handoff

- The `at` key marks arrival time. `cut:true` holds the previous pose until that timestamp; spline curvature on one side of a cut never leaks across to the other.
- `eye` is a numeric triple in the camera parent's coordinate space. `look` is a world point given as a triple, a `Vector3`, or a moving `Object3D`. Update any moving target's transform first - the camera is evaluated before `clip.sample`.
- `curve:'linear'` is the default. `'spline'` uses a cubic Catmull-Rom curve. `'paced'` approximates eye arc length with 32 intervals per segment; combined with `ease:'linear'`, this yields roughly constant eye speed within the segment while aim, roll, and lens remain on clip time. The other easing curves are `smooth` (default), `smoother`, `in`, and `out`.
- Specify either vertical `fov` in degrees or `focalLength` in millimeters per key. Adjacent focal lengths interpolate in millimeters; conversion depends on `filmGauge` and the perspective camera's aspect ratio. `roll` is rotation around the optical axis in degrees.
- For repeated playback, pass a pre-built `CameraTrack` instance. Raw key arrays are sorted on `play` and rebuild their arc-length tables each time. Planned edits to positions or times require creating a new track.
- For a smooth handoff, capture the displayed pose first with `handoff.capture(camera, 0.45)`. Each frame, let the new controller write its full target pose, then call `handoff.apply(camera, dt)`. Call `handoff.cancel()` on an intentional cut. `new CameraHandoff()` needs no second camera. An orbit controller can adopt the camera's current pose via `rig.sync()`.

## Audio and Captions

Pass the shared `Mixer` to `Director`. By default, films use the exclusive `cinema` group; assign separate group names when running multiple directors. Reaching a gate silences that group while letting parallel audio in another group (such as wind) keep playing. On release, active sound intervals resume at the matching source offset, and a short durationless cue sitting directly on the gate fires once on release.

Use a preloaded audio buffer for synchronized dialogue lines. Start and duration are in clip seconds, while `options.offset` is the starting offset in the source buffer. `Director` accounts for `options.pitch` when converting elapsed time and scales playback speed by `director.speed` (which also shifts pitch). The mixer can automatically duck music for voices tagged as speech.

```js
const dialogue = {
  duration: 4,
  cues: [{ at: 0.4, duration: 1.8, sound: 'line', options: { speech: true } }],
  captions: [{ at: 0.4, end: 2.2, text: 'The wind shifts.' }]
}
```

Captions are active from `at` inclusive to `end` exclusive. When captions overlap, the most recently started active line is shown. `onCaption` only fires when the displayed text changes. Sound intervals that already expired during a long frame are skipped. If a large step crosses many `fire` cues, all their costs land in the same frame, so keep those callbacks brief.

For multi-second dialogue, reference the active `AudioContext` clock. Immediately after starting, seeking, resuming, or branching, reset `sourceStart = audio.context.currentTime` and `filmStart = film.time`. At normal playback speed, the target time is `filmStart + (audio.context.currentTime - sourceStart)`, so each frame only needs `film.advance(Math.max(0, target - film.time))`. Pause audio when the page becomes hidden. Frame presentation and stopping on a cue boundary remain quantized to the display cadence; audio hardware output, buffering, and display latency can add to perceived offset.

## Separate Clocks and Physics

```js
import { TimeTrack, TimeDomains, FixedStep } from 'saltkit-webgl'

const track = new TimeTrack([
  { at: 1, world: 0, sound: 0.35, ramp: 0.2 },
  { at: 2, environment: 3600 },
  { at: 4, world: 1, sound: 1, environment: 1, ramp: 0.5 }
])
const sample = track.sample(3, 2)
console.assert(sample.world.delta === 0)
console.assert(sample.camera.delta === 1)
console.assert(sample.environment.delta === 3600)
track.sample(1.5)

const live = new TimeDomains().bullet({ scale: 0, hold: 2, weather: false })
live.lapse(3600, 2, 0.25)
const solver = new FixedStep({ hz: 90, maxSteps: 4 })
let x = 0, previous = 0
for (let i = 0; i < 120; i++) {
  live.advance(1 / 30)
  const alpha = solver.advance(live.world.delta, step => {
    previous = x
    x += 2 * step
  })
  const renderedX = previous + (x - previous) * alpha
  console.assert(Number.isFinite(renderedX))
}
console.log('Dropped simulation seconds', solver.dropped)
```

`TimeTrack.sample(t, previous)` integrates transitions starting at `at`, even interrupted ones. Omitting `previous` yields zero deltas, which is the right path when seeking in either direction. The returned object is reused on the next call. `world`, `camera`, `sound`, and `environment` each expose `time`, `scale`, and `delta`. Completely frozen physics receives zero simulation time, while a separate orbit controller can continue using unscaled camera time.

For live gameplay states, `TimeDomains` replaces the scripted track: `bullet` scales world, sound, and optionally weather, whereas `lapse` scales only the environment. `paused=true` freezes all four clocks. On restart, call `live.reset()` and `solver.reset()`, and restore bodies to their initial states. The optional `Physics` class already owns a fixed timestepper - pass `world.delta` to it directly. A time jump alone cannot reconstruct a physics state; the example records a bounded sequence of real simulation transforms using `PoseTrack` from `saltkit-webgl/replay`.

## Two Views in One Buffer

```js
import { Scene, PerspectiveCamera, WebGLRenderer, Mesh, BoxGeometry, MeshNormalMaterial, Vector2 } from 'three'
import { renderViews, pickView } from 'saltkit-webgl'

const renderer = new WebGLRenderer()
renderer.setSize(800, 360)
document.body.append(renderer.domElement)
const scene = new Scene()
const box = new Mesh(new BoxGeometry(), new MeshNormalMaterial())
scene.add(box)
const views = [0, 1].map(i => {
  const camera = new PerspectiveCamera(40, 1, 0.1, 20)
  camera.position.set(1 + i * 2, 1, 4)
  camera.lookAt(0, 0, 0)
  return { camera, rect: [i * 0.5, 0, 0.5, 1] }
})
renderViews(renderer, scene, views)
const ndc = new Vector2()
console.assert(pickView(views, 0.75, 0.5, ndc) === views[1] && ndc.length() === 0)
```

Rectangles specify `[left, top, width, height]` as fractions of the output. The last visible rectangle under the pointer wins. `pickView` optionally writes local normalized device coordinates; use the same aspect ratio for subsequent raycasting as when rendering. `renderViews` temporarily adjusts perspective cameras and restores projection, viewport, scissor test, and `autoClear`. Setting `fit:false` preserves a preconfigured projection; leave orthographic cameras with their own bounds. Each view may specify its own `scene`. Two cameras require two frustum-culling passes and draw passes. When drawing a single sub-view with `clear:false`, the application must prepare depth and background itself.

This helper targets Three.js `WebGLRenderer`. When rendering into a render target, set persistent bounds on `target.viewport`, `target.scissor`, and `target.scissorTest`; rebinding the target after the last view activates them. The lab's canvas fallback renders a single view with simplified geometry and lighting. At the end of the browser example, dispose geometry, material, and renderer; a `Stage` takes ownership of resources registered explicitly with `stage.own`.

## The `/cine/` Tech Lab

In the source repository, `/cine/` opens the 18-second experimental short film. The lab is built separately from the small library bundle and generates its geometry, materials, motion data, and audio locally. There is no spoken dialogue; captions describe audible events, and a synthetic tone marker tests the speech channel separately from playback.

- **Start Film** enables Web Audio from the user gesture. Space toggles play/pause, `M` toggles mute, `R` restarts, `E` jumps to the end, and `F` toggles fullscreen.
- **Free Camera** or `C` hands off the active camera path to the orbit controller. Drag on the canvas to orbit, and scroll or pinch to zoom. For keyboard controls, focus the canvas first: Left/Right orbit, Up/Down zoom, and `I`/`K` adjust height.
- **At second 6**, the camera and film wait at a choice gate while the spheres remain frozen mid-flight. Clicking the choice button or pressing Space on the canvas focuses the first option. `1` accelerates sun and weather (time-lapse); `2` shows the fall in slow motion. Resuming smoothly blends the current camera onto the chosen track.
- **Split View** or `B` opens a second camera. View 02 lets you freely orbit the stage even during automatic playback. Pointer input follows whichever view the gesture starts in. When both cameras are free, `V` switches keyboard focus. Spatial audio continues tracking camera 01. On narrow screens, the views stack vertically. Clicking the FPS readout opens timing stats and configured rates.
- **Save Film** opens [local video capture](clip.md) on supported devices. Recording captures the scene and optionally its game audio, with a preview shown before saving.
- **Reduce Motion** in system accessibility settings locks automatic playback to the wide establishing shot and disables snow particles. The interactive camera remains available, and the chosen time and lighting progression still plays.

The replay records eleven spheres at 90 fixed steps per second for seven simulated seconds, interpolating positions linearly and rotations spherically. Both film branches read the same buffer. The stage uses a flat collision plane and a simplified perimeter boundary; decorative rings, clouds, and mountains are purely visual. Reflections of the stage and rings are analytical approximations rather than full scene reflections. While idle at a gate with no input, the stage requests no additional frames, while wind audio continues until paused or muted.

### Verified Bugs and Design Decisions

The original findings live in `notes/vibe-engines.md`, section 2, in the source repository. `spec/director.test.mjs` covers both cases.

1. Three keys at 0, 1, and 2 seconds specified vertical FOVs of 60 deg, omitted, and 30 deg. Sampling at 1.5 s, 2 s, and 1.5 s previously returned 60 deg, 30 deg, 30 deg. The updated track inherits the last explicit lens per key and caches each camera's initial FOV for leading unset keys, so the same sequence now deterministically yields **45 deg, 30 deg, 45 deg**.
2. An exception inside `cue.fire` previously left `running=true`. When an error occurs during an active sequence, `Director` now stops its audio group, clears captions, returns camera control, and rethrows the error. A version counter prevents an old cue from starting further sounds if the cue itself triggered a restart. Tests also cover exceptions in gates, `sample`, and completion callbacks.

Comparing against Threedog raised test questions about world targets and error recovery, though the implementation was written independently. Notes from an optimization review with Gemini 4 Neon led to direct indexed lookup on sorted captions, testing sound boundaries on gates, and auditing audio-clock sync. Its proposed full rewrite of the film controller was declined because it would have changed overlapping-caption handling and guaranteed cue delivery. Actual audio hardware output latency remains outside these measurements.

### Reproduction in the Source Repository

```sh
node --test spec/director.test.mjs spec/views.test.mjs spec/time.test.mjs
node tools/check-cine.mjs
```

The browser run creates a temporary local copy and uses Chrome plus the shared GPU lock. `--quick` shortens execution without overwriting the measurement file; `--quick --cpu` tests the Canvas fallback path. The standard profile may adjust internal resolution. `?native=1` forces fixed pixels up to 1920 x 1200 in GPU tests; `?low=1` lowers geometry, shadows, and anti-aliasing. Verified settings and raw data are stored in `checks/cine.json` in the source repository.

### Measurement on December 13, 2026

Headless Chrome 158 on Windows, AMD Radeon Graphics via ANGLE D3D11, 1920 x 1080 pixels at DPR 1, with no FPS cap. Both runs played the same six-second opening. A dedicated `requestAnimationFrame` counter recorded browser cadence while the stage tracked the last 300 frames. GPU time came from timer queries.

| View | rAF intervals | FPS | p95 / max interval | Mean CPU | Mean GPU | Draw calls at gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Single camera | 361 | 60.004 | 16.8 / 17.2 ms | 1.24 ms | 6.28 ms | 38 |
| Two cameras | 360 | 60.004 | 16.8 / 17.2 ms | 1.72 ms | 9.72 ms | 76 |

The continuations rendered different content: single-camera time-lapse and dual-camera slow motion both averaged 60.00 FPS over the last 300 frames. Both branches reached second 18 with three cuts and 29 contact cues. Mean drift between the film clock and `AudioContext.currentTime` at the end of the draw call was 2.13 ms and 0.64 ms respectively, with a maximum of 11.61 ms in each. The browser ran with muted device output; this single measurement captures neither speaker latency nor actual display scanout time. Output dimensions were verified at 1920 x 1200, and portrait and touch tests ran in emulation.

Physics precomputation took 78.6 ms for 631 stored states totaling 206,656 bytes of payload data. After twelve rapid restarts, four sound sources held 915,516 bytes of PCM. Sub-view pixel accuracy was checked across all 66,424 pixels of a canvas at DPR 1.5 and all 8,383 pixels of a render target, with zero mismatches in either pass. The suite also tests a forced WebGL context loss mid-playback.

The synthetic longevity test supplied 52,361 timestamps over 1,800 simulated seconds, including five-second jumps; all 200 cues fired exactly once. A dedicated overload test requested 130.125 s of simulation time under capped physics steps, simulating 14.689 s, leaving 0.003 s in the accumulator, and accounting for 115.433 s as dropped. Across 15,000 lookups in 1,500 sorted non-overlapping captions, indexed search took a median of 2.25 ms across six runs versus 22.25 ms for linear scan (specific to that lookup pattern).

The minified JavaScript build of the demo including Three.js and physics measured 808,289 bytes (227,648 bytes with gzip level 9). Built standalone as ESM with external Three.js, esbuild targeting ES2022, and the same compression, sizes were 3,810 bytes for `director`, 1,569 for `time`, and 881 for `views`. Those are isolated builds; shared imports and tree-shaken exports change the final bundle size in an application.
