import type { BufferGeometry, Group, Points, ShaderMaterial, Vector3Like } from 'three';

import type { GalaxyFamily, GalaxyDescription, GalaxyField, ResolvedGalaxyOptions } from './galaxy-field.js';
export type { GalaxyFamily, GalaxyDescription, GalaxyField, ResolvedGalaxyOptions } from './galaxy-field.js';
export { buildGalaxyField, isGalaxyField } from './galaxy-field.js';

export interface ResolvedGalaxy {
  /** The XY disc has unit outer radius. Set position, orientation and uniform scale here. */
  readonly root: Group;
  readonly stars: Points<BufferGeometry, ShaderMaterial>;
  readonly count: number;
  readonly atlasBytes: number;
  readonly pointBytes: number;
  /** Illustrative morphology, or null until resolved and after clear. */
  readonly family: GalaxyFamily | null;
  /** Reuse the current buffers. The root stays hidden until the first sample. */
  resolve(description: GalaxyDescription, field?: GalaxyField): void;
  /** World camera position and focal length in pixels. Budget selects a stable prefix. */
  sample(cameraPosition: Vector3Like, focalPixels: number, opacity?: number, budget?: number): void;
  /** Hide the model and retain its buffers for the next source. */
  clear(): void;
  /** Detach the root and release graphics resources. */
  dispose(): void;
}

/** One active model per instance. No network, file or catalogue dependencies. */
export function createResolvedGalaxy(options?: ResolvedGalaxyOptions): ResolvedGalaxy;
