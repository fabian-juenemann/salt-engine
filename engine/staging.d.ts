import type {
  Camera, ColorRepresentation, DirectionalLight, Fog, FogExp2, Group, HemisphereLight, Light, Material, Mesh,
  Object3D, PerspectiveCamera, Scene, ShaderMaterial, Texture, Vector3, WebGLRenderTarget
} from 'three';
import type { PhotoCapture, PhotoFile, PhotoOptions, PhotoResult, PhotoSink, WarmPhotoOptions } from './photo.js';
import type {
  AuditOptions, AuditReport, InspectReport, LightMeterOptions, LightMeterReport, MaterialSwatch, MaterialSwatchOptions,
  MemoryGuard, OffscreenControlsReport, PosePreview, PosePreviewOptions, PoseSubject, RigCheckOptions, RigInspectReport, ScaleAuditOptions, ScaleAuditReport,
  ShaderHealth, ShaderHealthOptions, SightlineReport, SpatialMap, SpatialMapOptions, SubjectList, TouchTargetReport, TunePatch, TuneResult
} from './rig-inspect.js';
import type { Stage, WarmProgress } from './runtime.js';
import type { PlanarReflection } from './planar.js';
import type { Portal } from './portal.js';
import type { LensPass } from './lens.js';
import type { PhotorealAuditOptions, PhotorealAuditResult } from './photoreal-audit.js';
import type { LensGlare } from './glare.js';
import type { CameraShake } from './camera-shake.js';
import type { WeatherCycle } from './weather.js';
import type { LookName } from './looks.js';
import type { Atmosphere } from './atmosphere.js';
import type { Lighting } from './lighting.js';
import type { LightRig, ThreeEnvironmentRig } from './light-rig.js';
import type { MirrorEntry, MirrorScheduler } from './mirrors.js';
import type { MistLayer } from './mist.js';
import type { Mood } from './mood.js';
import type { BudgetEvent, RenderModeName, RenderModes } from './render-modes.js';
import type { ShadowMode, ShadowRig } from './shadow-rig.js';
import type { WorldClock } from './world-clock.js';

export type StageScale = 'tabletop' | 'human' | 'monument' | 'vista';
/** Numbers of one world scale. */
export interface StageScaleSpec {
  /** Camera near plane in meters. */
  readonly near: number;
  /** Half the width of the sun shadow box. */
  readonly shadowBox: number;
  /** Distance of the sun light from its target. */
  readonly lightDist: number;
  /** Factor on the fog density of every look. */
  readonly fogMul: number;
  /** Camera far plane in meters. */
  readonly cameraFar: number;
  /** Ground plane size in meters a maker should use at this scale (the rig builds no ground). */
  readonly groundSize?: number;
  /** Texture repeat over that ground plane. */
  readonly repeat?: number;
  /** The rig turns on lens.heightFog when the lens has it. */
  readonly heightFog?: boolean;
}
/**
 * World scales of createStageRig(): tabletop, human (default), monument and vista. Vista reaches
 * 3 km: near 0.35, cameraFar 3000, shadowBox 96, lightDist 260, fogMul 0.25, groundSize 800, repeat 48.
 */
export declare const STAGE_SCALES: Readonly<Record<StageScale, StageScaleSpec>>;
export type StageAirOption =
  | false
  | 'haze'
  | 'shafts'
  | 'mist'
  | {
      mode?: 'haze' | 'shafts' | 'mist';
      density?: number;
      shafts?: number;
      /** 'haze' and 'shafts' only. */
      diffuse?: number;
      /** 'haze' and 'shafts' only. */
      forward?: number;
      /** Distance in world units up to which the air is drawn. */
      range?: number;
      /** 'mist': height of its lower edge. Default 0. "base" is another name for it. */
      floor?: number;
      base?: number;
      /** 'mist': thickness of the layer. Default 4.5. */
      height?: number;
      /** 'mist': distance from the camera where it begins. Default 2. "near" is another name for it. */
      start?: number;
      near?: number;
      /** 'mist': another name for range. */
      far?: number;
      /** 'mist': slow drift [x, z] in world units per second, on top of the wind of the weather. Default [0.3, 0.1]. */
      wind?: readonly [number, number];
    };

