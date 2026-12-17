import type {Vector3Like} from 'three';
export interface FocusSource { position:Vector3Like }
export interface SourceFocusOptions<T extends FocusSource> {
  radius:number;
  release?:number;
  vertical?:number;
  accept?:(item:T)=>boolean;
  retain?:(item:T)=>boolean;
}
export class SourceFocus<T extends FocusSource=FocusSource> {
  constructor(options:SourceFocusOptions<T>);
  keeps(item:T|null,origin:Vector3Like):boolean;
  choose(items:Iterable<T>,origin:Vector3Like,current?:T|null):T|null;
}
