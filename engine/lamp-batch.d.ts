import type {BufferGeometry,ColorRepresentation,IUniform,Mesh,ShaderMaterial,Texture} from 'three';
export type HaloLamp=readonly [x:number,y:number,z:number,r:number,g:number,b:number,radius:number];
export type ShaftLamp=readonly [x:number,y:number,z:number,dx:number,dy:number,dz:number,
  startRadius:number,endRadius:number,color:ColorRepresentation,intensity:number];
export type LampMesh=Mesh<BufferGeometry,ShaderMaterial>;
/** A single additive draw. RGB values are linear. Change material.uniforms.gain.value to dim. */
export function lampHalos(emitters:readonly HaloLamp[],options?:{gain?:number;renderOrder?:number}):LampMesh;
/** Noise and clock remain caller-owned. Sweep is radians per second and phase in radians. */
export function lampShafts(emitters:readonly ShaftLamp[],options:{
  noise:Texture;time?:IUniform<number>;sweep?:readonly [number,number];renderOrder?:number;
}):LampMesh;
