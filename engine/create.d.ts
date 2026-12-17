// Curated Tier-1 creative barrel for saltkit-webgl (pure static re-exports, 100% tree-shakeable).

// 1. Stage, Cinema Lighting & Atmosphere
export { createStageRig, attachRig, makeMirrorFloor, makeDoorPortal, makeLiveCameraScreen, STAGE_SCALES, type StageScaleSpec, type RigPhotoOptions, type StageRig, type StageRigOptions, type StageScale, type StageAirOption, type MirrorFloor, type MirrorFloorOptions, type DoorPortal, type DoorPortalOptions, type LiveCameraScreenOptions, type LiveCameraScreenHandle, type AttachRigOptions, type AttachedRig, type RigBase, type RigEnvironment, type RigEnvironmentFollowOptions, type RigWarmupOptions, type WarmupReport } from './staging.js';
export { sculptLight, lightTrack, makeLightBeam, type SculptLightOptions, type SculptLightHandle, type SculptLightStyle, type GoboPattern, type PracticalLampSpec, type LightTrackKey, type LightTrackHandle, type LightBeamOptions, type LightBeamHandle } from './light-sculpt.js';
export { Stage, type StageReport, type PassName, type PassTimes, type FrameErrorInfo, type FrameErrors, type UnlockedMeasure, type RevealOptions, type RevealResult } from './runtime.js';
export { LensPass, SOFT_LAYER, type LensOptions, type LensAmbientOcclusion, type LensContactShadows, type LensHeightFog, type LensFilmEffect, type LensDepthOfField, type LensWorldGrade, type LensSoftUniforms, type LensOverlayView, type LensOverlayDraw, type LensOverlayOptions, type LensOverlay, type LensWarmupOptions } from './lens.js';
export { AmbientOcclusion, AO_DEFAULTS, CONTACT_DEFAULTS, type OcclusionFrame } from './ao.js';
export { Droplets, type DropletOptions, type DropletReport } from './droplets.js';
export { LensGlare } from './glare.js';
export { applyLook, LOOKS, LOOK_NAMES, type LookName, type LookPresetName, type LookPreset } from './looks.js';
export { WeatherCycle, yawForSun } from './weather.js';
export { directLighting, syncThreeLights, syncThreeEnvironment } from './light-rig.js';
export { EnvLight, computeSH9, extractSun, type SH9, type SunInfo } from './env-light.js';
export { CloudSky } from './clouds.js';
export { Atmosphere } from './atmosphere.js';
export { TimeDomains, TimeTrack, FixedStep } from './time.js';
export { hookMaterial, materialHooks, previewMaterial, addTextureUnits, removeTextureUnits, applyFabricSheen, applyTranslucency, applyGlint, applyIridescence, applySoftParticle, type SurfaceEffectHandle, type FabricSheenOptions, type FabricSheenHandle, type TranslucencyOptions, type TranslucencyHandle, type GlintOptions, type GlintHandle, type IridescenceOptions, type IridescenceHandle, type SoftParticleOptions, type SoftParticleHandle, type SoftParticleUniforms, textureUnits, type TextureUnits, type TextureUnitsOptions } from './material-hooks.js';
export { lightMaterials, LIGHT_FEATURES, type LightFeature, type LightRig, type LightMaterialsOptions, type LightMaterialsHandle } from './light-materials.js';
export { RENDER_MODES, EFFECT_ORDER, RenderModes, type RenderModeName, type BudgetReason, type BudgetEvent, type RenderModesTrial } from './render-modes.js';
export { warmPhoto, type PhotoWarmLens, type WarmPhotoOptions, type PhotoOverlayLens } from './photo.js';
export { ShadowRig, makeSunLight } from './shadow-rig.js';
export { mirrorsFor, scheduleReflection } from './mirrors.js';
export { Mood } from './mood.js';
export { WorldClock } from './world-clock.js';
export { PALETTES, PALETTE_NAMES, makePalette, type PaletteName, type Palette } from './palette.js';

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
export { GrabRig, type GrabHandle, type GrabHandleOptions, type GrabMode, type GrabRigOptions } from './grab.js';
export { StrokePad, type StrokePadOptions, type StrokeRecord, type StrokePointInput } from './stroke.js';
export { Input } from './input.js';
export { Walk, WalkWorld } from './walk.js';

