# Aurora

Use `Aurora` for a high-latitude night sky in a Three.js scene. Two bands of
light, a star field, a lunar disc and a horizon gradient share a single draw.
The sky follows the camera orientation. It stays at infinity when the viewer
walks, when a portal moves the eye or when the scene appears in a reflection.

## Minimal use

Import the optional module directly from the source tree.

```js
import { Aurora } from '../engine/aurora.js'

export function night(scene) {
  const sky = new Aurora({
    seed: 8621,
    heading: 0,
    moon: [-0.199, 0.238, 1],
    moonRadius: 0.022,
    lower: 0x42d99a,
    upper: 0x8b77df,
    horizon: 0x183359,
    zenith: 0x050c25,
    power: 0.29
  })
  scene.add(sky.mesh)
  return {
    update(seconds, charge = 0) {
      sky.seek(seconds, 0.29 + 0.24 * charge)
    },
    dispose() {
      sky.dispose()
    }
  }
}
```

Pass a clock in seconds and a charge between 0 and 1 to this example. Call
`update` once before rendering all views for a given frame. A still frame
can use a constant time. A replay can seek backwards.

## Controls

| Option | Default | Meaning |
| --- | --- | --- |
| `seed` | `8621` | Integer seed for the periodic texture |
| `heading` | `0` | Rotation of the light bands around world +Y in radians, from +Z towards +X |
| `moon` | `[-0.235, 0.205, 1]` | Nonzero world direction, copied and normalized |
| `moonRadius` | `0.025` | Chord length on the unit sphere, 0 to 0.5. Zero hides disc and halo |
| `stars` | `1` | Nonnegative star intensity |
| `power` | `0.93` | Nonnegative band intensity |
| `lower`, `upper` | `0x40f9ba`, `0xad72fa` | Three.js colors at the lower edge and high curtain |
| `horizon`, `zenith` | `0x466ba5`, `0x070b29` | Three.js sky gradient colors |

`seek(seconds, power?)` updates scalar uniforms and returns the instance.
Omitting power keeps the last value. Nonfinite times, nonfinite intensities
and negative intensities throw a `RangeError`. The mutable uniform cells
are available as `sky.uniforms`. For example, use
`sky.uniforms.moon.value.set(x, y, z).normalize()` for an animated moon.

## Cost and limits

The profile uses one 1024 by 64 RGBA8 data texture, 256 KiB without mipmaps.
Generation happens once on the CPU. The renderer uploads it when first
needed and can reupload it after context restoration. Seeking leaves the
texture unchanged. The sky renders behind opaque geometry with depth testing
and no depth writes. Fragment cost scales with visible sky pixels.

Use a perspective camera with the usual WebGL depth convention and world +Y
up. The vertex shader takes its direction from the view rotation, so moving
or turning the mesh has no effect. Set `heading` to steer the curtains.
The shader describes their angular appearance. It has no altitude model,
near-field parallax, terrain shadowing or atmospheric transport. Match a
separate moonlight to the same direction if surfaces should respond. A
static reflection probe retains the sky at capture time.

`dispose()` detaches the mesh and releases its geometry, material and texture.
A repeated call is safe. Seeking a disposed sky throws. See
`spec/aurora.test.mjs` for deterministic playback and lifetime checks, and
`examples/portal-fjord.js` for the working pier scene.
