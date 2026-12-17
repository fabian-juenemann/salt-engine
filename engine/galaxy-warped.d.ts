import type { Camera, Group, Scene, WebGLRenderer } from 'three';

export function warpHeight(x: number, z: number): number;

export function buildGalaxy(options?: {
  scene?: Scene;
  lean?: boolean;
  seed?: number;
}): {
  group: Group;
  update?(time: number, camera: Camera, renderer?: WebGLRenderer, ...args: unknown[]): void;
  dispose(): void;
  [key: string]: unknown;
};
