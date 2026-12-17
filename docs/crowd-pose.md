# Shared poses

Bake repeated skeletal motion into one half-float texture and draw independently culled groups with shared vertices and optional sparse variations.

## When to use it

Import `saltkit-webgl/crowd-pose` for looping actions such as a wind-up toy orchestra. The module creates no meshes, textures, workers or animation loop on import. The CPU cost of evaluating a complete loop is paid while baking. A unique live performance with changing joint constraints is better served by [AnimationLOD](animation-lod.md). [Babylon's baked animation guide](https://doc.babylonjs.com/features/featuresDeepDive/animation/baked_texture_animations) illustrates the underlying tradeoff. This module stores posed vertex positions and normals.

## One complete loop

This example takes a Three.js `SkinnedMesh` called `toy`. The host's `setPose(phase)` writes its skeleton in local coordinates. The host owns `scene` and `toy`.

```js
import {ShaderMaterial} from 'three'
import {skinPart,createPoseAtlas,poseAtlasGLSL,poseMesh} from 'saltkit-webgl/crowd-pose'
import {instanceColumns,putRaw4,flushInstances} from 'saltkit-webgl/crowd-stream'
import {saveRig} from 'saltkit-webgl/rig-tools'

const atlas = createPoseAtlas([skinPart(toy)], 16)
const restore = saveRig(toy, toy.skeleton)
try {
  for (let i=0; i<atlas.steps; i++) {
    setPose(i / atlas.steps)
    toy.updateMatrixWorld(true)
    toy.skeleton.update()
    atlas.encode(i)
  }
  atlas.finish()
} catch (error) {
  atlas.dispose()
  throw error
} finally {
  restore()
}

const material = new ShaderMaterial({
  uniforms: {poses:{value:atlas.map}},
  vertexShader: poseAtlasGLSL(atlas.map, atlas.steps) + `
    uniform highp sampler2D poses;
    attribute vec4 originPhase;
    varying float shade;
    void main() {
      vec2 uv0=poseTexel(float(gl_VertexID),fract(originPhase.w));
      vec3 p=textureLod(poses,uv0,0.).xyz;
      vec3 n=normalize(textureLod(poses,uv0+normalRow,0.).xyz);
      shade=.45+.4*n.y;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p+originPhase.xyz,1.);
    }`,
  fragmentShader: `
    varying float shade;
    void main(){gl_FragColor=vec4(vec3(shade),1.);}`
})
const columns = instanceColumns(24, {originPhase:'f32'})
const orchestra = poseMesh(atlas, material, columns)
scene.add(orchestra)
function draw(seconds) {
  for (let i=0; i<24; i++) {
    putRaw4(columns.originPhase, i, i%6-2.5, 0, -Math.floor(i/6), seconds/2+i/24)
  }
  flushInstances(columns.originPhase, 24)
  orchestra.geometry.instanceCount = 24
}
draw(0)
```

Use `draw(seconds)` before rendering. For large groups, select the visible subset using [CrowdView](crowd-stream.md). Every `poseMesh(atlas, material, columns, {distant:false, prefix:''})` call builds an independent geometry wrapper with zero instances. All columns require equal capacity. The wrapper shares static buffers, while counts and columns may differ. Its `frustumCulled` flag is false because the rest-pose origin cannot bound displaced instances. Detach all draws that share a buffer before disposing their wrapper geometries and materials together. Disposing one geometry can invalidate a shared GPU buffer in another active draw. Call `atlas.dispose()` once every user has detached. The caller retains the source meshes and their textures.

## Geometry and animation contracts

- `skinPart(mesh)` retains every indexed vertex. Supply triangles, normals, four valid joint influences and optionally UVs. Keep each shared batch in one coordinate system with compatible shading. Material groups and per-mesh transforms are outside the bake. Update world matrices and [skeleton palettes](https://threejs.org/docs/pages/Skeleton.html) before each sample. Non-identity [bind transforms](https://threejs.org/docs/pages/SkinnedMesh.html) are handled. Use rigid or uniformly scaled bones. The linear normal blend needs normalization in the shader.
- `simplifySkin(mesh, triangles, simplifier, options)` is optional. Await `MeshoptSimplifier.ready` from `three/addons/libs/meshopt_simplifier.module.js` first and pass the simplifier explicitly. One retained vertex list maps both index levels to original skin and morph IDs. Defaults are `normalWeight=.01`, `uvWeight=.05`, `permissive=false`, `farRatio=.36`, `farError=.016` in rest-space units, `farNormalWeight=.004` and `farUvWeight=.011`. Use `locks` and `farLocks` as one byte per source vertex to preserve shoe or hinge contacts. Far locks inherit near locks by default. [Meshoptimizer](https://github.com/zeux/meshoptimizer/blob/master/js/README.md) can stop above a requested triangle count. Recheck deformed poses.
- `createPoseAtlas(parts, steps, options)` accepts optional `positionW`, `normalW` and `variantMask` arrays in compact part order. Nonzero mask entries receive additional columns. The `variant` attribute, renamed with `variantAttribute`, contains their IDs. Zero means use the base vertex. Encode every frame from zero through `steps-1`. For variations apply the alternate pose and call `encode(frame, true)` too. An optional third callback receives `(slot,x,y,z,posedX,posedY,posedZ)` for contact analysis. Add shared static attributes before `finish()`. Finishing duplicates the first sample across the loop boundary and releases source references.
- `samplePoseAtlas(atlas, id, phase, scratch)` reads an interpolated CPU sample into eight floats, position with mask followed by normal with mask. `skinVertex(out, matrices, indices, weights, i, x, y, z, nx, ny, nz)` takes palette-space coordinates directly and returns six values in reusable storage.
- `staticPoseGeometry(data, options)` packs stationary groups into 46 attribute bytes per vertex before optional morphs and indices. Supply positions and normalized normals as xyz, UVs in [0,1], colors and rest values as vec4, and triangle indices. Each pivot packs a world-space xyz origin plus signed weight. Each motion record packs an unsigned cue number 0 to 127 followed by three signed controls in [-1,1]. Recover the cue with `round(poseCue.x*127.)` and the pivot with `position-posePivot.xyz*2.`. The default local `span` is 2 units. Set `padding` above zero to cover animated displacement. Attribute names default to `poseColor`, `poseRest`, `poseCue` and `posePivot`. Rename via `colorName`, `restName`, `cueName` and `pivotName`.

## Costs and checks

The [DataTexture](https://threejs.org/docs/pages/DataTexture.html) holds two RGBA16F rows per sample and bank. Each bank adds a seam sample. Storage is `16 × width × banks × (steps+1)` bytes for the CPU image, plus GPU storage after upload. The default per-axis ceiling is `maxSize=2048` with `maxBytes=16777216` for the image. Lower the limits to match the device. Source vertices, simplifier workspace, geometry and textures require their own budget. Two filtered vertex fetches are needed for a basic pose. Clock phases should wrap into [0,1). Use WebGL 2 with high precision vertex arithmetic.

Run `node --test spec/crowd-pose.test.mjs`. Inspect the first and last vertex of each bank, the loop seam and any sparse variant. Run `spec/quay-people-motion.test.mjs` for real sole-contact checks.