export interface StageShadowOptions {
  mode?: ShadowMode;
  /** Pixels of the shadow map, 64 to 8192. Default 2048, or 1024 for each of the two cascade maps. */
  mapSize?: number;
  /** Half the width of the shadow box in world units. The default depends on the scale of the stage. */
  half?: number;
  /** 'cached': draw the map at least this often per second. Default 0, only after a change. */
  refreshHz?: number;
  /** true follows the camera. An object or a point is followed too. */
  follow?: boolean | Object3D | Vector3 | null;
  /** 'cascade': shadow distance in world units. */
  range?: number;
}

export interface StageRigOptions {
  canvas?: HTMLCanvasElement | null;
  look?: LookName;
  scale?: StageScale;
  /** Optional volumetric air & Three.js shadow-bridged god-rays ('shafts' | 'haze' | 'mist' | options). Default false. */
  air?: StageAirOption;
  /** Sky lower hemisphere: 'ground' (default ground bounce) or 'full' (clean horizon sky below horizon, ideal for miniature planets & aerial shots!). */
  sky?: 'ground' | 'full';
  cameraAzimuth?: number;
  fov?: number;
  minFps?: number;
  /**
   * What gives way under load. Without a mode the stage behaves as in 1.3.2.
   * - 'performance': 60 fps first; resolution, AO, mirrors and air give way under load.
   * - 'cinema': picture first at 60 fps, or a steady 30 under load that tries 60 again when there is
   *   room; AO, contact shadows and RCAS sharpening 0.3 on.
   * - 'cinema30': like cinema at an always steady 30 fps; it never tries 60.
   * - 'eco': no post-processing (stage.pass is null and rig.lens is parked), 30 fps, lowest cost.
   *   The overlays of the parked lens still draw after the scene, live and in rig.photo().
   */
  mode?: RenderModeName | null;
  /** Upper limit for the number of rendered pixels. Default 1920 x 1080. */
  maxPixels?: number;
  /**
   * 'hemi' (default): a hemisphere light synced to the weather. 'env': only the environment lights the ambient;
   * rig.hemi stays at intensity 0. With mode 'photoreal30' and no ambient option the default is 'env'.
   */
  ambient?: 'env' | 'hemi';
  /** Sun lobe in the environment map. false removes it, so the sun light alone gives the direct sun. Default true. */
  envSunLobe?: boolean;
  /**
   * Opaque draw order. 'front' draws near objects first (front to back), so early depth rejects
   * hidden fragments; the Stage keeps it and the depth prepass hands it back to the main pass.
   * null (default) keeps the Three.js order.
   */
  sort?: 'front' | null;
  /** Override LensPass options merged into the rig's lens constructor. */
  lens?: import('./lens.js').LensOptions | null;
  bloom?: number;
  temporal?: boolean;
  /** true is the same as 'box'. 'cascade' gives sharp shadows near and far in large scenes. */
  shadows?: boolean | ShadowMode | StageShadowOptions;
  /** Keep Three.js sun/hemi synced to Salt weather every frame (set false for custom hand-animated sun). Default true. */
  syncLights?: boolean;
  exposeGlobals?: boolean;
  /**
   * The ?qa=1 guards: one [SALT-QA] check after the first frame, and after each rig.warmup() one
   * [SALT-QA] warning per burst of programs linked late. Options tune the check. Default: true with
   * ?qa=1 in the page URL.
   */
  qa?: boolean | RigCheckOptions;
}

