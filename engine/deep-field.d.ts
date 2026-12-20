import type {BufferGeometry,Points,ShaderMaterial} from 'three';
export class DeepField {
 constructor(options?:{
   seed?:number,count?:number,span?:number,
   /** Radius in field units over which the central clearing fades out. */
   clearRadius?:number,
   /** Maximum projected radii in pixels. Both default to 188. */
   discLimit?:number,mistLimit?:number,
   /** Store square-root RGB and linear arm weights as normalised unsigned 16-bit values. Defaults to false. */
   packedColour?:boolean
 });
 readonly root:Points<BufferGeometry,ShaderMaterial>;
 /** Total size of the three vertex attribute arrays in bytes. */
 readonly bytes:number;
 sample(height:number,intensity?:number):this;
 dispose():void;
}
