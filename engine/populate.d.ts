import type { BoxGeometry, ColorRepresentation, InstancedMesh, Material } from 'three';

export type PopulateStyle = 'city' | 'colonnade' | 'ruins' | 'pylons';

export interface PopulateKeepClearZone {
  center: readonly [number, number, number];
  radius: number;
}

export interface PopulateSightline {
  from: readonly [number, number, number] | { x: number; y: number; z: number };
  to: readonly [number, number, number] | { x: number; y: number; z: number };
  /** Minimum lateral half-width clearance in meters. Default 4.5. */
  radius?: number;
  /** Frustum widening factor along distance (meters per meter). Default 0.08. */
  expand?: number;
}

export interface PopulateFrontOptions {
  /** Number of architectural instances to generate. Default 240. */
  count?: number;
  style?: PopulateStyle;
  area?: { minX?: number; maxX?: number; minZ?: number; maxZ?: number };
  /** Guaranteed sightline corridor kept free of structures (default width 9m along centerX 0). */
  clearCorridor?: { width: number; centerX?: number } | null;
  /** Camera-aware sightline cone(s) from camera eye to hero targets so angled cameras stay unobstructed! */
  clearSightline?: PopulateSightline | readonly PopulateSightline[] | null;
  /** Additional circular exclusion zones protecting hero monuments or controls. */
  keepClear?: readonly PopulateKeepClearZone[];
  minHeight?: number;
  maxHeight?: number;
  minWidth?: number;
  maxWidth?: number;
  material?: Material | null;
  color?: ColorRepresentation;
  colorVariation?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** Vertical box subdivisions for smooth WorldWarp bending. Default 4. */
  segmentsY?: number;
  /** Meters to embed each building base below y=0 so steep WorldWarp curls never expose floating gaps. Default 0.9. */
  baseSink?: number;
  seed?: number;
}

export interface PopulateFrontHandle {
  readonly mesh: InstancedMesh;
  readonly material: Material;
  readonly geometry: BoxGeometry;
  readonly count: number;
  readonly progress: number;
  /** Seek-safe 0..1 front wave driving architectural growth/collapse cleanly forward and backward. */
  setProgress(progress: number): this;
  dispose(): void;
}

export function populateFront(options?: PopulateFrontOptions): PopulateFrontHandle;
export {};
