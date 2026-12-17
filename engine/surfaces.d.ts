import type { CanvasTexture, ColorRepresentation, Mesh, MeshStandardMaterial } from 'three';

export interface ConcreteSurfaceOptions {
  size?: number;
  tint?: string;
  formworkSeams?: boolean;
  tieHoles?: boolean;
  panels?: readonly [number, number];
  cracks?: number;
  wear?: number;
  /** World-space low-frequency tonal variation breaking up tile repetition on large slabs (0 disables). Default 0.22. */
  macroVariation?: number;
  repeat?: number | readonly [number, number];
  roughness?: number;
  metalness?: number;
  bumpScale?: number;
  seed?: number;
}

export interface BrushedMetalOptions {
  size?: number;
  color?: string;
  scratches?: number;
  rust?: number;
  repeat?: number | readonly [number, number];
  roughness?: number;
  metalness?: number;
  bumpScale?: number;
  seed?: number;
}

export interface SandSurfaceOptions {
  size?: number;
  color?: string;
  ripples?: number;
  grain?: number;
  /** World-space macro tonal variation breaking up sand tiling on large planes (0 disables). Default 0.20. */
  macroVariation?: number;
  repeat?: number | readonly [number, number];
  roughness?: number;
  metalness?: number;
  bumpScale?: number;
  seed?: number;
}

export interface HazardSurfaceOptions {
  size?: number;
  colorA?: string;
  colorB?: string;
  stripes?: number;
  wear?: number;
  /** Project crisp world-space 45-deg stripes so long beams never smear UVs. Default true. */
  worldScale?: boolean;
  /** World-meter width per stripe when worldScale is true. Default 0.35. */
  stripeWidth?: number;
  repeat?: number | readonly [number, number];
  roughness?: number;
  metalness?: number;
  seed?: number;
}

export interface LivingCanvasOptions {
  width?: number;
  height?: number;
  pxWidth?: number;
  pxHeight?: number;
  /** Wire emissiveMap so drawings/gauges glow through HDR LensPass bloom. Default true. */
  emissive?: boolean;
  emissiveIntensity?: number;
  roughness?: number;
  metalness?: number;
  /** PlaneGeometry subdivisions for WorldWarp bending. Default 1. */
  segments?: number;
  doubleSided?: boolean;
  draw?: ((ctx: CanvasRenderingContext2D, w: number, h: number, state?: unknown) => void) | null;
}

export interface LivingCanvas {
  readonly mesh: Mesh;
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly texture: CanvasTexture;
  readonly material: MeshStandardMaterial;
  redraw(fnOrState?: ((ctx: CanvasRenderingContext2D, w: number, h: number) => void) | unknown): this;
  dispose(): void;
}

export interface PlasterSurfaceOptions {
  size?: number;
  color?: string;
  trowel?: number;
  macroVariation?: number;
  repeat?: number | readonly [number, number];
  roughness?: number;
  metalness?: number;
  bumpScale?: number;
  seed?: number;
}

export interface CeramicSurfaceOptions {
  size?: number;
  color?: string;
  groutColor?: string;
  tiles?: number | readonly [number, number];
  glazeVariation?: number;
  repeat?: number | readonly [number, number];
  roughness?: number;
  metalness?: number;
  bumpScale?: number;
  seed?: number;
}

export function makeConcreteMaterial(options?: ConcreteSurfaceOptions): MeshStandardMaterial;
export function makeBrushedMetal(options?: BrushedMetalOptions): MeshStandardMaterial;
export function makeSandMaterial(options?: SandSurfaceOptions): MeshStandardMaterial;
export function makeHazardMaterial(options?: HazardSurfaceOptions): MeshStandardMaterial;
export function makePlasterMaterial(options?: PlasterSurfaceOptions): MeshStandardMaterial;
export function makeCeramicMaterial(options?: CeramicSurfaceOptions): MeshStandardMaterial;
export function makeLivingCanvas(options?: LivingCanvasOptions): LivingCanvas;

