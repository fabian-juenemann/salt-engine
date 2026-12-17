# European hares

`Hares` places two European hares in the lakeside meadow. All geometry, animations, and fur patterns are generated locally. The module uses Three.js, Salt's `Lighting` module, and a terrain height function.

```js
import {Hares} from './engine/hares.js'

const hares = new Hares({
  lighting, shadow, ground, obstacles, seed: 1954,
  onLand({x, z, yaw, index}) {
    // Grass, tracks, or sound effects can react to the landing here.
  }
})
scene.add(hares.group)

function updateWildlife(dt, camera, weather, height, point) {
  hares.update(dt, {camera, weather, height, disturbance: point})
  // hares.target provides the current look-at point for a chase camera.
}

// Dispose before lighting when leaving the scene.
function releaseWildlife() {
  hares.dispose()
}
```

## Integration

- The group stays untransformed in world coordinates. Units are meters and seconds, Y points up, and `yaw` increases in radians from +Z toward +X.
- `ground(x,z)` returns a finite height on a gently sloping meadow; when omitted, the ground is flat. Keep the function stable, and pass a new function reference to `update` if the terrain changes so cached contact points stay cheap for resting animals.
- Body centers remain within −0.609 to +0.609 m in X and −1.07 to +2.05 m in Z. Each animal stays within 1.09 m of its feeding spot at (0.12, 1.10) or (−0.39, −0.36). The look-at point `target` is the same mutable `Vector3` across frames; call `clone()` if you need a copy.
- `obstacles` lists fixed circles with `x`, `z`, and `radius`. The planner checks the landing patch using four corner samples and the snout position, avoiding elevations at or below −0.15 m and overly steep steps. If a spawn point is blocked, it searches nearby; if no dry spot is found, construction throws an error.
- Update the simulation before the shadow pass. `height` is the actual render-buffer height in pixels. `weather` may provide `rain`, `wind`, `snow`, and `cover` from 0 to 1. Fur wetness also follows the shared lighting value `saltWet`.
- A click passes `disturbance` once as a world point. Within 2.4 m, the hares respond attentively; below 1.17 m, resting hares look for an escape route. After the hind legs touch down, `onLand` reports body center and heading once. No external event subscriptions are created.
- The pair shares two geometries and two materials. An additional transparent grid darkens the surface under the paws. Bodies register as shadow casters with the provided `SunCache`, while fine guard hairs render only in the color pass. `dispose()` removes the group, unregisters shadow casting, and releases all owned resources. Lighting and the shadow cache remain owned by the caller.
- `report()` returns body triangle count, maximum guard hairs per animal, shared geometry byte size, and a live snapshot. States are `watch`, `graze`, `prepare`, `hop`, and `settle`. `visibleHairs` counts fibers selected for rendering before frustum culling. Call `report()` on demand.

## Motion and fur

A single continuous skin wraps the folded hind leg down to the hock. While grazing, the cheeks press close to the chest.

Blended ellipsoids form a continuous skin across back, neck, forearms, and haunches. A grid samples the surface once, placing one vertex per intersected cell at the mean of its edge crossings. Skin and guard hairs share the same joint weights. Eyes, eyelids, skull, ears, whiskers, paws, and tail are constructed from separate cross-sections.

Each animal has an independent random stream and 23 joints. Ears rotate independently, and ear posture and gaze respond to wind and rain. The nose twitches, the lower jaw chews, and a small grass blade draws between the lips while grazing.

Flight time follows `sqrt(8 * jumpHeight / 9.81)`. Before takeoff, the hares offset their paws diagonally, and forelimbs and hindlimbs lift off out of phase. An analytical joint solver connects shoulders and hips to paws defined by heel and toe targets. At rest, the sole presses 2.8 mm into the turf, and landings cushion briefly. A single call simulates at most 0.25 s using substeps up to 1/60 s. Use identical seeds, inputs, time steps, and terrain for reproducible runs.

A tiled single-channel 256 × 256 texture supplies the base pattern. A pre-shuffled draw order distributes visible guard hairs evenly across the body, and triangles at the end of the active range collapse before culling out. Below roughly 85 projected pixels, the extra fur draw call is skipped; up close, the full layer remains active.

## Verification

```powershell
node --test spec/hares.test.mjs
node tools/check-hares.mjs
```

The CPU test covers bone weights, memory cleanup, slope stability, dry spawn placement, deterministic decisions, camera distance, and flight trajectory. During landing, it compares the world positions of both front paws in 1/240 s steps.

The browser test renders the fixed-seed build locally in Chrome. [Measurements](../checks/hares.json) along with [watch](../checks/hares-watch.jpg), [graze](../checks/hares-graze.jpg), and [hop](../checks/hares-hop.jpg) use a dedicated test patch. GPU time covers the full test scene including a 1024² shadow map per frame. The integrated water and vegetation appear separately in the nature example.

With seed 1954, the pair occupies 2,534,666 bytes in shared geometry buffers. Each animal's body has 23,504 triangles and up to 14,627 guard hairs, excluding the 11 × 17 contact-shadow grid under each animal and textures.

Measured locally in Chrome with AMD Radeon over ANGLE at 1920 × 1080 pixels without MSAA or adaptive scaling. Each view ran 15 warmup frames followed by 72 measured frames. Asynchronous GPU timestamps arrived for 213 frames in total.

| View | GPU median | GPU p95 | Draw calls in last frame |
| --- | ---: | ---: | ---: |
| Test patch | 2.25 ms | 2.45 ms | 1 |
| Overview with both hares | 2.68 ms | 2.74 ms | 8 |
| Close-up | 4.31 ms | 4.43 ms | 8 |

In the final overview frame, 8,368 of the 29,254 guard hairs were selected for rendering. The difference between overview and empty test-patch GPU medians is 0.44 ms computed from unrounded values.

The separate CPU benchmark runs 30 batches of 90 `Hares.update` calls each. The 95th percentile of batch means was 0.022 ms per call, and initialization took 127.6 ms in that run. Results apply to this device and test scene.

Locomotion is tuned for short hops across gentle lakeside meadows. Terrain samples do not replace continuous collision detection against narrow edges or moving obstacles; individual fine blades and whiskers may touch the turf. The fur consists of patterned surfaces and trimmed fiber clusters, with each fiber following the joints at its root.

## Provenance

Body shapes, fur texture, animations, and shaders are procedurally created here. Proportions and coloration drew from species profiles by the [Deutsche Wildtier Stiftung](https://www.deutschewildtierstiftung.de/wildtiere/feldhase), [Zoo-Tier-Lexikon](https://www.zootier-lexikon.org/saeugetiere-mammalia/hasen-und-nagetiere/hasenartige/feldhase-lepus-europaeus), and [Mammalian Species](https://academic.oup.com/mspecies/article/52/997/125/6046128). No third-party images or models are included.