export interface WarmupReport {
  shadersMs: number;
  shadowsMs: number;
  envMs: number;
  /** Only when scenes were given. */
  scenesMs?: number;
  /** Only with photo. */
  photoMs?: number;
  totalMs: number;
}
export interface RigWarmupOptions {
  /** Prime the shadow maps. Default true; attachRig() primes only with renderer.shadowMap.enabled. */
  shadows?: boolean;
  /**
   * Compile what rig.photo() draws (photo passes, the scene for a render target, the lens photo
   * variant and lens overlays), so the first photo links no program. Options pick the variants.
   */
  photo?: boolean | Omit<WarmPhotoOptions, 'lens'>;
  /**
   * Extra Scenes or objects to compile for the live picture, for example a level not yet added.
   * An object takes the lights of stage.scene; a Scene keeps its own. Shadows are primed for objects.
   */
  scenes?: Object3D | readonly Object3D[] | null;
  signal?: AbortSignal;
  /** Called after each step (env, shaders, shadows, scenes, photo) with the programs linked so far. */
  onProgress?: ((progress: WarmProgress) => void) | null;
}
export interface RigEnvironmentFollowOptions {
  /** Seconds of stage time between two maps. 0 draws every frame. Default 0.3. */
  interval?: number;
}
/** rig.environment: the environment map of the light rig (scene.environment). */
export interface RigEnvironment {
  /** The syncThreeEnvironment() controller behind it. */
  readonly controller: ThreeEnvironmentRig;
  readonly texture: Texture | null;
  readonly disposed: boolean;
  /** Number of times the map was drawn. */
  readonly count: number;
  /** An own sky dome to reflect instead of Salt's sky. Setting it draws the map at once. */
  sky: Object3D | null;
  paused: boolean;
  /** The dome follow() redraws, or null. */
  readonly following: Object3D | null;
  invalidate(): this;
  update(force?: boolean): boolean;
  /**
   * Reflect an own animated sky dome: sets sky and redraws the map every interval seconds of stage
   * time. A second follow() replaces the first. Returns stop(), which gives back the sky from before
   * and is false when this follow already ended.
   */
  follow(dome: Object3D, options?: RigEnvironmentFollowOptions): () => boolean;
  /** Stop following; false when nothing followed. */
  unfollow(): boolean;
}
/** Members of every rig handle: createStageRig() and attachRig(). */
export interface RigBase {
  readonly stage: Stage;
  readonly scene: Scene;
  /** The current render mode as a property; 'default' without a mode. */
  readonly modeName: RenderModeName | 'default';
  /** Budget events of the Stage: every step down or up and every mode change. Returns the remover. */
  onBudget(listener: (event: BudgetEvent) => void): () => boolean;
  /**
   * Build all shaders before the first frame, including those for the shadow maps; on request the
   * photo passes and extra scenes. Programs linked later count as compiled after warmup.
   * With report: true it resolves to the time each part took in milliseconds.
   */
  warmup(options: RigWarmupOptions & { report: true }): Promise<WarmupReport>;
  warmup(options?: RigWarmupOptions & { report?: false }): Promise<Stage>;
  /** Schedule of all mirrors, portals and camera screens. Its updates time as 'mirrors'. */
  readonly mirrors: MirrorScheduler;
  /**
   * A still through the lens when the lens draws (eco mode and a rig without lens give a plain
   * photo). Resolves with the capturePhoto() result, or the writePhoto() result when sink is given.
   * Loads engine/photo.js on the first call.
   */
  photo(options?: RigPhotoOptions & { sink?: null }): Promise<PhotoCapture>;
  photo(options: RigPhotoOptions & { sink: PhotoSink; type?: 'image/png' }): Promise<PhotoResult>;
  photo(options: RigPhotoOptions & { sink: WritableStream<Uint8Array>; type?: 'image/png' }): Promise<PhotoFile>;
  // Inspection and look-dev. Each loads engine/rig-inspect.js on its first call; a rig that never
  // calls them imports and allocates nothing.
  /** A compact JSON snapshot: mode, scale, look, mood, camera, sun, lens, fog, shadow box, cost, live objects. Sun is null without one. */
  inspect(): Promise<RigInspectReport>;
  /** Live changes without a rebuild or a new shader. Returns what changed and what was ignored. */
  tune(patch: TunePatch): Promise<TuneResult>;
  /** Every check in one list: shader health, ground, inside, sightlines and scale. */
  audit(options?: AuditOptions): Promise<AuditReport>;
  /** Texture units and uniform vectors per linked program, per-material prediction, metal flags, compiles after warmup. */
  shaderHealth(options?: ShaderHealthOptions): Promise<ShaderHealth>;
  /** % clipped, % crushed, mean luminance, hero contrast and top-5 palette of the final picture. */
  lightMeter(options?: LightMeterOptions): Promise<LightMeterReport>;
  /** Can the camera see each subject, and is it inside geometry? */
  sightlines(subjects?: SubjectList | null): Promise<SightlineReport>;
  /** Feet on the ground and size against a 1.72 m adult. */
  scaleAudit(subjects?: SubjectList | null, options?: ScaleAuditOptions): Promise<ScaleAuditReport>;
  /** Snapshot of GPU memory and programs; diff() names what grew. */
  memoryGuard(): Promise<MemoryGuard>;
  /** Top-down floor plan with grid, view cone, outlines and facing arrows (JSON, plus a PNG with a canvas). */
  spatialMap(options?: SpatialMapOptions): Promise<SpatialMap>;
  /** One lit sphere per material in front of the camera, through the lens. */
  materialSwatch(materials: Material | readonly Material[] | Record<string, Material>, options?: MaterialSwatchOptions): Promise<MaterialSwatch>;
  /** Front, right, back and left views of one actor, isolated under the sky and sun. */
  posePreview(actor: PoseSubject, options?: PosePreviewOptions): Promise<PosePreview>;
  /** Visible interactive DOM controls smaller than `min` CSS px (default 24). */
  touchTargets(options?: { min?: number; selector?: string }): Promise<TouchTargetReport>;
  /** Visible interactive DOM controls extending outside the current viewport. */
  offscreenControls(options?: { selector?: string; margin?: number }): Promise<OffscreenControlsReport>;
}

