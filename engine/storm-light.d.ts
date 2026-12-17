import type {Vector4,IUniform} from 'three';
import type {SurfaceLamp} from './lighting.js';
import type {StormFrame} from './tempest.js';
export class StormLight implements SurfaceLamp {
  constructor(options?:{lamp?:SurfaceLamp|null;power?:number;elevation?:number});
  readonly uniforms:Record<string,IUniform>;readonly header:string;readonly apply:string;
  readonly key:Vector4;readonly power:number;
  update(frame:Pick<StormFrame,'flash'|'strikeX'|'strikeZ'>):this;
}
