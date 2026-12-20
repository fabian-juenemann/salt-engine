# Procedural filament field

`createFilamentField` generates decorative strands, knots and haze in a
spherical shell. The samples have no observational or catalogue meaning.
Generation runs synchronously on the calling thread and needs no renderer.

From the Salt source root, a scene with an outer radius of 5,700 units can
reserve its inner 560 units as follows.

```js
import { createFilamentField } from './engine/filament-field.js'

const field = createFilamentField({
  count: 151000, junctions: 2380, innerRadius: 560 / 5700, seed: 20261219
})
```

| Option | Accepted values | Default |
| --- | --- | --- |
| `count` | Integer from 1 to 4,000,000 | Required |
| `junctions` | Integer from 16 to 65,536 | 2,048 |
| `innerRadius` | Finite number from 0 to 0.75 | 0.1 |
| `seed` | Safe integer | 92 |

With the same generator, runtime and options, changing only `count` preserves
the common prefix of both arrays. The random generator uses the low 32 bits
of the seed. Different seeds can therefore produce the same field.

## Reading the buffers

* `position` contains three signed 16-bit integers per sample. Divide each by
  32,767 and multiply by the desired outer radius. The packed centres stay
  between the inner and outer radii. A point sprite can extend past its centre,
  so a renderer must handle projected coverage separately.
* `light` contains four unsigned bytes per sample. The first three encode
  linear RGB divided by 255 on input to the shader. The last byte contains
  a class flag and width. A set high bit identifies a point and a clear bit
  identifies haze. The example scene uses `(byte & 127) / 128` for width.

Use normalised attributes of sizes three and four for WebGL. Each result owns
two separate transferable buffers. Together they occupy ten bytes per sample,
or 1,510,000 bytes for the example and 4,320,000 bytes for 432,000 samples.
These sizes exclude temporary network storage and renderer allocations.

Run `node --test tests/filament-field.test.mjs` to check the packed data.
The test reports generation times without imposing a machine-specific limit.
