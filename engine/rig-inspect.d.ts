import type { ColorRepresentation, Material, Object3D, Vector3 } from 'three';
import type { LookName } from './looks.js';
import type { AttachedRig, StageRigHandle } from './staging.js';

/** A rig of createStageRig() or attachRig(). Checks that need a member the rig lacks skip it. */
export type InspectRig = StageRigHandle | AttachedRig;
/** Options of audit(), shaderHealth() and the ?qa=1 check. */
export interface RigCheckOptions {
  /** The project lights metal its own way (own cube maps, own shader): no metal-without-environment flag. */
  customEnvironment?: boolean;
  /** Materials (by name or object) whose metal and texture-unit checks are skipped. */
  ignoreMaterials?: readonly (string | Material)[] | null;
}
export interface ShaderHealthOptions extends RigCheckOptions {
  /** Predict texture units per material with textureUnits(). Default true. */
  predict?: boolean;
}
export interface AuditOptions extends RigCheckOptions {
  subjects?: SubjectList | null;
}

/** Height of the reference adult in meters, used by scaleAudit(). */
export declare const HUMAN_HEIGHT: number;
/** QA limit: more fragment texture units than this is a problem. */
export declare const QA_UNIT_LIMIT: number;

export type SaltKind = 'water' | 'crowd' | 'person' | 'actor' | 'hands' | 'tracks' | 'window';
export interface DiscoveredObject {
  readonly object: Object3D;
  /** userData.saltKind, or the kind of a known engine name (SaltOceanPlane, Person, Crowd, Hands). */
  readonly kind: SaltKind | string;
  /** userData.saltHandle: the live handle with setters, when the object has one. */
  readonly handle: unknown;
}
/** Objects that carry userData.saltKind or a known engine name. Does not descend into a found object. */
export function discover(root: Object3D | null | undefined): DiscoveredObject[];

export type InspectVector = [number | null, number | null, number | null];
export interface CameraPose {
  position: InspectVector;
  direction: InspectVector;
  /** The point 10 m ahead. */
  target: InspectVector;
  fov: number | null;
  near: number | null;
  far: number | null;
  aspect: number | null;
}
export interface TimingSpread {
  p50: number | null;
  p95: number | null;
  samples: number;
}
export interface InspectSun {
  direction: InspectVector;
  elevation: number | null;
  azimuth: number | null;
  intensity: number | null;
  color: string;
}
export interface InspectReport {
  mode: string;
  scale: string | null;
  look: string | null;
  mood: { name: string | null; active: boolean; progress: number | null } | null;
  camera: CameraPose;
  sun: InspectSun;
  lens: {
    active: boolean; exposure: number | null; bloom: number | null; focus: number | null; aperture: number | null;
    grade: { contrast: number | null; saturation: number | null; warmth: number | null; vignette: number | null } | null;
    temporal: boolean;
  } | null;
  fog: { density: number | null; color: string } | null;
  heightFog: Record<string, number | boolean | string | InspectVector | null> | null;
  ao: Record<string, number | boolean | string | InspectVector | null> | null;
  contactShadows: Record<string, number | boolean | string | InspectVector | null> | null;
  shadowBox: { mode: string | null; half: number | null; distance: number | null; mapSize: number | null };
  render: {
    width: number; height: number; outputWidth: number; outputHeight: number; scale: number | null;
    draws: number; triangles: number; programs: number | undefined; geometries: number; textures: number;
  };
  timing: { fps: number | null; frame: TimingSpread | null; cpu: TimingSpread | null; gpu: TimingSpread | null };
  objects: { kind: string; name: string; visible: boolean; position: InspectVector; handle: boolean }[];
  counts: Record<string, number>;
}
/** inspect() of any rig: a rig from attachRig() may have no sun. */
export interface RigInspectReport extends Omit<InspectReport, 'sun'> {
  /** Null for a rig without a sun. */
  sun: InspectSun | null;
}
/** A compact JSON snapshot: mode, scale, look, mood, camera, sun, lens, fog, shadow box, cost, live objects. */
export function inspect(rig: StageRigHandle): Promise<InspectReport>;
export function inspect(rig: InspectRig): Promise<RigInspectReport>;

