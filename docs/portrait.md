# Portrait lab

Open `/portrait/` on the local laboratory server. Choose **Kurzlocken**
to switch from swept hair to close curls. **Zur&uuml;ckgek&auml;mmt** switches
back. Use `/portrait/?hair=crop` to start with curls. Add `stillHair`
to the query to hold the hair rigid relative to the head, for example
`/portrait/?hair=crop&stillHair`.

Move the pointer with **Blickkontakt** active to turn the head slightly.
Watch the tips near the part when the head stops. Dragging or choosing
**Orbit** changes the camera. Press **W** or **Windsto&szlig;** for a short gust.
**Pause** holds the spring state and locks the gust button. **Weiter**
resumes the clock. The reset arrow clears the motion and restores the
initial expression, view and lighting while preserving the haircut.

With reduced motion requested, the page starts paused with the static
material. Press **Weiter**, then **Windsto&szlig;** to opt into movement. This
first activation can compile a shader. The usual animated start warms both
cuts before the preview appears.

## How the head is assembled

The [portrait entry](../examples/portrait.js) loads a local head with
26 expression channels. See [asset provenance](provenance.md) for the
source and license. The local helpers depend on that head's proportions,
vertex order and metre scale. The engine package exposes
[Fibres](../engine/fibres.js) for custom geometry and
[BoundFibres](bound-fibres.md) for attachment to a joint.

1. Shape the neutral skin and mouth with `deformSurface`, then attach
   [SparseMorphs](morph.md) to each geometry. The mouth uses a stable vertex partition prepared by `tools/portrait-order.mjs` and opts into partial attribute updates. On the cloned skin table
   only, `pinScalp` fades both position and normal deltas over the crown
   and sides. Some brow targets would otherwise pull the scalp inward
   through the fixed roots. Editing the copy once keeps this work out
   of the frame loop.
2. Build the spare cut with [scalp](../examples/scalp.js) and retain
   its `hairMask` array. The [groom](../examples/groom.js) helper builds
   the initial cut, replacing that attribute. Keep a copy of the initial
   mask as well. A switch hides the old mesh, shows the new one and
   copies its mask into the existing skin attribute. Mark the attribute
   with `needsUpdate = true`. The eyes, pose and camera persist.
3. Put both cuts and the brows under the head. Move the head with the
   neck pivot. After updating the expression weights each frame, apply
   them to skin and mouth. When the skin changes, `fuzz.refresh(blink)`
   updates barycentric brow roots and lashes bound to the eyelid margins.
   Upper lashes rotate as the eye closes. The scalp uses the shared head
   transform and needs no per-frame root upload.

### Expressions and eye contact

**Nat&uuml;rlich**, **L&auml;cheln**, **Skepsis** and **Staunen** set target weights.
The lab smooths the transition at a rate of 8 per second. It sets the
blink channel independently so the lids can close during a transition.
Both eyes aim at a common point, transformed into head space after the
neck moves. With reduced motion, automatic blinks and small eye movements
stop. Expression buttons still work.

## Hair shape and light

The generator samples indexed triangles by area, with extra samples
near the hairline, temples and sideburns. Nearby roots share direction,
curl and pigment. Before packing, each root sits 0.09 to 0.24 mm under
the skin along its interpolated normal.
A cubic curve plus an oscillation gives each bundle its swept or curled
shape. The generator shortens or rejects curves that approach the ears.

The normal profile uses 14,900 instanced ribbons per cut. The smaller
profile uses 7,200. Use `?high` and `?low` for direct comparisons.
With multisampling, curves use 10 or 20 segments according to curvature.
Without it, they use 7 or 14. These counts describe the drawn centreline.
Shorter curves leave degenerate triangles in the submitted strip.
At very close range a ribbon can resolve as a flat bundle.

