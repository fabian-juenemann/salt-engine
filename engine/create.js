// Curated Tier-1 creative barrel for saltkit-webgl (pure static re-exports, 100% esbuild tree-shakeable, zero side effects).
// Optional peer modules (physics -> cannon-es, acoustics -> three-mesh-bvh) stay outside this barrel by design.

// 1. Stage, Cinema Lighting & Atmosphere
export { createStageRig, attachRig, makeMirrorFloor, makeDoorPortal, makeLiveCameraScreen, STAGE_SCALES } from './staging.js';
export { sculptLight, lightTrack, makeLightBeam } from './light-sculpt.js';
export { Stage } from './runtime.js';
export { LensPass, SOFT_LAYER } from './lens.js';
export { AmbientOcclusion, AO_DEFAULTS, CONTACT_DEFAULTS } from './ao.js';
export { Droplets } from './droplets.js';
export { LensGlare } from './glare.js';
export { applyLook, LOOKS, LOOK_NAMES } from './looks.js';
export { WeatherCycle, yawForSun } from './weather.js';
export { directLighting, syncThreeLights, syncThreeEnvironment } from './light-rig.js';
export { EnvLight, computeSH9, extractSun } from './env-light.js';
export { CloudSky } from './clouds.js';
export { Atmosphere } from './atmosphere.js';
export { TimeDomains, TimeTrack, FixedStep } from './time.js';
export { hookMaterial, materialHooks, previewMaterial, addTextureUnits, removeTextureUnits, applyFabricSheen, applyTranslucency, applyGlint, applyIridescence, applySoftParticle, textureUnits } from './material-hooks.js';
export { lightMaterials, LIGHT_FEATURES } from './light-materials.js';
export { RENDER_MODES, EFFECT_ORDER, RenderModes } from './render-modes.js';
export { warmPhoto } from './photo.js';
export { ShadowRig, makeSunLight } from './shadow-rig.js';
export { mirrorsFor, scheduleReflection } from './mirrors.js';
export { Mood } from './mood.js';
export { WorldClock } from './world-clock.js';
export { PALETTES, PALETTE_NAMES, makePalette } from './palette.js';

// 2. Camera & Framing
export {
  standAt,
  storyTrack,
  frameShot,
  framePair,
  frameForegroundHero,
  choreograph,
  solveRevealShot,
  frameLiveBounds,
  solveWarpCamera,
  applyCameraPose,
  FramingRig,
  analyzeFraming,
  auditTrack
} from './camera-guide.js';
export { CameraShake } from './camera-shake.js';

// 3. Controls & Interaction
export { GrabRig } from './grab.js';
export { StrokePad } from './stroke.js';
export { Input } from './input.js';
export { Walk, WalkWorld } from './walk.js';

// 4. Story, Timing & Living Presence
export { Director, CameraTrack, CameraHandoff } from './director.js';
export { StoryScript } from './story-script.js';
export { Reactor } from './reactor.js';
export { PresenceRig } from './presence.js';
export { Spring, Spring3, damp, dampAngle } from './spring.js';
export { createSaveSlot, hitstop, dialogueShot, showCaption, showChoices } from './play-helpers.js';

// 5. Surfaces, Painted Ground & Type
export {
  makeConcreteMaterial,
  makeBrushedMetal,
  makeSandMaterial,
  makeHazardMaterial,
  makePlasterMaterial,
  makeCeramicMaterial,
  makeLivingCanvas,
  applyTriplanar,
  makeStencilDecal,
  heightToMaps,
  makeWoodPlanksMaterial,
  makeBrickMasonryMaterial,
  makeRustedSteelMaterial,
  makeMarbleMaterial,
  makeWovenMaterial
} from './surfaces.js';
export { surfaceDetail, sharedNoise, sharedNoiseUniform, createNoiseTexture, SHARED_NOISE_CLOUD, NOISE_GLSL } from './surface-detail.js';
export { applyInteriorWindow, makeInteriorWindowMaterial, makeInteriorWindow } from './interior-window.js';
export { GroundCanvas } from './ground-canvas.js';
export { makeSign3D } from './type3d.js';
export { extrudeSilhouette, makeCatenary, makeRibbedBeam, makePiston } from './sculpt.js';

// 6. World, Living Nature, People & Sculptural Motion
export { makeLivingSky, makeStorm, makeWindy, makeWaterPlane, makeTerrain } from './nature.js';
export { SLOPE_PROFILES, bakeSlopeMap, slopeMap, releaseSlopeMap, slopeMapStats } from './slope-map.js';
export { makeTrackField, applyTracks, trackScroll, TRACKS_GLSL } from './tracks.js';
export { makePerson, makeCrowd, makePeople, linkHands } from './people.js';
export { makeHands, GESTURES } from './person-hands.js';
export { loadActor, actorLook, ACTOR_STYLES, actorPart, stripZeroMorphTargets, bakeActorClassAttribute } from './actor-rig.js';
export { makeActorCrowd, ActorCrowd, CROWD_PALETTE } from './actor-crowd.js';
export { EXPRESSIONS, VISEMES } from './person-face.js';
export { Population } from './population.js';
export { Cloth } from './cloth.js';
export { WorldWarp, warpBox } from './world-warp.js';
export { applyWorldMask, WORLD_MASK_MODES } from './world-mask.js';
export { RealitySwap } from './reality-swap.js';
export { Assembler } from './assembler.js';
export { populateFront } from './populate.js';
export { Portal } from './portal.js';
export { PlanarReflection } from './planar.js';
export { ParticleCloud } from './particles.js';
export { staticBatch } from './batches.js';
export { BreakawayParts } from './breakaway.js';

// 7. Sound & Foley
export { Mixer } from './audio.js';
export { IndustrialFoley, FoleySynth } from './foley.js';
export { RoomReverb } from './room.js';
export { createPlateReverb, PLATE_PRESETS } from './room-plate.js';
export { Rhythm, BeatMap, Envelope } from './rhythm.js';

// 8. Offline Assets
export { MaterialLibrary } from './material-library.js';
export { ModelCatalog } from './model-catalog.js';
export { loadModel, hasRgtcSupport, loadKtx2MaterialSet, createCutPrefetcher } from './models.js';
export { bakeField, parseBakeSource } from './field-bake.js';
export { planCharts } from './chart-plan.js';
export { SCENE_ASSETS, listSceneAssets, getSceneAsset, sceneAssetUrl, sceneAssetCredit, formatSceneAssetCredits } from './scene-assets.js';
export {
  U30_DIELECTRIC_ZERO_METAL, PHOTOREAL_ENVIRONMENTS, ANIMAL_ASSETS,
  isParallaxCandidate, didYouMean, clearLoaderManifestCache, resolveEnvEntry, loadEnv,
  loadPBR, resolvePropEntry, loadProp, resolveActorEntry, loadSemanticActor,
  resolveAnimalFile, loadAnimal
} from './semantic-loaders.js';
