import type { Texture, Vector4 } from 'three';

/** Texels of the aerial image: distance columns, rows per tile, tiles. */
export const AERIAL_LAYOUT: Readonly<{ columns: 32; rows: 16; tiles: 4 }>;
/**
 * GLSL ES 3.00 chunk: saltPhaseR, saltPhaseM, saltSkyDecode and vec3 saltAerial(vec3 color, vec3 dir,
 * float distance). Not include-guarded: wrap it in #ifdef SKY_AERIAL. Needs SkyLUT.aerialUniforms.
 */
export const AERIAL_GLSL: string;
/** The shared uniform objects of a SkyLUT's aerial perspective. */
export interface AerialUniforms {
  saltAerialLUT: { value: Texture | null };
  /** x: lookup per world unit, y: strength, z: sun illuminance, w: Mie g. */
  saltAerialInfo: { value: Vector4 };
  /** xyz: towards the sun, w: 1 while valid. */
  saltAerialSun: { value: Vector4 };
}
/** True when uniforms hold the three aerial uniform objects. */
export function hasAerialUniforms(uniforms: unknown): uniforms is AerialUniforms;
