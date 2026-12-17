import type { Material, Object3D, Vector3 } from 'three';
import type { LensOutput, LensPass } from './lens.js';
import type { SkyLUT, SkyLUTOptions, SkyLUTReport } from './sky-lut.js';
import type { SunShadows, SunShadowOptions } from './sun-shadows.js';
import type { VisBuffer, VisBufferOptions } from './vis-buffer.js';
import type { IndirectLight } from './indirect.js';
import type { SoftGlow } from './soft-glow.js';
import type { LadderSlot } from './render-modes.js';
import type { CameraSettings, EV100Preset, Photometry } from './photometry.js';
import type { HorizonRingSource } from './cloud-layer.js';
import type { StageRigHandle } from './staging.js';
import type { SSR, SSROptions, SSRReport, SSRQualityName } from './ssr.js';
import type { TAAU, TAAUSettings } from './taau.js';
import type { ProbeAtlas, ProbeAtlasOptions, ProbeAtlasReport } from './probe-atlas.js';
import type { DecalSystem, DecalSystemOptions, PhotorealCoreOptions } from './photoreal-material.js';
import type { RainFilmValues } from './rain.js';
import type { SnowValues } from './surface-detail.js';
import type { WaterRefractionOptions, WaterPlaneHandle } from './water-plane.js';
import type { LampAirlight, LampAirlightOptions } from './atmosphere.js';
import type { AutoColorBounce, AutoColorBounceOptions, AutoColorBounceReport } from './bounce-light.js';
import type { ActorShading, ActorShadingOptions } from './actor-shading.js';
import type { FoliageLight, FoliageLightOptions } from './foliage-light.js';

export const PHOTOREAL_M2_DEFAULTS: Readonly<{
  subjectWeight: 0.6; lift: 0.5; fog: 'aerial'; ladder: readonly ['high', 'medium', 'low'];
}>;

/** Ladder of the reflections (slot 'ssr', stepped down before the visibility slot). */
export const PHOTOREAL_M3_SSR_LADDER: readonly ['high', 'medium', 'off'];
/** Stage 3B material and weather options, all off by default. */
export const PHOTOREAL_M3_MATERIAL_KEYS: readonly ['armHook', 'decals', 'rainFilm', 'snow', 'lampAirlight', 'autoBounce'];

