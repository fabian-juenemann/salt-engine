# Swimming motion for static marine actors

`bindSwimmer` gives a detailed, **static unrigged** Three mesh a swimming cycle
(it rejects `SkinnedMesh` and morph-target geometries). For the rigged/skinned
animal GLBs in `salt-actors/animals/`, play their bundled skeletal animation
clips directly via `loadActor()` / `AnimationMixer` instead of `bindSwimmer`.
The five presets fit static unrigged marine meshes with local +Y up, the nose at
+Z and the tail at -Z. Use [Swim](./swim.md) for a player's movement in water.

## Use one actor

This example assumes a lit Three scene with a WebGL renderer, an existing
camera and a served copy of the optimized turtle GLB. The npm subpath is
`saltkit-webgl/swim-motion`. Inside the repository it resolves to
`../engine/swim-motion.js`.

```js
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { loadModel } from 'saltkit-webgl/models'
import { bindSwimmer } from 'saltkit-webgl/swim-motion'

const asset = await loadModel('./marine/sea-turtle.glb', { meshopt: MeshoptDecoder })
const actor = asset.instantiate({ castShadow: true, receiveShadow: true })
const turtle = bindSwimmer(actor.root, { species: 'sea-turtle', phase: .32 })
scene.add(actor.root)
camera.position.set(.9, .8, 1.65)
camera.lookAt(0, .28, 0)

function draw(seconds) {
  turtle.sample(seconds, {
    turn: .23 * Math.sin(seconds * .43),
    dive: .17 * Math.cos(seconds * .56),
    gaze: .52 * Math.sin(seconds * .9)
  })
  if (!renderer.shadowMap.autoUpdate) renderer.shadowMap.needsUpdate = true
  renderer.render(scene, camera)
}

function release() {
  turtle.dispose()
  actor.dispose()
  asset.dispose()
}
```

Call `draw` from your existing clock. Sampling uses absolute seconds and
returns the controller. A seek or a repeated time with identical controls
always produces the same pose. For a pause, hold the clock and controls
still. For reduced motion set `amount` to zero and draw once.

Each actor gets its own material uniforms. Give members of a small school
different `phase` offsets in radians and slightly different `tempo`
multipliers. Set both at bind time. Defaults are 0 and 1. Zero tempo holds
the stroke phase. Move and orient the root yourself to follow a path.
The internal turn banks the body without accumulating world-space rotation.

## Controls

Omitted controls return to their defaults on each sample. Finite values are
clamped to the ranges below.

| Control | Range | Default | Effect |
| --- | --- | --- | --- |
| `speed` | 0 to 2 | 1 | Drive strength. Vary this during a shot without jumping to a new phase. |
| `turn` | -1 to 1 | 0 | Steering and bank. Positive leads toward local +X. |
| `dive` | -1 to 1 | 0 | Positive pitches the nose down. |
| `gaze` | -1 to 1 | 0 | Additional head turn toward +X for positive values. |
| `rest` | 0 to 1 | 0 | Ease propulsion out while keeping drift, gaze and fine stabilizing motions. |
| `amount` | 0 to 1 | 1 | Blend every motion. Zero passes the original vertices and normals through exactly. |

`report()` returns a snapshot with `species`, `lean`, `time`, `beat` in
radians, `effort`, `amount`, `stations`, counts of bound `meshes` and owned
`materials`, and `closed`. Effort includes coasting and rest. The independent
amount control scales the final movement. `dispose()` restores the mesh
materials, custom depth and distance materials and culling bounds. It is
safe to call twice. Release a binding before its [actor](./models.md).

## Motion and fit

| Species | Nominal cycles per second | Motion |
| --- | ---: | --- |
| `clownfish` | 1.88 | Lateral wave, alternating pectoral strokes, paired pelvic fins and trailing dorsal and anal rays. |
| `sea-turtle` | 0.394 | Paired shoulder strokes with wrist flexion, separate hind feet for steering, a mobile neck and rigid shell. |
| `great-white-shark` | 0.44 | A relatively still forebody, lateral tail drive and banking fins. |
| `dolphin` | 0.94 | Vertical stroke through a tapered tail stock, paired flukes and stabilizing fore flippers. |
| `humpback-whale` | 0.249 | A slower, vertically driven stroke with glides, long articulated pectorals and broad flukes. |

These are authored animation rates. Slight timing variation and intermittent
glides break up the repeating stroke. The source geometry and texture
coordinates stay intact. The eyes move with the head. Nothing shifts a
pupil within its texture.

The binding measures the rest bounds below the actor root, including static
node transforms and quantized glTF attributes. It uses a uniform scale to
place the nose and tail at +1 and -1. Shoulder planes, pivots, fluke spans
and spine heights are fitted to those normalized meshes. A different asset
can need different masks even if it represents the same species.

