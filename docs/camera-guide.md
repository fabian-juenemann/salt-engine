# Camera Guide (`saltkit-webgl/camera-guide`)

A camera guide earns its setup time when it pins down the three things models are worst at guessing: **the camera path**, **the timing**, and **where things stand in the frame**.

Instead of trial-and-error guessing `[eye, look, fov]` coordinates, `camera-guide` solves exact analytical framing, enforces the 180-degree continuity axis and 30-degree cut rule, compiles declarative multi-shot storyboards into `CameraTrack` keys, provides a Cinemachine-style live `FramingRig`, and verifies screen-space framing both headlessly (`node salt.mjs camera`) and inside `capture.mjs` (`window.__saltSubjects`).

## Quick Start

```js
import { frameShot, framePair, choreograph, FramingRig, analyzeFraming, auditTrack } from 'saltkit-webgl/camera-guide'

// 1. Solve one exact camera pose from any Object3D, Box3, catalog bounds or {center, size}
const pose = frameShot(heroMesh, {
  scale: 'ws',               // ews | ws | mws | ms | mcu | cu | ecu
  angle: 'hero',             // eye-level | low-angle | hero | worm | high-angle | birds-eye | dutch
  composition: 'right-third', // center | left-third | right-third | golden-left | golden-right | lead | ...
  azimuth: 35,
  minY: 0.35
})
camera.position.fromArray(pose.eye)
camera.lookAt(...pose.look)
camera.fov = pose.fov
camera.updateProjectionMatrix()

// 2. Compile a multi-shot storyboard directly into Director / CameraTrack + automated audit
const { track, keys, shots, audit } = choreograph({
  aspect: 16 / 9,
  minY: 0.35,
  continuity: { from: [0, 1.5, 0], to: [6, 1.5, 0], side: 'right' },
  shots: [
    { id: 'establish', duration: 4.5, subject: tower, scale: 'ews', angle: 'low-angle', composition: 'right-third', azimuth: 30, move: { type: 'push-in', toScale: 'ws' } },
    { id: 'orbit-hero', duration: 5.0, subject: hero, scale: 'ms', angle: 'eye-level', composition: 'left-third', azimuth: 20, move: { type: 'orbit', degrees: 40 } },
    { id: 'reveal-detail', duration: 3.5, subject: dial, scale: 'cu', angle: 'eye-level', composition: 'center', azimuth: -15, move: { type: 'dolly-zoom', fromFocalLength: 35, toFocalLength: 85 } }
  ]
})
console.log(audit.ok, audit.warnings)
```

## Shot Scales & Focal Lengths

| Scale | Name | Vertical Fill | Default 35mm Lens | Best Used For |
| --- | --- | --- | --- | --- |
| `ews` | Extreme Wide Shot | `18%` | `24mm` | Establishing horizon, vast architecture, landscape scale |
| `ws` | Wide Shot | `35%` | `28mm` | Full subject in context with generous negative space |
| `mws` | Medium Wide Shot | `52%` | `35mm` | Action, posture and immediate surroundings |
| `ms` | Medium Shot | `65%` | `50mm` | Natural human perspective, dialogue and gesture |
| `mcu` | Medium Close-Up | `78%` | `65mm` | Intimate focus on expression or mechanism |
| `cu` | Close-Up | `88%` | `85mm` | Strong emotional emphasis, compressed background |
| `ecu` | Extreme Close-Up | `115%` | `100mm` | Tight macro detail filling the frame |

## Compositions & Angles

- **Compositions (`COMPOSITIONS`):** `center` `[0.50, 0.50]`, `left-third` `[0.333, 0.48]`, `right-third` `[0.667, 0.48]`, `golden-left` `[0.382, 0.48]`, `golden-right` `[0.618, 0.48]`, `low-center` `[0.50, 0.62]`, `high-center` `[0.50, 0.38]`, `lead-left`, `lead-right`, or `lead` (auto-selects lead room from `facing: [dx, dy, dz]`). Pass `screen: [x, y]` for any custom normalized target `(0,0) = top-left`, `(1,1) = bottom-right`.
- **Angles (`ANGLES`):** `eye-level` (`0 deg`), `low-angle` (`-14 deg`), `hero` (`-16 deg`), `worm` (`-28 deg`), `high-angle` (`+18 deg`), `birds-eye` (`+58 deg`), `dutch` (`-4 deg`, `9 deg roll`). Low-angle poses are automatically lifted when `eye.y < minY` so cameras never clip underground.
- **Obstacle avoidance:** Pass `avoid: [wallMesh, { min: [...], max: [...] }]` to nudge azimuth or pull clear of foreground occluders.

