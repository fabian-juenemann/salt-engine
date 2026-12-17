import type { Object3D } from 'three';

export type SwimSpecies = 'clownfish' | 'sea-turtle' | 'great-white-shark' | 'dolphin' | 'humpback-whale';
export interface SwimmerOptions {
  species: SwimSpecies;
  /** Initial stroke offset in radians. */
  phase?: number;
  /** Multiplier of absolute sample time. Zero holds the phase. */
  tempo?: number;
  /** Use linear station interpolation and co-rotating normals. */
  lean?: boolean;
}
export interface SwimControls {
  /** Propulsion effort in [0,2], default 1. Vary this without jumping the clock. */
  speed?: number;
  /** Local steering in [-1,1]. Positive towards +X. */
  turn?: number;
  /** Pitch in [-1,1]. Positive down. */
  dive?: number;
  /** Additional head turn in [-1,1]. Positive towards +X. */
  gaze?: number;
  /** Reduce propulsion towards a floating rest in [0,1]. */
  rest?: number;
  /** Overall motion in [0,1]. Zero returns the exact rest mesh. */
  amount?: number;
}
export interface SwimReport {
  species: SwimSpecies;
  lean: boolean;
  meshes: number;
  materials: number;
  closed: boolean;
  stations: number;
  time: number;
  beat: number;
  effort: number;
  amount: number;
}
export interface Swimmer {
  sample(time: number, controls?: SwimControls): Swimmer;
  report(): SwimReport;
  dispose(): void;
}
/** Bind a static, head-forward (+Z) Three actor. Sample absolute seconds before drawing. */
export function bindSwimmer(root: Object3D, options: SwimmerOptions): Swimmer;