For fish and cetaceans, 17 orientations carry the measured rest chord
between adjacent sections. This preserves the chord lengths even at a
stroke reversal. The shader interpolates the positions and orientations
with cubic curves. Fins leave the bending trunk gradually and follow
their own attachment frames. For the turtle, a plane through the gap under
the shell separates the front flippers. A moving shoulder pivot spreads
the bend into the upper arm. A second joint twists the wrist. The rigid
shell follows only whole-body drift, bank and pitch.

The full shader transports surface normals by the inverse transpose of
each local deformation and tangents by its forward derivative. Set
`lean: true` at bind time to interpolate linearly between stations and
rotate shading vectors with their sections. Both profiles share the
same control values and station frames.

## Cost and limits

- All deformation occurs in vertex shaders. The CPU samples a fixed set
  of joints and stations. No vertex buffer changes per frame. When glTF
  bounds are absent, Three computes a bounding box once during binding.
- A single source primitive remains one visible draw. The usual Three
  shadow draws use matching vertex motion. Directional and spot lights
  use custom depth materials and point lights use distance materials.
  An unrelated `scene.overrideMaterial` depth pass bypasses the binding.
- The compact turtle pose needs 9 four-component uniforms. The other
  species need 39 or 41. This corresponds to 144, 624 or 656 bytes of
  float data per pose. Meshes outside the normalized frame also need two
  static matrices. Materials share geometry and textures with the source.
- A minified ES2022 bundle of this entry and its math helpers measured
  6,886 bytes with gzip, with Three external. The GLB and its decoder are
  separate. The binding itself has no model loader dependency.
- Use static Three meshes with position and normal attributes and built-in
  mesh materials. Existing material hooks must retain Three's vertex
  chunks. Skinned, morphed, batched and instanced meshes are unsupported.
  Keep child transforms fixed after binding. Rebind if the shape changes.
- Three raycasts and CPU bounds still describe the rest mesh. Allow extra
  room around the stroke. For a turtle centered at the origin and scaled
  to two units long, use about one unit of clear water below its center.
  The mesh gets a conservative culling sphere for drawing.
- The full-detail pack contains up to 130,000 triangles per animal. Reserve
  these meshes for visible subjects. Use lower geometry tiers or Salt's
  procedural school for large distant groups.

## Validation

Run `node --test spec/swim-motion.test.mjs` for ownership, time sampling,
rigid sections, control ranges, hierarchy transforms and joint motion.
With the five GLBs present in `dist/assets/marine/`,
`node tools/review-swim-motion.mjs` uses the project's shared browser
session to draw three poses per animal in `checks/swim-motion.jpg`.
The review fixture reads the shader's posed vertices and normals into
floating-point targets to check the rest pose, head and shell rigidity,
edge stretch and the difference between full and lean interpolation.
These readbacks are confined to the review fixture.

The 15 poses on Chrome 158 with AMD Radeon Graphics and ANGLE D3D11
kept head and shell landmark distances within 0.00000026 units on the
two-unit model. The largest displacement between full and lean at the
last pose of each row was 0.00872 units, or 0.44% of body length.
Measured triangle edge length ratios over the 15 poses ranged from 0.529
to 1.510. These measurements cover the illustrated poses only.

Use `node tools/review-swim-motion.mjs --timings` for optional GPU timing.
Where disjoint timer queries are available the tool reports the median of
six interleaved batches of three frames per profile after three warmup
frames. Each frame includes the studio backdrop, one PBR actor, a 768 by 768 PCF
shadow and a 600 by 374 render target with four samples. The static
measurement uses the original material and shape. Both animated profiles
sample identical times. The following medians in milliseconds come from
one run on the same Chrome and Radeon configuration.

| Model | Static | Full | Lean |
| --- | ---: | ---: | ---: |
| Clownfish | 1.751 | 1.777 | 1.766 |
| Sea turtle | 1.377 | 1.724 | 1.326 |
| Great white shark | 0.661 | 0.716 | 0.690 |
| Dolphin | 0.585 | 0.681 | 0.603 |
| Humpback whale | 1.021 | 1.150 | 1.251 |

These are whole-panel timings. Changes in visible surface area, caching
and driver scheduling also affect them. Lean did not consistently save
GPU time here. Use the full profile by default and measure on the target
device before trading normal accuracy for the lean profile.

## References

The implementation extends the traveling wave and rotating cross-section
ideas in Salt's `engine/fish.js` to +Z-facing assets. The
[WebGL Aquarium shader](https://github.com/WebGLSamples/WebGLSamples.github.io/blob/master/aquarium/aquarium.html)
(BSD-3-Clause) and the [Godot Fish shader](https://github.com/frankiezafe/Fish-shader)
(MIT) served as comparisons for static mesh animation. This module contains
original shader code, pose keys and measurements.

[Green turtle stroke kinematics](https://pubmed.ncbi.nlm.nih.gov/36316441/)
informed the varying sweep, feather and recovery of the forelimbs.
[White shark tag observations](https://link.springer.com/article/10.1186/s40317-015-0071-6)
provided a reference for the slower lateral beat.
[Cetacean propulsion research](https://pmc.ncbi.nlm.nih.gov/articles/PMC7061705/)
guided the timing of fluke pitch relative to vertical motion.
