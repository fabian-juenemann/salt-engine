# Vehicle ground

Four opt-in helpers reuse wheel heights or a small moving terrain sample to draw contact shadows, track surface damage and approximate reflected hills.

## Ground patch and reflections

A searchlight, hovercraft or lander can use a world-aligned decal with no full terrain copy.

```js
import {RollingGround, TerrainHorizon} from 'saltkit-webgl/vehicle-ground'
const footprint = new RollingGround(ground, decalMaterial, {radius:3, resolution:9})
scene.add(footprint.mesh)
const hills = new TerrainHorizon(ground)
function move(x,y,z) { footprint.move(x,z); hills.update(x,y,z) }
```

`ground` can be a `RoadSurface`, `TerrainScars` or a function `(x,z,out)` that writes or returns a finite height in metres. The patch owns its geometry and borrows one material. Use an unlit or custom shader because it supplies only positions. Compute planar UVs in world space. Keep the parent at identity. A null sampler gives a flat patch at the optional third argument of `move(x,z,y)`.

`RollingGround` defaults to a half-extent of 4.32 m and 13 vertices per axis, or 3 for a flat patch. Use an odd resolution from 3 to 255. Moving one `step` along one axis samples one new row or column. A diagonal step overlaps at one corner. A sampled patch retains one float per vertex for height and reconstructs ring membership from the previous centre. Geometry uses 12 bytes per vertex and six 16-bit indices per grid cell. A move still rewrites the small position grid, so avoid oversized patches. Local `revision` and `dirty` world bounds are read without consuming them. Large or missing bounds request a rolling refresh, one row per update. Inspect `samples`, `uploads` and `pendingRows`. Dispose the patch, then release the material when its last user leaves.

`TerrainHorizon` uses a 64 by 1 RGBA8 [data texture](https://threejs.org/docs/pages/DataTexture.html) by default. The red channel encodes the highest elevation as 0.5 + 0.5 times the sine of the angle. Other channels encode a vegetation hint, water flag and distance fraction. Include `terrainHorizonGLSL` in a fragment header. Call `saltTerrainHorizon(profile, ray, spread, sky, groundColor, zenith, air)` with the sampler, unit reflection direction, nonnegative lobe spread and four linear RGB values. Only sampled ground affects the profile. No nearby moving objects are reflected.

Override `directions` with a power of two from 16 to 1024, `ranges` with increasing distances (default 5, 14, 39 and 92 m), `budget` with directions per update (2), and `threshold` with a movement threshold (2 m). Startup and large jumps seed each four-direction sector from one sample per range. Keep updating until `remaining` reaches zero. The default steady refresh takes eight ground samples per frame while active, with no reads at rest after settling. Terrain revision changes restart refinement. `update` returns true for sampling work. An unchanged RGBA8 profile skips the texture upload even during a scan. Read `texture`, `samples` and `uploads`. Call `dispose()` to release the texture.

## Contact shadows

A rover with four wheels can use one transparent draw and no extra terrain calls.

```js
import {WheelShadow} from 'saltkit-webgl/vehicle-ground'
const contact = new WheelShadow(roverRoot, rover, sun, {
  patches:[[0,0,.7,1.3,0,.55], [0,0,.56,1,.65,.38]]
})
function step(pose) { contact.sync(pose) }
```

Pass a `Vehicle` or dimensions `{track,wheelbase,radius,cg,front}` in metres, except `front`, the front load share (default .5). Use the full track width, +Y up, +X left and +Z forward. Keep an unscaled root centred at the world centre of gravity. After applying pose rotation in YXZ order, call `sync(pose, inverseRotation?, shade=0)`. Supply a borrowed inverse quaternion if already computed. Shade 1 suppresses direct projections. Heights follow a four-corner bilinear fit in front-left, front-right, rear-left, rear-right order. It may intersect sharp crests. Choose a terrain patch there.

Each optional tuple describes `[x,z,halfWidth,halfLength,height,opacity]` relative to the centre. Zero height is soft ambient contact. Raised silhouettes follow the sun. Twelve wheel quads are automatic. Override `halfWidths` for front and rear tyre widths and `lift` for road clearance (default .012 m). Only changed geometry updates `positions`. Call `dispose()` on removal.

## Custom receiver uniforms

`new VehicleProjection({track,wheelbase,radius,front,load,reach,height})` supplies reusable vectors for a custom road shader. Optional defaults are .5 front share, 3800 N per wheel, 1.34 m maximum reach and 1.44 m cast height. Call `update(pose,sun,night=0,castPower=1)` once per frame. Bind `frame` (world XZ, cosine and sine of yaw), `cast` (local XZ offset, direct strength and ground proximity) and `contact` (four vectors of steering cosine, sine and contact weight). Apply `level` and world XZ `grade` only to a flat patch. A sampled patch already contains slope.

On a damage event, call `reshape(source,current,panels?)` with matching non-interleaved XYZ geometry. `inset` records the strongest inward change per +X, -X, +Z and -Z lower panel. `anchor` locates it on the other axis. Defaults select heights .18 to 1 m, ends past 1.94 m and sides beyond .81 m within .89 m longitudinally. Override using `bottom`, `top`, `endZ`, `sideX` and `sideZ`. Use the same geometry twice to clear damage. Check negative grid coordinates, stationary uploads and banking with `node --test spec/vehicle-ground.test.mjs spec/drive-car.test.mjs spec/formula-car.test.mjs`.
