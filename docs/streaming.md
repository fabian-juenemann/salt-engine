# Streaming, visibility and memory

Use `StreamWorld` for independently loaded sectors or models and `InstanceField` for many placements of the same meshes. Both use a camera and the **drawing buffer height** in pixels. Supply time in seconds from the same clock on each update. Run updates after camera motion and projection changes, before drawing. Set `cut: true` on a discontinuity. A clock rewind also resets blends.

## Start with a visible fallback

This example takes a Three scene and an optional WebGLRenderer. Point a perspective camera from the origin toward negative Z. Call `update(camera, height, time)` every moving or loading frame. During a pause keep the clock fixed. The proxy stays owned by the application.

```js
import { Mesh, MeshBasicMaterial, SphereGeometry, Vector3 } from 'three'
import { StreamWorld, warmResources, disposeTree } from 'saltkit-webgl/resources'

export function addSector(scene, renderer) {
  const center = new Vector3(0, 0, -10)
  function sphere(segments) {
    const mesh = new Mesh(
      new SphereGeometry(1, segments, segments / 2),
      new MeshBasicMaterial({ color: 0x609acd })
    )
    mesh.position.copy(center)
    return mesh
  }
  const proxy = sphere(6)
  const world = new StreamWorld({
    bytes: 4 * 1024 * 1024,
    parallel: 2,
    perFrame: 1,
    maxIdleBytes: 0,
    fade: 0.24,
    prepare(root, { camera, signal }) {
      if (renderer) return warmResources(renderer, root, { camera, scene, signal })
    },
    onError(error, id) { console.warn('Cell', id, error) }
  })
  scene.add(world.group)
  function level(minPixels, segments, estimate) {
    return {
      minPixels, estimate,
      async load(signal) {
        signal.throwIfAborted()
        return sphere(segments)
      }
    }
  }
  world.add(center, 1, [level(180, 48, 65536), level(0, 10, 4096)], proxy)
  return {
    world,
    update(camera, height, time) {
      world.update(camera, height, { time })
    },
    async cutTo(camera, height, time, signal) {
      const ticket = await world.prefetch(camera, height, { signal })
      try {
        world.update(camera, height, { time, cut: true })
        return ticket.skipped
      } finally {
        ticket.release()
      }
    },
    dispose() {
      try { world.dispose() }
      finally { world.group.removeFromParent(); disposeTree(proxy) }
    }
  }
}
```

For a planned cut, pass the future camera to `prefetch` ahead of time. Keep that camera still during preparation. Switch the renderer to the same camera when the ticket resolves. Hold the ticket through the cut update. A ticket pins at most `maxCells` candidates, 32 by default, in descending projected size. Its `loaded` and `skipped` counts describe this selection. A ticket can hold a cheaper tier or skip a candidate. Aborting its signal releases those pins. A pending ticket rejects with `AbortError` on abort or world disposal.

Every level returns a distinct detached Object3D in the group's coordinates. The center and radius only specify bounds. The loader positions the root. Give every proxy its own root and include all possible shapes in the cell radius. After moving a stored cell center, call `world.invalidate()` and reposition the meshes. For shared materials, geometry or separately managed actors supply a matching `dispose(root)` hook. The default `disposeTree` assumes exclusive ownership within the tree.

## Choosing and replacing levels

