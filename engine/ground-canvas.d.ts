import type { CanvasTexture, Mesh, MeshStandardMaterial, PlaneGeometry } from 'three';

export interface GroundCanvasOptions {
  /** World width & depth in meters. Default 160. */
  size?: number;
  /** Offscreen texture resolution (px). Default 1024. */
  resolution?: number;
  /** PlaneGeometry subdivisions for smooth WorldWarp bending. Default 64. */
  segments?: number;
  baseColor?: string;
  /** Optional procedural PBR surface texture baked under carved marks so grounds match makeConcreteMaterial/makeSandMaterial seamlessly. Default 'flat'. */
  baseSurface?: 'flat' | 'concrete' | 'sand' | 'plaster' | 'asphalt';
  /** Pattern frequency multiplier for baseSurface. Default 1.0. */
  surfaceScale?: number;
  grain?: number;
  roughness?: number;
  metalness?: number;
  bumpScale?: number;
  center?: readonly [number, number, number];
}

export class GroundCanvas {
  constructor(options?: GroundCanvasOptions);
  readonly size: number;
  readonly resolution: number;
  readonly mesh: Mesh<PlaneGeometry, MeshStandardMaterial>;
  readonly geometry: PlaneGeometry;
  readonly material: MeshStandardMaterial;
  readonly map: CanvasTexture;
  readonly bumpMap: CanvasTexture;
  readonly roughnessMap: CanvasTexture;
  readonly colorCanvas: HTMLCanvasElement;
  readonly bumpCanvas: HTMLCanvasElement;
  readonly roughCanvas: HTMLCanvasElement;
  worldToPx(x: number, z: number): [number, number];
  clear(): this;
  rake(x0: number, z0: number, x1: number, z1: number, options?: { width?: number; teeth?: number; depth?: number; color?: string; opacity?: number; commit?: boolean }): this;
  /** Paint a solid, gap-free line stroke from world (x0, z0) to (x1, z1) with optional bump depth. */
  stroke(x0: number, z0: number, x1: number, z1: number, options?: { width?: number; color?: string; depth?: number; opacity?: number; commit?: boolean }): this;
  /** Paint a solid filled polygon in world XZ space (ideal for bold aerial drawings & graphic zones). */
  fillPolygon(points: readonly (readonly [number, number] | readonly [number, number, number] | { x: number; z: number })[], options?: { color?: string; depth?: number; opacity?: number; commit?: boolean }): this;
  /** Carve a continuous multi-point path (array of [x,z], [x,y,z] or Vector3) with one GPU upload. */
  tracePath(points: readonly (readonly [number, number] | readonly [number, number, number] | { x: number; z: number })[], options?: { width?: number; teeth?: number; depth?: number; color?: string; opacity?: number; commit?: boolean }): this;
  stamp(x: number, z: number, options?: { shape?: 'foot' | 'ring' | 'crack' | 'cross' | 'bar'; radius?: number; rotation?: number; depth?: number; color?: string; opacity?: number; commit?: boolean }): this;
  burn(x: number, z: number, options?: { radius?: number; intensity?: number; commit?: boolean }): this;
  drawText(x: number, z: number, text: string, options?: { size?: number; color?: string; depth?: number; rotation?: number; commit?: boolean }): this;
  /** Upload the canvases painted by calls with commit: false. Without such a call all three are uploaded, so direct painting on a canvas works too. */
  commit(): this;
  dispose(): void;
}
export {};
