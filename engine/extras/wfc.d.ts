export class PoissonDiskSampling {
  constructor(options: { shape: number[]; minDistance: number; maxDistance?: number; tries?: number }, rng?: () => number);
  fill(): number[][];
}

export const DEFAULT_EROSION_PARAMS: Record<string, number>;
export function erodeStep(heightmap: Float32Array, size: number, rng: () => number, params?: Record<string, number>): number;
export function erodeHeightmap(
  heightmap: Float32Array,
  size: number,
  options?: { droplets?: number; seed?: number; params?: Record<string, number> }
): { heightmap: Float32Array; sedimentDelta: Float32Array };

export function scatterPoisson(options?: {
  shape?: number[];
  minDistance?: number;
  maxDistance?: number;
  tries?: number;
  seed?: number;
}): number[][];

export interface WfcTile3D {
  id: string;
  weight?: number;
  sockets: { px: string; nx: string; py: string; ny: string; pz: string; nz: string };
}

export class WaveFunctionCollapse3D {
  constructor(tiles: WfcTile3D[], options?: { seed?: number });
  solve(sx: number, sy: number, sz: number, options?: { maxRetries?: number }): {
    ok: boolean;
    size: [number, number, number];
    grid: string[];
    at(x: number, y: number, z: number): string | null;
  };
}
