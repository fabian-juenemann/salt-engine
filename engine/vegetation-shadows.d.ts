import type {Vector3Like} from 'three';
import type {Vegetation} from './vegetation.js';
import type {SunCache} from './sun.js';

export interface VegetationShadowOptions {
  slack?:number;
  name?:string;
}
export class VegetationShadows {
  constructor(field:Vegetation,shadow:SunCache,center:Pick<Vector3Like,'x'|'z'>,options?:VegetationShadowOptions);
  readonly field:Vegetation;
  readonly shadow:SunCache;
  readonly center:Pick<Vector3Like,'x'|'z'>;
  readonly slack:number;
  update(sun:Vector3Like):boolean;
  report():{kept:number;total:number;writes:number};
  dispose():void;
}
