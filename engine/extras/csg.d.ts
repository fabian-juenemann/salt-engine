import type { BufferGeometry, Material, Mesh } from 'three';

export const ADDITION: number;
export const SUBTRACTION: number;
export const REVERSE_SUBTRACTION: number;
export const INTERSECTION: number;
export const DIFFERENCE: number;
export const HOLLOW_SUBTRACTION: number;
export const HOLLOW_INTERSECTION: number;

export class Brush extends Mesh {
  constructor(geometry?: BufferGeometry, material?: Material | Material[]);
  prepareGeometry(): void;
  disposeCacheData(): void;
}

export class Evaluator {
  attributes: string[];
  useGroups: boolean;
  consolidateGroups: boolean;
  evaluate(a: Brush, b: Brush, operation: number, targetBrush?: Brush): Brush;
  evaluateHierarchy(root: any, targetBrush?: Brush): Brush;
}

export function subtract(a: Brush | Mesh | BufferGeometry, b: Brush | Mesh | BufferGeometry, material?: Material | Material[]): Brush;
export function union(a: Brush | Mesh | BufferGeometry, b: Brush | Mesh | BufferGeometry, material?: Material | Material[]): Brush;
export function intersect(a: Brush | Mesh | BufferGeometry, b: Brush | Mesh | BufferGeometry, material?: Material | Material[]): Brush;
