import type { Material, Object3D, ShaderMaterial, Texture, Vector3, Vector4, WebGLCubeRenderTarget, WebGLRenderer, WebGLRenderTarget } from 'three';
import type { ClaimUnitsOptions } from './material-hooks.js';

/** Most slots one atlas can hold. */
export const PROBE_ATLAS_MAX_SLOTS: 16;
/** Perceptual roughness of the four prefiltered levels: 0, 0.25, 0.5, 1. */
export const PROBE_ROUGHNESS: readonly [number, number, number, number];
/** Steps of one slot bake: 6 cube faces and 4 prefilter levels. */
export const PROBE_BAKE_STEPS: 10;
/** Upper end of the RGBA8 fallback encode (stored value v, radiance v * v * 16). */
export const PROBE_LOW_RANGE: number;
/**
 * GLSL of the readers (octahedral encode, tile taps, box projection, influence weights). Define SALT_PROBE_N
 * (slot count) first, and SALT_PROBE_LOW on the RGBA8 path.
 */
export const PROBE_ATLAS_GLSL: string;

export interface ProbeAtlasOptions {
  /** Slots, 1 to 16. Default 8. */
  slots?: number;
  /** Level-0 octahedral tile size in texels, a power of two from 32 to 512. Default 128. */
  tile?: number;
  /** Cube capture face size, a power of two from 16 to 512. Default 128. */
  captureSize?: number;
  /** 'packed' (R11G11B10F, default) or 'half' (RGBA16F). Without EXT_color_buffer_float always RGBA8. */
  precision?: 'packed' | 'half';
  /** GGX importance samples per prefiltered texel, 4 to 256. Default 32. */
  samples?: number;
  /** Capture near plane in metres. Default 0.05. */
  near?: number;
  /** Capture far plane in metres. Default 1000. */
  far?: number;
  /** Layer mask of the capture cameras. Default: Three's default layers (0). */
  layers?: number;
  /** Probe radiance scale. Default 1. */
  intensity?: number;
  /** Default fade margin of a slot in metres. Default 0.5. */
  fade?: number;
  /** Default influence grow of a slot in metres. Default 0. */
  grow?: number;
}

export const PROBE_ATLAS_DEFAULTS: Readonly<Required<Omit<ProbeAtlasOptions, 'layers'>>>;

type Vec3Like = Vector3 | { x: number; y: number; z: number } | readonly [number, number, number] | ArrayLike<number>;

export interface ProbeSlotOptions {
  /** Capture point (world). */
  position: Vec3Like;
  /** Room box for box projection; also the influence box, grown by `grow`. Or give min and max. */
  box?: { min: Vec3Like; max: Vec3Like } | null;
  min?: Vec3Like;
  max?: Vec3Like;
  /** Inner fade margin of the influence weight in metres (> 0). */
  fade?: number;
  /** Influence box = room box grown by this many metres (negative shrinks). Overlap rooms at doorways. */
  grow?: number;
  /** Bake again. Default: true for a new slot or a moved capture point, false for a box change only. */
  bake?: boolean;
}

export interface ProbeMaterialHandle {
  readonly material: Material;
  readonly id: string;
  readonly active: boolean;
  /** Gives the unit back and removes the hook. false when stale or repeated. */
  remove(): boolean;
}

export interface ProbeAtlasUniforms {
  saltProbeAtlas: { value: Texture | null };
  /** x tile, y columns, z 1 / width, w 1 / height. */
  saltProbeGrid: { value: Vector4 };
  /** x reading on (0 or 1), y intensity. */
  saltProbeMix: { value: Vector4 };
  /** Per slot: xyz capture point, w ready. */
  saltProbePos: { value: Vector4[] };
  /** Per slot: xyz box min, w fade margin. */
  saltProbeMin: { value: Vector4[] };
  /** Per slot: xyz box max, w influence grow. */
  saltProbeMax: { value: Vector4[] };
}

export interface ProbeAtlasReport {
  slots: number;
  defined: number;
  ready: number;
  pending: number;
  job: number;
  phase: number;
  tile: number;
  captureSize: number;
  width: number;
  height: number;
  format: 'R11G11B10F' | 'RGBA16F' | 'RGBA8';
  low: boolean;
  roughness: number[];
  samples: number;
  materials: number;
  units: 1;
  bakes: number;
  steps: number;
  bytes: number;
  enabled: boolean;
  disposed: boolean;
}

/** Atlas texel rectangle [x, y, size] of one level tile of one slot. */
export function probeTileRect(tile: number, slot: number, level: number, columns?: number): [number, number, number];

/**
 * Box-projected GGX specular probe atlas: up to 16 slots x 4 prefiltered roughness levels in one
 * octahedral 2D texture, baked in 10 sliced steps per slot, read through a 1-unit material hook that
 * replaces Three's IBL specular radiance after lights_fragment_maps.
 */
export class ProbeAtlas {
  constructor(renderer: WebGLRenderer, options?: ProbeAtlasOptions);
  readonly renderer: WebGLRenderer;
  readonly slots: number;
  readonly tile: number;
  readonly captureSize: number;
  readonly samples: number;
  /** Fade margin in metres a setSlot() without `fade` uses (options.fade). */
  readonly defaultFade: number;
  /** Influence grow in metres a setSlot() without `grow` uses (options.grow). */
  readonly defaultGrow: number;
  readonly columns: number;
  readonly rows: number;
  readonly width: number;
  readonly height: number;
  /** true without EXT_color_buffer_float: RGBA8 atlas with the square-root encode, 8-bit capture. */
  readonly low: boolean;
  readonly atlas: WebGLRenderTarget;
  readonly capture: WebGLCubeRenderTarget;
  readonly materialUniforms: ProbeAtlasUniforms;
  readonly ignore: Set<Object3D>;
  enabled: boolean;
  readonly disposed: boolean;
  /** Completed slot bakes. */
  readonly bakes: number;
  /** Bake steps run. */
  readonly steps: number;
  readonly texture: Texture;
  readonly uniforms: ProbeAtlasUniforms;
  /** Prefilter materials (copy, GGX), for LensPass.warmup. */
  readonly materials: ShaderMaterial[];
  readonly format: 'R11G11B10F' | 'RGBA16F' | 'RGBA8';
  /** Video memory of the atlas and the capture cube. */
  readonly bytes: number;
  /** Steps left before every dirty slot is baked. */
  readonly pending: number;
  readonly applied: Material[];
  setSlot(index: number, options: ProbeSlotOptions): this;
  clearSlot(index: number): this;
  /** Bake slot `index` again, or every defined slot. */
  invalidate(index?: number): this;
  exclude(...objects: Object3D[]): this;
  include(...objects: Object3D[]): this;
  enable(flag?: boolean): this;
  setIntensity(value: number): this;
  /** Up to `steps` bake steps (a cube face or a prefilter level each). Returns the steps done. Allocation free. */
  bakeStep(scene: Object3D, steps?: number): number;
  /** Bake every dirty slot (or slot `index`) completely now, at load. Returns the steps done. */
  bake(scene: Object3D, index?: number): number;
  apply(material: Material, options?: ClaimUnitsOptions): ProbeMaterialHandle;
  remove(material: Material): boolean;
  unapply(material: Material): boolean;
  report(): ProbeAtlasReport;
  dispose(): void;
}

export function createProbeAtlas(renderer: WebGLRenderer, options?: ProbeAtlasOptions): ProbeAtlas;