export interface PhotorealPipelineOptions {
  /** Default rig.scene. */
  scene?: Object3D;
  /** SkyLUT options, a SkyLUT, or false for no sky. */
  sky?: SkyLUTOptions | SkyLUT | false;
  /** An EnvLight (or any sh9 and horizon source) that feeds the indirect light and clouds instead of the sky. */
  env?: (HorizonRingSource & { readonly sh9: ArrayLike<number> | null }) | null;
  /** SunShadows options or false. They replace Three's sun shadow map while installed. */
  shadows?: SunShadowOptions | false;
  /** VisBuffer options (without prepass, pyramid, shadows, lens) or false. */
  vis?: Partial<VisBufferOptions> | false;
  /** SoftGlow, default true. */
  glow?: boolean | { lean?: boolean };
  /** Default true: photographicOutput(). Or a LensOutput without usesSDRShader, or false. */
  output?: boolean | LensOutput;
  /** A cloud layer: no sky pass, its horizon follows env or sky (O-02). */
  clouds?: { setHorizon(source: HorizonRingSource | null): void } | null;
  /** Water handles whose reflections and surface take the aerial perspective. */
  water?: ReadonlyArray<{ setAerial(sky: SkyLUT | null, options?: { background?: boolean }): unknown }>;
  /** The meter follows this subject. */
  subject?: Object3D | Vector3 | null;
  /** Weight of the subject in the meter, default 0.6. */
  subjectWeight?: number;
  /** Largest subject separation lift in stops, default 0.5, 0 off. */
  lift?: number;
  /** Photographic base exposure (applyPhotometry). */
  photometry?: Photometry | EV100Preset | number | CameraSettings;
  /** 'aerial' (default) removes scene.fog while the sky's aerial perspective runs, 'keep' leaves it. */
  fog?: 'aerial' | 'keep';
  /** Hook the scene's materials now, default true. */
  apply?: boolean;
  /** Visibility quality steps from best to cheapest, default high, medium, low; false for no ladder slot. */
  ladder?: ReadonlyArray<'high' | 'medium' | 'low'> | false;
  /** Switch the rig to photoreal30, default true. dispose() switches back to the mode before. */
  mode?: boolean;
  /**
   * M3: half-resolution screen-space reflections (SSR options without prepass and pyramid), default false.
   * With a ladder the slot 'ssr' steps from quality (default 'high') down to 'off' before the visibility slot.
   */
  ssr?: Partial<Omit<SSROptions, 'prepass' | 'pyramid'>> | false;
  /** M3: temporal upscaler settings, default false. Replaces TAA, EASU and the final sharpening on screen frames. */
  taau?: Partial<TAAUSettings> | false;
  /** M3: a ProbeAtlas or its options, default false. Slots via pipeline.probes.setSlot(); one bake slice per frame. */
  probes?: ProbeAtlas | ProbeAtlasOptions | false;
  /**
   * 3B: the photoreal core (one-sampler ARM, POM on dielectrics, LOD bias that follows TAAU) on Track B PBR
   * materials (userData.saltArmMap or saltPbrId). true or core options; default false.
   */
  armHook?: boolean | Omit<PhotorealCoreOptions, 'decals' | 'scene' | 'renderer'>;
  /** 3B: forward OBB decals (one shared atlas unit) on materials with userData.saltDecalReceiver === true. */
  decals?: boolean | DecalSystem | DecalSystemOptions;
  /** 3B: rain film on opaque materials (0 units); userData.saltWeather === false opts out. The pipeline drives its clock. */
  rainFilm?: boolean | RainFilmValues;
  /** 3B: snow graft on opaque materials (0 units); userData.saltWeather === false opts out. */
  snow?: boolean | SnowValues;
  /** 3B: closed-form lamp airlight in the atmosphere veil (needs a lens atmosphere). */
  lampAirlight?: boolean | LampAirlight | LampAirlightOptions;
  /** 3B: automatic colour bounce from bright objects near the camera (0 units). */
  autoBounce?: boolean | AutoColorBounce | AutoColorBounceOptions;
  /**
   * 3B: with taau, water handles with setRefraction refract the lens opaque snapshot (default true; options
   * pass through, false keeps the reflection-only water).
   */
  refraction?: boolean | WaterRefractionOptions;
  /**
   * 4A: actor shading in the C1 salt-skin slot (0 units): skin, eye, tongue, cloth and hair by the per-vertex
   * aSaltActorClass attribute, userData.saltActorClass or the material name (actorClassOf). Default false.
   */
  actorShading?: boolean | ActorShading | ActorShadingOptions;
  /** Stage 4B: foliage light on leaf materials (C1 salt-skin stage, 0 units). An owned instance follows the stage clock. Default false. */
  foliageLight?: boolean | FoliageLight | FoliageLightOptions;
  /**
   * Stage 4 (U-S4-13): bind the impostors of createImpostor (userData.saltImpostor) to the pipeline's IndirectLight
   * SH9 and sun cascades (bindPhotorealImpostor); dispose and unapply remove the binds. An impostor bound before
   * stays untouched. Default true; false opts out.
   */
  impostors?: boolean;
}

export interface PhotorealPipelineReport {
  reasons: string[];
  passOrder: string[];
  applied: number;
  skipped: number;
  sky: SkyLUTReport | null;
  shadows: ReturnType<SunShadows['report']> | null;
  vis: ReturnType<VisBuffer['report']> | null;
  indirect: { source: string; materials: number } | null;
  glow: { bytes: number } | null;
  output: boolean;
  ladder: { step: number; value: unknown } | null;
  ssrLadder: { step: number; value: unknown } | null;
  ssr: SSRReport | null;
  probes: ProbeAtlasReport | null;
  taau: { bytes: number; scale: number; lodBias: number; frames: number } | null;
  decals: { capacity: number; active: number } | null;
  rainFilms: number;
  refracting: number;
  lampAirlight: { capacity: number; count: number } | null;
  autoBounce: AutoColorBounceReport | null;
  actorShading: { materials: number } | null;
  foliageLight: { materials: number; wind: number } | null;
  /** Impostor materials bound by this pipeline. */
  impostors: number;
  photometry: { ev100: number; exposure: number } | null;
}

