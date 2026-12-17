import type {LensPass,LensOutput} from './lens.js';
export interface PhotographicOptions {kelvin?:number;exposure?:number;toe?:number;shoulder?:number;dither?:number}
export interface PhotographicOutput extends LensOutput {
  readonly uniforms:{
    uSaltPhotoBalance:{value:[number,number,number]};
    uSaltPhotoExposure:{value:number}; uSaltPhotoToe:{value:number};
    uSaltPhotoShoulder:{value:number}; uSaltPhotoDither:{value:number};
  };
}
export function photographicOutput(options?:PhotographicOptions):PhotographicOutput;
export function sharpenLens<T extends LensPass>(lens:T):T;
