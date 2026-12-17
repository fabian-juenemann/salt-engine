import type {IUniform} from 'three';
export type VortexPoint={x:number;y:number;z:number};
export type VortexAxis=VortexPoint&{radius:number};
export interface VortexOptions {
  seed?:number;x?:number;y?:number;z?:number;height?:number;radius?:number;topRadius?:number;
  speed?:number;spin?:number;leanX?:number;leanZ?:number;profile?:'burgers'|'smooth';
}
export const vortexGLSL:string;
export class Vortex {
  constructor(options?:VortexOptions);
  readonly seed:number;x:number;y:number;z:number;height:number;radius:number;topRadius:number;
  speed:number;spin:number;leanX:number;leanZ:number;profile:'burgers'|'smooth';
  readonly uniforms:Record<string,IUniform>;
  step(seconds:number,intensity?:number):this;
  axis(h:number,out?:VortexAxis):VortexAxis;
  sample(x:number,y:number,z:number,out?:VortexPoint):VortexPoint;
}
