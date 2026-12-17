import type { BoxGeometry, Color, ColorRepresentation, InstancedMesh, Material, Object3D, Vector3 } from 'three';

export type AssemblerStyle = 'scatter' | 'swarm' | 'stack' | 'rise' | 'collapse';

export type AssemblerTarget =
  | Object3D
  | { readonly group: Object3D }
  | readonly (readonly [number, number, number] | Vector3 | { pos?: readonly [number, number, number] | Vector3; position?: readonly [number, number, number] | Vector3; color?: ColorRepresentation; scale?: number | readonly [number, number, number] })[]
  | { sample(index: number, outPos: Vector3, outColor: Color, outScale: Vector3): void };

export interface AssemblerOptions {
  /** Target shape: Three.js Mesh/Group, makeSign3D, point array, or custom { sample(i, pos, color, scale) }. */
  target: AssemblerTarget;
  /** Number of instanced blocks in the single draw call. Default 1200. */
  count?: number;
  /** Base edge size of each block in world meters. Default 0.45. */
  blockSize?: number;
  /** Assembly motion choreography. Default 'scatter'. */
  style?: AssemblerStyle;
  scatterRadius?: number;
  scatterHeight?: number;
  floorY?: number;
  /** Fallback block color when target meshes have no material.color. Note: when target meshes DO have colored materials (e.g. from extrudeSilhouette or multi-material Groups), each block automatically inherits its source mesh's material color! */
  color?: ColorRepresentation;
  material?: Material | null;
  castShadow?: boolean;
  receiveShadow?: boolean;
  seed?: number;
}

export class Assembler {
  constructor(options: AssemblerOptions);
  readonly count: number;
  readonly blockSize: number;
  style: AssemblerStyle;
  readonly geometry: BoxGeometry;
  readonly material: Material;
  readonly mesh: InstancedMesh;
  readonly progress: number;
  /** Seek-safe 0..1 assembly / collapse driver. */
  setProgress(progress: number): this;
  /** Smoothly morph all blocks from the primary target into a second 3D mesh, sign or sampler (0..1, seek-safe). Optional `{ arcHeight, spin, stagger }` controls mid-morph cohesion (default `arcHeight: 0.65`). */
  morphTo(nextTarget: AssemblerTarget, progress: number, options?: { arcHeight?: number; spin?: number; stagger?: number }): this;
  dispose(): void;
}
export {};
