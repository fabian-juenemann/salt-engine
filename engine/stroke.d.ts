import type { Camera, ColorRepresentation, Group, Object3D, Scene, Vector3 } from 'three';

export type StrokePointInput = readonly [number, number] | readonly [number, number, number] | Vector3 | { x: number; y?: number; z: number };

export interface StrokeRecord {
  readonly id: number;
  readonly points: Vector3[];
  readonly rawPoints: Vector3[];
  readonly start: Vector3;
  readonly end: Vector3;
  readonly mid: Vector3;
  readonly dir: Vector3;
  readonly normalXZ: Vector3;
  readonly length: number;
  readonly closed: boolean;
  readonly mesh: Group;
}

export interface StrokePadOptions {
  camera: Camera;
  domElement?: HTMLElement | null;
  /** Optional Scene to auto-add previewGroup into. */
  scene?: Scene | null;
  /** Horizontal draw plane height in meters. Default 0. */
  planeY?: number;
  /** Optional target mesh(es) to raycast onto before falling back to planeY. */
  target?: Object3D | readonly Object3D[] | null;
  /** Horizon-safe clamp radius in meters (prevents grazing rays from shooting to infinity). Default 85. */
  maxDistance?: number;
  /** Minimum world-meter sample spacing while dragging. Default 0.25. */
  minStep?: number;
  /** Minimum total stroke length in meters to commit. Default 0.4. */
  minLength?: number;
  /** Collapse each stroke to a razor-straight segment [start, end] (great for folds, walls, cuts). Default false. */
  straighten?: boolean;
  /** Auto-close loop if start and end are within this distance (0 disables). Default 0. */
  closeThreshold?: number;
  /** Render live 3D ribbon bars on drawn strokes. Default true. */
  preview?: boolean;
  previewColor?: ColorRepresentation;
  previewWidth?: number;
  previewHeight?: number;
  /** Optional GroundCanvas instance to automatically carve/paint along every committed stroke. */
  ground?: {
    tracePath(pts: readonly Vector3[], opts?: Record<string, unknown>): unknown;
    clear?(): unknown;
    commit(): unknown;
  } | null;
  /** Optional GroundCanvas carving options (also accepts GrabRig's unified `{ ground, width, depth }` shape!). */
  carve?: ({
    ground?: {
      tracePath(pts: readonly Vector3[], opts?: Record<string, unknown>): unknown;
      clear?(): unknown;
      commit(): unknown;
    } | null;
    width?: number;
    depth?: number;
    [key: string]: unknown;
  }) | null;
  enabled?: boolean;
  onStart?: ((point: Vector3, pad: StrokePad) => void) | null;
  onMove?: ((point: Vector3, livePoints: readonly Vector3[], pad: StrokePad) => void) | null;
  onEnd?: ((stroke: StrokeRecord, pad: StrokePad) => void) | null;
  onUndo?: ((removed: StrokeRecord, pad: StrokePad) => void) | null;
  onClear?: ((pad: StrokePad) => void) | null;
}

export class StrokePad {
  constructor(options: StrokePadOptions);
  camera: Camera;
  domElement: HTMLElement | null;
  planeY: number;
  maxDistance: number;
  straighten: boolean;
  enabled: boolean;
  readonly drawing: boolean;
  readonly strokes: StrokeRecord[];
  readonly previewGroup: Group;
  pickEvent(e: { clientX: number; clientY: number }): Vector3 | null;
  pickNdc(ndcX: number, ndcY: number): Vector3;
  addStroke(spec: readonly StrokePointInput[] | { points: readonly StrokePointInput[] } | { start: StrokePointInput; end: StrokePointInput }): StrokeRecord | null;
  undo(): StrokeRecord | null;
  clear(): this;
  replay(specs: readonly (readonly StrokePointInput[] | { points: readonly StrokePointInput[] } | { start: StrokePointInput; end: StrokePointInput })[]): StrokeRecord[];
  dispose(): void;
}
export {};
