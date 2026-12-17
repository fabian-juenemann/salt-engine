import type {CookOptions, NormalArmOptions} from './cooker.js';
import type {TexturePackManifest, NormalArmManifest} from './texture-pack.js';

export interface CookImageOptions extends CookOptions {
  /** Reserve on the output volume after saving. Default zero. */
  minFreeBytes?: number;
  /** Binary table or single-channel stamp encoding. Default gzip. */
  compression?: 'gzip' | 'raw';
}
/** Node only. Requires the optional sharp package. Output must be a new directory. */
export function cookImage(input: string, output: string, settings?: CookImageOptions): Promise<TexturePackManifest>;
/** Opt-in, matched OpenGL tangent-space normal and linear ARM maps. Output must be a new directory. */
export function cookNormalArmImages(normalInput: string, armInput: string, output: string,
  settings?: NormalArmOptions & Pick<CookImageOptions,'minFreeBytes'|'compression'>): Promise<NormalArmManifest>;
