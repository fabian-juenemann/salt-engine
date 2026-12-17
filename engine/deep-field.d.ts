import type {BufferGeometry,Points,ShaderMaterial} from 'three';
export class DeepField {
 constructor(options?:{seed?:number,count?:number,span?:number});
 readonly root:Points<BufferGeometry,ShaderMaterial>;
 readonly bytes:number;
 sample(height:number,intensity?:number):this;
 dispose():void;
}
