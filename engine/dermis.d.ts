import type { Color, IUniform, ShaderMaterial, Texture, Vector3 } from 'three';
import type { SunCache, SunUniforms } from './sun.js';

type PortraitTriple = readonly [number, number, number];
export interface PortraitLightOptions {
  shadow?: SunCache | null;
  key?: PortraitTriple;
  rim?: PortraitTriple;
  intensity?: PortraitTriple;
  edge?: PortraitTriple;
  sky?: PortraitTriple;
  ground?: PortraitTriple;
  size?: number;
  softness?: number;
}
export interface DermisOptions {
  albedo?: Texture;
  /** Tangent-space normal XY in RG and roughness in B. */
  normalRoughness?: Texture;
  tint?: PortraitTriple;
  scatter?: number;
  oil?: number;
  bump?: number;
  roughness?: number;
  /** Trusted fragment shader code inserted after the albedo lookup. */
  variation?: string;
  /** Optional trusted code to attenuate local linear light before tone mapping. */
  attenuation?: string;
}
export interface PortraitEyeOptions {
  albedo?: Texture | null;
  cornea?: boolean;
  tint?: PortraitTriple;
  gloss?: number;
}
export class PortraitLight {
  constructor(options?: PortraitLightOptions);
  readonly shadow: SunCache | null;
  readonly header: string;
  readonly defines: { SHADOW_KEY?: 1 };
  readonly uniforms: Partial<SunUniforms> & {
    mainDir: IUniform<Vector3>;
    edgeDir: IUniform<Vector3>;
    mainLux: IUniform<Color>;
    edgeLux: IUniform<Color>;
    skyLux: IUniform<Color>;
    groundLux: IUniform<Color>;
    area: IUniform<number>;
    smoothLight: IUniform<number>;
  };
  /** Creates a caller-owned material. Textures and shared shadow maps stay with their owners. */
  skin(options?: DermisOptions): ShaderMaterial;
  eye(options?: PortraitEyeOptions): ShaderMaterial;
}
export interface CornealEyeOptions {
  iris?: Texture;
  sclera?: Texture;
  tint?: PortraitTriple;
  /** Normalized iris plane depth and radius, both strictly between zero and one. */
  depth?: number;
  radius?: number;
  /** Pupil fraction in [0.01, 0.96). */
  pupil?: number;
  gloss?: number;
}
/** Single depth-writing eye material for a uniformly scaled sphere facing local +Z. */
export function cornealEye(light: Pick<PortraitLight, 'defines' | 'uniforms'>, options?: CornealEyeOptions): ShaderMaterial;
export {};
