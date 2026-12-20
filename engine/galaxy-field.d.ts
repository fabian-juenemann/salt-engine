export type GalaxyFamily = 'elliptical' | 'lenticular' | 'spiral' | 'barred' | 'irregular';

export interface GalaxyDescription {
  /** Stable integral key. The pseudorandom sequences use the low 32 bits. */
  seed: number;
  /** Signed catalogue T code. Absent or unclassified values leave the family open. */
  type?: number | null;
  /** Optional catalogue hint for an early type. */
  early?: boolean | null;
  /** Intrinsic ratio q0 in (0,1] assumed by the parent deprojection. */
  thickness?: number | null;
  /** A broad spiral classification allows modelled bars. */
  family?: GalaxyFamily | null;
}

export interface ResolvedGalaxyOptions {
  /** Fewer volume steps and a lower default point budget. */
  lean?: boolean;
  /** Point capacity from zero to 250000. Defaults to 24000 or 9600 when lean. */
  count?: number;
}

export interface GalaxyField {
  readonly version: number;
  readonly seed: number;
  readonly type: number | null;
  readonly early: boolean | null;
  readonly thickness: number | null;
  readonly sourceFamily: GalaxyFamily | null;
  readonly family: GalaxyFamily;
  readonly lean: boolean;
  readonly count: number;
  readonly size: number;
  readonly pixels: Uint8Array;
  readonly position: Int16Array;
  readonly light: Uint8Array;
}

export const GALAXY_FIELD_SIZE: number;
export interface GalaxyParameters {
  seed: number;
  family: GalaxyFamily;
  elliptical: boolean;
  lens: boolean;
  irregular: boolean;
  late: number;
  q: number;
  h: number;
  bend: number;
  bulge: number;
  tint: [number, number, number];
  phase: number;
  scale: number;
}
export function galaxyParameters(record: GalaxyDescription): GalaxyParameters;
/** All output buffers are standalone and transferable. */
export function buildGalaxyField(record: GalaxyDescription, options?: ResolvedGalaxyOptions): GalaxyField;
export function isGalaxyField(record: GalaxyDescription, field: unknown, options?: ResolvedGalaxyOptions): field is GalaxyField;
/** Reuse generator scratch space between selections. */
export function createGalaxyFieldBuilder(): typeof buildGalaxyField;
