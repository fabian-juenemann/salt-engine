// photoreal30: the Salt 2.0 frame core (M1) in one entry. The mode itself is part of
// RenderModes (rig.mode('photoreal30')); this module gathers its parts for direct use
// and, in TypeScript, adds 'photoreal30' to RenderModeName (see photoreal30.d.ts).
// It only re-exports: importing it costs nothing at runtime.
export { PHOTOREAL_MODES, modePlan } from './render-modes.js';
export { PACING30_DEFAULTS, divisorFor, paceFor, Pacing30, createPacing30 } from './pacing30.js';
export {
  PREPASS_CLASS, PREPASS_TYPES, PREPASS_GLSL, packNormal, unpackNormal,
  prepassReason, prepassObjectReason, Prepass, createPrepass
} from './prepass.js';
export { PYRAMID_MAX_LEVEL, PYRAMID_GLSL, DepthPyramid, createDepthPyramid } from './depth-pyramid.js';
export { VIEW_GLSL, viewTarget, viewDefine, viewSize } from './view-rect.js';
export { STRICT_UNIT_CAP, HARD_UNIT_LIMIT, VRAM_CAP_MIB, VramLedger } from './budget.js';
export { setStrictUnits, holdStrictUnits, strictUnits, claimUnits, snapshotUnits } from './material-hooks.js';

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

// M3 (Stage 3): reflections and surfaces, opt-in through createPhotorealPipeline({ probes, ssr, taau }).
export {
  PROBE_ATLAS_MAX_SLOTS, PROBE_ROUGHNESS, PROBE_BAKE_STEPS, PROBE_LOW_RANGE, PROBE_ATLAS_GLSL, PROBE_ATLAS_DEFAULTS,
  probeTileRect, ProbeAtlas, createProbeAtlas
} from './probe-atlas.js';
export { SSR_DEFAULTS, SSR_QUALITY, SSR_MAX_STEPS, SSR, createSSR } from './ssr.js';
export { halton, TAAU_JITTER, TAAU_DEFAULTS, TAAU, createTAAU } from './taau.js';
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
// M4 Batch 4B: foliage light (translucency, wrap, double-sided, wind, dithered LOD) and the impostor helpers
// (edge dilation, cutout polygon, photoreal impostor lighting). The full flora API stays on saltkit-webgl/flora.
export {
  FOLIAGE_LIGHT_ID, DITHER_LOD_ID, FOLIAGE_ANCHOR_DEFINE, FOLIAGE_LIGHT_DEFAULTS, FOLIAGE_WIND_VERTEX, FOLIAGE_WIND_PARS,
  FOLIAGE_LIGHT_PARS, DITHER_LOD_GLSL, FoliageLight, createFoliageLight, isFoliageMaterial, applyDitheredLod, setLodFade,
  lodDitherKeepsCPU, foliageLightCPU
} from './foliage-light.js';
export {
  computeImpostorCutout, cutoutGeometry, dilateAtlasTileCPU, bindPhotorealImpostor, setImpostorFade, impostorZoom
} from './flora/vendor/impostor.js';
// M5 (Stage 5): LLM control. One call from a canvas to a calibrated scenario, and the audit of a frame
// (units, BLEND hair, output integrity, ground contact, clay render). The full APIs are on
// saltkit-webgl/photoreal and saltkit-webgl/photoreal-audit; staging loads lazily on the first stage.
export { createPhotorealStage, PHOTOREAL_SCENARIOS, getScenarioPreset } from './photoreal.js';
export { createPhotorealAudit, auditPhotoreal, checkGroundContact, renderClayAuditFrame } from './photoreal-audit.js';
export { SILHOUETTE_LAYER, BacklitSilhouette, createBacklitSilhouette } from './silhouette.js';
export {
  captureRestPose, setBoneOffsetFromRest, tagSceneSemantics, applySeasonalVisibility, createLoadingOverlay,
  auditBoneDrift, auditNearCameraMeshes, auditClothInterpenetration, auditShaderHealth,
  auditWorldLogic, auditCaptureManifest, runSceneQC
} from './qc-audit.js';
