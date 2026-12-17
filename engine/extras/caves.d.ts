import type { Box3, BufferGeometry, Matrix3, Matrix4, Vector3 } from 'three';

export type SDF = (p: Vector3) => number;

export function sdSphere(radius: number): SDF;
export function sdBox(halfExtents: Vector3): SDF;
export function sdCapsule(radius: number, halfHeight: number): SDF;
export function sdTorus(majorRadius: number, minorRadius: number): SDF;
export function sdCone(radius: number, height: number): SDF;
export function sdCylinder(radius: number, halfHeight: number): SDF;
export function sdEllipsoid(radii: Vector3): SDF;
export function sdPlane(normal: Vector3, offset?: number): SDF;

export function opUnion(a: SDF, b: SDF): SDF;
export function opIntersection(a: SDF, b: SDF): SDF;
export function opSubtraction(a: SDF, b: SDF): SDF;
export function opSmoothUnion(a: SDF, b: SDF, k: number): SDF;
export function opSmoothSubtraction(a: SDF, b: SDF, k: number): SDF;
export function opSmoothIntersection(a: SDF, b: SDF, k: number): SDF;
export function opTranslate(sdf: SDF, offset: Vector3): SDF;
export function opRotate(sdf: SDF, rotMatrix: Matrix3): SDF;
export function opScale(sdf: SDF, s: number): SDF;
export function opTransform(sdf: SDF, matrix: Matrix4): SDF;
export function opElongate(sdf: SDF, h: Vector3): SDF;
export function opTwist(sdf: SDF, k: number): SDF;
export function opBend(sdf: SDF, k: number): SDF;
export function opRepeat(sdf: SDF, period: Vector3): SDF;
export function opDisplace(sdf: SDF, displacement: SDF): SDF;

export function sampleSDFGrid(sdf: SDF, bounds: Box3, resolution: number): Float32Array;
export function releaseSDFGridBuffer(buffer: Float32Array): void;
export function estimateSDFBounds(sdf: SDF, center: Vector3, maxRadius: number, resolution?: number): Box3;

export class SDFBuilder {
  sdf: SDF;
  constructor(sdf?: SDF);
  add(other: SDF): SDFBuilder;
  smoothUnion(other: SDF, k: number): SDFBuilder;
  subtract(other: SDF): SDFBuilder;
  smoothSubtract(other: SDF, k: number): SDFBuilder;
  intersect(other: SDF): SDFBuilder;
  translate(offset: Vector3): SDFBuilder;
  rotate(rotMatrix: Matrix3): SDFBuilder;
  scale(s: number): SDFBuilder;
  transform(matrix: Matrix4): SDFBuilder;
  twist(k: number): SDFBuilder;
  bend(k: number): SDFBuilder;
  displace(fn: SDF): SDFBuilder;
  build(): SDF;
}

export interface SDFToMeshOptions {
  resolution?: number;
  method?: 'marching-cubes' | 'surface-nets';
  isoLevel?: number;
  smoothNormals?: boolean;
}

export function marchingCubes(values: Float32Array, resolution: number, bounds: Box3, options?: Record<string, any>): BufferGeometry;
export function surfaceNets(values: Float32Array, resolution: number, bounds: Box3, options?: Record<string, any>): BufferGeometry;
export function sdfToMesh(sdf: SDF, bounds: Box3, options?: SDFToMeshOptions): BufferGeometry;
export function dualContouring(sdf: SDF, bounds: Box3, resolution?: number): BufferGeometry;
