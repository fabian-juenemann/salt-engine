import type { Group, PerspectiveCamera, Vector3, WebGLRenderer } from 'three';
import type { BrightStar, StarChoice, StarHead, StarLimits } from './star-cells.js';

export { colourToKelvin, starPalette } from './star-colour.js';
export { logToMagnitude, magnitudeToLog, readStarCell, readStarHead, StarChoice } from './star-cells.js';
export type { BrightStar, StarCell, StarHead } from './star-cells.js';

/** Returns bytes of the cell file. */
export type StarReader = (start: number, length: number, signal: AbortSignal) => Promise<ArrayBuffer | Uint8Array>;
export type StarFetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** Magnitude of the star whose light fills one pixel with display white, for an exposure value and the angle of a pixel in radians. */
export function starWhite(ev100: number, pixel: number): number;
/** Reads a file in pieces. A server without byte ranges sends it once as a whole. */
export function rangeReader(url: string, fetcher?: StarFetcher): StarReader;

export interface StarFieldOptions extends Omit<StarLimits, 'ahead' | 'hold'> {
  /** Cells in graphics memory, 12 bytes for each of their stars. Default 1024 or all. */
  slots?: number;
  /** Magnitude that fills one pixel with display white. Default 6. */
  white?: number;
  /** Doublings below white at which a star joins the glow of its cell. Default 11. */
  faint?: number;
  /** Doublings below white down to which a star is a disc with an exact place between the pixels. Fainter ones fill one pixel. Default 3. */
  exact?: number;
  /** Radius of the middle of a star and the largest radius of its halo in CSS pixels. Defaults: 1.1 and 96. */
  core?: number;
  reach?: number;
  /** Seconds in which a cell that has just arrived fades in. Default 0.5. Use 0 for reduced motion. */
  fade?: number;
  /** Requests at the same time, bytes per joined request, and cells unpacked per frame. Defaults: 6, 262144 and 3. The first and the last are at least 1. */
  parallel?: number;
  request?: number;
  arrivals?: number;
  /** Pixels of the image per pixel of the glow, from 1 to 256. Default 8. */
  coarse?: number;
  /** Milliseconds before a failed cell is asked for again. Default 3000. */
  retry?: number;
  onError?: (error: unknown, cell: number) => void;
}
export interface StarView {
  /** Size of the image in its own pixels. */
  width: number;
  height: number;
  /** Image pixels per CSS pixel. Default 1. */
  pixelRatio?: number;
  /** Place of the camera in the unit of the file and in double precision. Without it the group and the camera give the place. */
  eye?: Vector3 | readonly [number, number, number];
  white?: number;
  /** A new shot: no fading and no memory of the frames before. */
  cut?: boolean;
  /** Milliseconds. */
  time?: number;
}
export interface StarReport {
  stars: number; cells: number; glows: number; passes: number; wanted: number; waiting: number;
  loaded: number; received: number; failed: number; threshold: number; bytes: number;
}
export class StarField {
  constructor(head: StarHead, read: StarReader, options?: StarFieldOptions);
  /** Add this to the scene. Only its place, turn and size count. */
  readonly group: Group;
  readonly head: StarHead;
  readonly choice: StarChoice;
  white: number;
  faint: number;
  /** Seconds in which a new cell fades in. 0 shows it at once, for reduced motion. */
  fade: number;
  /** True while the picture still changes in a view at rest. */
  readonly refining: boolean;
  /** Bytes in graphics memory. */
  readonly bytes: number;
  readonly disposed: boolean;
  /** Chooses the stars and asks for missing cells. Call it once per frame, after the camera has moved. */
  update(camera: PerspectiveCamera, view: StarView): this;
  /** Draws the faint stars into images of their own. Call it after update and before the scene is rendered. */
  prepare(renderer: WebGLRenderer): boolean;
  /** The stars that send most light, among the loaded ones. */
  brightest(eye: ArrayLike<number>, count?: number, inView?: boolean): BrightStar[];
  report(): StarReport;
  dispose(): void;
}
/** Loads url + '.head' and streams url + '.cells'. */
export function loadStarField(url: string, options?: StarFieldOptions & {
  signal?: AbortSignal;
  /** Subresource integrity of the head. The head holds the checksum of every cell. */
  integrity?: string;
  fetcher?: StarFetcher;
}): Promise<StarField>;
