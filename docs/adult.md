# Clothed full-body actor

Open `/actor/` on the local laboratory server. The first page downloads
one 2,163,208-byte adult figure. **Leichte Figur** opens a fresh page
with the 1,010,356-byte Mint example instead. Both variants require WebGL 2
and use local assets. The six clips in the adult version support looping,
interrupted crossfades, pause and seeking. Selecting a shot takes over framing
until you reset it. Drag horizontally or use the arrow keys to orbit.
Space toggles playback while the canvas has focus. Reduced motion starts paused.

Toggle **Haare, Brauen und Bart** to compare the painted base with the
optional strand layer. The [crop](./bound-fibres.md) is generated locally.
It adds no asset request. The scalp follows the head joint. Eyebrows and
goatee follow the facial blend shapes in one shared draw. The Mint example
uses its own unmodified hair.

Source, reconstruction and both MIT copyright notices are in
[the asset directory](../examples/actors/README.md). Keep the notices when
redistributing the adult GLB. The asset and portrait-specific helpers belong
to the lab. Copy them explicitly to use them elsewhere.

## One close-up actor

```js
import { loadModel } from '../engine/models.js'
import { portraitMotion, portraitLight, streamFace } from './actors/portrait.js'

const asset = await loadModel('./actors/adult.glb')
const actor = asset.instantiate({ castShadow: true })
asset.dispose() // stop new clones and pin this actor's resources
const face = streamFace(asset, actor)
const motion = portraitMotion(actor) // capture rest axes before playback
const skin = portraitLight(actor.root.getObjectByName('Body'))
scene.add(actor.root)
actor.play('Idle', { start: 1.12 })

function animate(dt, seconds, cameraWorldPosition) {
  motion.restore()
  actor.update(dt)
  motion.apply(cameraWorldPosition, dt, seconds, true)
  face.update()
}

function greet() {
  motion.restore()
  actor.play('Wave', { fade: .32 })
}

function remove() {
  motion.dispose()
  skin?.dispose()
  actor.dispose()
}
```

Call `motion.restore()` before updating, seeking or changing clips. Run
`motion.apply()` after the mixer. Its final optional arguments are follow
and cut. A zero delta snaps attention. Manual overrides such as
`motion.manual.Smile = .55` stay active until `motion.reset()`.
The silent speech rhythm is procedural. It has no audio or phoneme timing.
Head and eye motion are bounded independently. The face mask uses authored
UVs and spatial landmarks, with no skin-tone classification.

The optional CPU stream rewrites the face geometry before its first draw.
It needs exactly one private actor and a closed asset. Keep the unmodified
glTF morph path for multiple actors sharing geometry. A loader or pool
owned elsewhere should retain its normal [lifetime](./models.md).
Use [animation detail](./animation-lod.md) to reduce mixer work at a distance.

The walk repeats every 1.2 seconds. For a character controller, accumulate
travelled distance in metres. The source covers about 1.214 metres per
cycle. Derive a phase from `(distance / 1.214) % 1` and sample
`actor.sample('Walk', phase * 1.2)` after moving the root. The exact
displacement and speed are in the GLB walk animation's extras. Grounding
in the lab uses flat-floor sole measurements. Uneven ground or contact
with props needs a separate [limb constraint](./ik.md).

## Optional short hair

Add this after setting up the actor, its private face stream and the three
studio lights. Use the same key, rim and hemisphere lights as the scene.

```js
import { adultCrop } from './actors/crop.js'

const body = actor.root.getObjectByName('Body')
const head = actor.root.getObjectByName('Head')
const crop = adultCrop(body, head, { key, rim, hemisphere })

// Replace face.update() in animate above with these two lines.
// Pass the portrait height in metres and the physical drawing-buffer height.
const changed = face.update()
crop.update(.492, renderer.domElement.height, changed)

// Before disposing the actor
crop.dispose()
```

The example snapshots the studio lights. Its coverage mask is authored
for this adult's atlas and bind pose. Reauthor the [mask and guide
style](./bound-fibres.md) on any other character. The optional helper
follows bone motion and blend shapes. It has no secondary physics or
strand-shadow pass. The original texture remains visible under the strands
and replaces them for small screen sizes.

## Validation

- `node --test spec/adult.test.mjs` checks the asset hash, map sizes, skin,
  loops, 401 sole samples per clip, gaze, blink, transitions, quantization
  and protection against shared mutation.
- `node tools/check-actor.mjs` runs the real controls and both models in
  desktop Chrome, then checks the adult page with touch emulation and
  reduced motion. It checks rendered differences for blink, hair and skin
  light. See [desktop](../checks/actor-studio.jpg) and
  [mobile emulation](../checks/actor-mobile.jpg).
- `node tools/measure-actor.mjs` measures [native resolutions](../checks/actor.json).
  It builds an isolated test page with the same animated scene and a
  full-viewport canvas. It captures [portrait](../checks/actor-portrait.jpg),
  [painted base](../checks/actor-painted.jpg), [profile](../checks/actor-profile.jpg),
  [full figure](../checks/actor-whole.jpg), [wave](../checks/actor-wave.jpg)
  and [walk](../checks/actor-walk.jpg). The production lab shares screen
  space with its controls and caps the drawing buffer separately.
