# Skin, iris and mouth details

Add filtered freckles, an iris catchlight, wet eye corners and localized dental lighting to selected Salt portrait materials.

Import opt-in helpers from `saltkit-webgl/skin-detail`. Apply each shader change once to a private compatible material before warmup. A shared `PortraitLight` can still drive many materials. The helpers add no pass, map or timer.

## Build a stylized creature eye

```js
import {Vector3} from 'three'
import {PortraitLight, cornealEye} from 'saltkit-webgl/dermis'
import {eyeCorner, freckleLayer, irisDetail} from 'saltkit-webgl/skin-detail'

const light = new PortraitLight()
const sweep = {value: new Vector3(0, 0.55, 0)}
const eye = irisDetail(cornealEye(light), {ring: [1.4, 2.3, 0.9], sweep})
const corner = eyeCorner(light.eye({tint: [0.28, 0.1, 0.07]}), [0.018, 0.002])
const spots = freckleLayer('smoothstep(.2,.7,mapUV.y)', [54, 80])
```

Supply the eye's iris and sclera maps to `cornealEye` for drawing. Use `spots` as the `variation` option of `light.skin` with albedo and normal-roughness textures. The mask is a trusted GLSL scalar expression, so keep it in authored source. Density is a pair of finite cell counts between 1 and 4,096. The shader uses UV derivatives to soften a jittered pattern.

`irisDetail` preserves the original lens and adds an inner color ring, a directional crescent and softbox reflections. Its optional `sweep` uniform controls a moving highlight with X for position and Y for strength. `eyeCorner` uses mirrored local X and a Y height in metres. It enables transparent blending without depth writes. Supply the resulting mesh to [EyeAim](face-motion.md) for automatic blink fading or animate `corner.uniforms.lidOpen.value` directly.

## Attach a dental arch

```js
import {BufferAttribute, BufferGeometry} from 'three'
import {PortraitLight} from 'saltkit-webgl/dermis'
import {SparseMorphs, encodeMorphs} from 'saltkit-webgl/morph'
import {mouthLight, upperArcade} from 'saltkit-webgl/skin-detail'

const jaw = new BufferGeometry()
jaw.setAttribute('position', new BufferAttribute(new Float32Array([0,0.01,0, 0,-0.01,0]), 3))
const open = new Float32Array([0,0,0, 0,-0.006,0])
const pose = new SparseMorphs(jaw, encodeMorphs([open]))
jaw.setAttribute('arcade', new BufferAttribute(upperArcade(pose, 0), 1))
const teeth = mouthLight(new PortraitLight().eye(), [0, 0, -0.02])
```

This two-point example shows classification. For rendering, supply a complete tooth mesh with normals. `upperArcade(pose,channel,drop)` identifies a lower arch by a downward Y delta exceeding `drop`, default 0.002 m. It scans the selected sparse target once and returns a byte per vertex. Attach it as a **non-normalized** scalar. For other jaw axes provide your own 0 or 1 values. `mouthLight` expects a local aperture center X, upper crown Y and rear illumination threshold Z. +Z points toward the lips. The corner and teeth patches each need their own ordinary `light.eye()` material.

The scale assumptions suit human-sized faces. Extra fragment work depends on covered pixels. Check the effect at close range and a distance on the target GPU. Dispose your materials and textures once each. Run `node --test spec/skin-detail.test.mjs` to check shader ownership and upper-arch selection.
