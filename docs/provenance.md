# Sources, licenses and distribution

Original Salt Engine code is licensed under **Apache-2.0** (see [LICENSE](../LICENSE)). The [third-party notices](../NOTICE.txt) apply to the named upstream material and bundled example media.

**When building an application**, ship `NOTICE.txt` alongside the bundle, keep the modified-source comments and check any decoders, models, audio, fonts or other content added by your project. Tree shaking can remove a module or strip a comment. A JavaScript build alone does not collect all required notices. The optional material catalog carries its own per-asset credits.

Source links below pin the revisions used for verification. Each link identifies upstream code for review. These links require no network access at runtime. Test paths refer to the development workspace. Large fixtures and reports stay out of the library.

## Dependency boundaries

| Component and terms | What Salt uses | Cost and alternative |
| --- | --- | --- |
| [Three.js 0.187.0][three], MIT | Share one peer for the scene graph, math, WebGL 2, shader chunks and buffers. Model loading uses the matching GLTFLoader and SkeletonUtils. | Keep model parsing and effects on separate imports. Time-only code can run without a renderer. The small fallback renderer handles a limited proxy scene. |
| [cannon-es 0.20.0][cannon], MIT | `physics.js` extends the sweep broad phase with early interval exit, sparse contact storage and synchronization of active bodies. | A fixed tick still runs the solver for contacts. The wall test keeps identical state hashes for stock SAP, Sweep and sparse contacts over 180 ticks. Cluster and group modes change the result. Use individual bodies for exact comparisons. |
| [three-mesh-bvh 0.10.1][bvh], MIT | `acoustics.js` tests static geometry and direct or single-opening paths. Offline lightmap and portrait tools use the tree for ray queries. The scan importer uses closest points to transfer UVs. | Building the tree consumes CPU time and memory. Rebuild after static edits. Use boxes for moving blockers or omit obstruction. Segment limits bound ray counts, not traversal time. |
| [Three's simplifier][simplifier] with [meshoptimizer 1.1][meshopt], MIT | `mesh-lod.js` loads embedded WebAssembly on demand. It builds group-local tiers from the original mesh, respecting locked vertices and attributes. | The original plus every retained tier costs memory. In the stone test a 1.5 px target allowed a 2.01 px sampled offset. Leave margin, supply authored tiers for skinned meshes or keep the source. |
| [TinyBVH][tiny], MIT | Only the offline C++ baker uses the headers. Salt traces cosine-weighted paths, stores RGB and sky visibility in six directions and decodes the grid in `probes.js`. | Rebuild for a changed static scene. The 3,040-probe fixture stores 73,000 bytes including the header. Reuse an existing field or use ambient lighting without a compiler. |
| [sharp 0.34.5][sharp], Apache-2.0 | Optional Node.js peer for `cook.mjs` and offline example preparation. | Decoding and repacking use additional CPU memory. Keep the original when quality checks fail. The browser uses prepared files. Native packages and their licenses are separate from this archive. |

The Three.js notices also preserve upstream credits for [Earcut 3.0.2][ear] (ISC, polygon triangulation in the sound example), [LTC shading][ltc], matrix inversion, ray queries and shader references. These work through Three.js. No second renderer is needed. A project that supplies its own Draco, KTX2 or meshopt decoder also supplies that decoder's terms. The simplifier above serves a different purpose.

### Tools used during development

The quickstart runner bundles the browser examples with [esbuild 0.28.2][esbuild] (MIT). It copies `NOTICE.txt` beside the generated application. The local type and browser checks use [@types/three 0.187.0][threeTypes] (MIT), [TypeScript 6.0.3][tsDev] and [playwright-core 1.66.0][pwDev] (Apache-2.0). These tools are installed separately. Retain the tools' own notices if redistributing them.

### Independent optical reference

[Velia by Lucid Lake Labs][velCross] ([MIT][velLic]) inspired the use of bisection in a refraction test. `tools/check-water.mjs` independently solves for transverse optical momentum and `spec/water.test.mjs` checks the resulting paths. No Velia code was copied. The extra iterations run only in the comparison. A planar interface cannot validate wave geometry or a complete image.

## Modified source

### Scheduling, motion and world queries

| Upstream source | Change in Salt | Trade-off and fallback |
| --- | --- | --- |
| [Afterlight WebXR, autoResolution][xr], MIT | `runtime.js` uses `budget.js` to convert a pixel area ratio to linear scale by taking its square root. Salt checks 3 or 4 consecutive spikes and uses windows of 8, 16 or 32 intervals to distinguish marginal misses from recurring ones. It also checks display cadence and processor load. The earlier curve in `spec/budget-reference.mjs` serves only as a control. | Sustained GPU pressure can lower resolution. Use a fixed scale and a sufficient pixel cap when comparing native results. No XR driver or proxy is included. |
| [Three.js Frustum][frustum], MIT | `visibility.js` tests block centers and projected extents. Children check only the intersecting planes. | Updating bounds costs CPU time. Use conservative motion bounds and direct frustum tests for small sets. A coarse proxy covers a missing tier only when the application supplies it. |
| [ThreeNative ModelLoadLimiter][tn], MIT | `resources.js` schedules visible, margin and predicted loads through one queue. A slot stays occupied while the object is measured, prepared or awaiting late cancellation. | Limits can delay cell upgrades. Use proxies for missing cells or load a small scene directly. |
| [Kevin B. Liu's textureUploadStaging][warm], MIT | `lifetime.js` deduplicates texture objects, skips render targets, accepts cancellation and optionally compiles before staging uploads in `warmResources`. | Yields spread work across frames. One upload or a compile can overrun a slice. Preload small scenes or let the renderer upload on first use. |
| [AMD TressFX 4.1.0 tangent basis][amd] and [follow hairs][follow], [MIT][amdLic] | `bound-fibres.js` ports the tangent basis and root offsets to JavaScript. Salt adds area-weighted sampling, UV masks, seeded offsets and quadratic guide curves. | More follower strands increase geometry and fragment work. Reduce their count or retain only the guides. No TressFX binary loader or GPU simulation is included. |
| [Majid Manzarpour and contributors, wingFK][bird], MIT | `birds.js` adapts three wing segments to local shoulder, elbow and wrist transforms, including a distant vertex shader. The mesh, trajectories and update policy are local. | Near wings need moving vertices and normals. Use simpler tiers in the distance or omit the flock. No upstream model is required. |
| [Galacean Animator 1.6.13][gala], MIT | `animation-lod.js` tests controlled renderers after a conservative sphere test, then schedules visible poses and optionally smooths them. | A strict mixer cap can delay visible poses. The 192-actor fixture reached 83.3 ms of delay with a cap of 32. Evaluate hero actors at full rate. |
| [Yuka Dijkstra][yuka], MIT | `traffic.js` reuses arrays and decreases a queued lane cost in place. The regression in `spec/traffic.test.mjs` adapts the reference traversal. The heap and grid planner are local. | Route searches are synchronous and ignore congestion. Replan on network changes or provide a route. The four-lane regression takes four queue inserts versus six for the reference. |

### Rendering

| Upstream source | Change in Salt | Trade-off and fallback |
| --- | --- | --- |
| [Three Reflector][reflect] and [PlayCanvas planar reflection][play], MIT | `planar.js` handles oblique clipping and off-axis projection. The shader projects the reflected ray, selects a roughness mip and fades at the edges. | A changed view requires another scene draw and target. Cache an unchanged view, shrink the target or rely on environment color. |
| [PlayCanvas probe volume][pcprobes], MIT | `lighting.js` uses the luminance ratio of local irradiance and unobstructed ambient light to attenuate sky fallback reflections. Local reflections retain their own contribution. | Needs probe data. Dark spaces can lose too much reflected sky. Reduce the strength or turn the correction off. |
| [Three SkeletonUtils][retarget], MIT | `retarget.js` adapts target-to-source name mapping and per-axis hip influence. Salt precomputes the mapping and applies displacement relative to the reference pose. | Mapping once avoids repeated name lookups. A different rig requires its own mapping and reference pose. |
| [Emirhan Yener, three-interior-plane][intPlane], [MIT][intPlaneLic] | `interiors.js` adapts the room intersection to handle axis-parallel rays and generate surface details behind one window plane. | Ray arithmetic runs per shaded pixel. Use a simple facade in the distance. Enterable rooms require geometry. |
| [Edgar Perez, three-fenestra][fenestra], [MIT][fenestraLic] | `interiors.js` adapts `imHash`, `imWindowEmissive` and `imRoomBoxUV` for stable window variation and optional atlas projection. Salt adds a time blend and procedural room details. | A room atlas costs texture memory and filtering work. Procedural surfaces can omit it. Keep window IDs stable when streaming. |
| [Three portal][portal], MIT | `portal.js` maps cameras, poses and rays with one transform and crops the target to the clipped aperture. | A fresh view needs a second draw. Offscreen openings skip it. The lab test recorded zero new captures in 120 unchanged attempts. Use the closed color when unavailable. |
| [Three rain][rain], MIT | `rain.js` uses an eight-byte seed per drop, analytic time and shared contacts for rings and splashes in WebGL 2. | Overdraw grows with streak coverage. Reduce the count or disable drops and retain surface wetness. |
| [Vesper Street][vesper], MIT | `rain.js` adapts vertex lighting at the drop center so local lamps can tint streaks. | Cost grows with vertices and lights. Keep a small light set or use the uniform rain color. The lighting estimate alone cannot detect walls. |
| [Concord Consortium Flooding Model][conCPU], MIT | `runoff.js` adapts the four-neighbor routing and available-water constraint to a local terrain solver. Roof and leaf storage use separate reservoirs. | Cost scales with the active grid and substeps. Use a smaller domain or the simpler wetness layer where lateral transport is unnecessary. |
| [WebGL Water surface rays][waterSurface], MIT | `water.js` adapts reflected and refracted ray paths and box exits. Salt limits ray travel and uses exact dielectric Fresnel reflectance, including total internal reflection. | Both paths require shading work. Treat finite bounds as scene limits and test near grazing angles. |
| [WebGL Water][water] and [refracted grid][caustics], MIT | `ripples.js` moves the four-neighbor update and cosine impulse to bounded CPU steps, damped borders and packed slope uploads. `caustics.js` adapts refracted grid projection and focusing with a two-dimensional Jacobian and accumulation at several depths. | Active cost scales with grid area. A 224² two-channel update uploads 100,352 bytes. Reduce the grid or leave the surface still. |
| [Three volume cloud][volume], MIT, and [Babylon.js fire][babylon], Apache-2.0 | `atmosphere.js` clips a front-to-back integration to the visible volume. An advected 3D field replaces the original 2D fire noise. | Ray steps cost work per covered pixel. Render at lower resolution, shorten the march or disable the plume. Light shafts have a separate step count. |
| [Three.Quarks BaseSpriteBatch][quarks], MIT | `particles.js` packs eight immutable 16-bit attributes per billboard. The GPU evaluates trajectories. | Sixteen seed bytes per particle avoid repeated seed uploads. Transparent overdraw remains. Cut the count or omit the batch. |
| [pmndrs postprocessing 6.39.6][pmndrs], [Zlib][zlib] | `lens.js` combines the four Kawase taps with the threshold and atmosphere layers. Keep the alteration notice. | Extra sampling and targets apply when enabled. Disable glow or bypass the lens path. Temporal reconstruction and exposure are separate Salt stages. |
| [Three Sky][sky], MIT | `cosmos.js` reuses scattering phase functions and wavelength ratios, with a spherical shell seen from orbit. | The planet uses procedural fields and shaded pixels. Reduce map resolution, use only stars or supply a simple background. |

### Audio

- [Google Resonance Audio][google], Apache-2.0. `room.js` reduces the [material table][googleMat] and [late reflections][googleTail] to three bands, six early taps and a seeded stereo impulse. Two convolvers can overlap during a transition. Budget eight bytes per stereo frame of PCM plus browser processing. Shorten the tail or use a dry mix.
- [ZzFX 1.4.0 by Frank Force][zzfx], MIT. `synthesis.js` adapts `buildSamples` to named envelopes, seeded modulation and a bounded echo. The caller owns playback. Generate reusable buffers outside the frame loop or use supplied recordings. Material modes and weather beds are local.

## Example assets

The media below are optional lab fixtures. The core library needs none of these files.

| Local output | Upstream material and rights | Changes and limits |
| --- | --- | --- |
| `examples/actors/adult.glb` | [Microsoft Rocketbox][microsoft] via [Rohit Biradar's conversion][rohitLicense]. The [asset notice][rohit] includes characters and animation. Both notices are MIT. | `prepare-adult.mjs` verifies [the GLB][actor], combines expressions, resizes maps and reduces six clips. The 80-joint actor supports medium and close shots. Retain both copyright lines. |
| `examples/actors/person.glb` | [Realistic Human by Mint][mint], generated mesh and embedded maps under CC0 1.0. | `rig.mjs` verifies and repacks the model, adds 19 joints, four facial morphs and three clips. Limited facial geometry favors wider views. |
| `examples/portraits/` | [VitruvianGodot asset terms][vitruvian] and [credits][vitNotice], CC0 1.0 for the head and selected texture files. | `tools/portrait.mjs` checks Git blob IDs, packs geometry and 26 expression channels, bakes occlusion and combines normal and roughness maps. `tools/portrait-order.mjs` groups 558 of the 10,313 mouth vertices for frequent expressions and remaps the matching attributes, indices and morph data together. Use the smaller maps for lower memory use. No Mixamo clips, body or upstream shaders are included. |
| `examples/scans/` and `examples/covers/scan.webp` | [HSRD-100 by Digital Reality Lab][drCredit], [CC BY 4.0][by]. [HSR0040-Body-004, LOD0][hsrData]. | `tools/scan.mjs` crops the static scan to a bust, reduces geometry, generates new UVs and reprojects the photo texture. The mesh, texture and rendered gallery preview keep CC BY 4.0. [Details and credits](scan.md). |
| `dist/materials/` | [Poly Haven][ph], CC0 1.0 asset maps. `catalog.json` records artists, source pages, original URLs and SHA-256 digests. | `tools/materials.mjs` verifies diffuse, OpenGL normal and ARM files. `tools/swatches.mjs` renders 144 × 144 previews on the CPU using all three maps on a curved sample. The library loads selected sets and can reduce their decoded size. Keep `CREDITS.txt` with the catalog. |

The [CC0 dedication][cc] concerns the designated assets. Other website content, tools and third-party rights have their own scope. The optional Poly Haven importer identifies itself to the live service under its [API terms][phAPI]. The browser opens local map files.

The runoff and quay gallery covers are stills from the local lab. The same credits apply to the materials and characters visible in those views. The sky and surface fixtures `horizon.webp`, `limestone.webp` and `salt.webp` were generated for this project with `image_gen`. Plate maps, vegetation, fish and probe fields come from local procedural or offline tools. The public [Afterlight demo][site], [desktop wrapper][offlineNotice] and [Heliostat and Meridian documentation][atelier] were technical references. The only adapted Afterlight-related code is the budget rule from the independently [licensed WebXR wrapper][xrLicense].

[three]: https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/LICENSE
[cannon]: https://github.com/pmndrs/cannon-es/blob/8b147715d5f7ec69da2211611daa236d80e88933/LICENSE
[bvh]: https://github.com/gkjohnson/three-mesh-bvh/blob/3db180e5d24e44036b88a76fbdb6579278b80730/LICENSE
[simplifier]: https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/jsm/libs/meshopt_simplifier.module.js
[meshopt]: https://github.com/zeux/meshoptimizer/blob/dc9d09ed83e1004aef47a1c3c597e0ec64848a37/LICENSE.md
[tiny]: https://github.com/jbikker/tinybvh/blob/58439efd892f6738f7ffc4e7fcf3cd50ecb9a3b2/tiny_bvh.h
[sharp]: https://github.com/lovell/sharp/blob/e0624568686516209c434de2d3c0ef6688f0811d/LICENSE
[ear]: https://github.com/mapbox/earcut/blob/1b942f01f4093afe8f9ba729c3850b229f69eb12/LICENSE
[ltc]: https://github.com/selfshadow/ltc_code/blob/31e5e96b54f98f33098f8503003119ba2231a1c6/LICENSE
[esbuild]: https://github.com/evanw/esbuild/blob/609683d892977362a0f99026cb74b96263d728a9/LICENSE.md
[threeTypes]: https://registry.npmjs.org/@types%2fthree/0.187.0
[tsDev]: https://github.com/microsoft/TypeScript/blob/050880ce59e30b356b686bd3144efe24f875ebc8/LICENSE.txt
[pwDev]: https://github.com/microsoft/playwright/blob/3c14ce782706e0a5c474a7034e5eafbd4fe0b7a4/LICENSE
[velCross]: https://github.com/lucid-lake/velia/blob/a23a14739c608e919f4602e628440e3c68db7fe1/v2/render/underwater.js#L39-L60
[velLic]: https://github.com/lucid-lake/velia/blob/a23a14739c608e919f4602e628440e3c68db7fe1/LICENSE
[xr]: https://github.com/fabio914/afterlight-webxr/blob/c9b657b38f538d9c72cb7664dd5f9ae99b4b40db/public/xr.js#L532-L549
[frustum]: https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/src/math/Frustum.js
[tn]: https://github.com/ThreeNativeHQ/threenative-engine/blob/2b4d6cc959341e47c5e3cbe12953274723ae3398/packages/core/src/world-load-limiter.ts
[warm]: https://github.com/Kevin-Liu-01/Claude-of-Tanks/blob/87a56ad799107d7dfd6e1bd369638502dc5ff187/src/engine/textureUploadStaging.ts
[amd]: https://github.com/GPUOpen-Effects/TressFX/blob/ba0bdacdfb964e38522fda812bf23169bc5fa603/src/TressFX/TressFXAsset.cpp#L34-L59
[follow]: https://github.com/GPUOpen-Effects/TressFX/blob/ba0bdacdfb964e38522fda812bf23169bc5fa603/src/TressFX/TressFXAsset.cpp#L158-L219
[amdLic]: https://github.com/GPUOpen-Effects/TressFX/blob/ba0bdacdfb964e38522fda812bf23169bc5fa603/src/TressFX/TressFXAsset.cpp#L6-L25
[bird]: https://github.com/majidmanzarpour/threejs-procedural-animals/blob/c95ae49346aa8e140a924376cec6cf0073d99512/src/core/rig/bird.js#L142-L178
[gala]: https://github.com/galacean/engine/blob/39dcd8a49db3b1f01286b2bf0ec982662aa69a78/packages/core/src/animation/Animator.ts#L175-L187
[yuka]: https://github.com/Mugen87/yuka/blob/10591304811222d6856020d5de129b39ef43b58d/src/graph/search/Dijkstra.js#L57-L166
[reflect]: https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/jsm/objects/Reflector.js
[play]: https://github.com/playcanvas/engine/blob/8ef86f202948b3a7720c3f8b7869f2ca1c2b40de/src/scene/shader-lib/glsl/chunks/lit/frag/reflectionPlanar.js
[pcprobes]: https://github.com/playcanvas/engine/blob/8ef86f202948b3a7720c3f8b7869f2ca1c2b40de/src/extras/probe-volume/probe-volume-chunks.js#L219-L230
[retarget]: https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/jsm/utils/SkeletonUtils.js#L16-L151
[intPlane]: https://github.com/emirhanyener/three-interior-plane/blob/31a5da2cc236fa298d87d276bd7ab5379ce5f1f7/ThreeInteriorPlane.js#L94-L149
[intPlaneLic]: https://github.com/emirhanyener/three-interior-plane/blob/31a5da2cc236fa298d87d276bd7ab5379ce5f1f7/LICENSE
[fenestra]: https://github.com/codedgar/three-fenestra/blob/d63feeb1d43fc0156d622eeb9f3e115532147113/src/shader/chunks.ts#L34-L71
[fenestraLic]: https://github.com/codedgar/three-fenestra/blob/d63feeb1d43fc0156d622eeb9f3e115532147113/LICENSE
[portal]: https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/webgl_portal.html#L169-L189
[rain]: https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/webgpu_compute_particles_rain.html
[vesper]: https://github.com/winchxyz/vesper-street/blob/fcc2f6eda84311194c0834de6cd7081c2965086f/js/effects.js#L16-L84
[conCPU]: https://github.com/concord-consortium/flooding-model/blob/083868bb416cecada72e7ca829cf8085a10b8b98/src/models/engine/flooding-engine.ts#L126-L180
[waterSurface]: https://github.com/evanw/webgl-water/blob/73eda8be832b649367b25ea5690c1f0181bb56ad/renderer.js#L128-L180
[water]: https://github.com/evanw/webgl-water/blob/73eda8be832b649367b25ea5690c1f0181bb56ad/water.js
[caustics]: https://github.com/evanw/webgl-water/blob/73eda8be832b649367b25ea5690c1f0181bb56ad/renderer.js#L225-L268
[volume]: https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/webgl_volume_cloud.html
[babylon]: https://github.com/BabylonJS/Babylon.js/blob/2c3be5fdd7b47864b5ac148acca262d921c07065/packages/dev/proceduralTextures/src/fire/fireProceduralTexture.fragment.fx
[quarks]: https://github.com/Alchemist0823/three.quarks/blob/9d0445c5949c7da570f412ad7007efecd0357886/packages/three.quarks/src/BaseSpriteBatch.ts
[pmndrs]: https://github.com/pmndrs/postprocessing/blob/a1f103559d15cf56cbcbb15d4373711b09418f3f/src/materials/glsl/convolution.kawase.frag
[zlib]: https://github.com/pmndrs/postprocessing/blob/a1f103559d15cf56cbcbb15d4373711b09418f3f/LICENSE.md
[sky]: https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/jsm/objects/Sky.js
[google]: https://github.com/resonance-audio/resonance-audio-web-sdk/blob/c69e41dae836aea5b41cf4e9e51efcd96e5d0bb6/src/room.js
[googleMat]: https://github.com/resonance-audio/resonance-audio-web-sdk/blob/c69e41dae836aea5b41cf4e9e51efcd96e5d0bb6/src/utils.js
[googleTail]: https://github.com/resonance-audio/resonance-audio-web-sdk/blob/c69e41dae836aea5b41cf4e9e51efcd96e5d0bb6/src/late-reflections.js
[zzfx]: https://github.com/KilledByAPixel/ZzFX/blob/ac5a4727a44e5506a12f7340087e0b889cfd69dc/ZzFX.js
[microsoft]: https://github.com/microsoft/Microsoft-Rocketbox/blob/0943055db6ec570bcef9f2c8b41c9e5467c808f9/LICENSE.md
[rohitLicense]: https://github.com/memoriesrohit/avatar-studio/blob/2fd9ec82fbe1613d40ae38aadcca3f410725f740/LICENSE
[rohit]: https://github.com/memoriesrohit/avatar-studio/blob/2fd9ec82fbe1613d40ae38aadcca3f410725f740/THIRD_PARTY_NOTICES.md
[actor]: https://github.com/memoriesrohit/avatar-studio/blob/2fd9ec82fbe1613d40ae38aadcca3f410725f740/models/marcus_formal.glb
[mint]: https://mint.gg/free-3d-models/realistic-human
[vitruvian]: https://github.com/ibrews/VitruvianGodot/blob/8b643c3e72f39cb2f775ddeeac1612f70a9e1606/LICENSE
[vitNotice]: https://github.com/ibrews/VitruvianGodot/blob/8b643c3e72f39cb2f775ddeeac1612f70a9e1606/NOTICE.md
[drCredit]: https://www.digitalrealitylab.com/3d-human-datasets/
[by]: https://creativecommons.org/licenses/by/4.0/
[hsrData]: https://huggingface.co/datasets/digitalrealitylab/HSRD-100/tree/9cc5e9c138dd310dc88c95c80e5db0a3ecb7971a/data/HSR0040/HSR0040-Body-004/scans
[ph]: https://polyhaven.com/license
[cc]: https://creativecommons.org/publicdomain/zero/1.0/legalcode.en
[phAPI]: https://github.com/Poly-Haven/Public-API/blob/master/ToS.md
[site]: https://afterlight-piscine-des-ormes.openai.chatgpt.site/
[offlineNotice]: https://github.com/cyber-brush/afterlight/blob/main/NOTICE.md
[atelier]: https://github.com/nbonamy/3d/blob/d5c87b9fe84c108dcc5d61a1918a75f33d35ca1c/ENGINE.md
[xrLicense]: https://github.com/fabio914/afterlight-webxr/blob/c9b657b38f538d9c72cb7664dd5f9ae99b4b40db/LICENSE
