import type {IUniform} from 'three';
import type {SurfaceOptions} from './lighting.js';

export interface KnitOptions{
  /** Columns and rows per UV repeat. Positive, up to 16384. */
  stitches?:readonly [number,number];
  /** Normal perturbation strength, 0 to 2. */
  relief?:number;
  /** Broad fibre reflection at grazing angles, 0 to 1. */
  sheen?:number;
}
/** Reusable fragment functions knitRib and knitSheen, with the saltKnit uniform. */
export const knitGLSL:string;
export function knitFabric<T extends SurfaceOptions=SurfaceOptions>(options?:T,finish?:KnitOptions):
 Omit<T,'fragmentHeader'|'coat'|'shade'|'uniforms'> & {fragmentHeader:string;coat:string;shade:string;uniforms:Record<string,IUniform>};
export {};
