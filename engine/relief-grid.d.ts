import type {BufferGeometry,DataTexture,Material,Mesh} from 'three';
export type ElevationArray=Float32Array|Float64Array;
export interface ReliefEncoding {base?:number;step?:number}
export interface ReliefField extends ReliefEncoding { axis:ArrayLike<number>;heights:ElevationArray }
export interface ReliefGrid {
 readonly axis:Float64Array;readonly extent:number;readonly cells:number;readonly stride:number;
 readonly header:string;readonly base:number;readonly step:number;
 index(value:number):number;
 sample(heights:ElevationArray,outside?:number):(x:number,z:number)=>number;
}
export interface ReliefMeshOptions {
 /** World height below which fully submerged triangles may be removed. */
 water?:number;
 /** Higher values simplify more strongly. */
 error?:number;
 /** Root block in cells, a power of two from 2 through 128. */
 block?:number;
 /** Chunk boundaries in cells, starting at zero. Each span must fit 16-bit indices. */
 bins?:readonly number[];
}
export function reliefGrid(bands:readonly (readonly [count:number,spacing:number])[],options?:ReliefEncoding):ReliefGrid;
export function terrainReliefMap(model:ReliefField):DataTexture;
export function reliefMeshes<M extends Material>(model:ReliefField,material:M,options?:ReliefMeshOptions):Mesh<BufferGeometry,M>[];
export function shapeShoals(model:ReliefField,options?:{level?:number;slope?:number;width?:number;blend?:number}):void;
