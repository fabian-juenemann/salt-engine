import type { Color, Material } from 'three';

export type PaletteName =
  | 'coastal-dusk'
  | 'golden-piazza'
  | 'winter-hearth'
  | 'alpine-dawn'
  | 'temple-amber'
  | 'storm-relay'
  | 'museum-stone'
  | 'deep-biolum';

export const PALETTES: Readonly<Record<PaletteName, Readonly<Record<string, string>>>>;
export const PALETTE_NAMES: readonly PaletteName[];

export interface Palette {
  readonly name: string;
  readonly keys: readonly string[];
  readonly hex: Readonly<Record<string, string>>;
  readonly int: Readonly<Record<string, number>>;
  color(token: string, lightnessShift?: number): Color;
  get(token: string): number;
  mix(tokenA: string, tokenB: string, t?: number): Color;
  apply<M extends Material>(
    material: M,
    token: string,
    options?: { emissive?: string | null; emissiveIntensity?: number | null; lightnessShift?: number }
  ): M;
  pick(index: number, pool?: readonly string[]): Color;
}

export function makePalette(
  presetOrMap?: PaletteName | Record<string, string | number | Color>,
  overrides?: Record<string, string | number | Color> | null
): Palette;
