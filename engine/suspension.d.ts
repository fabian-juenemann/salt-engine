export interface SuspensionOptions {
  /** Positive wheel radius in scene units. Defaults to 0.34. */
  radius?:number;
  /** Positive distance between axles. Defaults to 2.7. */
  wheelbase?:number;
  /** Natural frequency in (0, 30] Hz. Defaults to 1.72 Hz. */
  hz?:number;
  /** Damping ratio from just above zero to one. Default 0.76. */
  damping?:number;
  /** Initial wheel rotation in radians. */
  phase?:number;
}
export interface VehicleMotion {
  /** Signed speed in scene units per second. */
  speed:number;
  /** Vehicle heading in radians about world Y. */
  yaw:number;
  /** Accumulated path length across lane transitions. */
  travelled:number;
  /** Optional brake command. A vehicle at rest holds its lamps on. */
  braking?:boolean;
}
export class Suspension {
  constructor(options?:SuspensionOptions);
  readonly radius:number;
  readonly wheelbase:number;
  readonly phase:number;
  /** Radians about local X. Positive pitch drops a forward-facing +Z nose. */
  readonly pitch:number;
  /** Radians about local Z. */
  readonly roll:number;
  /** Front wheel yaw in radians. */
  readonly steer:number;
  /** Rotation about local X in radians, wrapped at a full turn. */
  readonly wheel:number;
  /** Brake lamp command between zero and one. */
  readonly brake:number;
  /** Clear all transient motion before a discontinuity or new route. */
  reset():this;
  /** Delta and optional extrapolation lag are in seconds. */
  update(dt:number,sample:VehicleMotion,lag?:number):this;
}