- `View` transforms the camera planes into group space. Projected diameter uses the vertical projection scale, drawing height, sphere radius and nearest depth clamped at the near plane. Orthographic diameter is independent of depth. The result is a conservative detail heuristic, especially near the lens.
- Thresholds are sorted from largest to smallest. Put `minPixels: 0` on the coarsest level for continuous coverage down to the global cutoff. A current level can drop below its threshold by the hysteresis fraction. Promotion requires crossing above the next threshold by that fraction. Defaults are 12% in a world and 13% in a field. Hard cuts ignore the previous level.
- A world starts with a two-pixel cutoff and a prefetch margin of 1.35 times the sphere radius. Margin roots load offscreen. The scheduler budgets coarse coverage before upgrades and gives funded downgrades priority over cold arrivals. `upgradeReserve` defaults to 0.12 and leaves space for overlapping replacements. A single cell with a proxy can also upgrade through the proxy.
- `parallel` bounds distinct pending loads, including size checks, preparation and unfinished cancellations, across updates and all tickets. `perFrame` bounds cold starts from the current view per update. Tickets use available shared slots without requiring a running draw loop. Loaded hits can attach immediately. Losing the last lease aborts the loader. A loader that ignores abort keeps its slot and reservation until settlement.
- The active level can remain while a replacement loads or retries. Preparation runs once per cold load on the actual material variants, after sizing. It can be overridden on a level. A failure reports through `onError`, preserves a usable surface and retries after `retryFrames` updates, normally 90. When two levels cannot coexist, an available proxy can bridge the change. With no room and no proxy, an existing level may remain indefinitely. A missing first asset without a proxy leaves a real gap.
- The default blend lasts 0.26 seconds for cells and 0.22 seconds for instances. Complementary screen-space dither keeps depth writes available. Pixels common to both opaque surfaces choose one side. Pixels unique to a changing silhouette appear or disappear gradually. Grain is visible in close views. An in-progress blend can reverse. A third shape waits for a safe handover. Frustum entry, first display and cuts can select a prepared surface immediately. A late first arrival without a proxy fades in from empty. Supply a shaped proxy and prefetch sudden viewpoint changes.
- `world.report()` counts cells above threshold in the current frustum. `loaded` counts attached real roots, including arrivals in a fade. `proxies` counts cells relying on a placeholder and `uncovered` counts those without either. These counters cannot establish pixel coverage. `scans` and `plans` expose repeated work. An unchanged settled view avoids both. For cached shadows watch `world.generation` and refresh during active blends.
- `prefetchPlans` counts separate future-camera selections. A ticket reuses the rest of its plan while funding is unchanged. Intervening leases, evictions, camera updates, failed loads and size changes trigger a fresh choice.

## Many copies of a mesh

```js
import { InstanceField } from 'saltkit-webgl/visibility'

export function addCopies(scene, levels, transforms) {
  const field = new InstanceField(levels, transforms.length, {
    spatial: true, fade: 0.2, reserve: 64
  })
  transforms.forEach((matrix, id) => field.set(id, matrix))
  scene.add(field.group)
  field.reorder()
  return field
}
```

Supply levels such as `{ geometry, material, minPixels: 40, castShadow: true }`. See [static mesh detail levels](mesh-lod.md) for a simplifier. IDs start at zero and are added consecutively. Reuse an ID in `set(id, matrix)` for a sparse edit, or call `setColorAt(id, color)`. Default bounds enclose the union of the level spheres. Give `set` an explicit third argument, a sphere in geometry space, to include displacement. Use static source geometry with ordinary attributes. Keep matrices finite and avoid negative instance scales.

Call `field.update(camera, height, { time, cut })`. The return value tracks draw changes including a moving blend. For cached shadows, add `shadowCameras: [{ camera: light.shadow.camera, height: shadowHeight }]` after updating light matrices. Refresh the shadow map when the field changes, a parent moves or light, material or caster state changes. Depth and distance variants also receive the fade mask. Call `field.dispose()` before disposing source geometry and materials. The field releases its draw buffers and cloned materials. The caller retains the sources. A raw draw of a source used by a fading field can allocate a separate VBO. Share such sources within one renderer.

- The field stores stable IDs and packs submitted slots by level. `visible` includes the padded frustum and any requested shadow views. `submitted` includes both sides of blends. `writes` estimates requested instance traffic. WebGL can merge ranges or allocate complete buffers on first draw and growth. `allocated` counts only capacity for matrix, optional blend and color attributes.
- Insertion order uses blocks of 64. `spatial: true` builds a Morton ordering on the first update with blocks of 32. `reorder()` can move this work to loading time. Rebuild after major rearrangements if culling degrades. Camera changes use bounding boxes and inherited plane masks. Edits refit affected groups. Sorting uses eight bytes per capacity slot for the two index maps plus parent metadata, with temporary four-byte keys per live ID and a small radix table. Already coherent insertion order or a tiny field may benefit little.
- Set `fade: 0` to skip the extra attribute, clock data and material wrappers. With fading enabled, custom shaders need a standard GLSL `main()` and the names `saltFade`, `saltClock`, `saltVisibility`, `vSaltFade` and `vSaltCellFade` must be free. Use Three's GLSL version setting for raw shaders. Independently validate transparent surfaces, custom clipping, motion deformation and custom shadow passes.

