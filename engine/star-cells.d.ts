export const STAR_MAGIC: number;
export const STAR_VERSION: number;
export const HEAD_BYTES: number;
export const ROW_BYTES: number;
export const PALETTE: number;
export const BLOCK: number;

/** Light at 10 parsec relative to magnitude 0, as a power of two. */
export function magnitudeToLog(magnitude: number): number;
export function logToMagnitude(log: number): number;
/** CRC-32 of ISO 3309. It finds damage, not manipulation. */
export function crc32(bytes: Uint8Array, start?: number): number;
export function inflate(bytes: Uint8Array): Promise<Uint8Array>;

/** The parsed head of a star file. All lists have one entry, or one group of entries, per cell. */
export interface StarHead {
  readonly packed: boolean;
  readonly cells: number;
  readonly stars: number;
  readonly capacity: number;
  /** Length of the cell file. */
  readonly bytes: number;
  /** Low corner and edge of the outermost box, in the unit of the file. */
  readonly origin: readonly [number, number, number];
  readonly size: number;
  /** Length of one unit in parsecs. */
  readonly parsecs: number;
  readonly logMin: number;
  readonly logStep: number;
  readonly colour: { readonly name: string; readonly min: number; readonly step: number };
  /** Largest angle in radians by which rounding moves a star for the observer of the packer. */
  readonly tolerance: number;
  readonly palette: Float32Array;
  readonly level: Uint8Array;
  readonly mask: Uint8Array;
  readonly count: Uint16Array;
  readonly length: Uint32Array;
  readonly crc: Uint32Array;
  readonly total: Uint32Array;
  readonly top: Uint16Array;
  readonly light: Float32Array;
  readonly centre: Float32Array;
  readonly spread: Float32Array;
  readonly first: Uint32Array;
  readonly offset: Float64Array;
  /** Centre and half edge of every cell. */
  readonly box: Float64Array;
  /** Light at 10 parsec of each step of the logarithm, relative to magnitude 0. */
  readonly power: Float64Array;
  readonly own: { readonly light: Float32Array; readonly centre: Float32Array; readonly spread: Float32Array };
}
/** One unpacked cell. Star j lies at the low corner of the box plus (high * 256 + low) * edge / 2 ** 24. */
export interface StarCell {
  readonly id: number;
  readonly count: number;
  /** x, y, z and the logarithm of the light of each star. */
  readonly high: Uint16Array;
  /** The low position bits and the index of the colour. */
  readonly low: Uint8Array;
  readonly log: Uint16Array;
  /** Light and its moments from every sixteenth star to the faint end. */
  readonly sums: Float32Array;
}
export function readStarHead(data: ArrayBuffer | Uint8Array): Promise<StarHead>;
export function readStarCell(head: StarHead, id: number, data: ArrayBuffer | Uint8Array): Promise<StarCell>;
/** Checks and inflates a cell. The result goes to unpackStarCell, which runs at once. */
export function openStarCell(head: StarHead, id: number, data: ArrayBuffer | Uint8Array): Promise<Uint8Array>;
export function unpackStarCell(head: StarHead, id: number, raw: Uint8Array): StarCell;
/** Number of stars above a value in a falling list. */
export function above(log: ArrayLike<number>, value: number): number;

export interface StarLimits {
  /** Stars and cells that one image draws. Defaults: 200000 and 1024. */
  stars?: number;
  cells?: number;
  /** Glows that stand for undrawn stars. Default 8192. */
  glows?: number;
  /** Doublings of light over which a star changes from glow to a star of its own. Default 1. */
  ramp?: number;
  /** Doublings of light before a cell is needed at which it is asked for. Default 0.5. */
  ahead?: number;
  /** Cells that the store can hold. No more are asked for. */
  hold?: number;
}
export interface BrightStar {
  cell: number;
  index: number;
  /** In the unit of the file. */
  position: [number, number, number];
  /** Apparent brightness as a power of two relative to magnitude 0, and as a magnitude. */
  log: number;
  magnitude: number;
  /** Row of the palette. */
  colour: number;
}
/** What one view draws of a star file. It needs no renderer. */
export class StarChoice {
  constructor(head: StarHead, limits?: StarLimits);
  readonly head: StarHead;
  readonly loaded: (StarCell | null)[];
  /** How far a loaded cell has faded in, from 0 to 1. */
  readonly grown: Float32Array;
  readonly drawn: number;
  readonly stars: number;
  readonly glows: number;
  readonly id: Uint32Array;
  readonly count: Uint32Array;
  readonly sprites: Uint32Array;
  readonly cut: Float64Array;
  readonly weight: Float64Array;
  /** Twelve numbers per glow: place from the eye, spread xx yy zz xy xz yz, and light. */
  readonly glow: Float32Array;
  readonly wanted: { id: number; rank: number }[];
  /** Loaded cells that this view needs or will need soon. */
  readonly kept: number[];
  /** The limit in use, as a power of two of light relative to magnitude 0. */
  readonly used: number;
  readonly settled: boolean;
  select(eye: ArrayLike<number>, planes: ArrayLike<number> | null, floor: number, bright: number, cut?: boolean): this;
  brightest(eye: ArrayLike<number>, count?: number, planes?: ArrayLike<number> | null): BrightStar[];
}