## Two-Subject Framing & 180-Degree Continuity (`framePair`)

Inspired by Lino & Christie's Toric Space framing, `framePair(subjectA, subjectB, options)` solves dialogue, confrontation and landmark pairs while preserving the **180-degree Line of Action**:

```js
const dialogue = framePair(speakerA, speakerB, { mode: 'shot-reverse', side: 'right', focalLength: 75 })
// dialogue.shotA: over A's shoulder toward B
// dialogue.shotB: reverse over B's shoulder toward A - on the SAME world side so screen direction never flips!
// dialogue.continuity: pass into auditTrack() or choreograph() to enforce across later cuts.
```

Modes: `'two-shot'` (balanced frame containing both A and B), `'ots'` (single over-the-shoulder from A toward B), and `'shot-reverse'` (paired matching OTS angles).

## Atomic Camera Moves (`choreograph`)

Every shot in `choreograph({ shots })` supports atomic moves that generate exact `CameraKey[]` entries:

- `static` - locked tripod composition
- `push-in` / `pull-out` - smooth dolly toward `toScale` or `factor`
- `orbit` - constant-speed paced arc (`degrees`, optional `toPitch`)
- `truck` - lateral tracking slide (`distance` meters, optional `lockSubject: true`)
- `crane-up` / `crane-down` - vertical elevation arc (`degrees`, optional `toScale`)
- `dolly-zoom` (`vertigo`) - sweeps `fromFocalLength` to `toFocalLength` while analytically keeping subject vertical fill locked
- `reveal` - slides laterally from behind foreground cover (`offset` meters) into the solved hero composition
- `pan` - pivots smoothly to `to` subject

Set `cut: true` (default after shot 0) for hard cuts or `cut: false` to glide continuously from the previous shot's ending pose.

## Dual-Subject Interactive Staging (`frameForegroundHero` & `choreograph`)

For interactive scenes where a small foreground control (dial, handle, lever) must stay large enough to grab while framing a monumental landmark behind it, pass `{ foreground, background }` directly to `choreograph()` or call `frameForegroundHero()`:

```js
import { frameForegroundHero, choreograph } from 'saltkit-webgl/camera-guide'

const pose = frameForegroundHero(dialGroup, monolith, { side: 'right', foregroundFill: 0.18, focalLength: 35 })
// Exact visible ground footprint on y=0 so floor decals/triggers are never placed blind:
console.log(pose.groundBounds) // { minX, maxX, minZ, maxZ, visible: true }

// Or directly inside choreograph():
const seq = choreograph({
  shots: [{ id: 'interactive', duration: 6, foreground: dialGroup, background: monolith, side: 'right', move: { type: 'push-in' } }]
})
console.log(seq.shots[0].groundBounds) // { start: {...}, finish: {...} }
```

## Huge Scale-Jump Aerial Reveals (`solveRevealShot`)

To lift smoothly from grounded eye level (e.g. `1.8m`) up to `200m-400m` aerial top-down (revealing a giant ground drawing, city layout or landscape pattern) without gimbal flip or empty frames mid-flight:

```js
import { solveRevealShot } from 'saltkit-webgl/camera-guide'

const reveal = solveRevealShot({
  from: openingPose,
  subject: groundCanvas.mesh,
  height: 360,
  duration: 6,
  endPitch: 82,
  orbitDegrees: 18
})
// Pass reveal.track directly to Director or sample via reveal.track.sample(camera, t)!
```

## Curved-Space & Upside-Down Cameras (`solveWarpCamera` & `applyCameraPose`)

When using `WorldWarp` (e.g., an overhead 180 deg curl), standard `camera.lookAt` with fixed `+Y` up gimbal-flips past the zenith. Use `solveWarpCamera` + `applyCameraPose`:

```js
import { solveWarpCamera, applyCameraPose } from 'saltkit-webgl/camera-guide'

const pose = solveWarpCamera({
  warp,
  anchor: [0, 0, -24],
  back: 10,
  height: 2.8,
  mode: 'over-the-top' // 'over-the-top' | 'follow' | 'stay-level'
})
applyCameraPose(stage.camera, pose) // sets camera.up BEFORE lookAt -> zero gimbal flip!
```

