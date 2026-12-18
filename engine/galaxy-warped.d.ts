import type { Camera, Group, Scene, WebGLRenderer } from 'three';

/** Default normalized radius where the outer S-warp begins (0.60, ~9.2 kpc). */
export const DEFAULT_WARP_ONSET: number;

export function warpHeight(x: number, z: number, onset?: number): number;

export function buildGalaxy(options?: {
  scene?: Scene;
  lean?: boolean;
  seed?: number;
  /** Normalized radius in [0, 0.9] where the S-warp starts (default 0.60). */
  warpOnset?: number;
}): {
  group: Group;
  update?(time: number, camera: Camera, renderer?: WebGLRenderer, ...args: unknown[]): void;
  dispose(): void;
  [key: string]: unknown;
};
