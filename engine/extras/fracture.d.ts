import type { BufferGeometry, Material, Mesh, Vector3 } from 'three';

export interface FractureOptionsInit {
  fractureMethod?: 'voronoi' | 'simple';
  fragmentCount?: number;
  voronoiOptions?: { mode?: '3D' | '2.5D'; seedPoints?: Vector3[]; impactPoint?: Vector3; impactRadius?: number };
  fracturePlanes?: { x?: boolean; y?: boolean; z?: boolean };
  textureScale?: { x: number; y: number };
  textureOffset?: { x: number; y: number };
  seed?: number;
}

export class FractureOptions {
  constructor(options?: FractureOptionsInit);
}

export class SliceOptions {
  constructor(options?: Record<string, any>);
}

export class DestructibleMesh extends Mesh {
  constructor(geometry: BufferGeometry, outerMaterial: Material, innerMaterial?: Material);
  fracture(options?: FractureOptions, onFragment?: (fragment: DestructibleMesh) => void, onComplete?: () => void): DestructibleMesh[];
  slice(planeNormal: Vector3, planeOrigin: Vector3, options?: SliceOptions): DestructibleMesh[];
}

export function makeDestructible(geometry: BufferGeometry, outerMaterial: Material, innerMaterial?: Material): DestructibleMesh;
export function fractureMesh(
  geometry: BufferGeometry,
  outerMaterial: Material,
  options?: { innerMaterial?: Material; fragmentCount?: number; fractureMethod?: 'voronoi' | 'simple'; seed?: number }
): DestructibleMesh[];