Each cut keeps a 64^3 single-channel density texture for self-shadowing
and a contact mask on the skin. Light follows the moving tangent.
The volume stays in the rest pose, so shadows approximate tip movement.
The reflection and transmission terms follow the path descriptions in
[PBRT, Scattering from Hair](https://pbr-book.org/4ed/Reflection_Models/Scattering_from_Hair)
and [Tafuri's real-time hair presentation](https://advances.realtimerendering.com/s2019/hair_presentation_final.pdf).

## Integrating the motion

Create one [HairMotion](../examples/hair-motion.js) for both prepared
cuts. It expects the packed controls and material from this example.
Return the controller from `loadHead` as `face.motion`.

```js
// In loadHead, after creating the two cuts.
const motion = new HairMotion(spare, fuzz.cap)
motion.enabled = !reduced && !query.has('stillHair')

// In animate(dt), after setting the local neck pose.
if (face.motion.enabled) face.motion.step(obj.freeze ? 0 : dt, pivot)
```

Pass time in seconds and translation in metres. A zero step tracks the
parent pose while preserving the current spring displacement.
`gust(1)` enables movement and starts a pulse. A second call restarts
the pulse from the current spring state. Request a frame after triggering
it if the stage is idle. Set `breeze` from 0 to 1 for a continuous draft
while enabled. `reset()` clears the springs and draft.
Disabling the controller restores the original material source and uniforms.
The renderer may cache a compiled variant until disposal. The lab releases
the complete scene at teardown, including the hidden cut and its volume.

Two damped angular responses distinguish long locks from short ones.
Translation and two delayed air loads complete the five shared vector
responses. The vertex shader integrates a small bend along the cubic
and its curl, weighted by `t * (2 - t)`. Position and tangent at the
root stay fixed. Ear clearance reduces the permitted bend, and the maximum
angle is 0.057 radians. The solver omits contact between fibres.
For related approaches see [AMD TressFX](https://gpuopen.com/tressfx/)
and [GPU Gems 2, chapter 23](https://developer.nvidia.com/gpugems/gpugems2/part-iii-high-quality-rendering/chapter-23-hair-animation-and-rendering-nalu-demo).
The example implements its own equations.

## Verification

Run `node --test spec/hair-motion.test.mjs` to check both materials,
pause, rebound, exact rest and pulse timing at three frame rates.
The [interactive comparison](../checks/scalp-motion.html) in the source
checkout includes the same camera pose with and without motion.
**Differenz** highlights pixel changes. The counts come from the drawing
buffer before JPEG encoding.

- [Attachment checks](../checks/scalp-motion-roots.json) cover 44,200 roots
  across both cuts and quality settings. Sampled line intersections with
  the animated skin found at least 0.067 mm of embedding. Varying all
  active expression weights independently gives a conservative lower
  bound of 0.056 mm behind each source triangle's plane.
- [GPU checks](../checks/scalp-motion-gpu.json) measured at least 1.193 mm
  of ear clearance across 32 sampled states, excluding the raster filter.
  Recheck after changing the mesh, masks, pose range or guide layout.
- [Frame measurements](../checks/scalp-motion-evidence.json) include
  static and moving variants on one Windows machine. The mobile view
  emulates touch and a narrower screen on the same Radeon GPU. Device
  performance, compilation time and antialiasing can differ.

## Small moving features

The resting expression uses the [local morph upload path](morph.md) for the mouth. The inner corner has a shaded, transparent rim that overlaps the sclera. Its highlight fades before the eyelid covers the opening. The pupil follows the three studio lighting presets with different times for contraction and dilation. The calibration is artistic. A frozen or reduced-motion view receives the selected diameter immediately.

For very fine eyebrows and lashes the `Fibres` constructor accepts `minPixels`. The default 1.05 is the minimum nominal ribbon width in drawing-buffer pixels. Increasing it spreads coverage over a wider footprint and lowers alpha proportionally for subpixel fibres. The portrait uses 1.596 for these two regions with alpha blending. Raising it on a dense opaque hairstyle increases overdraw and can weaken silhouettes. The shadow for individual moving locks is still an approximation.

The button hover outline keeps the two-pixel inset accent without a box shadow. In paired cold browser tests the previous hover caused one long frame of 99.9 ms. Under the same input sequence the replacement peaked at 17.1 ms in the desktop view and 17.0 ms in the emulated phone view. These timings predate the mouth and eyelid changes. The [hair report](../checks/scalp-motion-evidence.json) identifies the measured versions.
