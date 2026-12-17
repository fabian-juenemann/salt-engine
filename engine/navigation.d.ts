export interface NavPoint { readonly x: number; readonly z: number }
export interface NavBounds { minX: number; minZ: number; maxX: number; maxZ: number }
export interface NavGridOptions {
  /** Dimensions in cells. Maximum width times depth is 1,048,576. */
  width: number;
  depth: number;
  cellSize?: number;
  /** Lower world-space corner. */
  x?: number;
  z?: number;
  /** Inflate obstacles and shrink usable bounds by this world-space radius. */
  radius?: number;
}
export interface NavRouteOptions { smooth?: boolean }
export interface NavRoute {
  readonly grid: NavGrid;
  readonly from: NavPoint;
  readonly goal: NavPoint;
  readonly smooth: boolean;
  readonly status: 'pending' | 'ready' | 'blocked' | 'stale' | 'cancelled';
  /** Empty unless ready. Includes exact endpoints. */
  readonly points: readonly NavPoint[];
  readonly length: number;
  readonly visited: number;
  readonly work: number;
  replan(from?: NavPoint, goal?: NavPoint): this;
  cancel(): void;
}
export class NavGrid {
  constructor(options: NavGridOptions);
  readonly width: number;
  readonly depth: number;
  readonly cellSize: number;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly disposed: boolean;
  readonly version: number;
  readonly pending: number;
  /** Occupancy and resident search typed arrays only. */
  readonly bytes: number;
  block(id: number | string, bounds: NavBounds): this;
  remove(id: number | string): boolean;
  walkable(point: NavPoint): boolean;
  visible(from: NavPoint, goal: NavPoint): boolean;
  find(from: NavPoint, goal: NavPoint, options?: NavRouteOptions): NavRoute;
  request(from: NavPoint, goal: NavPoint, options?: NavRouteOptions): NavRoute;
  /** Returns the number of work units spent across pending requests. */
  update(work?: number): number;
  dispose(): void;
}
