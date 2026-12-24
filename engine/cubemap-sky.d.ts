import type { Camera, CubeTexture, Group, Quaternion } from 'three';
import type { BlockEncoder } from './block-textures.js';

export interface SkyFallback {
  root: Group;
  set(gain: number, turn?: number, frame?: Quaternion | null): unknown;
  update(camera: Camera): unknown;
  dispose?(): void;
}

export interface CubemapSkyOptions {
  fallback?: SkyFallback | null;
  path?: string;
  files?: string[];
  gainScale?: number;
  enabled?: boolean;
  renderOrder?: number;
  name?: string;
  onUpgrade?: ((cube: CubeTexture) => void) | null;
  /** Turn the faces into blocks after they are shown, if they pass the rule of this encoder. */
  blocks?: Pick<BlockEncoder, 'supports' | 'encode'> | null;
}

export interface CubemapSky {
  readonly root: Group;
  readonly isHiRes: boolean;
  setDefaultFrame(quaternion: Quaternion | null): void;
  set(gain: number, turn?: number, frame?: Quaternion | null): this;
  update(camera: Camera): this;
  dispose(): void;
}

export function createCubemapSky(options?: CubemapSkyOptions): CubemapSky;