## Accounting and GPU preparation

`AssetPool` deduplicates loads by key. `acquire(key, load, bytes, estimate, prepare)` returns a lease with `ready`, `loaded`, `value` and idempotent `release()`. Hold each lease while using the value. The first caller determines the loader and cost for a key. Idle values leave in least recently used order. `maxIdleBytes: 0` drops even zero-cost entries as soon as the last lease ends.

| Counter or option | Meaning |
| --- | --- |
| `bytes` on the pool | Default 48 MiB with a soft limit. Active values can exceed it. A world uses 64 MiB with strict accounting by default. |
| `bytes` on a level | Fixed charge or a sizing function. A world falls back to `memoryOf(root).total`. |
| `estimate` | Pending reservation. A larger fixed charge takes precedence. Give a realistic bound including decoder scratch if the application needs to budget that too. |
| `used` | Loaded payload, including idle cache entries. |
| `idleBytes`, `protectedBytes` | Reclaimable cached payload and payload pinned by live leases respectively. |
| `reserved` | Charges for pending work, including late completions after cancellation. |
| `peakCommitted` | Maximum observed sum of used and reserved bytes. In strict mode this sum stays within the limit. |

A strict unknown size without an estimate reserves all reclaimable bytes until measured. An explicit fixed zero is a promise of zero cost. For direct pool use, omitted sizing in strict mode falls back to the value's `byteLength` or its reservation. In soft mode omitted sizing costs zero. Catch `BudgetError` around both acquisition and awaiting `ready`. An over-budget result is dropped before preparation. Cache hits, active and outgoing roots, incoming levels and future-camera pins all share one pool. Proxies remain outside that pool.

`memoryOf` merges overlapping attribute ranges and counts a texture source once within a tree. Resource discovery covers background, environment and override materials in nested scenes. `textureBytes` estimates mip storage and uses explicit payload lengths when available. Driver padding, programs, JS objects, framebuffers, decoder transients, operating-system working sets and delayed garbage collection can cost more. Only close exclusively owned image bitmaps with `disposeTree(root, { closeImages: true })`. If a disposal listener throws, `disposeTree` continues with the remaining resources and attempts to detach the root before reporting the first error. `AssetPool.trim()` follows the same rule for eligible idle entries.

