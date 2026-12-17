# Checking a camera run for visual jumps

The source project includes an offline check for objects that suddenly appear, disappear or change detail as the camera moves. It also checks for flashes, missed cuts and lost tracking. The check compares visible color with the previous image in both directions. A flagged region calls for a visual review. It can be a deliberate change in lighting or animation.

Run the deterministic suite from the source project.

```sh
node --test spec/pop.test.mjs
node tools/pop-check.mjs
```

The browser suite writes `checks/pop.json` and `checks/pop.png`. The latter shows the previous and current images followed by a residual heat map. The region with the greatest total residual has an outline. The two previews have a display gamma adjustment for readability. All measurements use the original bytes. The browser test takes over the local GPU test slot for its run.

Each scene records a SHA-256 digest of the ordered frame digests. Each frame digest covers the reduced RGBA image with opaque alpha. The suite rebuilds the scene with injected faults and repeats the run. Both the color digest and the event frame numbers must match. Drivers and browser versions can differ in rasterization, so the exact equality test uses the same device and session.

## Checking existing screenshots

Place consecutive, equally sized PNG, JPEG or WebP screenshots in one directory. Number them in playback order. The reader sorts names numerically, so frame 2 precedes frame 10. Supply each cut as the zero-based index of the first frame of the new shot. With `--cuts 24,80`, the tool skips the comparisons from 23 to 24 and from 79 to 80. It checks the following pairs normally.

```sh
node tools/pop-check.mjs --images checks/camera --fps 60 --cuts 24,80 --save
node tools/pop-check.mjs --images checks/camera --mask checks/hud.png --json --strict
```

The image reader uses the project's development dependency `sharp`. It reduces image width to 320 pixels by default, preserving the aspect ratio. Pass `--width 640` for small objects. The mask is stretched to the analysis dimensions. Values above 127 exclude pixels such as a score display or a fixed cursor. The reader ignores image alpha. `--save` writes `checks/pop-images.json` and `--trace` includes every comparison. The report hashes the optional binary mask and ordered analysis pixels with SHA-256. `--strict` sets a failing exit status on any detected event, lost tracking or a run with no comparisons.

The screenshot path estimates a single integer translation. It samples edges, caps each matching error at 48 and accepts a shift only if it reduces the average error by over 10%. A local color search handles smaller movement. Use `--max-pan 0` for a locked camera. Use the depth path for rotation, strong parallax or changing focal length.

## Replaying a scene

The browser adapter reads a WebGL 2 color target with a conventional depth texture. Use the unjittered scene for geometry checks. Capture the matrices used to draw that exact image. The adapter averages a regular grid of samples and reads the center depth, packed in 24 bits. Its output uses a top-left origin. Source RGB is clamped into byte values, so clipped HDR differences require a display-mapped image.

At 1920 × 1080 with a 320 × 180 analysis grid and six samples per axis, each output pixel covers a 6 × 6 block. The adapter records two actual colors per block in RGB565. At an edge it selects the center surface and the surface with the greatest depth difference. A second depth fits into the unused alpha bytes. This lets a railing and a wall behind it follow separate paths. The most different color from the center is kept separately to retain thin trim between surfaces. The four RGBA8 attachments require a total of 921,600 bytes of readback per frame, one ninth of a full 1080p RGBA8 color image.

The following source-project module expects a renderer, scene and camera supplied by the caller. The `pose` callback advances the application, sets the camera and applies any changes in visibility. It may await resources. Gate their arrival on an explicit frame number to reproduce streaming problems.

