# Salt performance cheat sheet

For a new shot use [Light Studio](light-studio.md) or `salt://guide/light-studio`. Plan with `salt_light` and follow the `light-rig` example. Check the subject and the scheduler after the warmup.

Choose one symptom. Change one setting and repeat the shot. Use `node salt.mjs` inside a run folder (or `npx --no-install salt` in an installed app).

```sh
node salt.mjs guide --group device --limit 4
node salt.mjs guide --within browser-link --limit 3
node salt.mjs get light-pbr
node salt.mjs types upload-queue --text
node salt.mjs docs browser-link --text
node salt.mjs motion walk --rig person --loop --limit 3
node salt.mjs motion --key motion/walk --rig adult
```

With MCP, read `salt://guide/first-frame`. Use `salt_guide` with `{"query":"shader stutter"}` or `{"id":"device-first-use"}`. Inspect `when`, `code`, `tradeoff` and `verify`. For exact types pass `{"id":"runtime","read":"types"}`. Continue any page with its `next` as `offset`.

Use `salt_motion` with `{"query":"walk","rig":"person","loop":true,"maxBytes":9000}` to find small skeletal animations. Inspect one clip with `{"key":"motion/walk","rig":"adult"}` for foot contacts, travel and encoded file size. [Motion playback](motion-library.md) requires an actor with the matching skeleton and an explicit binding in your player. World does not automatically play MOT1 clips.

## Discover a scene or material

`salt_examples` accepts a query, an exact key, or a key with a numeric doc index. Use the included source and guide recipe as a reference. For final color and detail inspect `camera-print-contrast`. For initial shadow stalls read `device-depth-link`. For surfaces that retain tracks read `weather-deep-tracks`. `salt_find` can search remote metadata on a local miss. For private text use `scope local`. In a project session `salt_sculta` can construct measured models with an optional local CLI.

## Which optimizations run?

Target current Chrome, Edge, Firefox and Safari. Measure WebGL2 on the device. Canvas 2D is optional. Use `performance-discovery` to list installed recipes. Looking one up changes no settings.

- A **WebGL Stage** automatically follows browser cadence, adapts resolution toward 30 FPS and pauses in a hidden tab. Custom players can override these defaults.
- **Opt in** to `createPortableStage` for Canvas fallback. Check optional modules like `cloud-layer` and `open-water` by ID before import.
- **For each scene** choose asset sizes, shadow casters, motion budgets, LOD levels and genuine camera cuts. Test those choices on the target device.

| Ask `salt_guide` in your own words | Recipe | Details |
|---|---|---|
| Shimmer during fast camera motion | `performance-travel` | [Camera history](travel-lens.md) |
| Higher FPS on mobile or iGPU | `performance-mobile` | [Profiles](portability.md) |
| Preload textures in parallel | `performance-parallel` | [Image policy](image-policy.md) |
| GPU memory budget | `performance-memory` | [Memory accounting](device-budget.md) |
| Hitch on scene switch | `performance-scene-switch` | [Lead time](scene-stream.md) |
| First shadow frame stalls | `performance-shadows` | [Warmup](device-transfer.md) |

## Check the frame budget

At 30 FPS each frame has 33.33 ms. Try one synthetic hitch in PowerShell or a POSIX shell.

```sh
node -e 'console.log(JSON.stringify({intervals:[...Array(120).fill(16),48]}))' | node salt.mjs diagnose - --minFps 30
```

The slowest second still contains 60 frames. The 48 ms interval fails the stricter per-frame check. Inspect both `rollingFloorMet` and `allIntervalsWithinBudget`. For a real comparison, record at least ten uninterrupted seconds after warmup. Keep startup and tab resumes separate.

- In a [metered build](../LLMS.md), press `F2`, save the report and run `node salt.mjs diagnose report.json --minFps 30` from the project root. With MCP send `{metrics:report,minFps:30}` to `salt_diagnose`.
- For strict frame checks, include `metrics.intervals` in milliseconds between consecutive completed draws. Simulation `dt` can be clamped. Record actual drawing-buffer pixels, longest interval, worst second and CPU/GPU p95. Missing timings are unknown. CPU and GPU can overlap.

