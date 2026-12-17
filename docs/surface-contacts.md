# Surface contacts

Share a world-aligned single-channel texture between contact shade, local rain exposure and CPU surface queries.

## Usage

SurfaceContacts samples exposure(x,z) at texel centres over min and max XZ bounds. The default is white. Data is clamped to 0 through 1 and rounded to bytes. A [linear DataTexture](https://threejs.org/docs/pages/DataTexture.html) maps minimum coordinates to UV zero, with mipmaps disabled by default. maxTexture caps each dimension independently, default 2048. Read width and height after construction.

sample(x,z) returns normalized, bilinearly interpolated exposure with clamped edges. Edit data directly and call invalidate() for a full upload. dark(x,z,width,depth,strength = .62,round = false,spread = .92) applies the darkest overlapping contact with double exponential falloff. Circular footprints take width as diameter. stamp(x,y,z,rx,ry,rz,power = .67) adds multiplicative occlusion and an upper ellipsoid. top(x,z,base = -Infinity) returns the higher of base and nearest stored height. Both stamping methods invalidate changed texels automatically.

```js
import {SurfaceContacts,rainContact} from 'saltkit-webgl/surface-contacts'
const field = new SurfaceContacts({width:128,height:64,min:[0,0],max:[8,4]})
field.dark(4,2,1.5,.4)
field.stamp(2,.6,1,.5,.75,.5)
const contact = rainContact((x,z) => field.top(x,z,0),{min:[0,0],max:[8,4],bottom:0})
console.log(field.sample(4,2),contact(2,1,.04,.01))
field.dispose()
```

## Costs and checks

The base field costs one byte per texel on the CPU and uses a matching R8 texture. Mipmaps add GPU memory. The first intersecting ellipsoid allocates four additional CPU bytes per texel for heights. Static stamps accumulate permanently. Use separate fields when sky exposure and ambient darkening need different values.

rainContact(ground, bounds) returns a Rain or Snow height provider. It traces the supplied tilt up from bottom, default 0, clamps the corrected XZ to the bounds and uses up to iterations corrections, default 3. Vertical paths need one sample. Steep overhangs and multi-level roofs need a more exact intersection. Check a thin obstacle at glancing rain angles.

Run `node --test spec/surface-contacts.test.mjs` for the CPU checks.
