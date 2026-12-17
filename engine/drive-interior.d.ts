import type {BufferGeometry,ColorRepresentation,Group,Object3D,Texture,Vector3} from 'three';
import type {GaugeFrame} from './instruments.js';
import type {Lighting} from './lighting.js';

export interface CockpitFrame extends GaugeFrame {
  style?:number; color?:ColorRepresentation;
  evening?:number;rain?:number;tunnel?:number;
  signal?:'red'|'amber'|'green'|null;
}
export interface CockpitMirror {
  center:Vector3;normal:Vector3;up:Vector3;width:number;height:number;
  setViewport(x?:number,y?:number,w?:number,h?:number):void;
  setTexture(texture:Texture|null,flipX?:boolean):void;
}
export interface Cockpit {
  root:Group;geometries:BufferGeometry[];
  mirrors:Record<'left'|'right'|'center',CockpitMirror>;
  update(frame?:CockpitFrame):void;
  setDisplay(texture:Texture|null):void;
  setLabels(texture:Texture|null):void;
  report():{style:number;gear:number;rpm:number;kmh:number;wheel:number;draws:number;triangles:number;
    meshBytes:number;atlasBytes:number;visible:boolean;closed:boolean};
  dispose():void;
}
export interface CockpitOptions {
  scene?:Object3D;lean?:boolean;lighting?:Lighting;quay?:boolean;
  labels?:Texture|null;display?:Texture|null;wheelRatio?:number;
}
export function cockpitPane(style:number,f:number,v:number,out?:Vector3):Vector3;
export function buildCockpit(options?:CockpitOptions):Cockpit;