export interface StageRigHandle extends RigBase {
  /** The camera draws layers 0 and SOFT_LAYER (30) in every mode, so soft particles show without the lens too. */
  readonly camera: PerspectiveCamera;
  /** M5: the photoreal audit of this rig and its last pipeline (loads engine/photoreal-audit.js on first call). */
  auditPhotoreal(options?: PhotorealAuditOptions): Promise<PhotorealAuditResult>;
  /** A compact JSON snapshot: mode, scale, look, mood, camera, sun, lens, fog, shadow box, cost, live objects. */
  inspect(): Promise<InspectReport>;
  /** The current render mode. */
  mode(): RenderModeName | 'default';
  /**
   * Select a render mode. 'default' restores the settings from before the first mode. cinema and
   * cinema30 turn on AO, contact shadows and RCAS sharpening 0.3; a lens.sharpness the app set
   * itself is never overwritten.
   */
  mode(name: RenderModeName | 'default'): this;
  readonly modes: RenderModes;
  /** The environment map of the light rig: sky, follow(dome), update(), paused. Null without one. */
  readonly environment: RigEnvironment | null;
  /** Blend between light moods: rig.mood.to('golden-hour', 6). */
  readonly mood: Mood;
  /** Time of the simulated world with pause, slow motion and reverse. */
  readonly clock: WorldClock;
  readonly shadows: ShadowRig;
  readonly lens: LensPass;
  readonly glare: LensGlare;
  readonly sunGlare: { direction: Vector3; color: number; intensity: number };
  readonly shake: CameraShake;
  readonly weather: WeatherCycle;
  readonly rig: LightRig;
  readonly lighting: Lighting;
  readonly air: Atmosphere | MistLayer | null;
  /** Built-in procedural sky dome (already tagged `userData.noWarp = true` and `userData.noSwap = true` automatically!). */
  readonly sky: Object3D;
  /** With shadows 'cascade' this is a Three.js SunLight, which has no target. */
  readonly sun: DirectionalLight;
  readonly hemi: HemisphereLight;
  readonly fog: FogExp2;
  autoSyncLights: boolean;
  readonly look: Record<string, unknown> | null;
  applyLook(name: LookName, opts?: Record<string, unknown>): Record<string, unknown>;
  setSunSide(side?: string, hour?: number | null): { side: string; hour: number; yaw: number };
  /** Auto-fit the sun shadow frustum & target around specific objects (or all castShadow meshes) so distant monuments NEVER silently lose shadows! */
  fitShadows(objects?: Object3D | readonly Object3D[] | null, options?: { margin?: number; minRadius?: number; maxRadius?: number }): { center: [number, number, number]; half: number };
  /** Starts the render loop. Automatically applies `shake.apply(camera, dt)` and `glare.update(...)` after `onFrame(dt, elapsed)` each frame! */
  start(onFrame?: (dt: number, elapsed: number) => void): unknown;
  /** Name and numbers of the world scale of this rig. */
  readonly scale: Readonly<StageScaleSpec & { name: StageScale }>;
  /** The lens height fog takes the fog color of each look. tune({ heightFog: { color } }) turns this off. */
  heightFogFollowsFog: boolean;
  /**
   * A still through the LensPass, so bloom, exposure, grade, vignette and world grades match the live
   * picture (eco mode, which draws without the lens, gives a plain photo with the lens overlays). samples jittered views;
   * aperture and focus give a real lens blur. Needs one tile. Lens overlays draw into it unless
   * overlays: false. rig.warmup({ photo: true }) prepares the first photo.
   */
  photo(options?: RigPhotoOptions & { sink?: null }): Promise<PhotoCapture>;
  photo(options: RigPhotoOptions & { sink: PhotoSink; type?: 'image/png' }): Promise<PhotoResult>;
  photo(options: RigPhotoOptions & { sink: WritableStream<Uint8Array>; type?: 'image/png' }): Promise<PhotoFile>;
  dispose(): void;
}
/** Options of rig.photo(): the photo settings without render (the rig uses its lens). */
export type RigPhotoOptions = Omit<PhotoOptions, 'render'>;
export type StageRig = StageRigHandle;
export type MirrorFloor = MirrorFloorHandle;
export type DoorPortal = DoorPortalHandle;

