import type { Material, WebGLRenderTarget } from 'three';

/**
 * GLSL prelude of subrect views. Under the SALT_VIEW define it declares uniform vec4 saltView
 * (xy: active / allocated size, zw: active size in texels); SV(uv) maps a logical uv onto the
 * active corner, SV_SIZE(sampler) is the active texel size (integer exact, equal to viewSize on
 * the CPU) and SV_CLAMP(sampler, uv) maps like SV and clamps to [0.5 / T, (A - 0.5) / T], so a
 * bilinear tap never reads unwritten texels. Without the define SV and SV_CLAMP are the identity.
 */
export const VIEW_GLSL: string;
/** Active texels of allocated size T at scale k: floor(T * k + 1/2), clamped to [1, T]. Matches SV_SIZE. */
export function viewSize(T: number, k: number): number;
/**
 * Set viewport and scissor of a target to its lower left kx, ky corner (at least one texel) and turn
 * scissorTest on while the corner is smaller than the target. Returns the target.
 */
export function viewTarget<T extends WebGLRenderTarget | null | undefined>(target: T, kx: number, ky: number): T;
/** Turn the SALT_VIEW define on or off. Returns true when a program has to be rebuilt. */
export function viewDefine(material: Material | null | undefined, on: boolean): boolean;