/** Tileable relief maps from a periodic height field (see heightToMaps). */
export interface HeightMaps {
  /** RGBA8 tangent-space normal map, OpenGL convention (+v = green), as Three reads it. */
  normal: Uint8Array;
  /** Horizon ambient occlusion 0..1. */
  ao: Float32Array;
  /** -1 (cavity) .. 1 (ridge). */
  curvature: Float32Array;
}

export interface HeightToMapsOptions {
  /** Relief in texels for a height step of 1. Default 4. */
  depth?: number;
  /** Occlusion search radius in texels. Default 16. */
  aoRadius?: number;
  /** Default 1. */
  aoStrength?: number;
}

/** Turn a periodic size x size height field (0..1) into a Sobel normal map, horizon AO and curvature. All tile. */
export function heightToMaps(height: ArrayLike<number>, size: number, options?: HeightToMapsOptions): HeightMaps;

/**
 * Options every generated surface shares. The result is an owned MeshStandardMaterial with map, normalMap and one
 * packed texture for aoMap (r), roughnessMap (g) and metalnessMap (b); material.dispose() frees all three textures.
 */
export interface GeneratedSurfaceOptions {
  /** Texture size in texels (16..4096). Default 512. */
  size?: number;
  repeat?: number | readonly [number, number];
  roughness?: number;
  /** Relief in texels for the normal and AO maps. */
  depth?: number;
  /** Same seed, same bytes. */
  seed?: number;
}

export interface WoodPlanksOptions extends GeneratedSurfaceOptions {
  color?: ColorRepresentation;
  /** Plank rows per texture tile. Default 6. */
  planks?: number;
  /** Planks along one row. Default 2. */
  joints?: number;
  /** Gap width as a share of the tile. Default 0.006. */
  gap?: number;
  /** Strength of the growth rings, 0..1. Default 1. */
  grain?: number;
}

export interface BrickMasonryOptions extends GeneratedSurfaceOptions {
  color?: ColorRepresentation;
  mortarColor?: ColorRepresentation;
  /** Brick rows per tile, rounded up to even. Default 8. */
  rows?: number;
  /** Bricks per row. Default 4. */
  columns?: number;
  /** Joint width as a share of the brick height. Default 0.12. */
  mortar?: number;
  /** Tone spread between bricks, 0..1. Default 0.5. */
  variation?: number;
}

export interface RustedSteelOptions extends GeneratedSurfaceOptions {
  color?: ColorRepresentation;
  rustColor?: ColorRepresentation;
  /** Share of the surface covered by rust, 0..1. Default 0.45. */
  rust?: number;
  /** Rust streaks running down, 0..1. Default 0.5. */
  streaks?: number;
}

export interface MarbleOptions extends GeneratedSurfaceOptions {
  color?: ColorRepresentation;
  veinColor?: ColorRepresentation;
  /** Vein strength, 0..1. Default 0.6. */
  veins?: number;
}

export interface WovenOptions extends GeneratedSurfaceOptions {
  /** Warp thread colour. */
  color?: ColorRepresentation;
  /** Weft thread colour. Default: color, a little darker. */
  colorB?: ColorRepresentation | null;
  /** Threads per tile in each direction. Default 16. */
  threads?: number;
}

/** Wooden floor planks: staggered joints, gaps, growth rings bent by noise, pores, worn edges. */
export function makeWoodPlanksMaterial(options?: WoodPlanksOptions): MeshStandardMaterial;
/** Brick masonry in running bond with per-brick tone, burnt bricks, chipped edges and recessed mortar. */
export function makeBrickMasonryMaterial(options?: BrickMasonryOptions): MeshStandardMaterial;
/** Brushed steel with rust patches, oxide halos, flakes, pitting and rust streaks; has a metalness map. */
export function makeRustedSteelMaterial(options?: RustedSteelOptions): MeshStandardMaterial;
/** Polished marble with clouding and two sets of veins. */
export function makeMarbleMaterial(options?: MarbleOptions): MeshStandardMaterial;
/** Woven cloth in plain weave. Pairs well with applyFabricSheen. */
export function makeWovenMaterial(options?: WovenOptions): MeshStandardMaterial;
export { applyTriplanar } from './reality-swap.js';
export { makeStencilDecal, type StencilDecal, type StencilDecalOptions } from './type3d.js';
export {};
