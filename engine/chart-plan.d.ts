import type { BufferGeometry, Mesh } from 'three';

export interface ChartPlanOptions {
  /** Largest angle between a triangle and its chart's seed normal, in degrees, 0 to 90. Default 35. */
  maxAngle?: number;
  /** Texels between charts and to the atlas border, integer 0 to 64. Default 2. */
  padding?: number;
  /** Texels per scene unit. Without it the charts are scaled to fill a size x size atlas. */
  density?: number;
  /** Atlas side for the automatic density, 16 to maxSize. Default 512. */
  size?: number;
  /** Largest atlas side, 16 to 8192. Default 4096. */
  maxSize?: number;
  /** Attribute to write. Default 'uv1' (Three lightMap with lightMap.channel = 1, and lightmap.js). */
  attribute?: string;
  /** Allow replacing an existing attribute of that name. Default false. */
  replace?: boolean;
  /** Mesh input: measure in world space (default true). */
  world?: boolean;
  /** Mesh input: set mesh.geometry to the result (default true). The old geometry is returned, not disposed. */
  assign?: boolean;
  /** Distance under which positions count as one vertex for adjacency. Default 1e-6 of the bounds diagonal. */
  weld?: number;
}

/** A packed chart in the lightmap.js chart shape. origin + u * s + v * t (s, t in 0..1) spans the chart plane. */
export interface PlannedChart {
  id: string;
  /** Lower-left texel of the content rectangle, excluding the padding. */
  x: number;
  y: number;
  width: number;
  height: number;
  origin: number[];
  u: number[];
  v: number[];
  normal: number[];
  triangles: number;
}

export interface ChartPlan {
  /** New indexed geometry: vertices split on chart seams, triangle order, groups and draw range kept. */
  geometry: BufferGeometry;
  /** The mesh's previous geometry when it was replaced, otherwise null. */
  previous: BufferGeometry | null;
  width: number;
  height: number;
  /** Texels per scene unit that was used. */
  density: number;
  padding: number;
  charts: PlannedChart[];
  /** Chart index of every triangle. */
  triangleCharts: Int32Array;
  /** Share of the atlas covered by chart rectangles. */
  utilization: number;
}

/**
 * Split a mesh into nearly planar charts, pack them into one atlas and write normalized Uint16 uv1.
 * Accepts a Mesh (world units, geometry replaced unless assign is false) or a BufferGeometry.
 */
export function planCharts(target: Mesh | BufferGeometry, options?: ChartPlanOptions): ChartPlan;