```js
import { DepthTexture, WebGLRenderTarget } from 'three'
import { PopCapture } from '../tools/pop-capture.mjs'
import { replay } from '../tools/pop.mjs'

export async function inspectRun(renderer, scene, camera, pose) {
  const width = 320, height = 180
  const source = new WebGLRenderTarget(1920, 1080, {
    depthTexture: new DepthTexture(1920, 1080)
  })
  const readback = new PopCapture(renderer, { width, height, samples: 6 })
  const previous = renderer.getRenderTarget()
  try {
    return await replay({
      width, height, frames: 180, fps: 60, cuts: [90],
      async sample({ frame, time, dt, cut }) {
        await pose({ frame, time, dt, cut })
        camera.aspect = width / height
        camera.updateProjectionMatrix()
        renderer.setRenderTarget(source)
        renderer.render(scene, camera)
        renderer.setRenderTarget(previous)
        return readback.read(source, camera)
      }
    })
  } finally {
    renderer.setRenderTarget(previous)
    readback.dispose()
    source.dispose()
  }
}
```

When checking any already recorded frames, import `PopCheck` from `tools/pop.mjs`, construct it with `{ width, height }`, then call `push(frame)` in order. Each frame needs tightly packed top-down `rgba` bytes. A nonzero byte in the optional per-pixel `mask` ignores that sample. Camera frames also carry a `Float32Array` named `depth` with values in [0, 1] and a column-major `viewProjection` matrix. Use the same input mode across each shot. A frame may supply `cut: true` and a `label`.

The first push returns null. Subsequent pushes return a comparison or a cut marker. The reader copies the input and retains the latest frame. Its `heat` array is valid until the next push. `report({ trace: true })` includes all comparisons, while `report()` keeps only events, cuts, tracking losses and aggregate metrics. `reset()` clears the run. The higher-level `replay` helper advances the clock by frame number. Its optional `onFrame` callback receives `{ frame, time, dt, cut, step, rgba, heat }`.

## Reading the numbers

| Setting | Default | Meaning |
| --- | ---: | --- |
| `threshold` | 24 | Minimum unexplained difference in any RGB channel on a 0 to 255 scale |
| `minPixels` | 5 | Required area of an eight-connected region at analysis resolution |
| `minEnergy` | .8 | Required sum of residuals in the region, divided by 255 |
| `radius` | 2 | Search radius around a reprojected pixel in the other image |
| `maxPan` | 8 | Maximum screenshot translation per axis, in analysis pixels |
| `depthTolerance` | .04 | Depth slack as a fraction of distance from the far plane in normalized depth |

For screenshots, the command-line equivalents are `--threshold`, `--min-pixels`, `--min-energy`, `--radius` and `--max-pan`.

1. The depth path maps a pixel through the inverse current view-projection and the previous view-projection. It ignores points outside the other view and points hidden by nearer geometry there. At a mixed pixel, a predicted depth between the sampled surfaces is ambiguous. A match with the farther sample within .5% of the remaining depth range is retained. When the second surface projects within half a sample of the other image's boundary, a corner of that surface may already be outside the frame. The test then uses only the primary sample. The reverse pass catches disappearing foreground surfaces. A valid overlap below 5% produces a separate entry in `lost`.
2. The residual is the smallest remaining maximum-channel difference after testing nearby colors and mixtures between the predicted sample and its neighbors. The adapter also tests mixtures of the two colors observed within each sampled block. The tool checks color totals along three- and five-pixel strips. A narrow bright line can shift across pixel boundaries while preserving its total intensity. Set the search radius to zero to disable these allowances. The heat map keeps the larger error in each direction.
3. `rawRms` describes the unaligned frame difference. `rms` describes the residual across valid samples. `changed` counts all pixels reaching the threshold. Only connected groups meeting both area and energy requirements trigger an event. Each `box` contains left, top, width and height in analysis pixels. The first region has the highest energy. The event frame is the later sample. A one-frame flash can trigger two consecutive comparisons.
4. `appeared` and `vanished` indicate consistent foreground depth evidence. `detail` covers other local changes and `global` identifies regions larger than one fifth of the image. A hard cut needs an explicit marker. Review `lost` entries even if there were no visible events.

