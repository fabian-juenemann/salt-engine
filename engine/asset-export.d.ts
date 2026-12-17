import type {Object3D,Texture} from 'three';

/** Inputs for standalone binary glTF. No network or filesystem access. */
export interface AssetExportOptions {
  /** Original PNG/JPEG/WebP bytes keyed by Texture. Required for all maps in Node.
   * In browsers omit this to let Three encode already decoded, readable images. */
  readonly images?:ReadonlyMap<Texture,Uint8Array>;
  /** Optional attribution stored in glTF asset.copyright. */
  readonly copyright?:string;
}

/** Export a visible static group, mesh or scene as a self-contained GLB.
 * Rejects unsupported input with the offending hierarchy path.
 * Keep resources alive and unchanged until the promise settles. */
export function exportAsset(root:Object3D,options?:AssetExportOptions):Promise<Uint8Array>;