// 4. Story, Timing & Living Presence
export { Director, CameraTrack, CameraHandoff } from './director.js';
export { StoryScript, type StoryContext, type StoryScriptOptions, type StoryHintSpec, type StoryWaitUntilOptions, type StoryWhileHeldOptions, type StorySayOptions } from './story-script.js';
export { Reactor, type ReactorRuleOptions, type ReactorOptions } from './reactor.js';
export { PresenceRig, type PresenceRigOptions } from './presence.js';
export { Spring, Spring3, damp, dampAngle, type SpringOptions } from './spring.js';
export { createSaveSlot, hitstop, dialogueShot, showCaption, showChoices, type SaveSlotHandle, type DialogueShotHandle } from './play-helpers.js';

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
  type ConcreteSurfaceOptions,
  type BrushedMetalOptions,
  type SandSurfaceOptions,
  type HazardSurfaceOptions,
  type PlasterSurfaceOptions,
  type CeramicSurfaceOptions,
  type LivingCanvas,
  type LivingCanvasOptions,
  type StencilDecal,
  type StencilDecalOptions,
  heightToMaps,
  makeWoodPlanksMaterial,
  makeBrickMasonryMaterial,
  makeRustedSteelMaterial,
  makeMarbleMaterial,
  makeWovenMaterial,
  type HeightMaps,
  type HeightToMapsOptions,
  type GeneratedSurfaceOptions,
  type WoodPlanksOptions,
  type BrickMasonryOptions,
  type RustedSteelOptions,
  type MarbleOptions,
  type WovenOptions
} from './surfaces.js';
export { surfaceDetail, sharedNoise, sharedNoiseUniform, createNoiseTexture, SHARED_NOISE_CLOUD, NOISE_GLSL, type SurfaceDetailOptions, type SurfaceDetailHandle, type SurfaceDetailValues, type SurfaceDetailAmounts, type HexTileOptions, type SpecularAAOptions } from './surface-detail.js';
export { applyInteriorWindow, makeInteriorWindowMaterial, makeInteriorWindow, type InteriorWindowOptions, type InteriorWindowMaterialOptions, type InteriorWindowSettings, type InteriorWindowHandle } from './interior-window.js';
export { GroundCanvas, type GroundCanvasOptions } from './ground-canvas.js';
export { makeSign3D, type Sign3D, type Sign3DOptions, type Sign3DStyle, type Sign3DRevealMode, type Sign3DShatterOptions } from './type3d.js';
export { extrudeSilhouette, makeCatenary, makeRibbedBeam, makePiston, type SilhouetteZoneSpec, type ExtrudeSilhouetteOptions, type SculptSilhouetteGroup, type CatenaryOptions, type CatenaryHandle, type RibbedBeamOptions, type SculptBeamGroup, type PistonOptions, type PistonHandle } from './sculpt.js';

