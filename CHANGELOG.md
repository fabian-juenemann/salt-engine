# Salt Engine changes

## 2.2.0

This release increases the detail of the Milky Way and adds survey picking,
resolved galaxies, camera controls and optional reuse of rendered views.
The source remains compatible with the 323 root export names in 2.1.0.
There are ten additional root exports. Some helpers are available only
through their own package paths.

### Moving from 2.1.0

* `warpHeight` now evaluates the radial warp and twist described in the
  [Milky Way model](MILKY-WAY.md). Recheck any overlays that use the old
  model. Keep measured catalogue positions in their original frame.
* Existing seeds generate different images. The default galaxy now has
  169,000 stars including local layers. The lean preset has 47,000.
  The atlas, populations, dust integrator and sampling bounds changed.
  The minimum integration budget is now ten steps.
* `Stage.own()` immediately disposes resources passed to a closed stage.
  A disposal exception can reach the caller synchronously. Guard late
  asynchronous completions and handle disposal errors.
* `settled()` rejects an already cancelled request before creating a
  fence. Timeouts no longer need another animation frame.
* `patchMaterial` uses the shared material hook and deferred rehearsal.
  Cache keys change and the renderer can recompile existing variants.
* The fast return path in `createRestFrame` uses a full Stage, including
  its request counter and presentation state. A smaller host can still
  use the ordinary settling path. A stopped Stage must be started or
  drawn before frame-bound warm-up work can resume.

### Frame cost

The denser model costs more GPU time in motion. Reusing an unchanged
volume reduces the cost of a repeated draw. Applications can also stop
submitting idle frames where nothing moves. The [construction figures](MILKY-WAY.md#construction-and-memory)
cover the separate CPU and memory cost.

| View | 2.1.0 GPU mean | 2.2.0 GPU mean |
| --- | ---: | ---: |
| 1280 × 720, default, moving disc | 5.14 ms | 7.48 ms |
| 1280 × 720, default, interior | 9.88 ms | 11.77 ms |
| 1280 × 720, default, repeated still | 5.13 ms | 4.21 ms |
| 786 × 1704, lean, moving disc | 6.26 ms | 7.89 ms |
| 786 × 1704, lean, interior | 9.75 ms | 11.14 ms |
| 786 × 1704, lean, repeated still | 5.92 ms | 1.59 ms |

These are isolated engine measurements in Chrome with WebGL2 on one
laptop with integrated AMD graphics. Both presets use the same GPU.
The test alternated revisions on matching cameras, seed 173, Three.js
r187 and volume scale 0.625. Each row uses 60 completed timer queries
per version after six warm-up frames. The camera moves on each measured
frame of the first two paths. The last path deliberately submits the
same view again. No disjoint or pending queries were reported.

Use `node tools/measure-galaxy-frames.mjs` with the 2.1.0 Git history,
Chrome, esbuild and playwright-core. See the [rendering checks](docs/astronomical-scenes.md#reproducing-the-checks)
for the optional pixel comparisons and shader link checks. These are
separate from `npm test`. They do not measure an entire application,
physical phone performance, energy or cross-browser image quality.
