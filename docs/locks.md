# Packed cubic locks

Render short fur, hair or brush bristles as instanced curved ribbons with subpixel coverage and a local shadow volume.

Import `CubicLocks` from `saltkit-webgl/locks`. This is an opt-in WebGL 2 mesh for a perspective camera and a uniformly scaled object. Work near a local origin in metres with +Y up. The static groom does no simulation. For pinned quadratic guides use `Fibres` and [SurfacePins](skin-pins.md). For UV-masked growth on a skinned character bone, use `BoundFibres` from `saltkit-webgl/bound-fibres`.

## Make a small paintbrush

```js
import {Vector3} from 'three'
import {PortraitLight} from 'saltkit-webgl/dermis'
import {CubicLocks, strandRandom} from 'saltkit-webgl/locks'

const light = new PortraitLight()
const tuft = new CubicLocks(light, {
  count: 280, segments: 8, msaa: false, millimetres: true,
  dark: [0.07, 0.026, 0.01], lightest: [0.53, 0.24, 0.09]
})
const next = strandRandom(82), up = new Vector3(0, 1, 0)
const p = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3()
for (let i = 0; i < tuft.capacity; i++) {
  p.set(14 * next() - 7, 0, 4 * next() - 2)
  a.set(0.1, 5, 0)
  b.set(p.x * 0.13, 12, 1)
  c.set(p.x * 0.2, 17 + 3 * next(), 3)
  tuft.append(p, a, b, c, up, {width: 0.42, wave: 0.2, tone: next(), phase: next()})
}
tuft.commit()
```

Add `tuft` to a scene or a moving brush. Enable `msaa` only when the actual drawing target supports multisampling. Without it, the layer uses alpha blending. Use `removeFromParent()` and `dispose()` to release geometry, material and density texture.

## Author and pack

- `count` reserves 1 to 65,535 guides. `segments` is even, from 4 to 64, default 16. Their product must be at most 1,048,576. `origin` centers the packed roots. `minimum` sets the lower corner of the 256 mm density cube and defaults to the origin minus 128 mm per axis. These, the motion `pivot` and the optional protective `guard: [y,z]` always use metres.
- `append(root,a,b,c,normal,options)` copies a root, three offsets relative to that root and a unit outward normal. `millimetres` affects only these positions and distances such as `width`, `wave` and the inward root `inset`. The first handle must be nonzero. Keep root offsets after inset and each control component within about 124.996 mm. Keep width positive and below 1.953 mm, wave amplitude between 0 and 15.624 mm and phase advance `turn` between 1 and 15.999 radians. Zero turn is allowed without a wave.
- `tone`, `phase`, `edge` and `variation` are fractions. `fine` removes internal streaks. `steps` controls rest-volume samples, 1 to 128. `gentle(a,b,c,wave,turn)` estimates when a half-resolution strip suffices. Override with a boolean `gentle` in the append options. The unused tail exits early in the vertex shader.
- `strandRandom(seed)` supplies repeatable draws. `lockField(scale,salt)` creates a jittered lookup for coherent clumps. Supply a scale of 0.01 to 64 and an integer salt. Call the result with a root vector and two chart angles in [-pi,pi]. Nearby roots can share the same record. Its `ax,ay,az` hold the first root, `x,y,z` are centered variations and `phase,turn,tone` are random fractions.
- `commit({padding})` permanently packs the appended guides, sorts by approximate height and updates conservative bounds. Keep the default 35 mm margin for the optional [HairMotion](hair-motion.md). `strandCount` reports authored guides. Avoid storing references to the temporary attributes.
- `sweep` accepts a shared Vector3 uniform. X moves a local highlight in metres and Y controls its strength. Leave it absent to omit the effect.

## Shadows and budget

`contact(surface,accept)` adds a one-time occlusion bake to a private normalized Uint8 `hairMask`. Supply matching positions and normals in metres and optionally filter by vertex index. Use a fresh mask for each style. `lockShadows(skin,rimCache,layer,{minY})` patches a private `PortraitLight.skin()` material before compilation. Update the caller-owned `SunCache` from the rim direction and include opaque casters. `minY` skips samples below a fraction of the cube. Call the returned function with a replacement committed layer to swap the density uniform and origin. Swap the matching contact mask separately.

A committed guide occupies 39 attribute bytes using an [interleaved buffer](https://threejs.org/docs/pages/InstancedInterleavedBuffer.html) plus direction and style. At full capacity, in-place ordering adds one bucket byte and a two-byte destination index per strand during setup. A partially filled layer copies the live records to smaller arrays on commit. Count shared strip buffers, temporary sort tables and one 64 cubed R8 [3D texture](https://threejs.org/docs/pages/Data3DTexture.html) of 256 KiB per layer separately. The density bake ignores strands beyond its cube and stays in the rest pose during motion. Scale and split larger grooms accordingly. The vertex shader approximates reflection, transmission and internal reflection using the path terminology in [PBRT chapter 9.9](https://pbr-book.org/4ed/Reflection_Models/Scattering_from_Hair).

Run `node --test spec/locks.test.mjs`. Verify silhouette, flyaways and coverage against light and dark backgrounds on the target device, including a non-MSAA draw. Check upload counters after switching styles.
