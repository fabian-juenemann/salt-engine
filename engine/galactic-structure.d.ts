/** Kiloparsecs per galactic radius. */
export const KPC_PER_UNIT: number;

/** Azimuth and pitch are in degrees. Radius and width are in kiloparsecs. */
export interface ArmFit {
  readonly name: string;
  readonly lo: number;
  readonly hi: number;
  readonly kink: number;
  readonly radius: number;
  readonly before: number;
  readonly after: number;
  readonly width: number;
}

/** Fitted segments. The illustrative extensions are confined to the sampling table. */
export const ARM_FITS: readonly ArmFit[];

/** Fitted arm radius in kiloparsecs at the given azimuth in degrees. */
export function armRadiusKpc(arm: Pick<ArmFit, 'kink' | 'radius' | 'before' | 'after'>, beta: number): number;

/**
 * Supply an angle in radians, radius and drift in local units and a dimensionless split.
 * The first three output elements receive young light, dust and older light.
 */
export type ArmSampler = (angle: number, radius: number, drift: number, split: number,
  out: Float32Array | Float64Array | number[]) => void;

export function makeArmTable(): ArmSampler;
