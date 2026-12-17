# Studio lighting

Synchronize authored daylight with baked irradiance and add selective studio highlights or a depth-tested backdrop.

## An exhibition changing from twilight to daylight

Assume an existing stage and Lighting. A supplied ProbeTrack must have one field for each light key.

```js
import {LightTrack,studioBackdrop} from 'saltkit-webgl/studio-light'

const lights = new LightTrack(light,{
  directions:[[-1,.1,.2],[.4,1,.2]],
  energy:[[1,.5,.24],[4.2,4,3.8]],
  zenith:[[.08,.1,.18],[.3,.57,.8]],
  horizon:[[.28,.19,.15],[.81,.9,1]],
  ground:[[.07,.05,.04],[.32,.37,.31]],
  day:t => t
})
stage.scene.add(studioBackdrop(stage,{wall:[.02,.024,.03]}))
stage.use(() => lights.sample(Math.min(1,stage.time / 8)))
```

Supply two or more direction keys and equally sized linear RGB arrays. Avoid opposite adjacent sun directions. `sample(at)` clamps the fractional key index, normalizes the interpolated sun and updates the energy, sky, horizon, ground, air and day uniforms. `day(at)` defaults to full daylight. `air` scales the horizon by 0.82 by default. A ProbeTrack on the Lighting instance is sampled automatically. Pass `probes:null` to decouple it. Apply additional weather after each sample. Rebuild stale shadows and reflections on your own schedule.

`studioBackdrop` creates one 2 by 2 plane with a far-depth test, no depth writes and render order 10000. Add it in the same render group as opaque subjects. Their depth can reject covered fragments before the separate transparent queue. Custom shaders may use `segments` and `uniforms`. A custom vertex shader should emit clip Z equal to W. Use a standard depth buffer and avoid another full-screen sky in this setup. The stage owns geometry and material. Remove the mesh from its parent when retiring it early.

## Selective reflection controls

```js
import {stripHighlights,sphereReflections} from 'saltkit-webgl/studio-light'

const strip = stripHighlights([
  {axis:[1,.11,0],offset:.55,width:.05,color:[.35,.4,.46]}
],{mask:{axis:[0,0,1],low:0,high:.8}})
const steel = light.surface({metalness:.8,roughness:.22,shade:strip})
const floor = light.surface(sphereReflections(spheres,{reflect:false}))
```

Use `stripHighlights` only where a photography strip is justified. Each entry describes an angular band around `dot(R,axis)+offset=0`. Roughness blurs it. A gradient or shared mask multiplies by a smooth directional gate. Width, optional softness, strength and roughness fade are compiled constants. Large sets increase fragment work and synthetic bands can appear fixed on spheres. Prefer a local probe or PanelLight where a source moves.

`sphereReflections` borrows 1 to 32 world-space Vector4 centre and radius entries, with up to two reflected pigments via `color`, `accent` and `indices`. Setting `reflect:false` retains contact shading only. Each receiver fragment checks every sphere. The approximation omits scene occlusion. `ringReflectionGLSL` supplies `saltRingHit(p,ray,center,normal,radius,width,cone)` for a custom reflector header. Pass a unit ray, unit normal and a nonnegative roughness cone. The weight is zero for parallel and rear-facing intersections.

Run `node --test spec/studio-light.test.mjs` and inspect changes at fractional key indices. Check opaque cutouts, glass and backdrop depth in the browser. Three documents [render ordering](https://threejs.org/docs/pages/Object3D.html) and [material depth control](https://threejs.org/docs/pages/Material.html).
