// Types of the photoreal30 entry. Importing this module, or only its types
// (import type {} from 'saltkit-webgl/photoreal30' once the package exports it), adds 'photoreal30'
// to RenderModeName for the whole program. Without it the 1.5.1 names stay exact.
export { PHOTOREAL_MODES, modePlan } from './render-modes.js';
export type { PhotorealModeName, PhotorealModePlan, RenderModeNames } from './render-modes.js';
export { PACING30_DEFAULTS, divisorFor, paceFor, Pacing30, createPacing30 } from './pacing30.js';
export type { FrameBudget, Pacing30Clock, Pacing30Tick, Pacing30Options, Pacing30Stats } from './pacing30.js';
export {
  PREPASS_CLASS, PREPASS_TYPES, PREPASS_GLSL, packNormal, unpackNormal,
  prepassReason, prepassObjectReason, Prepass, createPrepass
} from './prepass.js';
export type { PrepassOptions, PrepassStats, PrepassReport } from './prepass.js';
export { PYRAMID_MAX_LEVEL, PYRAMID_GLSL, DepthPyramid, createDepthPyramid } from './depth-pyramid.js';
export type { DepthPyramidOptions, DepthPyramidReport } from './depth-pyramid.js';
export { VIEW_GLSL, viewTarget, viewDefine, viewSize } from './view-rect.js';
export { STRICT_UNIT_CAP, HARD_UNIT_LIMIT, VRAM_CAP_MIB, VramLedger } from './budget.js';
export type { VramPart, VramReport } from './budget.js';
export { setStrictUnits, holdStrictUnits, strictUnits, claimUnits, snapshotUnits } from './material-hooks.js';
export type { ClaimUnitsOptions } from './material-hooks.js';

