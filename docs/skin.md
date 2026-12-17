# Optional skin lighting

`saltkit-webgl/skin` augments individual Three r187 `MeshStandardMaterial`
meshes in `WebGLRenderer`. Nothing changes on import. The local equivalent
is `../engine/skin.js`.

## Recipe

For a mesh containing only exposed skin, the explicit coverage mask can be
constant. Use an authored mask wherever skin and clothing share geometry.

```js
import { skinLighting } from 'saltkit-webgl/skin'

const face = actor.root.getObjectByName('Face')
const lighting = skinLighting(face, { mask: () => [1, .35, .8, .75] })
if (lighting) {
  lighting.amount = .8
  // Set amount to zero to switch to the exact original material.
}
```

For the fully clothed sample, use the rig-specific helper in
`examples/actors/mask.js` on its `Body` mesh. The **Weiches Hautlicht**
checkbox in the figures lab starts off. It installs the mask only on the
first activation. The helper uses joint weights and bind-space regions
on this particular model. Boundaries at the cuffs, hairline and collar
are approximate. Adapt the mask to each model. Do not select by complexion.

## Four bytes per vertex

`setSkinMask(geometry, mask)` installs a normalized `saltSkin` attribute.
Use a packed `Uint8Array` with four bytes per position, or a callback taking
a reused local position vector and vertex index. Return four values from
0 to 1 in the following order.

| Channel | Meaning |
| --- | --- |
| R | Coverage. Zero leaves standard shading intact. |
| G | Thinness. Increase around ears for a wider light transition. |
| B | Strength of the diffuse transition. |
| A | Strength of the dielectric highlight adjustment. |

Returning just a coverage number fills the remaining channels with
0.35, 0.8 and 0.75. Passing `mask` to `skinLighting` calls the setter for
you. To share the attribute across instances, set it once and call
`skinLighting(mesh)` on each chosen instance. Updating the mask updates
all opted-in users of that geometry. Each handle controls its own material.
The sample's 13,488 vertices need 53,952 additional bytes. Include this
in your budget if the asset was measured before mask installation.

## Behaviour and lifetime

- The direct diffuse cosine cutoff is smoothed near the light boundary,
  with a stronger response in the red channel. A small reduction on the
  lit side balances the integrated change in the cosine term. It uses
  Three's existing attenuated and shadowed light. Black light adds nothing.
- The specular adjustment blends the dielectric normal-incidence reflectance
  towards 0.028 and roughness towards the range 0.42 to 0.58. Metalness
  suppresses the effect. Base colour and texture images stay unchanged.
- This is a local lighting approximation. It does not simulate transport
  through a head or blur the frame. It adds one vertex attribute, one
  varying and one strength uniform, with no additional render passes or
  texture lookups.
- The helper checks Three revision and shader anchors. Missing masks,
  unsupported revisions, multi-material arrays and other material types
  return `null`. Existing compile hooks run first. If a hook removed a
  required anchor, the shader is left as delivered by that hook.
  `applied` is null until compilation, then true or false.
- Call `lighting?.dispose()` on removal. This restores the original material
  and releases the private copy. The mask remains attached to its geometry
  for reuse and is released with the geometry. The caller retains ownership
  of all original maps, materials and geometry.

`node --test spec/skin.test.mjs` checks mask packing, compatibility and
ownership. `node tools/check-models.mjs` compares rendered pixels over the
face, shirt and a second unmodified actor, verifies the off state, and
checks the draw count and renderer memory counters.
