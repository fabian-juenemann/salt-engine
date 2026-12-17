# Local dents and hood folds

Use `Dents` from `saltkit-webgl/dents` to put a lasting crease at a collision point on a static Three.js mesh. A shell can share its original geometry with many vehicles. The first visible hit creates private position and normal arrays for the struck vehicle. Call `impact` from the collision handler. There is no per-frame method.

## Start with one panel

Assume `body` is a metre-scale mesh facing +Z with +Y up, +X to the driver's left and its local origin on the road below the centre of gravity. Choose the point on the visible surface. For this car the front bumper is about 2.2 m ahead of the origin.

```js
import {Dents} from 'saltkit-webgl/dents'

const dents = new Dents(body, {radius: 0.88, depth: 0.32})
const changed = dents.impact([0, 0.54, 2.22], [0, 0, -1], 0.8)
```

`impact(point, inward, severity)` accepts two three-component arrays in **undeformed geometry space**. The first is a point in metres. The second points into the panel and is normalized internally. Severity ranges from 0 to 1. Values above 1 saturate. Missing or nonfinite components, a zero direction, contacts below the threshold and hits with no remaining visible travel return `false`. A return value of `true` means new vertex data is ready to draw.

The driving example uses `DriveCar.impact(point, inward, severity)` with the same coordinates. Its physics pose refers to the centre of gravity, 0.57 m above the local origin at rest. The mesh transform already contains this offset. Pass a local hit through once. For a world-space contact, transform the point and the direction separately.

```js
import {Matrix4, Vector3} from 'three'

const inverse = new Matrix4()
const p = new Vector3(), v = new Vector3()
const point = new Float32Array(3), inward = new Float32Array(3)

function worldImpact(body, dents, worldPoint, worldInward, severity) {
  body.updateWorldMatrix(true, false)
  inverse.copy(body.matrixWorld).invert()
  p.copy(worldPoint).applyMatrix4(inverse).toArray(point)
  v.copy(worldInward).transformDirection(inverse).toArray(inward)
  return dents.impact(point, inward, severity)
}
```

Use a uniform scale and one consistent unit for the mesh. If the physics engine reports an outward normal, negate it before calling `worldImpact`. For a persistent collision, choose the strongest new contact on a panel per physics step. A resting contact should send no events. If the solver keeps sending an identical hit after the panel settles, the controller remembers that it caused no change and skips the next vertex scan. Any effective hit invalidates this result. The collision solver retains its original rigid shape, mass and wheel positions.

## Keep wheels clear and crease the hood

This alternative setup matches the crossover in `examples/drive-car.js`. Its custom `coach` stream packs the attachment in the upper four bits of the third byte. Zero denotes the body. The four spheres taper deformation around the wheel wells. For other meshes use the part labels and dimensions of that mesh. If the wheels are separate objects, attach the controller only to the body.

```js
import {Dents} from 'saltkit-webgl/dents'

const labels = body.geometry.attributes.coach.array
const guards = [-1, 1].flatMap(side => [-1, 1].map(end => ({
  center: [side * 0.779, 0.367, end * 1.344],
  radius: 0.48,
  fade: 0.35
})))
const dents = new Dents(body, {
  accept: i => labels[4 * i + 2] < 16,
  guards,
  hood: {start: 1.09, end: 2.21, height: 1, halfWidth: 0.82},
  damage: true
})
```

A hard frontal hit can lift the hood between its hinge and leading edge. The fold moves toward an off-centre contact and tapers before the far edge. An impact on the rear bumper leaves the hood alone. A side hit at `[0.91, 0.73, 0.02]` takes `[-1, 0, 0]` as its inward vector.

| Option | Default | Effect |
|---|---|---|
| `radius` | 0.88 m | Lateral reach at full force. Weaker contacts have a smaller footprint. |
| `depth` | 0.32 m | Maximum total displacement of a vertex from rest, including repeated hits. |
| `threshold` | 0.04 | Ignore contacts at or below this severity. Must be at least zero and below one. |
| `accept(i)` | All vertices | Pure predicate on original vertex indices. Excluded vertices keep their positions and normals. |
| `guards` | None | Up to 16 spheres. The centre and radius define fixed regions. Positive `fade` gives the transition width outside each sphere. |
| `hood` | Disabled | Local Z values `start` at the hinge and `end` at the nose. `height` and `halfWidth` locate the deck. |
| `damage` | `false` | Add the optional normalized byte attribute `dent` on the private skin. |
| `maxVertices` | 65,536 | Reject larger inputs or more than 12 indices per budgeted vertex before copying. |

