import type { BufferGeometry } from 'three';

export interface LoopSubdivisionParams {
  split?: boolean;
  uvSmooth?: boolean;
  preserveEdges?: boolean;
  flatOnly?: boolean;
  maxTriangles?: number;
}

export class LoopSubdivision {
  static modify(geometry: BufferGeometry, iterations?: number, params?: LoopSubdivisionParams): BufferGeometry;
}
