# Material preview

Inspect albedo, normal and packed PBR channels on a reusable sample with moving highlights, optional soft contact shadows and opt-in touch sounds.

Use `saltkit-webgl/material-preview` with `MaterialLibrary.slot` or an authored surface. Geometry, audio buffers and textures are created only when requested.

## Inspect the enamel of a ceramic tile

```js
import { Mesh } from 'three'
import { Lighting } from 'saltkit-webgl/lighting'
import { makeSurface } from 'saltkit-webgl/surface-recipe'
import { materialForms, materialPreview, MaterialLight } from 'saltkit-webgl/material-preview'

const light = new Lighting({ haze: 0 })
const sample = materialForms({ lean: true })
const enamel = makeSurface({ kind: 'paint', size: 128, color: '#356d75', roughness: 0.21 })
const channel = { value: 5 }
const comparison = { value: 0.58 }
const shader = enamel.surface(light, materialPreview({
  source: 'recipe', channel, comparison, proxy: sample.proxy
}))
const tile = new Mesh(sample.forms.plate, shader)
sample.place(tile, 'plate', { yaw: -0.22 })
scene.add(tile)
const lamp = new MaterialLight(light.uniforms.saltSun.value)
lamp.aim.x = -0.6
lamp.step(0, true)

function close() {
  tile.removeFromParent()
  shader.dispose()
  sample.dispose()
  enamel.dispose()
  light.dispose()
}
```

For catalog materials call `library.slot(light, materialPreview({channel,comparison}))` with the default source. After `await slot.select(id)` use `slot.material`. That slot owns its shader and leases. Dispose the slot before closing the library. The shader relies on the three maps bound by one of these two providers.

## Options and cost

- `materialForms({lean})` creates a rounded trefoil with welded seam normals and an analytic tube proxy. The regular knot has 19,200 triangles. The lean knot has 8,064. `forms.sphere` and `forms.plate` are lazy and cached. `place(mesh,name,{tilt,yaw})` changes the sample shape, sets its height, orients it and switches the knot proxy. Tilt and yaw use radians. The knot and its proxy assume a fixed world-space placement centered at `[0,1,0]`.
- `tubeShadow(centers,radius)` accepts one to 64 world-space Vector3 centers. Its GLSL header provides `tubeLight(P,N,L)` and its uniforms control the tube. The vertex calculation estimates ambient visibility, key visibility and distance to the tube. The supplied knot uses 48 centers per vertex. Omit the proxy for an ordinary plate or sphere.
- `materialPreview` returns shader options. Analytic light panels change width with roughness, without an environment capture. Set `reflector:false` to omit them. `comparison.value` is a screen fraction from 0 to 1. The right side displays the selected channel in the same draw. Set `channel.value` to 0 for shading, 1 for color, 2 for normals, 3 for packed ARM, 4 for ambient occlusion, 5 for roughness or 6 for metalness. Raw numeric channels bypass display conversion. Use `source:'recipe'` when calling `makeSurface(...).surface`.
- `MaterialLight` borrows the light direction. Aim using `aim.x` from -1 to 1 and `aim.y` from 0 to 1. `step(seconds,instant)` returns true while easing. Request another frame then. Use the instant flag for reduced motion.
- `contactMaterial(entry)` estimates cloth, metal, wood, glass or stone from a catalog ID and category. `materialContact(mixer,{haptics,interval})` returns a function accepting an entry, normalized horizontal position, stroke distance in CSS pixels and optional time in milliseconds. Use an unlocked mixer after a user gesture. The mixer retains up to five synthesized taps and one rub buffer. The default 75 ms interval throttles rubbing. Haptics are optional. These sounds illustrate the material and have no acoustic calibration.

## Checks

Run `node --test spec/material-preview.test.mjs spec/library.test.mjs`. Switch two samples, then drag the divider. The shader and uniform references should remain stable. Compare plate and knot shading with the proxy enabled only for the knot. Verify that silent browsing allocates no audio buffers.
