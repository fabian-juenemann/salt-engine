import type { Material, Object3D, Mesh, Camera, WebGLRenderer, Scene } from 'three';
import type { PhotorealM2Pipeline, PhotorealPipelineReport } from './photoreal-m2.js';
import type { Stage } from './runtime.js';
import type { LensPass } from './lens.js';

export const PHOTOREAL_AUDIT_LIMITS: Readonly<{ units: number; gpuMeanMs: number; gpuP95Ms: number; textureSize: number }>;
export const GROUND_CONTACT_DEFAULTS: Readonly<{ maxGap: number; maxSink: number; minFootprint: number }>;

/** A rig with a pipeline, a stage rig (its last pipeline is found), or the parts themselves. */
export type PhotorealAuditTarget = {
  pipeline?: PhotorealM2Pipeline | null;
  scene?: Object3D;
  camera?: Camera;
  renderer?: WebGLRenderer;
  stage?: Stage;
  lens?: LensPass | null;
  rig?: { stage?: Stage; scene?: Object3D; camera?: Camera; lens?: LensPass | null; sky?: Object3D | null } | null;
  sky?: Object3D | null;
};

export interface PhotorealAuditIssue {
  code: 'units' | 'units-unknown' | 'shader-health' | 'blend-hair' | 'pipeline' | 'output' | 'prepass' |
    'taau' | 'skipped' | 'reason' | 'hook-order' | 'late-compiles' | 'telemetry' | 'gpu-mean' | 'gpu-p95' | 'uncompressed' |
    'relief-without-arm' | 'ground-floating' | 'ground-sunken' | 'ground-input';
  message: string;
  /** units: the counted total, the 14-unit cap, the worst material and its parts. */
  total?: number;
  cap?: number;
  worstMaterial?: string;
  parts?: Record<string, number> | null;
  material?: string;
  object?: Object3D | string;
  [key: string]: unknown;
}

export interface GroundContactOptions {
  /** A flat ground height; null finds the ground. */
  groundY?: number | null;
  /** The meshes that make the ground; null finds them (userData.saltGround, then large flat meshes). */
  groundMeshes?: Iterable<Mesh> | null;
  /** Largest gap in metres before an object floats (default 0.02). */
  maxGap?: number;
  /** Largest depth in metres before an object is sunken (default 0.05). */
  maxSink?: number;
  /** Objects smaller than this in every axis are not judged (default 0.05 m). */
  minFootprint?: number;
  /** The objects to check (default the children of the scene). */
  objects?: Iterable<Object3D> | null;
  /** Objects to leave out. */
  skip?: Iterable<Object3D>;
}

export interface GroundContactIssue {
  object: Object3D;
  name: string;
  kind: 'floating' | 'sunken';
  gapMeters: number;
  sinkMeters?: number;
  boxMinY: number;
  groundY: number;
  /** Rays (of 5) that hit a support; 0 means the fallback ground height. */
  rays: number;
  /** The instance of an InstancedMesh (each instance is judged on its own). */
  instance?: number;
}

export interface GroundContactResult {
  ok: boolean;
  checked: number;
  grounded: number;
  issues: GroundContactIssue[];
  groundY: number | null;
  source: 'saltGround' | 'plane' | 'fallback' | 'option' | 'groundY';
  /** Input problems; the check never throws. */
  errors: string[];
  /** Meshes whose box or rays could not be read (an empty or unbound SkinnedMesh, a broken geometry). */
  unchecked: { name: string; reason: string }[];
}

export interface PhotorealAuditOptions {
  /** Ground contact findings as errors instead of warnings. */
  strictGround?: boolean;
  /** checkGroundContact options, or false to skip the check. */
  ground?: GroundContactOptions | false;
  /** Live numbers: programs compiled after warmup and GPU frame times in ms; each finite and >= 0 (else a 'telemetry' error). */
  telemetry?: { lateCompiles?: number; gpuMeanMs?: number; gpuP95Ms?: number } | null;
  /** false skips the program count of rig-inspect.js. */
  shaderHealth?: boolean;
  /** Whether the lens resolves temporally (default: lens.temporal.enabled). */
  temporal?: boolean;
  /** Audit this scene instead of the target's (materials, shader health, ground). */
  scene?: Object3D;
  skip?: Iterable<Object3D>;
}

export interface PhotorealAuditResult {
  pass: boolean;
  errors: PhotorealAuditIssue[];
  warnings: PhotorealAuditIssue[];
  unitUsage: { cap: number; worst: number; worstMaterial: string | null; materials: number; compiledAfterWarmup?: string[] | null };
  groundContact: GroundContactResult | null;
  pipeline: PhotorealPipelineReport | null;
}

export interface ClayAuditOptions {
  /** Linear sRGB albedo, default 0.18. */
  albedo?: number;
  roughness?: number;
  /** false hides the sky meshes and fills the background with the clay grey for the frame. */
  preserveBackground?: boolean;
  /** Hide transparent meshes for the frame (points, sprites and lines are always hidden). */
  hideTransparent?: boolean;
}

export interface ClayAuditResult {
  rendered: true;
  albedo: number;
  roughness: number;
  canvas: HTMLCanvasElement | OffscreenCanvas | null;
  width: number;
  height: number;
}

export interface PhotorealAudit {
  readonly target: PhotorealAuditTarget | null;
  readonly last: PhotorealAuditResult | null;
  run(options?: PhotorealAuditOptions): Promise<PhotorealAuditResult>;
  checkUnits(): Promise<PhotorealAuditResult['unitUsage'] & { errors: PhotorealAuditIssue[] }>;
  log(result?: PhotorealAuditResult | null, sink?: { log(text: string): void } | null): string;
  dispose(): void;
}

/** True for hair drawn with BLEND (transparent and not alpha-hashed). Glass and eyes never count. */
export function isBlendHair(material: Material, object?: Object3D | null): boolean;

/** Objects that float above or sink into the ground. CPU only, deterministic, never throws. */
export function checkGroundContact(scene: Object3D, options?: GroundContactOptions): GroundContactResult;

/**
 * One isolated frame in matte linear grey (scene.overrideMaterial) with renderer.render and the sun
 * casting shadows; the stage does not draw (no tasks, no lens passes). Restored in a finally block,
 * then the lens history is cut.
 */
export function renderClayAuditFrame(
  rig: { scene?: Scene; stage?: Stage; renderer?: WebGLRenderer; camera?: Camera; sun?: Object3D | null; lens?: LensPass | null },
  options?: ClayAuditOptions | null
): ClayAuditResult;

/** Hard errors and warnings of a photoreal30 frame. */
export function auditPhotoreal(target: PhotorealAuditTarget, options?: PhotorealAuditOptions): Promise<PhotorealAuditResult>;

/** A reusable audit bound to one target. */
export function createPhotorealAudit(options?: PhotorealAuditOptions & { target?: PhotorealAuditTarget | null }): PhotorealAudit;
