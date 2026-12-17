import type {ColorRepresentation,IUniform} from 'three';
import type {SurfaceOptions} from './lighting.js';

export interface CeramicOptions {
  /** Tile pitch and start of the first joint in world units. */
  size?:readonly [number,number];
  origin?:readonly [number,number];
  joint?:number;
  bevel?:number;
  grout?:ColorRepresentation;
  /** Brightness spread over individual tiles, default 0.17. */
  variation?:number;
  /** Edge tilt and centre curvature, represented as normal slopes. */
  slope?:number;
  bow?:number;
  /** Row offset in tiles, e.g. 0.5 for a running bond. */
  stagger?:number;
}
/** World-space glazed tile shader for axis-aligned floors and walls. */
export function ceramicTiles<T extends SurfaceOptions=SurfaceOptions>(options?:T,finish?:CeramicOptions):
  Omit<T,'fragmentHeader'|'coat'|'uniforms'> & {fragmentHeader:string;coat:string;uniforms:Record<string,IUniform>};
export {};
