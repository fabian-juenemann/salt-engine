import type { Color, ColorRepresentation, IUniform, Material, Object3D, Vector2, Vector3, Vector4 } from 'three';

export type WorldMaskMode = 'desaturate' | 'plaster' | 'whiteout' | 'ink';
export const WORLD_MASK_MODES: readonly WorldMaskMode[];

export type WorldMaskTarget = Object3D | Material | readonly (Object3D | Material)[];
export type WorldMaskPoint = readonly [x: number, y: number, z: number] | { readonly x: number; readonly y: number; readonly z: number };

export interface WorldMaskOptions {
  /**
   * - 'desaturate': luminance drain with a gentle contrast lift around mid grey.
   * - 'plaster': the surface itself turns to matte warm plaster (albedo, no metal, roughness at least 0.9,
   *   no emission, clearcoat, sheen or iridescence) and is then lit for real, shadows and relief included.
   * - 'whiteout': colour and shadows drain towards clean paper white at `whiteLevel`, with a faint trace of form.
   * - 'ink': high-contrast monochrome ink wash on paper (`color`).
   * Default 'desaturate'. Switching later only updates a uniform.
   */
  mode?: WorldMaskMode;
  /** Strength in [0,1], clamped. Default 0, so a mask starts invisible and is animated in. */
  amount?: number;
  /** Centre of the sphere in world space. Default [0, 0, 0]. */
  origin?: WorldMaskPoint;
  /** Sphere radius in metres, or Infinity (default) for everywhere. */
  radius?: number;
  /** Width in metres of the soft edge, measured inward from `radius`. Default 2. */
  feather?: number;
  /**
   * Finite radius only. false (default): mask INSIDE the sphere, so a growing radius is a spreading drain
   * or reveal wave. true: mask OUTSIDE it, a safe coloured interior in a grey storm. Ignored for Infinity.
   */
  invert?: boolean;
  /** Plaster, paper or ink-paper colour. Default by mode: 0xf4efe6, whiteout 0xffffff. */
  color?: ColorRepresentation | null;
  /**
   * Linear radiance of fully lit paper for 'whiteout' and the paper of 'ink', before tone mapping. Default 3:
   * about 0.97 display white under ACES and 0.91 under AgX at exposure 1. Lower it (1.2 to 2) to keep a
   * strong LensPass bloom from glowing across a whited-out area.
   */
  whiteLevel?: number;
  /** Return true to keep this material's colour. `object` is null for materials passed directly. */
  exempt?: ((object: Object3D | null, material: Material) => boolean) | null;
}

export interface WorldMaskUniforms {
  readonly saltWorldMaskOrigin: IUniform<Vector3>;
  /** x radius (negative = everywhere), y feather, z invert, w mode index. */
  readonly saltWorldMaskShape: IUniform<Vector4>;
  readonly saltWorldMaskColor: IUniform<Color>;
  /** x amount, y white level. */
  readonly saltWorldMaskLevel: IUniform<Vector2>;
}

/**
 * Live control of one world mask. Every property maps to a uniform shared by all masked materials,
 * so animating it never recompiles. Non-finite numbers throw.
 */
export interface WorldMaskHandle {
  mode: WorldMaskMode;
  amount: number;
  /** Metres, >= 0, or Infinity for everywhere. */
  radius: number;
  /** Metres, > 0. */
  feather: number;
  /** See {@link WorldMaskOptions.invert}. */
  invert: boolean;
  /** Live Vector3; assign [x, y, z] or any {x, y, z}. */
  get origin(): Vector3;
  set origin(v: WorldMaskPoint);
  /** Live Color. A colour still at the old mode's default follows a mode switch. */
  get color(): Color;
  set color(v: ColorRepresentation);
  whiteLevel: number;
  readonly uniforms: WorldMaskUniforms;
  /** Number of materials this handle currently masks. */
  readonly count: number;
  readonly disposed: boolean;
  /** Mask more objects or materials with the same exemption rules. Throws after dispose. */
  apply(target: WorldMaskTarget): this;
  /** Remove every hook this handle installed; the materials recompile without the mask. */
  dispose(): void;
}

/**
 * Drain colour, turn the world to plaster or paper, or wash it in ink, inside or outside a soft sphere.
 * Zero extra passes, zero render targets and zero texture units: one `hookMaterial` effect with id
 * 'salt-world-mask' per built-in material, composing with surfaceDetail, lightMaterials, hookSkin, applyTracks,
 * WorldWarp, RealitySwap, LensPass and any tone mapper.
 *
 * Skipped: objects with `userData.keepColor === true` or `userData.noWorldMask === true` on themselves or any
 * ancestor (also above `target`), materials with the same flags, materials for which `exempt` returns true,
 * ShaderMaterials and colourless depth, distance, normal and shadow materials. Exemption is per material and
 * wins: a material shared with an exempt object stays unmasked, so clone it to mask one user only.
 * Material clones made later do not inherit the hook; apply the handle to them.
 */
export function applyWorldMask(target: WorldMaskTarget, options?: WorldMaskOptions): WorldMaskHandle;
