# Sector culling

Reject narrow curved meshes outside a camera or a mirror scissor using the support of a local annular sector.

## Use

Opt in for rigid arena tiers, curved railway banks or skyline strips whose bounding spheres include too much empty space. Build the patches as direct child meshes of one group. Put the centre of curvature at local XZ `[0,0]` or pass an offset.

```js
import {installSectorCulling} from 'saltkit-webgl/sector-culling'

const detach = installSectorCulling(scene, arenaTiers, {
  origin: [0, 0], margin: 0.02, target: mirror.target
})
renderer.render(scene, camera)
detach()
```

Keep the registration across frames. Detach when the arena leaves the scene or before replacing patch data. The hooks preserve existing scene callbacks and restore each temporarily hidden mesh after drawing. Multiple roots can detach in any order. If rendering aborts before the after-hook, the next render or detach restores hidden objects.

`sectorBounds(mesh,options)` scans positions once in mesh coordinates. Use `margin` in local units to include maximum vertex-shader sway and small numeric errors. `seesSector(bounds,planes)` accepts normalized [frustum planes](https://threejs.org/docs/pages/Frustum.html) in that same space. Empty, overly wide or unsupported patches produce null bounds and remain visible. `cropScissor(clip,target)` restricts a scratch clip transform to a nonempty target scissor in viewport pixels and returns whether it applied a crop.

## Cost and limits

Per camera, each valid patch tests at most six planes. Identity children share the root frustum. Child transforms use their own local frustum. The scissor is applied only on the designated render target. Avoid nested rendering of the same scene from its callbacks. Leave unrelated scene callbacks in place for the lifetime of the registration.

Animated skin, morph positions, instanced and batched meshes, shadow casters, non-leaf nodes, changed position buffers and array cameras bypass the additional optimization. Keep ordinary bounding spheres large enough to include shader displacement. Reinstall after edits that change a mesh's positions or add more patches.

Compare submitted triangles at a grazing angle and reflected edges against an unculled pass. Verify hidden objects remain hidden after detaching. Run `node --test spec/sector-culling.test.mjs spec/portal-scenery.test.mjs`.