## Paint wear and glazing

A material can read `dent` as a float from 0 to 1. Each value tracks the greatest relative displacement seen at that vertex. With `damage: true`, reserve the name `dent` and give the shader a neutral value for the original mesh. In a Three.js shader material, set the default before the first render.

```js
Object.assign(body.material.defaultAttributeValues, {dent: [0]})
```

In the vertex shader pass `attribute float dent` into a varying. In the fragment shader combine the varying with an existing material ID. For example, the driving example starts evaluating scuffs or local glass cracks above 0.125. The shader handles those effects in the existing body pass. The controller adds no draw or texture of its own. A shader that reads the marker has its own cost. Geometry deformation also works with `damage: false`.

## Mesh requirements and lifetime

Use a static triangle mesh with separate Float32 XYZ positions. An index is optional. Normals may be absent, Float32 XYZ or normalized Int16 pairs using octahedral encoding. The latter require a matching vertex shader. Skinned, instanced and morph-target geometry require a separate static exterior. Dents follow existing vertices, so a single large quad cannot display a small central crease. Add edge loops where the impact is meant to show. The crossover uses roughly 12.6 cm spacing across its doors.

The solver measures displacement from the original surface, preserving coincident positions along patch seams when the mask agrees. It checks projected triangle area against the resting orientation and can reduce the whole contact to protect a thin patch. It then rebuilds normals from adjacent faces. Very coarse meshes, extreme dimensions or many overlapping impacts can still produce stretched material or intersections. This visual model does not predict crash safety.

Keep the source geometry alive. Its index, UVs, colours and other unchanged attributes are borrowed read-only. Private positions, normals and the optional marker are released by `reset()`. The original geometry is restored only if the controller still owns the installed skin. Call `dispose()` before disposing the original geometry or material. It releases the private arrays and detaches permanently. The driving example exposes `resetDamage()`.

`damaged` indicates a private skin, `changed` gives the number of vertices moved by the latest call, and `hits` counts effective impacts since reset. `bytes` counts private typed-array storage on the CPU. A pristine controller holds no geometry copies or scratch arrays. The first contact includes allocation and the first upload. Later contacts use at most two pending upload ranges per changed stream. Multiple events before a draw merge pending writes.

## Verification

Run `node --test spec/dents.test.mjs` for the basic CPU checks. Run `node spec/dents.test.mjs --stress` for 120 isolated contacts and 240 contacts in sequences. The extended test also uses the installed Three.js resource managers with counted WebGL calls. It checks for zero new buffer updates over 400 unchanged draws and verifies that a reset retains the original buffers. These counters measure requested transfers. Measure GPU time on the target device separately.

On the 16,137-vertex crossover, the private arrays occupied 416,430 bytes after a hit. In the counted WebGL test the new position, packed normal and marker buffers required 274,329 bytes. The follow-up side hit requested 74,286 bytes in four partial uploads. Changing the geometry layout or the Three.js version can change these values.

## Design references

The distinction between vehicle motion and local permanent deformation follows the architecture described by [CrashVector](https://github.com/ArrowSK/crashvector/blob/main/README.md). [Car Crash Simulator for Godot](https://github.com/lightcodegit/carcrashsimulator/blob/main/README.md) provides a reference for directional damage that persists until restart. The browser project [Crush Stream](https://github.com/ahhh/crash-deformer-test/blob/main/README.md) illustrates how different panels respond to different contacts. This module implements its own compact displacement field and triangle check. The renderer integration uses [Three.js BufferGeometry](https://threejs.org/docs/pages/BufferGeometry.html) and [BufferAttribute update ranges](https://threejs.org/docs/pages/BufferAttribute.html).