/** One-line Stage + LensPass + Glare + CameraShake + WeatherCycle + Sky + Lights + calibrated applyLook() setup! */
export function createStageRig(options?: StageRigOptions): StageRigHandle;

export interface AttachRigOptions {
  /**
   * The LensPass of the project, or true: the LensPass in stage.pass, else a new one (hdr, packed)
   * owned by the Stage and set as stage.pass when that is empty. Default: stage.pass when it is a LensPass.
   */
  lens?: LensPass | true | null;
  sun?: Light | null;
  hemi?: HemisphereLight | null;
  /** Default: scene.fog. */
  fog?: Fog | FogExp2 | null;
  /** A LightRig of the project; its environment controller becomes rig.environment. */
  rig?: LightRig | null;
  /** A syncThreeEnvironment() controller. Wins over rig.environment. */
  environment?: ThreeEnvironmentRig | null;
  /**
   * RenderModes of the project, or true: the modes on the Stage, else new ones owned by the Stage
   * and wired to the lens and mirrors like createStageRig(). Default: stage.modes when present.
   */
  modes?: RenderModes | boolean | null;
  /** Select a mode. Needs render modes. */
  mode?: RenderModeName | 'default' | null;
  /** The ?qa=1 guards, as in createStageRig(). Default: true with ?qa=1 in the page URL. */
  qa?: boolean | RigCheckOptions;
  /** Set window.__saltStage and window.__saltRig. Default false. */
  exposeGlobals?: boolean;
}
/**
 * The rig handle of a Stage the project built itself. Members the project does not have are null:
 * sky, look, mood, weather, shadows and scale always; lens, sun, hemi, rig, environment and modes
 * until given.
 */
export interface AttachedRig extends RigBase {
  readonly camera: Camera;
  readonly lens: LensPass | null;
  readonly sun: Light | null;
  readonly hemi: HemisphereLight | null;
  /** The fog given to attachRig(), else scene.fog, or null. */
  readonly fog: Fog | FogExp2 | null;
  readonly rig: LightRig | null;
  readonly environment: RigEnvironment | null;
  readonly modes: RenderModes | null;
  readonly sky: null;
  readonly look: null;
  readonly mood: null;
  readonly weather: null;
  readonly shadows: null;
  readonly scale: null;
  /** The current render mode; 'default' without modes. */
  mode(): RenderModeName | 'default';
  /** Select a render mode. Throws without render modes unless name is 'default'. */
  mode(name: RenderModeName | 'default'): this;
  /**
   * Remove what attachRig() added to the Stage loop (?qa=1 guards, environment follow). The Stage,
   * the project's objects and what lens: true or modes: true built stay. False when already detached.
   */
  detach(): boolean;
}
/**
 * The rig handle for a Stage the project built itself (for example a game with its own lights and
 * passes): inspection, warmup, photo, render modes and budget events as with createStageRig(). Builds
 * no lights; builds a LensPass only with lens: true and render modes only with modes: true. A second
 * call on the same Stage takes the references it names and returns the same handle; on a Stage of
 * createStageRig() it returns that rig.
 */
export function attachRig(stage: Stage, options?: AttachRigOptions): AttachedRig | StageRigHandle;