export type InspectPoint = readonly [number, number, number] | Vector3 | { x: number; y: number; z: number };
export interface TunePatch {
  /**
   * The authored lens exposure. The light studio of the look and the night guard apply their
   * correction on top each frame (as for any value a maker writes), so inspect() shows the result.
   */
  exposure?: number;
  bloom?: number;
  /** Authored grade values; the light studio corrections apply on top, as for exposure. */
  grade?: { contrast?: number; saturation?: number; warmth?: number; vignette?: number };
  /** A density, or density and color. */
  fog?: number | { density?: number; color?: ColorRepresentation };
  /** Fields of lens.heightFog. Setting color stops the rig from copying the fog color into it. */
  heightFog?: { enabled?: boolean; density?: number; falloff?: number; base?: number; color?: ColorRepresentation; sunGlow?: number; maxOpacity?: number };
  ao?: { enabled?: boolean; radius?: number; intensity?: number; bias?: number };
  contactShadows?: { enabled?: boolean; strength?: number; length?: number };
  /** Degrees. The day sun of the weather reaches about 2 to 59 degrees elevation. */
  sun?: { elevation?: number; azimuth?: number };
  /** A look name (instant), or a look with a blend time in seconds. */
  mood?: LookName | { look?: LookName; name?: LookName; seconds?: number };
  /** Strength 0..1, direction in degrees (0 blows towards +X, 90 towards +Z). */
  wind?: number | { strength?: number; direction?: number };
  /** Through setWaves / setFoam / setTint of each water's saltHandle. */
  ocean?: { waves?: number; foam?: number; tint?: ColorRepresentation };
  water?: { waves?: number; foam?: number; tint?: ColorRepresentation };
  camera?: { position?: InspectPoint; target?: InspectPoint; fov?: number; near?: number; far?: number };
}
export interface TuneResult {
  /** Every value that changed, with the value before and after. */
  changed: Record<string, { from: unknown; to: unknown }>;
  /** "key: reason" for every part of the patch that did nothing. */
  ignored: string[];
}
/** Live changes without a rebuild. Only uniforms and plain values change, so no shader links. */
export function tune(rig: InspectRig, patch?: TunePatch): Promise<TuneResult>;

export interface ProgramHealth {
  /** The program name, else the name or type of a material using it. Never empty. */
  name: string;
  /** Fragment texture units, from the active uniforms of the linked program. */
  units: number;
  /** Fragment uniform vectors (unpacked), from the active uniforms. */
  vectors: number;
  uniforms: number;
  /** false when the fragment source was not readable, so vertex-only uniforms count too. */
  exact: boolean;
}
export interface MaterialHealth {
  name: string;
  owner: string;
  program: string | null;
  units: number | null;
  vectors: number | null;
  /** textureUnits() of material-hooks.js; null with predict: false. */
  predicted: number | null;
  parts: Record<string, number> | null;
  metal?: boolean;
  /** Named in ignoreMaterials: no metal or texture-unit check. */
  ignored?: boolean;
  /** The material itself; not enumerable, so JSON reports leave it out. */
  readonly material?: Material;
}
export interface ShaderHealth {
  limits: { units: number; vectors: number };
  programs: ProgramHealth[];
  materials: MaterialHealth[];
  flags: { code: 'metal-without-environment'; material: string; object: string }[];
  worst: { name: string; units: number; vectors: number } | null;
  /** Programs linked after rig.warmup(), or null without a warmup. */
  compileDelta: number | null;
  /** Their names (never empty), or null without a warmup. */
  compiledAfterWarmup: string[] | null;
  predictor: 'textureUnits' | null;
}
/**
 * Per linked program: fragment texture units and uniform vectors. Per material: its program and the
 * textureUnits() prediction. Flags metal without an environment (unless customEnvironment or
 * ignoreMaterials) and names the programs linked after warmup.
 */
export function shaderHealth(rig: InspectRig, options?: ShaderHealthOptions): Promise<ShaderHealth>;

