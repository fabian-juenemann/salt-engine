export type TrafficId = string | number;
export type LanePoint = readonly [number, number, number] | Readonly<{ x: number; y: number; z: number }>;
export interface LanePose {
  x: number; y: number; z: number;
  dx: number; dy: number; dz: number;
  yaw: number; pitch: number;
}
export class Lane {
  constructor(points: readonly LanePoint[]);
  readonly length: number;
  /** Clamp distance to this lane and sample the outgoing tangent at corners. */
  sample(distance: number, out?: Partial<LanePose>): LanePose;
}
export interface TrafficOptions {
  hz?: number;
  maxSteps?: number;
  /** Minimum bumper gap in world units. */
  gap?: number;
  /** Additional following time in seconds. */
  headway?: number;
  acceleration?: number;
  braking?: number;
  near?: number;
  far?: number;
  maxActive?: number;
  seed?: number;
}
export interface LaneLink {
  /** Relative weight for automatic route selection. */
  weight?: number;
  priority?: number;
  /** Extra seconds for the route planner only. */
  penalty?: number;
}
export interface RouteVehicle { length?: number; cruise?: number }
export type VehicleOptions = RouteVehicle & {
  id: TrafficId;
  /** Rear bumper arc length on the lane. */
  distance?: number;
  speed?: number;
} & (
  | { lane: TrafficId; route?: readonly TrafficId[] | null }
  /** A complete itinerary can supply the starting lane. */
  | { lane?: undefined; route: readonly TrafficId[] }
);
export interface TrafficVehicle extends LanePose {
  id: TrafficId;
  lane: TrafficId;
  distance: number;
  travelled: number;
  length: number;
  speed: number;
  braking: boolean;
  wait: number;
  committed: boolean;
  range: number;
  lod: 'near' | 'mid' | 'off';
}
export interface TrafficStats {
  steps: number;
  ticks: number;
  droppedTime: number;
  transfers: number;
  hardBrakes: number;
  examined: number;
  candidates: number;
  near: number;
  mid: number;
}
export interface LaneSearchStats {
  pushes: number;
  decreases: number;
  settled: number;
  peak: number;
  cost: number;
}
export interface TrafficObserver { x: number; y?: number; z: number }
export class Traffic {
  constructor(options?: TrafficOptions);
  readonly size: number;
  readonly activeCount: number;
  readonly disposed: boolean;
  readonly stats: Readonly<TrafficStats>;
  readonly routeStats: Readonly<LaneSearchStats>;
  addLane(id: TrafficId, points: readonly LanePoint[] | Lane, options?: { limit?: number }): Lane;
  connect(from: TrafficId, to: TrafficId, options?: LaneLink): this;
  close(id: TrafficId, closed?: boolean): this;
  /** One stop line per lane. Omit distance or pass null to clear. */
  barrier(id: TrafficId, distance?: number | null): boolean;
  route(from: TrafficId, to: TrafficId, options?: RouteVehicle): TrafficId[];
  setRoute(id: TrafficId, route: readonly TrafficId[] | null): boolean;
  add(options: VehicleOptions): boolean;
  remove(id: TrafficId): boolean;
  /** Run bounded logical ticks only. Returns tick count. */
  advance(dt: number): number;
  sample(id: TrafficId, out?: Partial<TrafficVehicle>): TrafficVehicle | null;
  /** Fill reusable nearest-first slots. Returns activeCount. */
  view(observer: TrafficObserver): number;
  at(index: number): Readonly<TrafficVehicle> | null;
  update(dt: number, observer: TrafficObserver): number;
  dispose(): void;
}
