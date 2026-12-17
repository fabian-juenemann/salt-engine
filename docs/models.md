# glTF actors

Import `saltkit-webgl/models` explicitly. The core entry stays independent of
the glTF parser. In this repository the equivalent import is `../engine/models.js`.
Use a bundler with the project's single Three r187 dependency.

## Recipe for a generated scene

Load one GLB per model, give each moving person an actor and add its root to the
scene. Provide a light or environment for physical materials. Use the existing
stage clock in seconds. The snippet expects a fresh `Stage` and an HTTP copy of
`examples/actors/person.glb` beside the page.

```js
import { HemisphereLight } from 'three'
import { loadModel } from 'saltkit-webgl/models'

const person = stage.own(await loadModel('./person.glb'))
stage.scene.add(new HemisphereLight(0xfff4e4, 0x8c9db1, 2.4))
stage.camera.position.set(0, 1, 3.5)
stage.camera.lookAt(0, .95, 0)

const guest = stage.own(person.instantiate())
const host = stage.own(person.instantiate())
guest.root.position.x = -.52
host.root.position.x = .52
stage.scene.add(guest.root, host.root)
guest.play('Idle')
host.play('Listen').pose('Smile', .45)
stage.use((_, dt) => {
  guest.update(dt)
  host.update(dt)
})
await stage.warmup()
stage.start()

// From an input handler or a Director cue
function greet() {
  guest.play('Greet', { fade: .25, loop: false })
  host.pose('Smile', null)
}
```

- Inspect `asset.scenes`, `asset.clips.map(c => c.name)` and `actor.morphNames`
  before selecting names on another model. The sample has Idle, Greet and Listen
  plus Blink, Smile, BrowRaise and JawOpen. Clip indices disambiguate duplicate names.
- `play()` starts playback. Call it when changing clips. Fade duration defaults
  to 0.2 seconds. Interruptions blend from current weights. A one-shot holds its
  last frame. Options include `start` in seconds and `speed`, including negative
  speed. `stop()` restores the animated properties.
- For an editable `Director` timeline, use a clip's
  `sample: t => guest.sample('Idle', t, {loop: true})` instead of stepping that
  actor each frame. Sampling holds the absolute pose and clamps by default.
- `pose(name, weight)` overrides a named target across matching primitives.
  Passing `null` restores the current animated value. Keep ordinary face weights
  between 0 and 1. This API accepts finite values for authored corrective shapes.
- `actor.bounds(box)` updates transforms and measures world-space vertices
  including skin and morph deformation. Instanced meshes use Three's conservative
  bounds. Measure on demand. Skinned primitives disable frustum culling to avoid
  stale bind-pose spheres. Hide distant actors or use simpler stand-ins.

The German example in `examples/actor.html` also offers an optional
[skin-lighting comparison](./skin.md), camera rotation and a projected joint
overlay. Bundle `examples/actor.js` alongside the HTML and copy the sample
GLB into `actors/` beside it. Serve that directory over local HTTP.

## Placement

Use consecutive joints under positive, uniformly scaled parents. Supply world
positions, a world-space bend direction and an optional weight from 0 to 1.
Run placement after animation. Use a fresh base pose for repeated partial blends.

```js
import { Vector3 } from 'three'
import { LookAt, solveTwoBone } from 'saltkit-webgl/models'

const joint = name => guest.root.getObjectByName(name)
const arm = joint('RightArm'), elbow = joint('RightForeArm'), hand = joint('RightHand')
const reach = new Vector3(-.84, 1.29, .3)
const pole = new Vector3(-1, -1, 0)
const gaze = new LookAt(joint('Head'), { yaw: .65, pitch: .32 })

function place() {
  const reachable = solveTwoBone(arm, elbow, hand, reach, pole)
  gaze.update(stage.camera.position, .8)
  return reachable
}
```

The solver clamps both extension and folding. Its boolean indicates geometric
reach before weighting. `LookAt` captures the joint's neutral rotation on creation.
Its yaw and pitch limits are radians relative to that pose. It takes over that
joint's rotation with local +Z forward and +Y up, configurable using vectors.
Use `reset()` to restore the neutral rotation.

## Loading and ownership

- `loadModel(url, {signal, onProgress})` streams the main file and reports
  `{loaded, total}` in decoded bytes. Unknown totals are `null`. External
  dependencies resolve against the final URL. `parseModel(bytesOrJsonText,
  {basePath})` accepts GLB bytes or glTF text. Include a trailing slash in
  a custom base directory. Use a browser for embedded images.
- Aborting stops the main fetch and rejects the caller immediately. A decoder
  or shared dependency already in flight can finish. Late trees are disposed.
  HTTP errors, parser failures and dependency errors reported to the loader's
  manager reject the promise.
- Inject already configured local `draco`, `ktx2` and `meshopt` decoders as needed.
  For example, import `MeshoptDecoder` from
  `three/addons/libs/meshopt_decoder.module.js` and pass `{meshopt: MeshoptDecoder}`.
  Configure KTX2 transcoder paths and call its `detectSupport(renderer)` first.
  The caller owns decoder workers. The optional synchronous `configure(loader)`
  hook can register Three plugins or resolve offline dependencies. No CDN is used.
- `instantiate({scene: 0, cloneMaterials: true, castShadow: true})` selects a
  scene and allows actor-specific tinting. By default materials are shared.
  Textures and geometry remain shared. Leave shared resources immutable.
- `actor.dispose()` detaches its root and releases its skeleton, actions and
  private materials. Caller-added props remain caller-owned. `asset.dispose()`
  prevents new instances and releases the shared tree when the last actor exits.
  Do not call `disposeTree` on actor roots. Image bitmaps close by default when
  Three's cache is disabled. Pass `closeImages: false` for externally shared images.
- For deduplicated loading use
  `pool.acquire(key, signal => loadModel(url, {signal}), a => a.memory.total)`.
  Keep the lease until its actors are disposed so pool accounting remains valid.
  The byte estimate covers shared geometry, decoded images and clip arrays.
  Per-actor bones, generated GPU textures and driver overhead are additional.

Run `node --test spec/models.test.mjs` for logic and `node tools/check-models.mjs`
for local Chrome rendering, HTTP loading of GLB and split glTF, independent
motion and disposal against a warmed PBR baseline. The optional `--software`
flag uses SwiftShader. See [fixture provenance](../examples/actors/README.md).

See the [full-body actor](./adult.md) for a six-clip rig with separate
gaze, bilateral expressions and a low-memory option for a single face.
