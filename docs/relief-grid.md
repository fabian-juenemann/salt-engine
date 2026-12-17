# Relief grid

Build a nonuniform height field with a shared CPU sampler, a signed elevation and normal texture, and crack-free indexed patches.

```js
import {terrainReliefMap, reliefGrid, reliefMeshes, shapeShoals} from 'saltkit-webgl/relief-grid'
import {MeshStandardMaterial} from 'three'

const grid=reliefGrid([[64,1],[32,5],[32,20]])
const {axis,stride}=grid
const heights=Float32Array.from({length:stride*stride},(_,i) => {
  const x=axis[i%stride], z=axis[Math.floor(i/stride)]
  return .07*Math.hypot(x,z) + 2*Math.sin(x*.038) - 6
})
const field={...grid,heights}
shapeShoals(field)
const heightAt=grid.sample(heights,-80)
const relief=terrainReliefMap(field)
const depth={header:grid.header,uniforms:{lRelief:{value:relief}}}
const rock=new MeshStandardMaterial({color:0x625e54,roughness:.93})
const mountains=reliefMeshes(field,rock,{bins:[0,64,192,256]})
for(const m of mountains){
  m.geometry.computeVertexNormals()
  scene.add(m)
}
function releaseRange(){
  for(const m of mountains){ m.removeFromParent(); m.geometry.dispose() }
  rock.dispose()
  relief.dispose()
}
```

Bands are `[samples per side, spacing in metres]`, ordered from the centre out. Each axis is symmetric around zero. `grid.index` clamps to the border. `grid.sample` returns a bilinear sampler using the supplied array, with optional outside height. Bilinear heights can differ slightly from a simplified triangle, especially along steep slopes. For exact collision on a full grid see [terrain grid](terrain-grid.md).

The optional `shapeShoals` changes the field in place. It limits underwater slopes in two sweeps and smooths a narrow band along the shore. Run this before building the meshes and texture. `level`, `reliefMeshes.water` and `createOpenWater.level` should agree. `reliefMeshes` allocates position and index buffers, no unused normals or UVs. Floating-point normals for conventional materials should be computed across seams when adjacent patches need continuous lighting. For terrain shaders the packed texture already has one shared normal field. Decode its XZ components with `(sample.ba*255.-128.)/127.` and reconstruct the positive Y component. The GLSL in `grid.header` supplies `landUV(xz)` and `landHeight(xz)`. Pass `depth` to [open water](open-water.md).

Default packing stores heights relative to -256 m in steps of 0.0625 m. The 16-bit range is checked. For taller mountains set `base` and `step` when creating the grid and pass both on to `terrainReliefMap`. Cost is four bytes per grid point excluding the mesh, CPU field and temporary build buffers. Keep `stride` within the device texture limit. Each bin must be a multiple of the root block, at most 254 cells wide. Choose a power-of-two block from 2 through 128. Default 32. Larger `error` reduces triangle counts. The subdivision is baked around a fixed centre. It does not rebuild or switch tiles as the viewer moves. Release the texture, material and geometry after the final borrower.
