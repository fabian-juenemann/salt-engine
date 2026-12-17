# Bees, butterflies, and fireflies

`Pollinators` guides individual creatures around moving flowers. Each creature selects a suitable spot, approaches, lands, and evades disturbances. For distant meadows, there is the additional `PollinatorCloud` class. It draws many small silhouettes in a single draw call. Both classes work independently.

## Connecting flowers and creatures

This example assumes a Three.js scene with a camera and renderer. The vectors describe the top edge of the flowers in meters. The application renders the flowers itself.

```js
import { Vector3 } from 'three'
import { Pollinators } from 'saltkit-webgl/pollinators'

const flowers = [
  { position: new Vector3(0, .68, 0), normal: new Vector3(0, 1, 0),
    kind: 'butterfly', radius: .045 },
  { position: new Vector3(-.12, .65, .02), kind: 'bee', radius: .04 }
]
const life = new Pollinators({
  flowers, bees: 2, butterflies: 2, fireflies: 8,
  seed: 54, ground: (x, z) => 0
})
scene.add(life.group)

function updateVisitors(dt, seconds, weather, pointerHit) {
  flowers[0].position.x = .006 * Math.sin(seconds * 1.7)
  life.update(dt, {
    camera, weather, height: renderer.domElement.height,
    disturbance: pointerHit
  })
}
```

The application calls `updateVisitors` before rendering and after updating the stems. When rendering to an internal target texture, pass its pixel height. `dt` is the elapsed time since the previous frame in seconds. On the first call, `update(0, frame)` initializes the matching time-of-day phase. Subsequent calls with zero seconds update the camera and existing flower contacts without advancing the simulation.

All inputs except the camera are in the local space of `life.group`. Up is +Y. A translated or rotated parent group is supported. To interact with a world-space raycast result, `life.group.worldToLocal(hit.point.clone())` produces the matching position.

### Habitat and visitors

| Option | Behavior |
|---|---|
| `flowers` | Up to 4,096 entries. A `Vector3` or an object with `position`, plus optional `normal`, `kind`, `radius`, `active`, and `color`. The radius in meters affects the approach height (default 0.035). `color` is freeform metadata. |
| `kind` | `'bee'`, `'butterfly'`, or `'both'` (default). The shorthands `'daisy'` and `'bellflower'` select bees and butterflies respectively. This is an application-level rule. |
| `flowerKinds`, `flowerNormals` | Optional parallel arrays for plain vector lists. Values on individual flower objects take precedence. |
| `ground(x,z)` | Returns a finite ground height. Default 0. |
| `obstacles` | Up to 1,024 circles with `x`, `z`, `radius`. They deflect flight in the ground plane. Narrow passages and sheltered flowers need a clear approach side. |
| `lighting` | Shared `Lighting` instance for surfaces. If omitted, the class creates its own lighting. |
| `bees`, `butterflies`, `fireflies` | Combined total of 0 to 256 creatures; defaults are 6, 4, and 14. With `low: true`, defaults are 3, 2, and 7. |
| `maxDetail` | At most 7 close-up meshes, or 3 with `low`. A custom value from 0 to 256 overrides the default. Setting 0 disables close-up geometry completely. |
| `seed` | Integer, default 43. Identical inputs and time steps yield identical decisions. |

`position` and `normal` update by mutating the vectors in place; the class retains their references. Setting `active = false` on a closed flower releases its spot on the next simulation step. A spot is already reserved during approach, with one visitor per flower. At the start of the day, the first butterfly and first bee are already perched on suitable flowers when available.

`life.invite(0, 'butterfly', 6)` directs an available creature to the first flower and holds the reservation for at least six seconds after landing. It returns the visitor or `null` (for example, if the flower does not match or the creature is retreating). Weather and evasion behavior remain active. The camera can track `life.target`. If the group transform is modified, `life.group.localToWorld(life.target.clone())` converts the target to world coordinates.

The live entries in `life.agents` include `species`, `state`, `position`, `flower`, and `visits`. Possible states are `fly`, `approach`, `feed`, `evade`, `return`, `hidden`, and `glow`. During `feed`, the feet rest on the contact surface. These fields are intended for reading; clone the vectors if you need a snapshot.

### Weather, time, and cost

`frame.weather` accepts the output of `WeatherCycle` or an object with `day`, `rain`, `snow`, and `wind` in the range 0 to 1, plus an optional wind direction `flow`. Without weather data, conditions default to a dry day. Per-creature thresholds and slight hysteresis stagger departure at dusk and during precipitation. Bees and butterflies retreat close to the ground in heavy rain. Fireflies have their own flight paths and glow phases.

`disturbance` within roughly 44 cm, `player` within roughly 34 cm, and the camera eye within roughly 15 cm trigger evasion. For macro shots, keep some distance and use a narrower field of view. The simulation subdivides each call into steps of at most 1/60 s. After a long pause, it processes at most 0.2 s and records the skipped time in `report().droppedTime`.

Level of detail depends on projected diameter, entering close-up mode at 44 pixels (or 69 pixels with `low`). A size bonus for already detailed creatures stabilizes transitions. Below the visibility threshold, draw calls for that creature are skipped while its logic keeps running. For nearby flying bees, up to three wing poses share optical density in one draw call. A firefly's glow is capped at 48 pixels in diameter.

## A second population in the distance

```js
import { PollinatorCloud } from 'saltkit-webgl/pollinators'

const distant = new PollinatorCloud({
  min: [-8, .35, -13], max: [8, 1.2, -6],
  bees: 90, butterflies: 60, fireflies: 120,
  seed: 811, size: 1, pixelLimit: 24, shutter: 1 / 60
})
scene.add(distant.group)
distant.update(dt, { weather, height: renderer.domElement.height })
```

