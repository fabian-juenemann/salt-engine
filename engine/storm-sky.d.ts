import type {ShaderMaterial} from 'three';
import type {StormFrame} from './tempest.js';
export interface StormSkyOptions {
  shader?:string;intracloud?:number;anvil?:number;scud?:number;horizon?:number;
  flashScale?:number;ambientGlow?:number;cloudAltitude?:number;bearing?:number;
}
export interface StormSky {update(frame:Partial<StormFrame>,severity?:number):void;dispose():void}
export function stormSky(material:ShaderMaterial,options?:StormSkyOptions):StormSky;
