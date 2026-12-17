import type { Camera, DirectionalLight, Material, Matrix4, Object3D, Scene, Texture, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget } from 'three';
import type { ClaimUnitsOptions } from './material-hooks.js';

/** Layer of the dynamic casters. addDynamic() enables it; the dynamic camera sees only this layer. */
export const SUN_DYNAMIC_LAYER: 29;
/** Layer of the static casters during one static draw only. Reserved: keep scene content off it. */
export const SUN_STATIC_LAYER: 28;
/** Most capsules a frame can hold. */
export const SUN_MAX_CAPSULES: 16;

export interface SunShadowOptions {
  /** Size of one static cascade tile (power of two). Default 2048. */
  staticSize?: number;
  /** Static cascades, 1 or 2 (side by side in one atlas). Default 2. */
  cascades?: 1 | 2;
  /** Radius of the near static cascade in metres. Default 48. */
  near?: number;
  /** Radius of the far static cascade in metres. Default 400. */
  far?: number;
  /** Half depth of every shadow camera along the sun in metres. Default 600. */
  depthRange?: number;
  /** Size of the dynamic map (power of two). Default 1024. */
  dynamicSize?: number;
  /** Radius of the dynamic map in metres; its centre sits half a radius ahead of the camera. Default 24. */
  dynamicRadius?: number;
  /** Angular diameter of the sun disc in degrees (penumbra). Default 0.53. */
  sunAngle?: number;
  /** PCSS blocker search taps, 1 to 8. Default 6. */
  blockerTaps?: number;
  /** PCSS filter taps, 1 to 16. Default 10. */
  filterTaps?: number;
  /** Largest blocker distance in metres the search covers. Default 12. */
  maxBlocker?: number;
  /** Constant depth bias in metres. Default 0.03. */
  bias?: number;
  /** Normal offset in shadow texels. Default 1.5. */
  normalBias?: number;
  /** Sun turn in degrees that invalidates the static cascades. Default 0.05. */
  moveThreshold?: number;
  /** Camera travel, as a share of a cascade radius, that invalidates that cascade. Default 0.25. */
  leaveFraction?: number;
  /** Static cascades that may redraw in one frame once each was drawn once. Default 1. */
  slice?: number;
  /** Half angle of the soft capsule penumbra in degrees. Default 4. */
  capsuleSoftness?: number;
  /** Distance in metres over which a capsule shadow fades out. Default 6. */
  capsuleRange?: number;
  /** Layer mask of the static draw. Default 1 (layer 0). */
  layers?: number;
}

export const SUN_SHADOW_DEFAULTS: Readonly<Required<SunShadowOptions>>;

/**
 * GLSL for readers. Merge shadows.uniforms. saltSunVisibility(P, N, noise, capsules) returns the sun visibility
 * at world point P with world normal N: min(static, dynamic) times the capsule term when capsules > 0.5.
 */
export const SUN_SHADOW_GLSL: string;

export interface SunShadowCapsule { a: Vector3; b: Vector3; radius: number }

export interface SunShadowStats {
  frame: number; staticDraws: number; dynamicDraws: number; invalidations: number;
  lastReason: 'sun' | 'camera' | 'invalidate' | null; lastCascade: number;
}

export interface SunShadowHandle {
  readonly material: Material;
  readonly id: string;
  readonly active: boolean;
  remove(): boolean;
}

export interface SunShadowReport extends SunShadowStats {
  cascades: number; staticSize: number; dynamicSize: number; atlas: [number, number]; valid: boolean[];
  dynamicCasters: number; capsules: number; bytes: number;
}

export class SunShadows {
  constructor(renderer: WebGLRenderer, options?: SunShadowOptions);
  readonly renderer: WebGLRenderer;
  readonly options: Readonly<Required<SunShadowOptions>>;
  readonly cascadeCount: number;
  readonly staticSize: number;
  readonly dynamicSize: number;
  readonly radii: readonly number[];
  readonly reversed: boolean;
  readonly staticTarget: WebGLRenderTarget;
  readonly dynamicTarget: WebGLRenderTarget;
  /** The static atlas and the dynamic map (depth textures). */
  readonly maps: Texture[];
  readonly staticTexture: Texture;
  readonly dynamicTexture: Texture;
  /** World to tile uv and depth of static cascade 0, 1 and the dynamic map. */
  readonly matrices: Matrix4[];
  /** Per map: world width, depth span, active (0 or 1), atlas tile. */
  readonly cascades: Vector4[];
  /** Unit direction towards the sun, world space. */
  readonly direction: Vector3;
  readonly uniforms: Record<string, { value: unknown }>;
  readonly stats: SunShadowStats;
  readonly capsuleCount: number;
  readonly dynamicCount: number;
  readonly bytes: number;
  readonly disposed: boolean;
  /** True when static cascade i holds a current drawing. */
  valid(index?: number): boolean;
  setSun(value: Vector3 | DirectionalLight): this;
  /** Mark all static cascades (or one) invalid. They redraw on the next update(). */
  invalidate(index?: number): this;
  addDynamic(object: Object3D): this;
  removeDynamic(object: Object3D): this;
  setCapsule(index: number, a: Vector3, b: Vector3, radius: number): this;
  setCapsuleCount(count: number): this;
  setCapsules(list: readonly SunShadowCapsule[]): this;
  /** Blocker and filter taps (quality ladder). Uniform write, no recompile. */
  setTaps(blocker: number, filter: number): this;
  /** Redraw invalid static cascades (time-sliced) and the dynamic map. Returns the number of draws. */
  update(scene: Scene, camera: Camera, light?: Vector3 | DirectionalLight | null): number;
  /** Claim the 2 units of the forward fallback under the cap. Returns the new total. */
  claimUnits(material: Material, options?: ClaimUnitsOptions): number;
  /** Forward fallback without a visibility buffer (2 units): sun direct light times the shadow visibility. */
  bind(material: Material, options?: ClaimUnitsOptions): SunShadowHandle;
  report(): SunShadowReport;
  dispose(): void;
}

export function createSunShadows(renderer: WebGLRenderer, options?: SunShadowOptions): SunShadows;