export interface PhotorealM2Pipeline {
  /** The rig, scene and lens the pipeline runs on. */
  readonly rig: StageRigHandle;
  readonly scene: Object3D;
  readonly lens: LensPass;
  readonly sky: SkyLUT | null;
  readonly shadows: SunShadows | null;
  readonly vis: VisBuffer | null;
  readonly indirect: IndirectLight | null;
  readonly glow: SoftGlow | null;
  readonly output: LensOutput | null;
  readonly ladder: LadderSlot<'high' | 'medium' | 'low'> | null;
  readonly ssr: SSR | null;
  readonly taau: TAAU | null;
  readonly probes: ProbeAtlas | null;
  /** 3B: the decal system, or null. */
  readonly decals: DecalSystem | null;
  /** 3B: water handles that refract the TAAU opaque snapshot. */
  readonly refracting: WaterPlaneHandle[];
  /** 3B: the lamp airlight in the lens atmosphere, or null. */
  readonly lampAirlight: LampAirlight | null;
  /** 3B: the automatic colour bounce tracker, or null. */
  readonly autoBounce: AutoColorBounce | null;
  /** 4A: the actor shading, or null. */
  readonly actorShading: ActorShading | null;
  readonly foliageLight: FoliageLight | null;
  /** The ladder slot of the reflections, or null. */
  readonly ssrLadder: LadderSlot<SSRQualityName> | null;
  /** Why a part is missing, [] when all run. */
  readonly reasons: string[];
  readonly applied: Material[];
  /** Materials left without a hook and why, for example the 14-unit cap. */
  readonly skipped: Array<{ material: string; part: 'vis' | 'shadows' | 'indirect' | 'probes' | 'ssr' | 'rainFilm' | 'snow' | 'photoreal' | 'autoBounce' | 'actorShading' | 'foliageLight' | 'impostors'; reason: string }>;
  readonly disposed: boolean;
  /**
   * Hook every MeshStandardMaterial and MeshPhysicalMaterial below root: the visibility buffer (materials
   * the prepass draws, 1 unit), the shadow fallback for the others (2 units, when there is room under the
   * 14-unit cap), the probe atlas (1 unit), the reflections (prepassed materials, 1 unit) and the indirect
   * light (0 units). Meshes with userData.noM2 and the rig sky are left out.
   */
  apply(root?: Object3D): this;
  /**
   * Hook one material; returns its hook names. Throws after dispose(). object is the mesh it is drawn on (default:
   * every scene mesh that uses it); a mesh outside the prepass (soft layer, saltPrepass false) gets the forward
   * shadows instead of vis and no SSR or weather grafts.
   */
  applyMaterial(material: Material, object?: Object3D | null): string[];
  /** Remove the hooks of one material, or of all. */
  unapply(material?: Material | null): this;
  report(): PhotorealPipelineReport;
  /** Gives back everything (render mode, lens AO and contact passes included) but the photographic output. */
  dispose(): void;
}

/**
 * Install the M2 light pipeline of photoreal30 on a stage rig: photographic output, SoftGlow, SkyLUT sky
 * and aerial perspective, split sun shadows, the visibility buffer, one exclusive indirect path, the
 * subject-weighted meter and a visibility ladder slot below the resolution governor.
 */
export function createPhotorealPipeline(rig: StageRigHandle, options?: PhotorealPipelineOptions): PhotorealM2Pipeline;

/** The last undisposed pipeline created on a rig, or null (used by auditPhotoreal). */
export function photorealPipelineOf(rig: object | null | undefined): PhotorealM2Pipeline | null;
