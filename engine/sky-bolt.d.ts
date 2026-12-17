import type {Mesh} from 'three';
import type {StormFrame} from './tempest.js';
export interface BoltOrigin {x?:number;y?:number;z?:number;height?:number}
export class SkyBolt {
  constructor(options?:{seed?:number;segments?:number;width?:number});
  readonly mesh:Mesh;readonly bytes:number;
  update(state:Pick<StormFrame,'strike'|'strikeX'|'strikeZ'|'flash'|'distance'>,origin?:BoltOrigin):void;
  dispose():void;
}