/** Objects, object names, or handles with .object / .root. Default: window.__saltSubjects, then every person, actor, crowd and hands. */
export type SubjectList = Object3D | string | { object: Object3D } | { root: Object3D } |
  readonly (Object3D | string | { object: Object3D } | { root: Object3D })[];
export interface SightlineReport {
  camera: InspectVector;
  /** At least 5 of 6 axis rays from the eye meet the back of a one-sided surface. */
  inside: boolean;
  enclosed: number;
  by: string | null;
  subjects: {
    name: string; kind: string | null; distance: number | null; inFrustum: boolean; visible: boolean;
    blocker: string | null; blockerDistance: number | null; screen: [number | null, number | null];
  }[];
  missing: string[];
}
export function sightlines(rig: InspectRig, subjects?: SubjectList | null): Promise<SightlineReport>;

export interface ScaleAuditOptions {
  /** Reference height in meters. Default 1.72. */
  human?: number;
  /** Allowed relative deviation for people and actors. Default 0.2. */
  tolerance?: number;
  /** Feet may float or sink this much, in meters. Default 0.05. */
  gap?: number;
}
export interface ScaleAuditRow {
  name: string;
  kind: string | null;
  empty?: true;
  height?: number | null;
  width?: number | null;
  depth?: number | null;
  feetY?: number | null;
  groundY?: number | null;
  /** feetY - groundY. */
  gap?: number | null;
  humanRatio?: number | null;
  human?: boolean;
  flags: ('floating' | 'sunk' | 'scale')[];
}
export interface ScaleAuditReport {
  human: number;
  subjects: ScaleAuditRow[];
  problems: number;
  missing: string[];
}
export function scaleAudit(rig: InspectRig, subjects?: SubjectList | null, options?: ScaleAuditOptions): Promise<ScaleAuditReport>;

export interface LightMeterOptions {
  /** Width of the metered picture. Default 192. Height follows the aspect. */
  width?: number;
  height?: number | null;
  /** The subject for the figure-ground contrast. Default: the first subject. */
  hero?: SubjectList | null;
  /** A channel at this 8-bit value or above counts as clipped. Default 254. */
  clip?: number;
  /** Luma at this 8-bit value or below counts as crushed. Default 4. */
  crush?: number;
  signal?: AbortSignal;
}
export interface LightMeterReport {
  width: number;
  height: number;
  /** Percent of pixels. */
  clipped: number | null;
  crushed: number | null;
  /** Mean linear relative luminance of the final picture. */
  meanLuminance: number | null;
  hero: { name: string; onScreen: boolean; rect?: [number, number, number, number]; inside?: number | null; around?: number | null; ratio?: number | null; ev?: number | null } | null;
  palette: { hex: string; share: number | null }[];
}
export function lightMeter(rig: InspectRig, options?: LightMeterOptions): Promise<LightMeterReport>;

export interface MemoryCount {
  geometries: number;
  textures: number;
  programs: number;
}
export interface MemoryDiff {
  before: MemoryCount;
  now: MemoryCount;
  delta: MemoryCount;
  newPrograms: string[];
  /** Plain-language notes for everything that grew. */
  leaks: string[];
}
export interface MemoryGuard {
  readonly before: MemoryCount;
  diff(): MemoryDiff;
}
export function memoryGuard(rig: InspectRig): Promise<MemoryGuard>;

export interface SpatialMapOptions {
  /** Pixels of the square plan. Default 512. */
  size?: number;
  /** Meters around the content. Default 4. */
  margin?: number;
  subjects?: SubjectList | null;
  /** Most objects on the plan. Default 64. */
  limit?: number;
  /** false: JSON only, no render. */
  render?: boolean;
  signal?: AbortSignal;
}
export interface SpatialMap {
  size: [number, number];
  bounds: { minX: number | null; maxX: number | null; minZ: number | null; maxZ: number | null };
  metersPerPixel: number | null;
  /** Grid step in meters. */
  grid: number;
  camera: { x: number | null; y: number | null; z: number | null; heading: number | null; fov: number | null; cone: [number | null, number | null][] };
  objects: {
    name: string; kind: string | null; center: [number | null, number | null];
    box: [number | null, number | null, number | null, number | null] | null; height: number | null;
    /** Degrees of the object's +Z, 0 = +Z, 90 = +X. */
    facing: number | null;
    arrow: [number | null, number | null][];
  }[];
  /** PNG of the plan with grid, view cone, outlines and arrows; null without a canvas (Node). */
  dataURL: string | null;
}
export function spatialMap(rig: InspectRig, options?: SpatialMapOptions): Promise<SpatialMap>;

