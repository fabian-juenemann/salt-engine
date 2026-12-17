# Testing Salt in the source workspace

Run these commands from the root directory of a prepared source checkout with dev dependencies installed. Verified on Node 24.19.0. The local package includes this guide, while `tools/` and `spec/` remain in the source repository. For an installed application, see [Installation and first examples](./install.md).

## After a change

```sh
npm run check
```

The fast check is equivalent to `node tools/check.mjs --fast`. It does not launch a browser or rebuild the lab, and prints timings for each of its three steps.

1. esbuild parses the JavaScript modules under `engine/`, `examples/`, `spec/`, and `tools/` in a single pass. This syntax check writes no files and does not resolve the import graph.
2. A fixed subset of Node tests verifies frame pacing, resources, input, camera, audio, physics, and more. Under Node 24 they share one process; see `--list` for the exact set.
3. TypeScript strictly checks the package's own declarations under `NodeNext` without emitting files. Every public module in `engine/` requires a matching `.d.ts` or `.d.mts` file.

| Goal | Command |
| --- | --- |
| Show available names and prerequisites | `node tools/check.mjs --list` |
| Parse JavaScript only | `node tools/check.mjs --syntax` |
| Check declarations including libraries | `node tools/check.mjs --types` |
| Run specific test files in isolation | `node tools/check.mjs --unit runtime frame-audit photo` |
| Run all Node test files in isolation | `node tools/check.mjs --unit` |
| Test runner error handling | `node tools/check.mjs --unit check-runner` |

`--unit` reads `spec/*.test.mjs` directly from the directory and runs at most two test files concurrently. `npm test` remains a direct Node invocation with its default output and concurrency. The separate install check `node tools/check-package.mjs` verifies a package tarball via a local install, both `NodeNext` and `Bundler` module resolution modes, and Chrome. The report in `checks/package-install.json` applies to the archive identified there by SHA-256.

As a sanity check on frame pacing, `spec/frame-audit.test.mjs` processes synthetic timelines from 24 to 240 Hz. Another series injects twenty consecutive 51 ms frames: the average stays above 60 frames per second, yet the weakest full second contains only 19. The test validates metric calculation on these inputs; judging an actual GPU requires a browser measurement.

## What sharing a process saves

A local Windows benchmark on Node 24.19.0 ran the same 24 files three times per mode. All six runs passed 251 tests each, and the checksum over the 60 involved source files remained unchanged. Execution order was isolated, shared, shared, isolated, isolated, shared, while holding the shared GPU lock.

| Node mode | Run times (ms) | Median (ms) |
| --- | --- | --- |
| Isolated with `--test-concurrency=2` | 3684, 2854, 2943 | 2943 |
| Shared with `--test-isolation=none` | 2094, 2078, 1842 | 2078 |

Including process startup and teardown, the test step ran 29.4% faster at the median. This excludes syntax checking, type checking, and pre-benchmark wait time. To cross-check locally, pass the fast-set names from `--list` to `--unit` and compare the isolated duration against the test-file line reported by `--fast`.

## In the browser

Chrome must be installed locally. `--lab` opens the built lab with WebGL 2 at 1280 × 720 pixels. After editing an example, make sure `dist/lab/` is up to date; `node tools/lab-build.mjs` builds it with local image assets and `build/studio.bin`.

```sh
node tools/check.mjs --lab
```

This run navigates from the lighting studio through the gallery to the portal and back, checking filters, keyboard focus, and scene pause across three browser frames. It then opens the fracture test and returns to the studio. It does not replace performance reports.

Pass one or more names for additional suites. The commands below are independent examples.

```sh
node tools/check.mjs --hardware input gallery
node tools/check.mjs --hardware photo runtime
node tools/check.mjs --hardware lab
```

- `input gallery` tests keyboard, pointer, touch, and navigation return paths using GPU-free test pages, including the case where the browser blocks `sessionStorage`. Repeated input-polling timings measure in-app processing only, not physical input device latency.
- `photo runtime` verifies tiled photo export and WebGL context loss, among other checks.
- `lab` under `--hardware` runs the comprehensive lab suite covering desktop and touch viewports. This and other individual checks may overwrite reports and screenshots in `checks/`.
- `--list` marks suites requiring `dist/lab/` with `*` and `dist/materials/` with `+`. `scan` additionally requires `checks/scan-import.json`. `portal` runs the walkthrough, and `quay` tests controls and save states.

Selected suites run sequentially, and GPU checks wait in the shared lock queue for their turn. Reported total duration includes queueing, browser startup, and cleanup; for frame rates, consult the measurement windows inside each report. Touch view is emulated in Chrome.

## Failures and cleanup

Unknown or duplicate suite names abort before execution starts. The runner exits with an error status on any failed check, empty test file, run with zero passed tests, or incomplete report. Each Node test has a 60-second timeout; after 90 seconds with no test progress (such as an unclosed timer), the reporter aborts. The shared fast-test run also has an outer five-minute timeout.

Before writing temporary files, `tools/disk.mjs` checks free disk space. Each browser check uses its own temporary directory under `build/test-check-…`, which the runner deletes even after reported failures (hard kills can leave files behind). Because individual checks share output paths, do not run two instances of the same check concurrently.
