# Offline diffuse light probes

The [C++17 program](bake.cpp) traces indirect diffuse light through a static triangle proxy. Run it on a build machine. The browser only needs the result, [probes](../probes.d.ts) and [lighting](../../docs/lighting.md). Use a simple proxy with correct wall openings, diffuse reflectance and thickness. Glossy highlights, direct light and moving shadow casters are handled separately at runtime.

## Build for the local processor

Run from the root of a source checkout. In an installed app substitute `node_modules/saltkit-webgl/engine/native` for `engine/native`. The project needs Node with fetch, a little-endian host and a C++17 compiler. This example targets Linux with GCC. Use `-march=native` only when running on the build processor.

```sh
node engine/native/deps.mjs build/tinybvh
node engine/native/deps.mjs build/tinybvh --check
g++ -std=c++17 -O3 -march=native -pthread -Ibuild/tinybvh engine/native/bake.cpp -o build/bake-linux
```

The first command downloads missing headers and their MIT license from [TinyBVH](https://github.com/jbikker/tinybvh/tree/58439efd892f6738f7ffc4e7fcf3cd50ecb9a3b2). The script checks all seven SHA-256 digests and refuses to replace a different file. For an offline build, supply those seven files in advance and use `--check`. PowerShell users can invoke [deps.ps1](deps.ps1) with `-Destination build/tinybvh -Check`. No binary or TinyBVH dependency directory ships in the npm archive.

## Prepare a small test

Save the following module as `floor.mjs` in the working directory. It creates a warm floor and a lattice of 256 probes. Use a unique output directory if the files already exist.

```js
import { writeFile } from 'node:fs/promises'
import { Mesh, MeshBasicMaterial, PlaneGeometry } from 'three'
import { bakeSource } from 'saltkit-webgl/probes'

const floor = new Mesh(new PlaneGeometry(10, 10), new MeshBasicMaterial({ color: 0xcd6b4c }))
floor.rotation.x = -Math.PI / 2
const input = bakeSource(floor, {
  size: [8, 4, 8], min: [-3, 0.06, -3], max: [3, 2, 3],
  sun: [-0.5, 0.8, 0.3], energy: [1.4, 1.3, 1.2]
})
await writeFile('build/floor.salt', input, { flag: 'wx' })
```

```sh
node floor.mjs
./build/bake-linux build/floor.salt build/floor.bin 192 3
```

The last two arguments specify samples **per direction** and the maximum number of diffuse reflections. Defaults are 128 and 3. The baker clamps them to 1 through 8192 and 1 through 12 respectively. It replaces the output file. For the sample expect two triangles, 256 probes and 6,184 bytes. Copy the file to the app's static assets and use its served URL.

```js
import { fetchField } from 'saltkit-webgl/probes'
import { Lighting } from 'saltkit-webgl/lighting'

export async function makeDaylight(stage, url, signal) {
  const gl = stage.renderer.getContext()
  const maxDepth = gl.getParameter(gl.MAX_3D_TEXTURE_SIZE)
  const field = await fetchField(url, { maxDepth, signal })
  if (stage.disposed || signal?.aborted) {
    field.dispose()
    return null
  }
  stage.own(field)
  return stage.own(new Lighting({ probes: field, direction: [-0.5, 0.8, 0.3] }))
}
```

Apply the resulting light to the scene via `light.surface(options)`. A field owns its texture and borrows the decoded data. Keep that data available for context recovery. For independently replaceable levels, give these resources to the scene context rather than the view.

## Data and limits

- `SALT1` text input includes the grid dimensions, inclusive world bounds, direction toward the sun, energy, sky, triangle count and three world positions plus linear RGB albedo per triangle. The default exporter skips skinned meshes and meshes with `userData.noBake`. Supply an `albedo` callback for textured surfaces. Use trusted build inputs.
- `SLT1` output has a four-byte tag, three little-endian unsigned 32-bit dimensions and six float32 bounds. It contains six RGBA8 slabs ordered +X, -X, +Y, -Y, +Z, -Z, with X advancing first. RGB stores the square root of the clamped half-strength indirect estimate. Alpha stores the fraction of unblocked first rays. The browser uses the normal to mix three signed directions.
- Bytes equal `40 + 24 * nx * ny * nz`. Each dimension must be between 2 and 256, with at most two million probes. The packed texture needs a depth of `6 * nz`. Check the target device before choosing a grid.
- Thin walls, samples embedded in solids and interpolation between disconnected spaces can cause light leaks or dark bands. Place the grid within occupied space, inspect both sides of walls and use [lightmaps](../../docs/lightmaps.md) for static detail. Dynamic objects receive the field. Their movement does not change it.
- Rebuild after changing openings or static lighting. For a changing sun use `ProbeTrack` on grids with identical dimensions and bounds. Check both endpoints and the midpoint. Keep only the fields needed by the app's current scene resident.

