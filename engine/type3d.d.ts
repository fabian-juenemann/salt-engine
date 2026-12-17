import type { ColorRepresentation, Group, Material, Mesh, MeshStandardMaterial, CanvasTexture } from 'three';

export type Sign3DStyle = 'brutalist' | 'condensed' | 'stencil';
export type Sign3DRevealMode = 'stomp' | 'rise' | 'typewriter' | 'wave';

export interface Sign3DOptions {
  /** Architectural typeface style preset. Default 'brutalist'. */
  style?: Sign3DStyle;
  /** Letter height in world meters. Default 1.2. */
  height?: number;
  /** Optional max width in world meters - proportionally shrinks longer lines on init & setText() so headlines never overhang monoliths! */
  maxWidth?: number | null;
  /** Extrusion depth in world meters. Default 0.24. */
  depth?: number;
  /** Chamfer bevel size in world meters (0 disables bevel). Default 0.025. */
  bevel?: number;
  strokeRatio?: number;
  aspect?: number;
  letterSpacing?: number;
  lineHeight?: number;
  align?: 'center' | 'left' | 'right';
  /** Vertical anchor around group y=0: 'bottom' places baseline flush at y=0 (great for plinths/walls), 'center' (default) centers vertically, 'top' hangs downward from y=0. */
  vAlign?: 'bottom' | 'center' | 'top';
  color?: ColorRepresentation;
  /** Separate color for extruded bevel/side walls so dark letters never merge into solid blobs at wide angles (auto-contrasts dark faces by default; pass null to disable). */
  sideColor?: ColorRepresentation | null;
  roughness?: number;
  metalness?: number;
  material?: Material | null;
  sideMaterial?: Material | null;
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** When true (default), each letter is its own Mesh for physics, BreakawayParts or staggered motion. */
  separateLetters?: boolean;
}

export interface Sign3DShatterOptions {
  /** Outward impulse speed in m/s. Default 6.0. */
  speed?: number;
  /** Horizontal fan-out speed in m/s. Default 4.2. */
  spread?: number;
  /** Upward launch speed in m/s. Default 4.5. */
  up?: number;
  /** Angular tumble speed in rad/s. Default 5.2. */
  spin?: number;
  /** Downward gravity in m/s^2. Default 16.0. */
  gravity?: number;
  /** Optional local floor Y clamp so fallen letters rest on the ground. */
  floorY?: number | null;
  seed?: number;
}

export interface Sign3D {
  readonly group: Group;
  readonly letters: Mesh[];
  readonly text: string;
  /** Exact world-meter dimensions of the current sign text ({ width, height, depth }). */
  readonly bounds: { width: number; height: number; depth: number };
  readonly material: Material;
  readonly sideMaterial: Material | null;
  /** Updates sign text (O(1) no-op if unchanged; automatically preserves attached WorldWarp & RealitySwap). */
  setText(nextText: string): Sign3D;
  /** Seek-safe per-letter animation choreography (accepts (mode, progress) or shorthand (progress) defaulting to 'stomp'). */
  reveal(mode?: Sign3DRevealMode | number, progress?: number): Sign3D;
  /** Launch separate letters into deterministic ballistic rubble tumble. */
  shatter(options?: Sign3DShatterOptions): Sign3D;
  /** Deterministically evaluate shatter state at elapsed seconds (seek/scrub-safe in Director.sample). */
  sampleShatter(elapsedSec: number, options?: Sign3DShatterOptions): Sign3D;
  /** Advance active shatter simulation by dt seconds inside stage.start(dt). */
  updateShatter(dt?: number): Sign3D;
  /** Restore all letters cleanly to their resting base positions. */
  resetShatter(): Sign3D;
  dispose(): void;
}

export interface StencilDecalOptions {
  width?: number;
  height?: number;
  pxWidth?: number;
  pxHeight?: number;
  color?: string;
  /** CSS background color or null for transparent stencil painted directly onto surfaces. */
  bg?: string | null;
  border?: string | null;
  borderWidth?: number;
  font?: string;
  align?: 'center' | 'left' | 'right';
  /** Weathering grit/erosion intensity in 0..1. Default 0.18. */
  wear?: number;
  roughness?: number;
  metalness?: number;
  opacity?: number;
  doubleSided?: boolean;
  /** Shorthand uniform subdivision segments for WorldWarp bending. */
  segments?: number;
  /** Optional plane subdivision segments so decals bend cleanly with WorldWarp. */
  segmentsX?: number;
  segmentsY?: number;
}

export interface StencilDecal {
  readonly mesh: Mesh;
  readonly texture: CanvasTexture;
  readonly material: MeshStandardMaterial;
  readonly canvas: HTMLCanvasElement;
  setText(nextText: string | readonly string[]): this;
  dispose(): void;
}

export function makeSign3D(text: string, options?: Sign3DOptions): Sign3D;
export function makeStencilDecal(text: string | readonly string[], options?: StencilDecalOptions): StencilDecal;
export {};