export interface LookDevPicture {
  width: number;
  height: number;
  /** Top-down sRGB RGBA. */
  data: Uint8ClampedArray;
  /** PNG, or null without a canvas. */
  dataURL: string | null;
}
export interface MaterialSwatchOptions {
  /** Pixels per cell. Default 160. */
  size?: number;
  columns?: number;
  samples?: number;
  /** Through the live lens (bloom, grade). Default true. */
  lens?: boolean;
  signal?: AbortSignal;
}
export interface MaterialSwatch extends LookDevPicture {
  cells: { name: string; x: number; y: number; size: number }[];
}
export function materialSwatch(rig: InspectRig, materials: Material | readonly Material[] | Record<string, Material>,
  options?: MaterialSwatchOptions): Promise<MaterialSwatch>;

export interface PosePreviewOptions {
  /** Pixels per view. Default 256. */
  size?: number;
  samples?: number;
  /** Through the live lens. Default false. */
  lens?: boolean;
  signal?: AbortSignal;
}
export interface PosePreview extends LookDevPicture {
  views: { angle: number; x: number }[];
  subject: { name: string; size: InspectVector };
}
export type PoseSubject = Object3D | { object: Object3D } | { root: Object3D } | { group: Object3D } | { mesh: Object3D };
export function posePreview(rig: InspectRig, actor: PoseSubject, options?: PosePreviewOptions): Promise<PosePreview>;

export interface QaProblem {
  code: 'metal-without-environment' | 'camera-below-ground' | 'texture-units' | 'camera-inside' |
    'subject-hidden' | 'subject-floating' | 'subject-sunk' | 'subject-scale';
  message: string;
}
export interface AuditReport {
  ok: boolean;
  problems: QaProblem[];
  worstUnits: number | null;
  compileDelta: number | null;
  subjects: number;
}
/**
 * Every check in one list: shader health, ground, inside, sightlines and scale. customEnvironment
 * skips the metal check; ignoreMaterials skips the checks of those materials.
 */
export function audit(rig: InspectRig, options?: AuditOptions): Promise<AuditReport>;
/** The ?qa=1 check: metal without environment, camera below ground, materials over 15 units. One console warning. */
export function qaCheck(rig: InspectRig, options?: RigCheckOptions): Promise<QaProblem[]>;
export interface QaLateCompileOptions {
  /** Most names in the warning; the rest are counted. Default 8. */
  limit?: number;
}
/**
 * The ?qa=1 compile guard: one console.warn starting [SALT-QA] that names the programs linked since
 * the last rig.warmup() which no earlier call named. Each stalled a frame. Programs stage.reveal()
 * compiled are not late. Returns those names, empty when there are none or before the first warmup. The rig calls it a moment after its program count grows.
 */
export function qaLateCompiles(rig: InspectRig, options?: QaLateCompileOptions): string[];

export interface TouchTargetReport {
  ok: boolean;
  min: number;
  checked: number;
  tooSmall: Array<{ tag: string; id: string | null; text: string; width: number; height: number }>;
}
export function touchTargets(rig: InspectRig, options?: { min?: number; selector?: string }): TouchTargetReport;

export interface OffscreenControlsReport {
  ok: boolean;
  viewport: { width: number; height: number };
  checked: number;
  offscreen: Array<{ tag: string; id: string | null; text: string; left: number; top: number; right: number; bottom: number }>;
}
export function offscreenControls(rig: InspectRig, options?: { selector?: string; margin?: number }): OffscreenControlsReport;
