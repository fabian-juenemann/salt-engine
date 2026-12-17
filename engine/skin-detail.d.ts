import type {IUniform,ShaderMaterial,Vector3} from 'three';
import type {SparseMorphs} from './morph.js';

type Triple=readonly [number,number,number];
/** Trusted local GLSL scalar expression for the skin variation hook. */
export function freckleLayer(mask?:string,density?:readonly [number,number]):string;
export function irisDetail(material:ShaderMaterial,options?:{ring?:Triple;sweep?:IUniform<Vector3>}):ShaderMaterial;
export function eyeCorner(material:ShaderMaterial,center:readonly [x:number,y:number]):ShaderMaterial;
/** A one-byte indicator per vertex based on the downward displacement of the jaw. */
export function upperArcade(morph:SparseMorphs,channel:number,drop?:number):Uint8Array;
export function mouthLight(material:ShaderMaterial,origin:Triple):ShaderMaterial;