// M2 (Stage 2): environment and sky light, shadows, visibility, indirect light, aerial perspective,
// photographic output, photometry, the subject meter and the pipeline installer.
export { EnvLight, analyzeEnvironment, computeSH9, horizonRing } from './env-light.js';
export { SunShadows, createSunShadows, SUN_SHADOW_DEFAULTS, SUN_DYNAMIC_LAYER } from './sun-shadows.js';
export { VisBuffer, createVisBuffer, VIS_DEFAULTS, VIS_QUALITY } from './vis-buffer.js';
export { IndirectLight, createIndirectLight, INDIRECT_SOURCES } from './indirect.js';
export { SKY_LUT_SIZES, SKY_DEFAULTS, SkyLUT, createSkyLUT, computeSkySH9 } from './sky-lut.js';
export { AERIAL_LAYOUT, AERIAL_GLSL, hasAerialUniforms } from './aerial.js';
export { registerCaptureGuard, beginCapture, endCapture, captureDepth, captureGuardCount } from './capture-scope.js';
export { SoftGlow } from './soft-glow.js';
export { photographicOutput } from './photographic.js';
export {
  EV100_PRESETS, exposureFromEV100, ev100FromLuminance, luminanceFromEV100, ev100FromIlluminance,
  illuminanceFromEV100, applyPhotometry, cameraEV100
} from './photometry.js';
export { meterTargetEV } from './temporal.js';
export { PHOTOREAL_M2_DEFAULTS, PHOTOREAL_M3_SSR_LADDER, createPhotorealPipeline } from './photoreal-m2.js';
// M3 (Stage 3): reflections and surfaces.
export {
  PROBE_ATLAS_MAX_SLOTS, PROBE_ROUGHNESS, PROBE_BAKE_STEPS, PROBE_LOW_RANGE, PROBE_ATLAS_GLSL, PROBE_ATLAS_DEFAULTS,
  probeTileRect, ProbeAtlas, createProbeAtlas
} from './probe-atlas.js';
export type { ProbeAtlasOptions, ProbeSlotOptions, ProbeMaterialHandle, ProbeAtlasUniforms, ProbeAtlasReport } from './probe-atlas.js';
export { SSR_DEFAULTS, SSR_QUALITY, SSR_MAX_STEPS, SSR, createSSR } from './ssr.js';
export type { SSRQualityName, SSRQualityRung, SSRTuning, SSROptions, SSRFrame, SSRMaterialHandle, SSRReport } from './ssr.js';
export { halton, TAAU_JITTER, TAAU_DEFAULTS, TAAU, createTAAU } from './taau.js';
export type { TAAUSettings, TAAUInputs, TAAUOptions, TAAUUniforms } from './taau.js';
// M3 Batch 3B: materials, decals, weather grafts and water refraction (opt-in through createPhotorealPipeline).
export { PHOTOREAL_M3_MATERIAL_KEYS } from './photoreal-m2.js';
export {
  PHOTOREAL_CORE_ID, ARM_UNIT_KEY, DECAL_UNIT_KEY, C1_HOOK_ORDER, checkHookOrder, lodBiasFor, setAutoLodBias, autoLodBias,
  pomOffset, decalWeight, applyPhotorealMaterial, photorealCore, applyArmHook, DecalSystem, createDecals, createPhotorealMaterial
} from './photoreal-material.js';
export { RAIN_FILM_ID, RAIN_FILM_GLSL, applyRainFilm, rainFilmSurface } from './rain.js';
export { SNOW_ID, SNOW_GLSL, applySnowGraft, snowCover } from './surface-detail.js';
export { WATER_ABSORPTION, WATER_REFRACT_DEFAULTS, waterLinearDepth, waterTransmittance, waterRefractUV } from './water-plane.js';
export { LAMP_AIRLIGHT_GLSL, LampAirlight, createLampAirlight, lampAirlightCPU } from './atmosphere.js';
export { AUTO_BOUNCE_ID, AutoColorBounce, createAutoColorBounce } from './bounce-light.js';
// M4 Batch 4A: actor shading (skin, eye, tongue, cloth, hair; opt-in through createPhotorealPipeline actorShading).
export {
  ACTOR_SHADING_ID, ACTOR_VARIANT_DEFINE, ACTOR_CLASS_ID, ACTOR_CLASS_ATTRIBUTE, ACTOR_CLASSES, ACTOR_SHADING_DEFAULTS,
  ACTOR_HAIR_LOBES, ACTOR_SHADING_PARS, ACTOR_SHADING_SURFACE, ACTOR_SHADING_F0, ActorShading, createActorShading,
  actorClassOf, convertBlendHair, setHairAlphaHash, applyActor, encodeActorClasses, decodeActorClasses, attachActorClasses,
  actorShadingCPU, GLASS_NAME
} from './actor-shading.js';
export type {
  ActorClass, ActorShadedClass, ActorShadingOptions, ApplyActorResult, ActorClassPrimitive, ActorClassEntry, ActorClassManifest,
  ActorShadingCPUInput
} from './actor-shading.js';
// M4 Batch 4B: foliage light and the impostor helpers (the runtime re-exports them from ./flora/vendor/impostor.js).
export {
  FOLIAGE_LIGHT_ID, DITHER_LOD_ID, FOLIAGE_ANCHOR_DEFINE, FOLIAGE_LIGHT_DEFAULTS, FOLIAGE_WIND_VERTEX, FOLIAGE_WIND_PARS,
  FOLIAGE_LIGHT_PARS, DITHER_LOD_GLSL, FoliageLight, createFoliageLight, isFoliageMaterial, applyDitheredLod, setLodFade,
  lodDitherKeepsCPU, foliageLightCPU
} from './foliage-light.js';
export type {
  FoliageLightOptions, FoliageLightHandle, FoliageLightUniforms, DitheredLodHandle, FoliageLightSample
} from './foliage-light.js';
export {
  computeImpostorCutout, cutoutGeometry, dilateAtlasTileCPU, bindPhotorealImpostor, setImpostorFade, impostorZoom
} from './flora/index.js';
export type {
  ImpostorCutoutOptions, ImpostorCutout, PhotorealImpostorOptions, PhotorealImpostorHandle
} from './flora/index.js';
// M5 (Stage 5): LLM control, the scenario stage and the frame audit.
export { createPhotorealStage, PHOTOREAL_SCENARIOS, getScenarioPreset } from './photoreal.js';
export type {
  PhotorealScenarioName, PhotorealBudget, PhotorealExposureKeys, PhotorealScenarioPreset, PhotorealStageOptions,
  PhotorealScenarioOverrides, PhotorealStageRig
} from './photoreal.js';
export { createPhotorealAudit, auditPhotoreal, checkGroundContact, renderClayAuditFrame } from './photoreal-audit.js';
export { SILHOUETTE_LAYER, BacklitSilhouette, createBacklitSilhouette } from './silhouette.js';
export type { BacklitSilhouetteOptions } from './silhouette.js';
export {
  captureRestPose, setBoneOffsetFromRest, tagSceneSemantics, applySeasonalVisibility, createLoadingOverlay,
  auditBoneDrift, auditNearCameraMeshes, auditClothInterpenetration, auditShaderHealth,
  auditWorldLogic, auditCaptureManifest, runSceneQC
} from './qc-audit.js';
export type {
  SemanticTags, QCIssue, WorldLogicState, ClothColliderSphere, CapturedStateInfo,
  LoadingOverlayOptions, LoadingOverlayHandle, SceneQCOptions, SceneQCResult
} from './qc-audit.js';
export type {
  PhotorealAuditTarget, PhotorealAuditIssue, PhotorealAuditOptions, PhotorealAuditResult, PhotorealAudit,
  GroundContactOptions, GroundContactIssue, GroundContactResult, ClayAuditOptions, ClayAuditResult
} from './photoreal-audit.js';
export type { LampAirlightOptions, LampSpec } from './atmosphere.js';
export type { AutoColorBounceOptions, BounceSourceOptions, AutoColorBounceHandle, AutoColorBounceReport } from './bounce-light.js';
export type {
  C1Stage, HookOrderCheck, DecalWeightOptions, PhotorealCoreOptions, PhotorealCoreReport, PhotorealCore, DecalSystemOptions,
  DecalOptions, ThinFilmOptions, PhotorealMaterialOptions, PhotorealMaterial
} from './photoreal-material.js';
export type { RainFilmValues, RainFilmHandle, RainFilmSample } from './rain.js';
export type { SnowValues, SnowHandle } from './surface-detail.js';
export type { WaterOpaqueSnapshot, WaterRefractionSource, WaterRefractionOptions } from './water-plane.js';
export type { SH9, DecodedHDR, SunInfo, HDRAnalysis } from './env-light.js';
export type { SunShadowOptions, SunShadowReport, SunShadowHandle } from './sun-shadows.js';
export type { VisBufferOptions, VisQuality, VisBufferReport, VisMaterialHandle } from './vis-buffer.js';
export type { IndirectSource, IndirectOptions, IndirectHandle } from './indirect.js';
export type { SkyLUTOptions, SkyLUTReport, SkyLUTStats } from './sky-lut.js';
export type { AerialUniforms } from './aerial.js';
export type { CaptureGuard } from './capture-scope.js';
export type { SoftGlowOptions } from './soft-glow.js';
export type { PhotographicOptions, PhotographicOutput } from './photographic.js';
export type { EV100Preset, CameraSettings } from './photometry.js';
export type { MeterTargetOptions, MeterTarget } from './temporal.js';
export type { PhotorealPipelineOptions, PhotorealPipelineReport, PhotorealM2Pipeline } from './photoreal-m2.js';
export type { LensPipelineOptions, LensPipeline, LensPassStep } from './lens.js';
export type { LadderSlot, LadderSlotOptions } from './render-modes.js';
export type { HorizonRingSource, HorizonRingOptions } from './cloud-layer.js';
export type {
  StageSubrectOptions, StageSubrectReport, StageGovernorReport,
  WarmProgress, WarmManifestStep, WarmManifestOptions, WarmManifestResult
} from './runtime.js';

declare module './render-modes.js' {
  interface RenderModeNames {
    photoreal30: true;
  }
}
