import type { Camera, Material, Matrix4, Object3D, Scene, Texture, WebGLRenderer, WebGLRenderTarget } from 'three';
import type { RenderSortItem } from './runtime.js';

export interface PrepassOptions {
  /** Write the normal image (octahedral view-space normal, roughness, class in RGBA8). Always on since Salt 2.0. */
  normals?: boolean;
  /** Write screen-space velocity (RG16F, needs EXT_color_buffer_float). Default true. */
  velocity?: boolean;
  /** Initial size in pixels. Defaults to the renderer drawing buffer size. */
  size?: { x: number; y: number };
  /** Depth texture to share, for example the main target's. Default: the prepass owns a D24 one. */
  depthTexture?: Texture | null;
  /** Opaque sort of the prepass draw. Default frontToBack. */
  sort?: ((a: RenderSortItem, b: RenderSortItem) => number) | null;
}

/** Material classes in the 2-bit field of the normal image. */
export const PREPASS_CLASS: Readonly<{ dielectric: 0; metal: 1; foliage: 2; actor: 3; skin: 3 }>;
/** Built-in material types the prepass mirrors. Everything else draws as before with LEQUAL. */
export const PREPASS_TYPES: readonly string[];
/** GLSL to decode the normal image: saltUnpackNormal(texel) (xyz normal, w roughness), saltClassOf(texel), saltOctOf, saltOctDecode. */
export const PREPASS_GLSL: string;

/** Bytes of one normal texel, exactly as the shader packs them: [r, g, b, a]. */
export function packNormal(x: number, y: number, z: number, rough?: number, cls?: number): [number, number, number, number];
export function unpackNormal(bytes: ArrayLike<number>): { x: number; y: number; z: number; rough: number; cls: number };
/** Why a material cannot be prepassed, or null. Checks the live state. */
export function prepassReason(material: Material | null | undefined): string | null;
/** Why one object cannot be prepassed, or null. Its materials are checked separately. */
export function prepassObjectReason(object: Object3D | null | undefined): string | null;

export interface PrepassStats {
  frame: number; objects: number; excluded: number; equal: number; leq: number;
  movers: number; approximate: number; variants: number;
  /** Color attachments the last draw wrote: 2 with velocity, 1 on a frame without movers (or without velocity), 0 without a draw. */
  buffers: number;
  reasons: Record<string, number>;
}

export interface PrepassReport {
  frame: number;
  /** Objects drawn by the prepass this frame. */
  objects: number;
  /** Objects skipped with a reason. */
  excluded: number;
  /** Materials drawn EQUAL in the main pass, and materials left at LEQUAL. */
  equal: number;
  leq: number;
  movers: number;
  /** Movers whose velocity is approximate (skinned, morphed or several materials). */
  approximateMovers: number;
  variants: number;
  materials: number;
  /** Reasons of the excluded objects and materials this frame, with counts. */
  reasons: Record<string, number>;
  velocity: boolean;
  /** Color attachments the last draw wrote (see PrepassStats.buffers). */
  buffers: number;
  /** The last frame saw a visible transmissive object, so the main pass kept LEQUAL. */
  transmission: boolean;
  width: number;
  height: number;
  viewWidth: number;
  viewHeight: number;
}

export interface Prepass {
  readonly depthTexture: Texture;
  readonly normalTexture: Texture | null;
  readonly velocityTexture: Texture | null;
  readonly renderer: WebGLRenderer;
  readonly target: WebGLRenderTarget;
  /** True when velocity is written. */
  readonly velocity: boolean;
  /** Why a requested part is missing ('velocity needs EXT_color_buffer_float'), or null. */
  readonly reason: string | null;
  readonly ownsDepth: boolean;
  readonly width: number;
  readonly height: number;
  /** Active view in texels (subrect). */
  readonly view: { readonly x: number; readonly y: number };
  sort: ((a: RenderSortItem, b: RenderSortItem) => number) | null;
  /** Opaque sort restored after the prepass draw. null is Three's default. */
  mainSort: ((a: RenderSortItem, b: RenderSortItem) => number) | null;
  /** Opaque sort of the main pass while it draws EQUAL. Default null: Three's order by material. */
  equalSort: ((a: RenderSortItem, b: RenderSortItem) => number) | null;
  /** False skips the draw: render() leaves drawn false. */
  enabled: boolean;
  /** True when the last render() wrote depth for the main pass. False also when no object could be prepassed. */
  readonly drawn: boolean;
  /**
   * True when the last render() saw a visible material with transmission > 0. Three's transmission pass
   * redraws the opaque objects into its own cleared depth, so beginMain() then keeps LEQUAL and depth writes.
   */
  readonly transmission: boolean;
  readonly frame: number;
  readonly stats: Readonly<PrepassStats>;
  /** Allocate at width x height (the main target size when the depth is shared). Resets the view and the scissor test. */
  resize(x: number, y: number): this;
  /** Render into the lower left w x h corner without reallocation (viewport, scissor and scissorTest). */
  setView(x: number, y: number): this;
  setSubrect(x: number, y: number): this;
  /** Camera cut: every known object restarts from its current world matrix, so no velocity crosses the cut. */
  cut(): this;
  /**
   * Draw the prepass. now and prev are the unjittered view-projection matrices of this and the last
   * frame (velocity). World matrices must be current. Visible LOD objects switch their level first.
   * Draws nothing when no object can be prepassed; writes only the normal image on a frame without movers.
   */
  render(scene: Scene, camera: Camera, now?: Matrix4 | null, prev?: Matrix4 | null): this;
  /**
   * Switch this frame's prepassed materials to EQUAL without depth writes and the sort to equalSort. Returns
   * their number; 0 and no change on a transmission frame.
   */
  beginMain(): number;
  /** Restore LEQUAL, depth writes and mainSort. Call also when the main draw throws. */
  endMain(): void;
  readonly equalMaterials: readonly Material[];
  /**
   * Hook the materials of a scene and create their variants. Returns the materials a compile must cover.
   * A tracked material that is disposed drops its variants, its invariant hook and its state.
   */
  materials(scene: Object3D): Material[];
  /**
   * Link the main (invariant) and prepass programs of a scene without drawing. Excluded materials are not
   * compiled for the prepass target. options.main false skips the main programs (the caller compiles them).
   * Restores the render target, cube face and mip level.
   */
  compile(scene: Object3D, camera: Camera, mainTarget?: WebGLRenderTarget | null, targetScene?: Scene | null,
    options?: { main?: boolean }): Promise<unknown>;
  report(): PrepassReport;
  dispose(): void;
}

export class Prepass {
  constructor(renderer: WebGLRenderer, options?: PrepassOptions);
}

export function createPrepass(renderer: WebGLRenderer, options?: PrepassOptions): Prepass;