export interface MirrorFloorOptions {
  size?: number | readonly [number, number];
  y?: number;
  /** Optional Three.js layer (default 2) shown ONLY in the reflection. Pass 0 to disable alternate layer. */
  alternateLayer?: number;
  tint?: number;
  /** Animated concentric raindrop impact rings intensity (0..1). Default 0. */
  rainRings?: number;
  rippleScale?: number;
  /** Size of the reflection image before overscan. Default 640 x 360. */
  width?: number;
  height?: number;
  /** Keep highlights above 1 in the reflection. Default false. */
  hdr?: boolean;
  /** Refreshes per second while the floor is visible. Default 30. */
  refreshHz?: number;
  /** Wider view of the reflection, 1 to 2, so a turning camera finds a valid edge. Default 1.15. */
  overscan?: number;
  /** Reflect only these objects and their children. Skies always stay. Mark an own sky mesh with userData.saltSky = true. */
  only?: Object3D | readonly Object3D[] | null;
  lights?: readonly Light[] | null;
}

export interface MirrorFloorHandle {
  readonly mesh: Mesh;
  readonly planar: PlanarReflection;
  /** Schedule of the reflection: refreshHz, enabled, invalidate(). */
  readonly mirror: MirrorEntry;
  readonly material: ShaderMaterial;
  setRainRings(v: number): this;
  /** Places obj on the alternate reflection-only layer and adds it to stage.scene. */
  addAlternate<T extends Object3D>(obj: T): T;
  dispose(): void;
}

export interface DoorPortalOptions {
  destination: Scene;
  size?: number | readonly [number, number];
  position?: readonly [number, number, number];
  rotationY?: number;
  exitPosition?: readonly [number, number, number];
  /** Default Math.PI so destination objects placed along standard Three.js -Z appear directly inside the doorway. */
  exitYaw?: number;
  frame?: boolean;
  frameColor?: ColorRepresentation;
  frameThickness?: number;
  width?: number;
  height?: number;
  hdr?: boolean;
  /** Refreshes per second while the door is visible. Default 30. */
  refreshHz?: number;
  /** Wider view of the image, 1 to 2. Default 1.12. */
  overscan?: number;
}

export interface DoorPortalHandle {
  readonly group: Group;
  readonly portal: Portal;
  /** Schedule of the view through the door: refreshHz, enabled, invalidate(). */
  readonly mirror: MirrorEntry;
  readonly exit: Object3D;
  setOpen(open: boolean): this;
  dispose(): void;
}

export interface LiveCameraScreenOptions {
  size?: number | readonly [number, number];
  position?: readonly [number, number, number];
  rotationY?: number;
  width?: number;
  height?: number;
  frame?: boolean;
  frameColor?: ColorRepresentation;
  frameThickness?: number;
  tint?: ColorRepresentation;
  /** Optional subtle CRT/surveillance scanline strength 0..1. Default 0. */
  scanlines?: number;
  /** Refreshes per second while the screen is visible. Default 30. */
  refreshHz?: number;
  /** Refresh every N frames instead of refreshHz. Default null. */
  updateEvery?: number | null;
}

export interface LiveCameraScreenHandle {
  readonly group: Group;
  readonly mesh: Mesh;
  readonly material: ShaderMaterial;
  readonly target: WebGLRenderTarget;
  /** Schedule of the feed: refreshHz, enabled, invalidate(). */
  readonly mirror: MirrorEntry;
  readonly camera: PerspectiveCamera | Object3D;
  setCamera(camera: PerspectiveCamera | Object3D): this;
  setEnabled(enabled: boolean): this;
  dispose(): void;
}

export function makeMirrorFloor(stageOrRig: Stage | StageRigHandle | AttachedRig, options?: MirrorFloorOptions): MirrorFloorHandle;
export function makeDoorPortal(stageOrRig: Stage | StageRigHandle | AttachedRig, options: DoorPortalOptions): DoorPortalHandle;
/** Project any live secondary Three.js Camera (CCTV, aerial map, reverse-angle mirror) onto an in-world 3D architectural screen! */
export function makeLiveCameraScreen(stageOrRig: Stage | StageRigHandle | AttachedRig, feedCamera: PerspectiveCamera | Object3D, options?: LiveCameraScreenOptions): LiveCameraScreenHandle;
export {};
