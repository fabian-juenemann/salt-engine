export type CookMode = 'original' | 'repeat' | 'smooth' | 'stamp' | 'layers' | 'label' | 'sparse' | 'basis';
export type CookKind = 'color' | 'data';
export type CookTint = [number, number, number];

export interface TextureGate {
  /** Mean 8 x 8 luminance SSIM at original texel centers. Default 0.99. */
  minSSIM: number;
  /** Worst 8 x 8 block SSIM. Default 0.94. */
  minBlock: number;
  /** Largest absolute display-byte error in any RGB channel. Default 12. */
  maxError: number;
  /** RGB root mean square error. Default 2. */
  maxRMS: number;
}
export interface CookOptions extends Partial<TextureGate> {
  /** Data maps are eligible only for a byte-compared repeat. */
  kind?: CookKind;
  /** Maximum edge of the downsampled smooth candidate. Default 512. */
  macroSize?: number;
  /** Square detail period to test for layers. Default 256. */
  detailSize?: number;
  /** Restrict to unchanged input or a proven repeat. */
  exactOnly?: boolean;
  /** Permit binary texture tables and single-channel stamps. Default true. */
  tables?: boolean;
  /** Finish scoring tested, in-budget candidates after a decisive quality failure. Default false. */
  fullTrials?: boolean;
  /** Nominal texture storage ceiling for candidates. Default 620 x 620 RGBA8 including mips. */
  budgetBytes?: number;
}
export interface TextureScore {
  ssim: number;
  minBlock: number;
  peak: number;
  rms: number;
  /** Fraction of RGB channels with error above twelve byte levels. */
  large: number;
  worstBlockMAE: number;
}
export interface CookTrial {
  mode: Exclude<CookMode, 'original'>;
  /** Native repeated ink coverage or a lower-resolution distance field. */
  stampMethod?: 'coverage' | 'distance';
  ok: boolean;
  score?: TextureScore;
  /** A sufficient reason for rejection when full scoring stopped early. */
  proof?:
    | {kind: 'block'; index: number; ssim: number; peak: number}
    | {kind: 'rms-floor'; minimumRMS: number; blocks: number}
    | {kind: 'ink-turn'; channel: number; texels: [number,number,number]}
    | {kind: 'atlas-capacity'; blocks: number; mandatory: number; minimumRows: number; minimumBytes: number}
    | {kind: 'gain-phase'; channel: number; first: [number,number]; second: [number,number]; minimumGain: number};
  bytes?: number;
  reason?: 'budget' | 'quality';
  required?: number;
  exceptions?: number;
  unpatched?: TextureScore;
}
export interface CookSummary {
  version: 1;
  width: number;
  height: number;
  mode: CookMode;
  kind: CookKind;
  bytes: number;
  sourceBytes: number;
  budgetBytes: number;
  /** An original fallback can exceed the requested budget. */
  withinBudget: boolean;
  gate: TextureGate;
  trials: CookTrial[];
  score?: TextureScore;
  /** For stamps this selects native repeated coverage in the R8 paint map. */
  repeat?: [number,number];
  color?: CookTint;
  ink?: CookTint;
  unique?: number;
  exceptions?: number;
  /** Additional corner patches after mandatory native and edge corrections. */
  optionalCorners?: {candidates: number; stored: number};
}
export interface CookMap {
  width: number;
  height: number;
  channels: 1 | 2 | 4;
  data: Uint8Array;
}
export type CookCandidate = CookSummary & {
  mode: Exclude<CookMode, 'original'>;
  paint: CookMap;
  grain?: CookMap;
  table?: CookMap;
  extra?: CookMap;
  atlas?: CookMap;
};
export type CookedTexture = CookCandidate | (CookSummary & {
  mode: 'original';
  paint?: never;
  grain?: never;
  table?: never;
  extra?: never;
  atlas?: never;
});
/** Complete mip chain in bytes. Dimensions and channels must be positive integers. */
export function textureBytes(width: number, height?: number, channels?: number): number;
/** CPU-only asset preparation. Input is top-to-bottom RGBA8. Original pixels are never modified. */
export function cookTexture(source: Uint8Array, width: number, height: number, options?: CookOptions): CookedTexture;
/** Verify RGB bytes at native texel centers. Filtered browser views require a separate test. */
export function checkTexture(source: Uint8Array, width: number, height: number, candidate: CookCandidate): TextureScore;

export interface NormalArmOptions {
  /** Maximum angular error of a tangent-space normal in degrees. Default 0.5. */
  maxAngle?: number;
  /** Root mean square angular error in degrees. Default 0.1. */
  maxAngleRMS?: number;
  /** Keep both original files. */
  exactOnly?: boolean;
}
export interface NormalArmSummary {
  version: 1;
  kind: 'normal-arm';
  mode: 'original' | 'xyar';
  width: number;
  height: number;
  sourceBytes: number;
  bytes: number;
  gate: {maxAngle: number; maxAngleRMS: number};
  reason?: 'exact' | 'dimensions' | 'alpha' | 'varying-metal' | 'negative-z' | 'grazing-normal' | 'angle' | 'transfer';
  score?: {maxDegrees: number; rmsDegrees: number; peakAO: number; peakRoughness: number; peakMetal: number};
  metal?: number;
}
/** Evaluate opaque non-color RGBA8 maps. If accepted, planes stores X, Y, AO and roughness in four separate planes. */
export function cookNormalArm(normal: Uint8Array, arm: Uint8Array, width: number, height: number,
  options?: NormalArmOptions): NormalArmSummary & {planes?: Uint8Array};
