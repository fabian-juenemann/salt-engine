/** Radiance per unit illuminance (1/sr) that an eye adds at an angle in degrees from a point of light. */
export function eyeSpread(degrees: number, core?: boolean): number;
/** The same for an evenly bright disc. angle, radius and soft in degrees. */
export function discVeil(angle: number, radius: number, soft?: number): number;
/** Angle in degrees within which the veil stays above a radiance, .001 by default. */
export function veilReach(illuminance: number, floor?: number): number;
export const POINT_SPREAD_GLSL: string;
