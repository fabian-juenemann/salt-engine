import type { Material } from 'three';

export interface ShaderPatchMiss {
  scope: string;
  what: string;
  count: number;
  anchor: string;
  time: number;
}

export interface ReplaceOnceOptions {
  /** Throw TypeError when the anchor matches 0 or >= 2 times. Default true. */
  strict?: boolean;
  /** Record misses in the module registry inspected by auditShaderPatches(). Default true. */
  record?: boolean;
  /** Label prefix used in error messages and miss records. */
  scope?: string;
}

export interface PatchMaterialOptions {
  /** Human-readable label for errors and miss records. Defaults to material.name or type. */
  label?: string;
  /** Throw TypeError if the anchor is missing or ambiguous. Default true. */
  strict?: boolean;
}

export function recordShaderPatchMiss(entry: Partial<ShaderPatchMiss>): void;
export function getShaderPatchMisses(): ShaderPatchMiss[];
export function clearShaderPatchMisses(): void;
export function replaceOnce(
  text: string,
  from: string,
  to: string,
  what?: string,
  options?: ReplaceOnceOptions
): string;
export function patchMaterial(
  material: Material,
  stage: 'vertex' | 'fragment',
  from: string,
  to: string,
  options?: PatchMaterialOptions
): boolean;