Distant creatures form a separate population; flying across a meadow does not automatically hand them off to the close-up simulation. The `min` to `max` bounds define the flight centers. Capacity ranges from 1 to 65,535 creatures, defaulting to 96 bees, 64 butterflies, and 72 fireflies. `size` scales the silhouettes from greater than 0 up to 3.

Optional `flowers` are read once at construction. Each active matching flower receives at most one fixed guest, whose flight curve includes rest phases at the flower head. Positions are quantized relative to the entire volume to 16 bits per axis; smaller meadows keep quantization error low. Use `Pollinators` for moving flowers, dynamic reservations, and obstacles. The two classes do not share occupied spots.

The vertex shader computes flight, wind, retreat, and wing width from a 64-second periodic clock. `shutter` sets the exposure duration between 0 and 0.2 seconds. For harmonic width, the shader averages the cosine over the shutter window and uses the second moment for spread. This approximation describes the projected width. Silhouettes always face the camera.

Below 2.6 pixels, a soft dot replaces wing detail, blending into the finer shape up to 4.6 pixels. Above `pixelLimit`, visibility fades to zero by 1.6 times the limit. The allowed pre-rotation edge length is between 4 and 64 pixels. `disturbance` or `player` displaces nearby paths immediately; smooth the input yourself for slower, gentler reactions.

A single shared quad (two triangles per creature) with premultiplied alpha combines body, wings, and additive glow. Heavily overlapping silhouettes are not depth-sorted within the draw call, so keep placement reasonably sparse.

## Memory and lifecycle

- `life.report()` returns active, landed, evading, and visible creature counts, visits, detail levels, geometry size, and instance ranges marked for upload. With 6 bees, 4 butterflies, 18 fireflies, and 7 possible close-up meshes, geometry and instance buffers occupy 256,485 bytes. Each visible instance per subgroup updates 80 bytes for matrix and motion data.
- `distant.report()` reports the maximum submission before camera and shader culling. 2,000 daytime creatures require 32,000 bytes of immutable startup data, 60 bytes for the shared quad, and 8,192 bytes for a locally generated 32 × 64 RGBA mask. Its generated mip levels account for an additional 2,732 bytes. A fireflies-only cloud omits the mask. Only uniforms change per frame.
- These counters measure typed-array payload data only; JavaScript objects, driver overhead, shaders, shared lighting, and render targets are not included. The distant path uses the existing `particleBatch` from `engine/particles.js`. The provenance of this layout is documented in `NOTICE.txt`.
- `life.dispose()` and `distant.dispose()` remove their groups and release their materials, buffers, and textures. Any passed-in lighting and flowers remain owned by the application.

## Measurement and reproduction

```powershell
node --test spec/pollinators.test.mjs
node tools/check-pollinators.mjs
node tools/check-pollinators.mjs --tune
```

The local browser run on December 13, 2026 used Headless Chrome 158, ANGLE on Direct3D 11, and AMD Radeon Graphics (device ID 0x15BF). `checks/pollinators.json` stores resolution, camera cases, CPU times, GPU times, and behavior checks. `checks/pollinators-tuning.json` compares the wing mask against a solid-color control quad with identical geometry. `--preview` verifies images and behavior without running new timing benchmarks.

For the values below, an orthographic camera draws the distant population into an RGBA8 target without MSAA. Each WebGL2 timer query wraps six draw calls without clearing the target, and the per-call value is the measured time divided by six. After 12 warmup blocks, 48 queries were evaluated per case. These are isolated GPU times; the full scene budget also includes terrain, post-processing, and presentation.

| Case | Internal | Creatures above weather threshold | GPU median | GPU p95 |
|---|---|---:|---:|---:|
| Day, diameter 9.3 to 27.3 px before cap | 1920 × 1080 | 2,000 | 0.207 ms | 0.221 ms |
| Same camera area | 1280 × 720 | 2,000 | 0.096 ms | 0.101 ms |
| Distant, diameter 0.9 to 2.7 px | 1920 × 1080 | 2,000 | 0.025 ms | 0.028 ms |
| Dusk, mixed population | 1920 × 1080 | 635 of 2,000 | 0.092 ms | 0.100 ms |
| Night, fireflies only | 1920 × 1080 | 2,000 | 0.258 ms | 0.284 ms |

The daytime case contained 1,000 bees and 1,000 butterflies. Dusk used 800 bees, 600 butterflies, and 600 fireflies. All five cases submit 4,000 triangles in a single draw call with an unchanged instance buffer. The pixel check at 640 × 360 detected 77,037 changed pixels after 0.2 s, and the image at t = 0 and at exactly 64 s was identical.

The 1080p daytime case exceeds 0.1 ms; the solid-color control run already took about 0.18 ms. Individual GPU queries showed outliers up to several milliseconds. In close-up shots rendered directly to the window with MSAA, p95 reached roughly 16 ms; that scene included 14 test flowers totaling 143,472 triangles. Median GPU times for the pair view were 1.44 ms without visitors and 1.79 ms with visitors. These measurements apply to this machine, resolution, and test setup.

The captures `checks/pollinators-bee.jpg`, `checks/pollinators-butterfly.jpg`, `checks/pollinators-pair.jpg`, `checks/pollinators-flight.jpg`, `checks/pollinators-night.jpg`, and `checks/pollinators-cloud.jpg` come directly from the technical test scene.
