import type { Object3D } from 'three';
import type { BakeSourceOptions } from './probes.js';

type Triple = readonly [number, number, number];

export interface BakeFieldOptions extends BakeSourceOptions {
  /** Probe distance in scene units when size is not given. Default 1. */
  spacing?: number;
  /** Rays per probe direction, 1 to 8192. Default 64 (the native baker uses 128). */
  samples?: number;
  /** Diffuse bounces, 1 to 12. Default 3. */
  bounces?: number;
  /** Mixed into the random sequence. Default 0 follows the native baker's sequence exactly. */
  seed?: number;
  /** Called with the finished share, 0 to 1, about 100 times. */
  onProgress?: (share: number) => void;
}

export interface ParsedBakeSource {
  size: [number, number, number];
  min: [number, number, number];
  max: [number, number, number];
  /** Normalized. */
  sun: [number, number, number];
  energy: [number, number, number];
  sky: [number, number, number];
  /** 9 floats per triangle. */
  positions: Float32Array;
  /** Linear RGB per triangle. */
  albedo: Float32Array;
}

/** Parse the text that bakeSource() writes. Throws on input the native baker would refuse. */
export function parseBakeSource(text: string): ParsedBakeSource;

/**
 * Bake an SLT1 irradiance field in JavaScript (Node or a worker), byte-compatible with decodeField(),
 * fetchField() and Lighting({ probes }). scene is an Object3D (its proxy is collected like bakeSource())
 * or bakeSource() text. Without min/max the grid spans the included meshes; without size it follows spacing.
 */
export function bakeField(scene: Object3D | string, options?: BakeFieldOptions & { min?: Triple; max?: Triple }): Uint8Array;