## Choose a fix

Pass a recipe ID to `node salt.mjs get` or `salt_guide`. Check the module runtime before using its code. For scene JSON use only the controls listed by the kit.

| Symptom | First experiment and check | Recipe ID |
|---|---|---|
| Fast displays stop at 30 | Give Stage `fps:0, minFps:30, adaptive:true`. Check actual pixels and travel speed. The target guides scaling. | `device-uncapped` |
| Slow frames with low GPU time | Keep camera and input current. Defer one optional job, then compare CPU p95 and queue growth. | `device-work-slice` |
| Crowds cost too much | Schedule poses by projected size. Keep footsteps on simulation time. Check close cuts. | `life-pose-budget` |
| Short taps disappear | Sample input once per frame. Queue the pressed edge until the next physics tick. | `game-input-pulse` |
| Controls feel late | Compare input-to-update delay with browser paint events. Pointer motion has no Event Timing sample. | `browser-event-timing` |
| A still scene keeps drawing | Use `continuous:false` and `stage.request()` after changes. Check that the frame counter stops. | `device-idle-input` |
| Returning from a hidden tab jumps | Use lifecycle holds and pause audio. Test a return with the menu still open. | `device-tab-resume`, `sound-background` |
| First cut stalls | Warm the final target, lights and shader variants. Rehearse a muted draw and clear temporal history. | `device-shader-target`, `device-first-use` |
| GPU cost is unclear | Use one timer per context. Count all passes, then repeat at fewer pixels. Discard invalid samples. | `device-disjoint`, `device-pass-cost` |
| RAM spikes on load | Count geometry, maps, targets and audio once. Reserve temporary decode memory. Check peak and release. | `device-shared-memory`, `device-decode-peak` |
| Streaming stalls motion | Share one upload queue. Try two uploads and 4 MiB per frame. Keep Stage running while waiting. | `device-upload-queue` |
| LOD changes pop into view | Select by projected pixels. Keep a proxy. Budget both levels during a fade. Try 0.22 s and 0.15 hysteresis. Test zoom and reversals. | `device-stream-cover`, `game-lod-fade` |
| PBR looks flat | Decode albedo as sRGB and OpenGL normal maps as data. Compare normal scales 0 and 0.42 under grazing light. | `light-pbr` |
| Rain spawns new shader programs | Vary a shared uniform. Check program count after several wet and dry cycles. | `light-variants` |
| Large maps crowd out props | Budget all mip levels before requesting a size. Check close lettering and moving reflections after compression. | `assets-map-size`, `assets-cook-4k` |
| Sound starts late | Unlock from a tap. Stream long ambience and decode short cues. Listen across a loop seam. | `sound-unlock`, `sound-stream` |
| Impacts drown out speech | Prioritize dialogue, cap effect voices and check the peak voice count. | `sound-voices` |

With a local sound catalog, filter file bytes and estimated decoded bytes separately. For a separate shelf append `--catalog DIR` and point to the parent of `sounds/`.

```sh
node salt.mjs assets steps --kind sound --maxBytes 60000 --maxMemory 120000 --limit 2
```

## Device-aware loading

Share a bank across adjacent shots. Use matching dimensions, wrapping and color space for shared views. Reserve both scenes during overlap. Keep memory estimates separate from timing samples and OS utilization.

## Start with a storm or a landscape

Call `salt_examples` with `{"key":"gale"}` or `{"key":"winter"}`. Read [weather and water](weather-and-water.md) for a shared clock, volume quality tiers, wake and ship motion, deformable terrain, layered paint and stereo audio. For constrained devices start with `sea-rotate-surge`, `snow-live-deformation` and `device-resolution-feedback`. Record GPU time where available, frame-time tails and internal resolution separately.
