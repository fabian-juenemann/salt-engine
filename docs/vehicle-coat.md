# Vehicle coat

`createVehicleCoat` adds distance-filtered grain, rain beads and a reflective top layer to a Three standard material using one repeating data texture.

## Standard material

Use the optional [WebGL shader hooks](https://threejs.org/docs/pages/Material.html) on a fresh `MeshStandardMaterial`. An outdoor enamel mailbox works as well as a moving vehicle. Model the object in local metres with +Y up.

```js
import {createVehicleCoat} from 'saltkit-webgl/vehicle-coat'
const coat = createVehicleCoat({lighting, lean:true})
mailbox.material.onBeforeCompile = coat.patch
mailbox.material.customProgramCacheKey = () => coat.key
mailbox.material.needsUpdate = true
function frame(seconds,rain) { coat.update(seconds,{rain}) }
```

On an existing material preserve other compile hooks, run the coat last and combine their cache keys. Cloning a material requires reinstalling the hooks. Pass `update(seconds, {rain,day,cloud})` each frame with unit weather values. Defaults use the borrowed `lighting` clock and uniforms, including wetness, or a static sky. The weather changes uniforms only. Dispose the coat when no material uses its private tile. Release any borrowed maps separately. The binding can be replaced on the same clean material template. Do not edit an already patched string.

Full quality fades water and grain by 20 m and detailed reflections by 50 m. Lean mode skips moving streaks and uses 13 m and 30 m. The 256 square RGBA8 tile occupies 349524 bytes with mipmaps, or 87380 at 128. An added lobe costs shader work, with no second camera or screen buffer. The default reflection uses a sky and ground gradient. Project nearby silhouettes separately if needed.

## Custom material data

The following overrides are trusted developer GLSL. Never pass scene text from untrusted input. `fields.local` is a vec4 expression containing local XYZ and shelter in W. Providing it suppresses the default extra varying. `fields.trim` contains roughness, metalness, kind and a spare component. Kind 1 selects enamel, 2 glass and 0 with metalness above .9 a mirror. Other kinds keep standard shading. `fields.seed`, `wet` and `evening` accept float expressions for per-object variation, surface wetness and dusk.

`projection` replaces the sky approximation with a GLSL library defining `vec3 qcScene(vec3 P, vec3 R, float cover, float spread, float detail)`. Inputs are world position, unit reflection direction, shelter, lobe spread and near-detail weight. Return linear RGB. `uniforms` adds borrowed Three uniform cells. The names qcWater, qcWeather, qcWet, qcSun, qcEnergy, qcHorizon and qcZenith are reserved. Keep each variant's cache key distinct.

## Small texture tools

```js
import {coatBands} from 'saltkit-webgl/vehicle-coat'
const strip = coatBands(256,128)
strip.layer(0,.5,120,24)
strip.rect(-12,0,9,15,[90,54])
strip.bar(8,0,9,7,.2,[24,43,186])
const texture = strip.finish('Depot')
```

`coatBands(width,height)` builds independent horizontal bands. Call `layer(start,rows,span,height)` with the first two arguments expressed as whole-texel fractions of total height. Positions in `rect(x,y,width,height,channels)` are horizontal centre and bottom in world units. `bar(x,y,x2,y2,width,channels)` draws a line. Each opaque stroke stores two or three byte channels with zero outside its silhouette. `finish(name?)` wraps the data in a clamped, mipmapped texture. Finish after all painting and limit sample footprints to avoid adjacent bands bleeding together.

`coatMap(width,height,source,{repeat,name})` wraps RGBA8 data or calls `source(x,y)` once per texel for four bytes. Dimensions are 1..2048. Repeat defaults to true. `carbonWeave()` gives a 32 square linear dark twill. `coatBeads({size,count,seed,name})` defaults to 256, 884 caps and seed 16091. Use power-of-two sizes from 32 to 1024. RG encode slope around 128, B coverage and A dry grain. All textures created directly here belong to the caller.

## GLSL libraries for custom shaders

- `coatFilmGLSL` provides `saltFilmPlane(local,lx,ly,threshold,roof,flank,uv,du,dv)`. Compute lx and ly with derivatives of local position before branching. The last five arguments are outputs. Use a threshold near 1.25. `saltFilmSlope(cap,uv,warp)` decodes a warped sample. `saltFilmLift(n,dx,dy,du,dv,slope)` returns a tangent displacement. Keep the surface-position derivatives dx and dy in the same space as n.
- `polishGLSL` provides `saltWeave(cloth,uv,du,dv,contrast)` with explicit gradients and `saltPolish(body,reflected,radiance,amount,nv,nh,lh,nl,variance)` for a capped smooth lobe. Supply lit RGB, reflected RGB, shadowed incident RGB, weight, clamped N·V, N·H, L·H, N·L and normal variance.
- `reflectedBankGLSL` provides `saltReflectedBank(field,position,ray,shape,motion,spread,cover)`. Supply a CloudSky field, position plus bank offset, upward ray, bank shape, motion, lobe spread and cloud cover. The returned vector describes horizon weight, cloud body and silver lining with one filtered lookup.

Check the tile, shader rebinding and borrowed resource lifetimes with `node --test spec/vehicle-coat.test.mjs spec/quay-coat.test.mjs`. Inspect the wet and dry variants on the target GPU before selecting a default.
