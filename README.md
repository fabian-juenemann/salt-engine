<p align="center">
  <img src="docs/assets/salt-engine-header.jpg" width="100%" alt="salt-engine banner rendered live with Salt Engine (WebGL2, ACES HDR, Three.js r187). Left side on deep obsidian-navy: saltkit-webgl v2.0.1 Apache-2.0, title salt-engine, subtitle A pinch of salt for WebGL2, and summary pills for 62.8 KB gzip core, Code Mode with 2 MCP tools, and headless tree-shakeable tooling. Right side: a translucent clustered cubic halite salt crystal with a warm golden octahedron core and wireframe bevels inside two dashed orbital arcs, splitting a golden light beam into three subtle spectral rays and tiny drifting cubic salt grains.">
</p>

# Salt Engine (`saltkit-webgl`)

**A pinch of salt for WebGL2. Small, headless-friendly, built for integrated GPUs and AI agents.**

Apache-2.0 · Node `22.12+` · Single required peer: `three@0.187.0` · Side-effect free ESM · Code-Mode MCP built in · Independent project by **Fabian Juenemann**

[Why "Salt"](#why-salt) · [In plain words](#in-plain-words) · [What sets it apart](#what-sets-it-apart) · [Powered by Salt](#powered-by-salt-when-stars-grow-dark) · [Measured footprint](#measured-footprint) · [Quick install](#quick-install) · [For AI agents](#for-ai-agents-code-mode) · [Repository layout](#repository-layout) · [Honest limits](#honest-limits) · [More projects](#more-projects) · [Licence](#licence)

---

## Why "Salt"?

Because everything tastes a little better with a pinch of salt.

Salt Engine is not a bloated all-in-one studio. It is a small, sharp, independently engineered layer on top of Three.js (`0.187.0`) that brings out the best in everyday laptop hardware - and adds real punch when collaborating with AI coding agents. Less boilerplate, fewer blind guesses, tighter visual craft, and frames you can actually measure.

## In plain words

Most 3D web engines assume a discrete gaming GPU, gigabytes of download budget, or a heavy GUI editor. **Salt Engine** was built from the ground up as an independent toolkit with a different goal: **run smoothly on any device with an integrated GPU**, and squeeze out the richest possible visuals while staying light on memory, bandwidth, and frame time.

You compose plain ES modules or editable scenes, bundle them into a static folder, and ship them anywhere (GitHub Pages, Cloudflare Pages, Netlify, or a local HTTP server) with zero runtime backend.

## What sets it apart

| Pillar | What it means in practice |
| --- | --- |
| **Integrated-GPU first** | Shared GPU-memory leasing (`ImageBank`), automatic `DeviceBudget`, adaptive quality tiers (`full` / `lean`), subrect resolution scaling, `Stage` frame pacing, resumable idle shader prewarming targeting the active HDR pass (`./prewarm`), HDR filmic post-processing (`LensPass` with ACES Filmic tone mapping, restrained bloom, `LensGlare`), universal resolution and aspect-ratio framing (`./viewport`), and an optional CPU Canvas 2D fallback (`./fallback`) when WebGL2 is unavailable. |
| **Code Mode (MCP & CLI)** | Instead of dumping dozens of tool schemas into an agent's context window, `salt mcp` defaults to **Code Mode** with just **2 tools**: `salt_sdk` and `salt_code`. An agent reads one compact `6.1 KB` typed TypeScript SDK once, then batches multi-step searches, scene edits, builds, headless captures, shader checks, and audits across **50 `salt.*` methods** and **10 built-in workflows** in a single JS call - returning only the compact summary. (`--legacy-tools` exposes individual tools when needed.) |
| **Headless & easy for agents** | Built so AI coding agents can build, render, inspect, and verify without flying blind. Ships with `llms.txt`, `LLMS.md`, `manifest.json`, and `salt.browser()` (`start`, `eval`, `wait`, `shot`, `scrub`, `click`, `key`, `viewport`, `reload`, `status`, `stop`, powered by optional `playwright-core`), a live inspection rig (`rig.inspect`, `rig.tune`, `rig.shaderHealth`, `rig.lightMeter`, `rig.sightlines`, `rig.scaleAudit`, `rig.memoryGuard`, `rig.spatialMap`, `rig.audit`, `rig.photo`), plus `capture`, `verify`, `ablate`, `sweep`, `playtestBot`, `cinemaBoard`, and `crossDeviceMatrix`. |
| **Modular imports** | Salt 2.3.0 has 470 public paths, including 456 typed paths, and four explicitly blocked paths. Modules are marked side effect free. The required peer is `three@0.187.0`. |

Also included: procedural astronomy and world modules (`./stellar` with 12 HDR-calibrated star archetypes and Pecaut-Mamajek `(BP-RP)` physics, `./galaxy-warped`, `./black-hole` geodesic Schwarzschild lensing, `./globe`, `./deep-field`, `./qc-audit`), 2-finger pinch tracking (`./pinch`), synchronous PNG screenshot capture (`./screenshot`), lazy-upgrading cubemap skyboxes (`./cubemap-sky`), parametric hard-surface CAD (`salt sculta`), offline asset packing (`salt pack`), flora, weather, water, acoustics, and 44 compact `.motion` skeletal clips.

## Powered by Salt: *When Stars Grow Dark*

Salt Engine is the engine used to build [**When Stars Grow Dark**](https://github.com/fabian-juenemann/when-stars-grow-dark), an interactive 3D astronomy documentary exploring a curated catalogue of dimming-star candidates from ESA's Gaia DR4 release (`46,337` run-list stars, `1,915` walkable 3D stars with `198,090` light-curve epochs, `50` narrated stories, Planck 2018 CMB observable-universe horizon, `40,682` real measured galaxies, 26 dormant Gaia DR4 black holes with geodesic lensing, full Solar System, sunlit Europe, and the spinning ESA Gaia spacecraft at L2).

- **Live 3D documentary:** [fabian-juenemann.github.io/when-stars-grow-dark](https://fabian-juenemann.github.io/when-stars-grow-dark/)
- **Documentary source repository:** [github.com/fabian-juenemann/when-stars-grow-dark](https://github.com/fabian-juenemann/when-stars-grow-dark) (`Apache-2.0` code / `CC BY-NC 4.0` data & docs)
- **Companion catalogue pipeline & verifier:** [github.com/fabian-juenemann/gaia-dr4-dip-candidates](https://github.com/fabian-juenemann/gaia-dr4-dip-candidates) (`Apache-2.0` code)
- The documentary uses the [LIVE v1.0.1 dataset](https://doi.org/10.5281/zenodo.25384688).

## Measured footprint

The 2.2.0 WebGL core sample bundles `Stage`, `features` and `LensPass` from the root with `DeviceBudget` from `saltkit-webgl/device-budget`. With Three.js external, esbuild 0.28.2, ES2022, ESM and minification, the sample measures 189,543 bytes or 65,362 bytes with gzip level 6. The complete package exposes 456 typed paths. The size of an application depends on which modules and assets it uses.

The [Milky Way measurements](MILKY-WAY.md#construction-and-memory) compare the 2.1.0 and 2.2.0 build times and array buffers. The larger model is more expensive to generate. Test [GPU timing, frame reuse and the visible portion of the volume](docs/astronomical-scenes.md) at the intended resolution on your device.

## New in 2.3.0

- `saltkit-webgl/star-field` streams and renders star catalogues with millions of entries while keeping undrawn light as glow ([Millions of stars from a catalogue](docs/star-field.md)).
- `saltkit-webgl/star-cells` performs the same octree star selection without a renderer ([Millions of stars from a catalogue](docs/star-field.md)).
- `saltkit-webgl/surface-approach` moves a camera smoothly from a framed view of a body down to its surface and fades nearby layers ([Fly down to a surface](docs/astronomical-scenes.md#fly-down-to-a-surface)).
- `saltkit-webgl/recede` dims all scene groups except the active focus in place without redrawing geometry ([Letting parts of a scene step back](docs/astronomical-scenes.md#letting-parts-of-a-scene-step-back)).
- `saltkit-webgl/point-triangles` draws large static point clouds as culled triangles per point while keeping the original `Points` object ([Volume and point rendering](docs/astronomical-scenes.md#volume-and-point-rendering)).
- `saltkit-webgl/foil` renders creased foil via LEAN mapping and anti-aliased thin lines ([Foil and thin lines](docs/foil.md)).
- `saltkit-webgl/smooth-edges` renders selected opaque objects with multisampling into a tight view region without multisampling the full scene ([Smooth edges](docs/smooth-edges.md)).
- `saltkit-webgl/steady-marks` keeps small point sprites and thin lines steady under subpixel motion without temporal history ([Points and lines](docs/steady-marks.md)).
- `saltkit-webgl/still-image` settles a resting view into the mean of 13 shifted frames before stopping the stage ([A still image at rest](docs/lens.md#a-still-image-at-rest)).
- `saltkit-webgl/tone` adds hue-preserving, luminance and neutral tone curves for `LensPass` ([Tone curves](docs/tone.md)).
- `saltkit-webgl/point-spread` supplies the human-eye point spread function used by `LensGlare` eye response ([The response of an eye](docs/glare.md#the-response-of-an-eye)).
- `saltkit-webgl/block-textures` encodes loaded textures into BC7, BC5 or BC4 blocks on the GPU a slice per frame with error checks ([Block compression while loading](docs/block-textures.md)).
- `saltkit-webgl/reference-image` renders a 256-sample reference image for visual comparisons ([Same picture, less time](docs/picture-proof.md)).
- `saltkit-webgl/picture-distance` measures FLIP image distance, star losses, shifts and motion artefacts against a reference ([Same picture, less time](docs/picture-proof.md)).
- `saltkit-webgl/ab-timing` runs interleaved A/B GPU timing rounds and reports statistically grounded verdicts ([Same picture, less time](docs/picture-proof.md)).

See [CHANGELOG.md](CHANGELOG.md) for the full 2.3.0 list, including updates to the Milky Way, sky light, globe, star rendering and loading.

For a source checkout, install the development dependencies with `npm install --ignore-scripts`. Run `npm test` to check the engine and TypeScript examples. Run `npm run check:package` to verify the package inventory, public imports and generated API reference. These checks do not start a browser.

## Quick install

Requires Node.js `22.12+` and a single peer copy of `three@0.187.0`:

```sh
npm init -y
npm install github:fabian-juenemann/salt-engine three@0.187.0
npm install --save-dev esbuild@0.28.2
```

For a local sibling checkout, pass `--install-links` so npm copies the package next to `three` (otherwise Node ESM resolves `three` relative to the symlink target and the CLI cannot see it):

```sh
npm install --install-links file:../salt-engine three@0.187.0
```

Or install from a local tarball (`npm install ./saltkit-webgl-2.3.0.tgz three@0.187.0`). Optional peers (`cannon-es`, `three-mesh-bvh`, `sharp`, `playwright-core`, `@types/three`) are only needed for the modules or offline headless tools that use them.

### Minimal example

```js
import { BoxGeometry, Mesh, MeshNormalMaterial } from 'three';
import { Stage } from 'saltkit-webgl/runtime';
import { DeviceBudget } from 'saltkit-webgl/device-budget';
import { features } from 'saltkit-webgl/capabilities';

const canvas = document.querySelector('canvas');
if (!canvas) throw Error('A canvas is required');

const stage = new Stage({ canvas, adaptive: true, minFps: 30, fps: 0, measure: true, offscreen: true });
const budget = stage.own(new DeviceBudget(features(canvas)));
const gl = stage.renderer.getContext();
stage.afterDraw = s => budget.frame(s, gl);
stage.onActivity = active => budget.setActive(active);

const cube = new Mesh(stage.own(new BoxGeometry()), stage.own(new MeshNormalMaterial()));
stage.scene.add(cube);
stage.camera.position.z = 3;
stage.start((_dt, time) => cube.rotation.set(time * 0.3, time * 0.5, 0));
```

## For AI agents (Code Mode)

Start from [llms.txt](llms.txt) or [LLMS.md](LLMS.md), or launch the CLI / stdio MCP server inside any project where `saltkit-webgl` and `three@0.187.0` are installed:

```sh
# Print the compact ~6 KB typed SaltTools SDK
npx --no-install salt sdk

# Scaffold a ready-to-run starter project
npx --no-install salt init interactive --look golden

# Start the stdio MCP server (Code Mode default: salt_sdk + salt_code)
npx --no-install salt mcp

# Run a multi-step Code-Mode script in one call
npx --no-install salt code "
  const hits = await salt.guide('bloom');
  const budget = salt.budgetForecast({ trees: 20, audioSec: 120 });
  return { top: hits.slice(0, 3), budget };
"
```

Built-in 1-call workflows (`salt.workflows()` / `salt.run(name)`): `orient-and-plan`, `batch-api-lookup`, `browse-filter-pack`, `audio-batch-and-master`, `prop-and-frame`, `fast-live-loop`, `multi-beat-scrub-sheet`, `gpu-ablation-profile`, `controls-and-resilience-audit`, and `pre-ship-qa`.

## Repository layout

| Folder / File | Purpose |
| --- | --- |
| `engine/` | Core WebGL2 & Canvas 2D ES modules, shaders, TypeScript declarations (`.d.ts`), and CLI/MCP entrypoints (`ai.mjs`, `cook.mjs`). |
| `docs/` | Markdown guides covering rendering, lighting, budgets, camera framing, audio, headless capture, and install recipes, plus the README banner in `docs/assets/`. |
| `examples/` | Runnable browser starters (`quickstart-run.mjs`, WebGL2 and Canvas 2D) and showcase scenes (`270` files). |
| `dist/` | Indexed AI reference (`ai-reference.json`) and `44` compact `.motion` skeletal animation clips with credits. |
| `tools/` | Client (`salt-client.mjs`), package generator and validation tools. |
| `llms.txt` / `LLMS.md` / `API.md` | Agent-first entrypoints and API reference. |
| `manifest.json` | Machine-readable subpath index (470 public paths) and SHA-256 inventory of files shipped in the package. |
| `LICENSE` / `NOTICE.txt` | Apache-2.0 licence and complete upstream third-party notices. |

## Honest limits

- **Single Three.js minor:** Pins `three` `>=0.187.0 <0.188.0` so shader chunks and WebGL2 renderer internals stay aligned.
- **Bundler required for apps:** Browser apps are meant to be bundled (e.g. with `esbuild`) to resolve subpath exports and tree-shake unused modules.
- **CLI needs `three` in `node_modules`:** Running `node engine/ai.mjs` directly inside a bare checkout without `three` installed fails on module load; install into a project with `three@0.187.0` (using `--install-links` for local folders).
- **No bundled media packs:** Optional external 3D model, texture, and audio catalogs referenced by `salt assets` are kept outside this repository to stay small and cleanly licensed.
- **Measured hardware scope:** Published frame timings come from Windows AMD Radeon integrated graphics (`0x15BF`, Chrome and Firefox via ANGLE D3D11). Other GPUs (Apple Silicon, Intel integrated/Arc, mobile) use standard WebGL2 and adaptive budgeting but were not individually benchmarked here.
- **Code-first, not a GUI editor:** If you want a visual timeline/scene editor like Unity, Godot, or Blender, use those; Salt Engine is for developers and AI agents shipping lean browser 3D in code.

## Documentation

- [Install and run](docs/install.md)
- [Drawing large astronomical scenes](docs/astronomical-scenes.md)
- [Millions of stars from a catalogue](docs/star-field.md)
- [Milky Way model](MILKY-WAY.md)
- [Foil and thin lines](docs/foil.md)
- [Smooth edges](docs/smooth-edges.md)
- [Points and lines in motion](docs/steady-marks.md)
- [Tone curves](docs/tone.md) · [Lens glare and eye response](docs/glare.md)
- [Block compression while loading](docs/block-textures.md)
- [Sky light](docs/sky-lut.md)
- [Visual and GPU timing checks](docs/picture-proof.md)
- [API reference](API.md)
- [AI / MCP guide](LLMS.md) · [Compact index](llms.txt)
- [Changelog](CHANGELOG.md)
- [Provenance and distribution](docs/provenance.md)
- [Third-party notices](NOTICE.txt)

## More projects

Other open-source projects by **Fabian Juenemann** ([github.com/fabian-juenemann](https://github.com/fabian-juenemann)):

| Repository | What it is |
| --- | --- |
| [when-stars-grow-dark](https://github.com/fabian-juenemann/when-stars-grow-dark) | Interactive 3D ESA Gaia DR4 astronomy documentary powered by Salt Engine ([live demo](https://fabian-juenemann.github.io/when-stars-grow-dark/)). |
| [gaia-dr4-dip-candidates](https://github.com/fabian-juenemann/gaia-dr4-dip-candidates) | Reproducible Gaia DR4 dip-candidate pipeline, Detector v2.1 inference, 6 artefact tests, and 1-command verifier (`v1.0.0`). |
| [scaled-thinking-plugin](https://github.com/fabian-juenemann/scaled-thinking-plugin) | Free, local-first AI toolkit (6 bilingual skills, 16 packs) that leaves you more capable, not more dependent. |
| [open-research-loops](https://github.com/fabian-juenemann/open-research-loops) | Parallel, vendor-agnostic research loops for open science, autonomous or coached, with evidence-tagged reports. |
| [present-together](https://github.com/fabian-juenemann/present-together) | Co-design interactive presentations with AI, from core message to tested live audience activities. |

## Licence

Original Salt Engine code is licensed under the **Apache License, Version 2.0** (see [LICENSE](LICENSE)). Under Apache-2.0 Section 4(c) and 4(d), if you use, redistribute, or build derivative works from Salt Engine, you must credit **Fabian Juenemann** and keep the copyright notice and [NOTICE.txt](NOTICE.txt).

Third-party libraries, adapted upstream snippets, fonts, and bundled example media retain their respective licences and attributions listed in [NOTICE.txt](NOTICE.txt) (including MIT, Apache-2.0, CC0-1.0, Public Domain, CC BY 4.0, and SIL OFL 1.1). Keep `NOTICE.txt` alongside distributed bundles.

---

Created & architected by Fabian Juenemann · 2026.