## Visible Ground Footprint (`computeGroundBounds`)

Every `frameShot()`, `frameForegroundHero()`, `choreograph()` shot and `solveRevealShot()` result includes `groundBounds: { minX, maxX, minZ, maxZ, visible }` on `y = 0` (also callable directly via `computeGroundBounds(cameraOrPose)`).

## Live Follow Camera (`FramingRig`)

Cinemachine-inspired follow controller with screen-space anchor (`screenX`/`screenY`), **Dead Zone** (zero camera jitter while target moves within the inner box), **Soft Zone** (smooth damped tracking with hard outer limits), and velocity **Look-Ahead**:

```js
const rig = new FramingRig({
  distance: 9, azimuth: 20, pitch: 15,
  composition: 'left-third',
  deadZone: [0.10, 0.10],
  softZone: [0.34, 0.28],
  damping: [5.0, 4.0],
  lookAhead: 0.4,
  minY: 0.4
})
// Inside stage.start(dt):
rig.update(stage.camera, hero.position, dt, heroVelocity)
```

## Framing Critic Loop (`analyzeFraming`, `auditTrack` & `capture.mjs`)

- **`analyzeFraming(cameraOrPose, subjects, { scene })`** projects all 8 world bounding-box corners of each named subject and returns `visible`, `behind`, `distance`, `screen: { x, y }`, `bbox`, `fillWidth`, `fillHeight`, `areaPct`, `headroom`, `ruleOfThirdsDist`, `clipped`, optional `occluded` raycast, and `issues`.
- **`auditTrack(keys, { continuity, subjects, minY, maxAngularSpeed })`** flags:
  - `180-degree-violation` - camera crossed the line of action across cuts
  - `30-degree-jump-cut` - hard cut shifted angle `< 25 deg` at similar scale/FOV
  - `fast-pan` - peak angular velocity `> 48 deg/s` (dizzy / TAA smearing)
  - `flash-cut` - shot shorter than `1.2s`
  - `underground-key` - `eye.y < minY`
  - `framing-*` - subject offscreen, behind camera, clipped or too small
- **Fixed Eye-Level Monumental Awe (`standAt`):** Stand at a real human viewpoint (e.g. `[0, 1.7, 12]`) and solve `look` + lens without retreating 300m away:
  ```js
  applyCameraPose(camera, standAt({ eye: [0, 1.7, 12], subject: heroMesh, dominance: 0.72 }));
  ```
- **Progress-Driven Story Moves (`storyTrack`):** Declare reversible, scrub-safe, warp-aware camera beats driven by `progress` (`0..1`):
  ```js
  const cam = storyTrack(camera, [
    { at: 0, standAt: { eye: [0, 1.7, 12], subject: hero } },
    { at: 0.55, lookUpAlong: warp, pitch: 0.35 },
    { at: 0.85, walkPast: hero, offset: [-3, 0, -14], eyeHeight: 1.7 },
    { at: 1.0, turnToFind: lineBehindYou }
  ], { warp });
  cam.sample(progress, dt); // also supports cam.punchIn(5) on impacts!
  ```
- **Automatic `capture.mjs` framing audit:** Expose your key scene objects on `window.__saltSubjects = { hero, landmark }`. Every screenshot and `{ metrics }` / `{ framing }` step in `capture.mjs` automatically records exact screen coordinates, fill ratios, headroom and `framing-*` warnings in `report.json`.

## CLI & MCP Usage (`salt_camera` / `node salt.mjs camera`)

```sh
node salt.mjs camera                                   # Full cheat sheet (scales, moves, rules)
node salt.mjs camera frame --model tevy/tower-crane --scale ws --angle hero --composition right-third --azimuth 35
node salt.mjs camera frame --subject '{"center":[0,1.5,0],"size":[1.8,3,1.8]}' --scale ms --composition left-third
node salt.mjs camera pair --mode shot-reverse --a '{"center":[-1.5,0.9,0],"size":[0.7,1.75,0.5]}' --b '{"center":[1.5,0.9,0],"size":[0.7,1.75,0.5]}' --side right
node salt.mjs camera plan work/shots.json              # Compiles storyboard -> CameraKey[] + framing audit
node salt.mjs camera audit work/track.json             # Audits an existing CameraKey[] track
```

Using `--model <key>` pulls exact meter bounding boxes directly from the local GLB catalog so you can solve camera poses before opening a browser.
