export type PersonId = string | number;

export interface PopulationOptions {
  /** Unsigned 32-bit integer used to derive each person's independent seed. */
  seed?: number;
  cellSize?: number;
  /** Interaction and outer radii in metres. */
  near?: number;
  far?: number;
  /** Horizontal field of view in radians. */
  fov?: number;
  maxActive?: number;
  talkRadius?: number;
}
export interface Stop {
  /** Daily arrival in seconds since midnight. */
  at: number;
  x: number;
  z: number;
  activity?: string;
  /** Yaw in radians from +Z towards +X. */
  yaw?: number;
  social?: boolean;
  /** Intermediate XZ points on the route from here to the next stop. */
  via?: readonly (readonly [number,number])[];
}
export interface Person {
  id: PersonId;
  group?: PersonId;
  speed?: number;
  /** Shift the daily schedule by this many seconds. */
  phase?: number;
  turnRadius?: number;
  schedule: readonly Stop[];
}
export interface Observer {
  x: number;
  z: number;
  dx?: number;
  dz?: number;
  maxActive?: number;
}
export interface PersonState {
  id: PersonId;
  seed: number;
  group: PersonId | null;
  x: number;
  z: number;
  yaw: number;
  gaze: number;
  speed: number;
  walking: boolean;
  /** Base schedule before events or group interactions. */
  scheduled: string;
  activity: string;
  reacting: boolean;
  partner: PersonId | null;
  speaking: boolean;
  distance: number;
  inView: boolean;
  lod: 'near' | 'mid' | 'off';
}
export interface PopulationStats {
  cells: number;
  examined: number;
  candidates: number;
  near: number;
  mid: number;
  dropped: number;
  pairs: number;
}
export interface PopulationEvent {
  x: number;
  z: number;
  radius: number;
  activity: string;
  duration?: number;
  group?: PersonId;
}
export interface PopulationSave {
  version: 1;
  seed: number;
  time: number;
  changes: {
    id: PersonId;
    hidden: boolean;
    activity: string | null;
    event: {x: number; z: number; activity: string; at: number; until: number} | null;
  }[];
}
export class Population {
  constructor(options?: PopulationOptions);
  readonly size: number;
  readonly seed: number;
  readonly time: number;
  readonly day: number;
  readonly second: number;
  readonly daylight: number;
  readonly night: boolean;
  readonly stats: Readonly<PopulationStats>;
  /** Reused by the next update. Copy state to retain a snapshot. */
  readonly active: readonly Readonly<PersonState>[];
  add(person: Person): PersonId;
  /** Build the per-cell time indices eagerly. */
  prepare(): this;
  /** Sample any person without changing the clock or resolving nearby conversations. */
  sample(id: PersonId, time?: number, out?: Partial<PersonState>): PersonState | null;
  /** Absolute non-negative simulation time in seconds. */
  update(time: number, view: Observer): readonly Readonly<PersonState>[];
  change(id: PersonId, patch: {hidden?: boolean; activity?: string | null}): this;
  /** Override activity and gaze for people within the event radius at the current time. */
  react(event: PopulationEvent): number;
  save(): PopulationSave;
  restore(snapshot: PopulationSave): this;
  dispose(): void;
}
