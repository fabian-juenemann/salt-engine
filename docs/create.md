# `saltkit-webgl/create` - Curated Tier-1 Entry Point

Import any core creative capability from **one tree-shakeable entry point** (zero bundle overhead vs. subpath imports, zero optional peer dependencies):

```js
import {
  createStageRig,
  Director,
  GrabRig,
  makePlasterMaterial,
  makeSign3D,
  FoleySynth
} from 'saltkit-webgl/create';
```

## The 8 Creative Pillars

| Pillar | Exports | Use When |
| --- | --- | --- |
| **1. Stage & Atmosphere** | `createStageRig`, `applyLook`, `LOOK_NAMES`, `makeMirrorFloor`, `makeDoorPortal`, `Stage`, `LensPass`, `LensGlare`, `WeatherCycle`, `yawForSun`, `directLighting`, `syncThreeLights`, `syncThreeEnvironment`, `CloudSky`, `Atmosphere`, `TimeDomains`, `TimeTrack`, `FixedStep` | Bootstrapping renderer, HDR post, lighting, sky, calibrated looks, mirrors or portals. |
| **2. Camera & Framing** | `standAt`, `frameShot`, `framePair`, `frameForegroundHero`, `choreograph`, `solveRevealShot`, `frameLiveBounds`, `solveWarpCamera`, `applyCameraPose`, `FramingRig`, `analyzeFraming`, `auditTrack`, `CameraShake` | Analytical shot composition, monumental eye-level staging, aerial reveals, bent-space tracking. |
| **3. Controls & Interaction** | `GrabRig`, `StrokePad`, `Input`, `Walk`, `WalkWorld` | Dragging 3D rails/dials/paths/buttons, freehand 3D drawing/cutting, first-person walk. |
| **4. Story & Presence** | `Director`, `CameraTrack`, `CameraHandoff`, `Reactor`, `PresenceRig` | Timeline chapters, reactive beats when the visitor decides order, living gaze/breath/speech rigs. |
| **5. Surfaces & Type** | `makeConcreteMaterial`, `makePlasterMaterial`, `makeCeramicMaterial`, `makeSandMaterial`, `makeBrushedMetal`, `makeHazardMaterial`, `makeLivingCanvas`, `makeStencilDecal`, `applyTriplanar`, `GroundCanvas`, `makeSign3D` | Offline procedural PBR surfaces, paintable/carvable ground, live HDR displays, 3D extruded typography. |
| **6. World & Sculptural Motion** | `WorldWarp`, `warpBox`, `RealitySwap`, `Assembler`, `populateFront`, `Portal`, `PlanarReflection`, `ParticleCloud`, `staticBatch`, `BreakawayParts` | Bending space, sweeping alternate visual styles, assembling/morphing block sculptures, architectural silhouettes, debris/particles. |
| **7. Sound & Foley** | `Mixer`, `FoleySynth` (`IndustrialFoley`), `RoomReverb`, `Rhythm`, `BeatMap`, `Envelope` | Web Audio playback, spatial/room reverb, procedural zero-latency foley/percussion, beat-synced cues. |
| **8. Offline Assets** | `MaterialLibrary`, `ModelCatalog`, `loadModel` | Loading packed local GLB/KTX2 models and PBR sets when `salt-media/` is available. |

Optional specialist opt-ins kept outside `create` (require optional peers or niche domains): `saltkit-webgl/physics` (`cannon-es`), `saltkit-webgl/acoustics` (`three-mesh-bvh`), `saltkit-webgl/cloth`, `saltkit-webgl/water`, `saltkit-webgl/birds`, `saltkit-webgl/ragdoll`. All legacy subpaths remain supported indefinitely.