`warmResources` calls [Three's compileAsync](https://threejs.org/docs/pages/WebGLRenderer.html) when a camera is supplied and stages distinct texture uploads via `initTexture`. Ordinary maps, texture arrays in shader uniforms and compiled uniforms are inspected. Depth and framebuffer attachments are excluded. The default slice ends after two uploads or after an upload crosses two milliseconds. One upload can take longer. Slices are per call. Aborting cancels the default frame wait. An application-provided `yieldFrame` must arrange its own cancellation.

To share one frame allowance across concurrent loads, see [UploadQueue](upload-queue.md) from `saltkit-webgl/upload-queue`. Start the stage before awaiting a queued preparation. The queue runs on stage frames.

Compilation and texture staging alone do not upload every vertex buffer or guarantee GPU completion. For a strict first-draw check, render a detached root through the intended material and lighting path to a small offscreen target, restore renderer state and wait for a GPU fence before resolving `prepare`. The browser test exercises that path. Rewarm after context restoration if needed.

## Adaptations

- [Three r187 Frustum.intersectsBox](https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/src/math/Frustum.js) supplies the MIT box test. Salt uses center and projected half extents, passes unresolved planes from parent to child and bounds projected size for uniform blocks. The mask design follows the [hierarchical culling explanation from Cesium](https://cesium.com/blog/2015/08/04/fast-hierarchical-culling/).
- [ThreeNative ModelLoadLimiter](https://github.com/ThreeNativeHQ/threenative-engine/blob/2b4d6cc959341e47c5e3cbe12953274723ae3398/packages/core/src/world-load-limiter.ts) by João Paulo Furtado, MIT, informed the shared admission loop. Salt ties capacity to pool leases, charges pending preparation, coalesces keys and ranks view changes ahead of queued future-camera work.
- [Texture upload staging](https://github.com/Kevin-Liu-01/Claude-of-Tanks/blob/87a56ad799107d7dfd6e1bd369638502dc5ff187/src/engine/textureUploadStaging.ts) by Kevin B. Liu, MIT, supplied the bounded texture submission pattern. Salt adds compiler-injected uniforms, attachment exclusions and abortable frame waits. `resourceTextures(renderer, root)` from `saltkit-webgl/lifetime` exposes the same discovery step.

See the [license notices](../NOTICE.txt) for attribution and redistribution terms.

## Reproduce in the source workspace

```sh
node --expose-gc --max-old-space-size=128 --test --test-concurrency=4 spec/cache.test.mjs spec/resources.test.mjs spec/field.test.mjs spec/models.test.mjs
node --expose-gc --max-old-space-size=128 tools/sparse.mjs --admission
node tools/check-field.mjs --long
```

The Node heap option applies to old-space allocation. Typed arrays, native storage and GPU resources are separate. Use the independent browser command with Chrome and WebGL 2 available. `--quick` runs the visual assertions alone. The shared GPU lock serializes browser measurements. Reports under `checks/` belong to the source workspace and are excluded from the installable library.

## Recorded sample on the target laptop

The source hash in `checks/field.json` and `checks/sparse.json` covers the runtime files in visibility, lifetime, resources order. The following sample starts with `8706b2c352a6`. Chrome 158 used WebGL 2 with AMD Radeon graphics through ANGLE D3D11. The script requested each animation frame, used a one-to-one drawing buffer and disabled adaptive scale. Other development work was running on the host. Timing varies across runs.

| Rendered workload | Frames | Mean FPS | Lowest trailing second | Frame p95 / max, ms | Mean GPU ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10,000 static, 1920 × 1080 | 180 | 60.00 | 60 | 16.8 / 17.0 | 10.78 |
| 10,000 moving view, 1920 × 1080 | 180 | 60.00 | 60 | 16.8 / 17.0 | 11.35 |
| 10,000 moving view, 1920 × 1200 | 180 | 60.00 | 60 | 16.8 / 18.0 | 11.60 |
| 200,000 insertion order, 1920 × 1080 | 120 | 60.01 | 60 | 16.8 / 17.0 | 0.40 |
| 200,000 spatial order, 1920 × 1080 | 120 | 60.01 | 60 | 16.8 / 17.2 | 0.50 |

The trailing count uses the preceding 1,000 ms at each measured callback after a full second. Earlier moving 1080p runs included individual 50 ms frames. A previous 200,000-instance run reached 48.32 FPS in insertion order. The browser clock is close to 60 Hz and timing jitter can raise the sampled rate just above it. These are isolated fixtures with different meshes, camera paths and fill costs. The 200,000-box field had 466,600 visible submissions across 120 frames in either order. The 10,000-sphere field fills more of the screen and often costs more GPU time.

### What the checks establish

- **Pixels.** `checks/field-fades.png` shows five crops from the 13-step cube-to-sphere test. All 17,560 common foreground pixels stayed covered. Exclusive regions contained 1,484 and 2,184 pixels and changed monotonically. Six direction reversals changed zero pixels at the instant of reversal. During 64 panning frames with three cuts, an independent fully submitted reference had 5,497,596 foreground samples. The filtered pass had no missing or extra foreground samples and submitted 5,535 instances against 17,920 in the reference.
- **Late arrivals.** A delayed decode and a separately held GPU preparation left the old surface in place. The two real levels cost 904 and 17,984 bytes. The 18,888-byte run retained both through a blend and reused the outgoing one on a cut. With only 17,984 bytes available, the separate 904-byte proxy bridged both directions. The 64 × 64 center stayed covered in all 13 and 21 samples respectively. An intentional missing asset without a proxy left all 4,096 pixels empty and set `uncovered` to one. The same failure with a proxy left the center fully green. When a delayed first surface arrived without a proxy, red coverage rose from zero through 641, 2,046 and 3,458 pixels to all 4,096 pixels. Crossing the size cutoff and returning at the same time changed zero pixels.
- **First draw.** Six independent 256 × 256 RGBA maps and six boxes cost 1,577,904 estimated bytes. The cold visible draw performed six texture submissions and allocated 4,608 bytes of vertex attributes. Staging moved texture uploads into three groups of two and left the same vertex allocation for first display. An additional 24 × 24 detached draw plus fence moved that allocation ahead of display too. All three full 640 × 360 RGBA8 hashes matched. The preparation work still takes time. In the separate streaming probe the first compile and texture stage took 77.8 ms.
- **Buffer reuse.** The static 10,000-instance frame transferred zero bytes. Moving one ID out of the field transferred 72 bytes, compared with rewriting 640,000 bytes for every matrix alone. Shadow reuse produced no shadow draws or instance writes on the two unchanged samples. The shadow lifecycle deleted all 13 created GL buffers.
- **Spatial index.** The browser compared four pairs of complete 1920 × 1080 RGBA8 frames. Each pair had identical SHA-256 hashes. Median CPU selection changed from 15.9 to 1.8 ms. Building the index took 18.8 ms once and retained 1,639,100 bytes. The Node sweep hashed every ID's selected tier in every measured frame. Median selection dropped by 89.39% on uniform scatter and 95.77% on clusters. The extra grouping of eight Morton blocks saved 7.49% and 14.21% against Morton order alone on this sample. Even so, the 200,000-instance updates took 13.86 and 6.10 times the corresponding 1,000-instance control.
- **Lifetimes.** One Chrome page ran twelve independent StreamWorld lifecycles of 180 simulated updates each with a 192 KiB strict budget. Each run peaked at 185,264 committed bytes, created and deleted 368 GL buffers and ended with zero pool entries. Renderer geometry and texture counts returned to their starting values. The V8 heap in use after forced collection rose from 4.74 to 5.65 MB. The largest private-byte reading among Chrome renderer processes was 38.50 MB initially and 44.89 MB at the end, peaking at 106.39 MB. GPU-process private bytes were 194.71 and 188.80 MB at those endpoints. These Windows counters include browser and driver effects. They do not measure graphics memory directly.
- **Pressure.** The separate Node fixture turned at 180 degrees per simulated second, covering 192 cells, four sizes and three cuts. Live touched payload peaked at 33,554,428 bytes against 32 MiB. All 24 late results from deliberately uncooperative jobs were reclaimed. Empty stand-ins were needed on every simulated frame, so this part only exercises scheduling. Sampled process RSS reached 196.55 MB and array-buffer storage reached 100.64 MB. Both include unrelated allocations and garbage awaiting collection.
- **Planning and waits.** Six paired warm prefetch runs pinned all 2,048 cells each time. Recomputing after every entry required 12,288 plans and a median 136.67 ms per run. Reuse required six plans and 5.27 ms. The reference invalidates a private stamp with a test-only accessor. Across 1,000 deterministic seeds the two policies produced the same 53,815 trace entries, including failures and competing cameras. For the 18-reversal test, 12 paired Node runs measured 252.80 ms median with zero-delay timers and 0.55 ms with `setImmediate`, with identical resident sequences. Explicit promises control decoder and preparation races.

### Historical comparison and code weight

`checks/sparse-baseline.json` and `checks/sparse-code-baseline.json` share the earlier source hash beginning `912497da08b1`. The 36,864-instance, 720-frame sweep retained its visible-count hash. Tests of individual instances fell from 22,978,816 to 6,190,592. The median changed from 0.821 to 0.660 ms. An unchanged 2,304-cell view went from 0.684 to 0.000800 ms per update in a batched microbenchmark. The separate 50,000-cell idle case performed no further scans or plans. Historical timings come from different runs. The interleaved spatial and admission comparisons give stronger evidence.

The three expanded modules grew from 23,260 to 45,917 separately minified bytes and from 9,404 to 18,047 separately gzipped bytes. The 50% reduction target was missed. Rewriting underscore methods as private syntax saved only 123 gzip bytes in a size probe and would change subclass access, so the implementation retains the methods. With esbuild 0.28.2, ES2022, inline legal comments and Three external, the current combined resources entry weighs 16,225 bytes at gzip level nine. Isolated imports weigh 2,574 for `AssetPool`, 1,872 for `View`, 8,385 for `InstanceField` and 10,417 for `StreamWorld`. These sizes exclude the host, Three, media and test fixtures.