// 6. World, Living Nature, People & Sculptural Motion
export { makeLivingSky, makeStorm, makeWindy, makeWaterPlane, makeTerrain, type LivingSkyOptions, type LivingSkyHandle, type StormOptions, type StormHandle, type WindyOptions, type WindyHandle, type WaterPlaneOptions, type WaterPlaneHandle, type TerrainOptions, type TerrainHandle } from './nature.js';
export type { WaterShoreOptions, WaterWakeOptions, WaterShoreInfo, WaterWaveState, WaterLevelOptions } from './water-plane.js';
export { SLOPE_PROFILES, bakeSlopeMap, slopeMap, releaseSlopeMap, slopeMapStats, type SlopeProfile, type SlopeMapOptions, type SlopeWave, type SlopeMapBake, type SlopeMapStats } from './slope-map.js';
export { makeTrackField, applyTracks, trackScroll, TRACKS_GLSL, type TrackField, type TrackFieldOptions, type ApplyTracksOptions, type TracksHandle, type TrackStats, type TrackReadback, type TrackBindable } from './tracks.js';
export { makePerson, makeCrowd, makePeople, linkHands, type Person, type PersonOptions, type PersonAge, type PersonOutfit, type PersonPosture, type PersonHairStyle, type PersonTarget, type PostureOptions, type ReachOptions, type ReachResult, type HoldResult, type Crowd, type CrowdOptions, type CrowdAction, type CrowdAgent, type HoldLineOptions, type GroundHeight, type GazeOptions, type HeadOffset, type PersonSpec, type People, type LinkHandsOptions, type LinkedHands, type CrowdDetailOptions, type CrowdStats, type CrowdDrawMode, type CrowdDrawReason, type CueOptions, type RestOptions } from './people.js';
export { makeHands, GESTURES, type Hands, type HandsOptions, type HandSide, type HandGestureName, type HandReachOptions, type HandHoldOptions, type HandSockets, type HandPartner } from './person-hands.js';
export { loadActor, actorLook, ACTOR_STYLES, actorPart, stripZeroMorphTargets, bakeActorClassAttribute, type ActorRig, type ActorLook, type ActorLookOptions, type ActorStyle, type ActorStyleOptions, type ActorPart, type ActorSource, type LoadActorOptions, type ActorPlayOptions, type ActorGazeOptions } from './actor-rig.js';
export { makeActorCrowd, ActorCrowd, CROWD_PALETTE, type ActorCrowdOptions, type CrowdAgent as ActorCrowdAgent, type ActorCrowdVariant, type ActorCrowdStats } from './actor-crowd.js';
export { EXPRESSIONS, VISEMES, type ExpressionName, type ExpressionMix, type ExpressOptions, type ClearOptions, type VisemeName, type VisemeWeights, type SpeechSource, type PersonFeatures } from './person-face.js';
export { Population, type PopulationOptions, type PopulationStats, type PopulationEvent, type PopulationSave } from './population.js';
export { Cloth, type ClothOptions, type ClothReport, type ClothQuality } from './cloth.js';
export { WorldWarp, warpBox, type WorldWarpMode, type WorldWarpOptions } from './world-warp.js';
export { applyWorldMask, WORLD_MASK_MODES, type WorldMaskMode, type WorldMaskOptions, type WorldMaskHandle } from './world-mask.js';
export { RealitySwap, type RealitySwapShape, type RealitySwapStyle, type RealitySwapOptions } from './reality-swap.js';
export { Assembler, type AssemblerOptions, type AssemblerStyle, type AssemblerTarget } from './assembler.js';
export { populateFront, type PopulateFrontOptions, type PopulateFrontHandle, type PopulateStyle } from './populate.js';
export { Portal } from './portal.js';
export { PlanarReflection } from './planar.js';
export { ParticleCloud } from './particles.js';
export { staticBatch } from './batches.js';
export { BreakawayParts } from './breakaway.js';

// 7. Sound & Foley
export { Mixer, type Voice, type VoiceVisemes, type PlayOptions, type MixerOptions, type MixerReport, type EndReason, type SoundPosition } from './audio.js';
export { IndustrialFoley, FoleySynth, type FoleyVoice, type FoleyScrapeMaterial, type IndustrialFoleyOptions, type FoleyBeatOptions } from './foley.js';
export { RoomReverb } from './room.js';
export { createPlateReverb, PLATE_PRESETS, type PlateReverbPreset, type PlateReverbOptions, type PlateReverbHandle } from './room-plate.js';
export { Rhythm, BeatMap, Envelope } from './rhythm.js';

// 8. Offline Assets
export { MaterialLibrary } from './material-library.js';
export { ModelCatalog } from './model-catalog.js';
export { loadModel, hasRgtcSupport, loadKtx2MaterialSet, createCutPrefetcher, type Ktx2NormalEncoding, type Ktx2MaterialSetOptions, type Ktx2MaterialSet, type CutPrefetcherOptions, type CutPrefetcher } from './models.js';
export { bakeField, parseBakeSource, type BakeFieldOptions, type ParsedBakeSource } from './field-bake.js';
export { planCharts, type ChartPlanOptions, type ChartPlan, type PlannedChart } from './chart-plan.js';
export { SCENE_ASSETS, listSceneAssets, getSceneAsset, sceneAssetUrl, sceneAssetCredit, formatSceneAssetCredits, type SceneAssetCategory, type SceneAssetEntry, type SceneAssetFilter } from './scene-assets.js';
export {
  U30_DIELECTRIC_ZERO_METAL, PHOTOREAL_ENVIRONMENTS, ANIMAL_ASSETS,
  isParallaxCandidate, didYouMean, clearLoaderManifestCache, resolveEnvEntry, loadEnv,
  loadPBR, resolvePropEntry, loadProp, resolveActorEntry, loadSemanticActor,
  resolveAnimalFile, loadAnimal,
  type PhotorealScenario, type PhotorealEnvEntry, type LoadEnvOptions, type LoadedEnv,
  type LoadPBROptions, type LoadedPBR, type LoadPropOptions, type LoadedProp,
  type LoadSemanticActorOptions, type LoadAnimalOptions, type LoadedAnimal
} from './semantic-loaders.js';
export {};