Use the same settings, image dimensions, asset schedule and camera path when comparing revisions. A larger search radius may hide a nearby object of similar color. A change smaller than the sample grid can disappear in averaging. Rapid independent animation and reflections can register as jumps. Color-equivalent geometry and changes below both visibility and contrast limits can pass unnoticed. Synchronous readback is for diagnosis. Its elapsed time includes capture and analysis and does not measure live frame rate.

## Recorded run

The integrated Radeon 740M WebGL 2 run in `checks/pop.json` covers 802 frames in ten sequences. After three marked cuts, the tool compared 789 pairs. All 13 injected changes were detected at their expected frames. Of the 776 other comparisons, one deliberate 180 degree turn without a cut marker lost tracking. The remaining 775 produced no alarms. The separate repeat of the 65-frame fault sequence produced identical frame digests and the same six events. The contact sheet in `checks/pop.png` shows selected pairs with display gamma and their measured residuals.

| Sequence | Result |
| --- | --- |
| Walk past a railing with a moving ball | 106 flags without alignment, 35 with a single depth, 1 with two depths and radius 1, zero with two depths and radius 2 |
| Same walk, default settings | 99.58% overlap, RMS 13.56 before compensation and 0.108 after |
| Gallery with thin railings and ceiling lights | 6.2 m forward and back along the corridor, with lateral motion and head bob. All 72 pairs at identical poses matched byte for byte. RMS 49.18 before compensation and 0.057 after |
| Continuous 360 degree turn past 36 thin posts | Two degrees per frame, 95.18% overlap. First and last images matched byte for byte. RMS 64.96 before compensation and 0.032 after |
| Camera arc with zoom and roll | Both ends of a material change and both transitions of a narrow, slanted post detected |
| InstanceField | Abrupt switch detected at frame 21. The same switch spread across 22 transition frames stayed below the alarm limit |
| StreamWorld | Without a proxy, 12 uncovered frames and an event at frame 12. With a proxy and 21 transition frames, zero uncovered frames and no event |

In the first gallery run, a ceiling light clipped at the top edge triggered alarms at frames 39 and 106. Limiting the secondary color test to complete footprints removed both. A separate regression in `spec/pop.test.mjs` exercises all four borders, a real color change on the main surface and a mixed pixel on a stationary border.

### Measurement cost

The sum of the ten measured sequences was 21.1 seconds on this machine. This includes the walk's three extra controls, hashes, replay callbacks and streaming waits. It excludes browser startup, queue time, the repeated fault sequence and report generation. The browser's monotonic clock measured the following work.

- Rendering the source, reducing the image, synchronous readback and unpacking averaged 8.06 ms per frame.
- The default detector averaged 13.31 ms per pair, including input copies. Each per-frame digest averaged 0.26 ms.

| Sequence | Capture median / p95 ms | Comparison median / p95 ms |
| --- | ---: | ---: |
| walk | 8.1 / 9.9 | 16.7 / 19.4 |
| gallery | 7.8 / 9.0 | 14.8 / 17.3 |
| panorama | 8.2 / 9.2 | 13.7 / 15.1 |
| arc | 7.6 / 9.1 | 12.3 / 14.2 |
| fieldFade | 7.1 / 8.4 | 11.3 / 17.0 |
| streamProxy | 6.9 / 7.8 | 10.0 / 13.7 |

The four analysis attachments add 0.88 MiB of GPU image storage. The example's dedicated 1080p source adds about 15.82 MiB for color and depth. The capture adapter holds 30 bytes per analysis pixel. One detector uses another 51 bytes per pixel during comparison, including two frame copies. The combined typed-array payload at 320 × 180 is about 4.45 MiB. This estimate excludes driver allocations, JavaScript objects, retained traces, the contact sheet and extra control detectors.

These are controlled comparisons. For a new scene, inspect the flagged regions and any losses of tracking against the actual shot before setting an acceptance threshold.
