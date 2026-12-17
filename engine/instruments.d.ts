import type {BufferGeometry,DataTexture,Vector4} from 'three';
/** Atlas order. 8 columns x 6 rows, 24 x 32 texels per cell. */
export const instrumentLetters:string;
export function instrumentAtlas(name?:string):DataTexture;
/** XYZ in model space followed by digit channel 0..3 and a power of two for vertex UV. */
export type SegmentCorner=[number,number,number,number,number];
export type SegmentQuad=(a:SegmentCorner,b:SegmentCorner,c:SegmentCorner,d:SegmentCorner)=>void;
export function segmentDigit(quad:SegmentQuad,index:number,cx:number,cy:number,w:number,h:number,z?:number,extended?:boolean):void;
export function segmentMask(symbol:number|'N'|'R'|' '):number;
/** Write gear and km/h digits, normalized revs, pedals and warning. speed in m/s, rpm as fraction of redline. */
export function setDriveReadout(digits:Vector4,bars:Vector4,gear:number,speed:number,rpm:number,throttle:number,brake:number,warning?:boolean):number;
/** Vertex helpers float saltSegment(vec4 digits,vec2 channel), float saltLevel(vec4 bars,vec2 channel). */
export const segmentGLSL:string;

export type PanelInk=readonly [number,number,number,number,number];
export type PanelPoint=[number,number,number,number?];
export type PanelFrame=(x?:number,y?:number,z?:number)=>PanelPoint;
export function panelFrame(x:number,y:number,z:number,yaw?:number,tilt?:number):PanelFrame;
export function insetFrame(frame:PanelFrame,x:number,y:number,z:number,angle?:number):PanelFrame;
export function panelInk(hex:number,kind?:number,param?:number):PanelInk;
export interface PanelBankOptions {
  capacity?:number; indexCapacity?:number; lean?:boolean; label?:PanelInk; glyphKind?:number;
}
export interface PanelBank {
  patch(ink:PanelInk,across:number,along:number,point:(u:number,v:number,i:number,j:number)=>PanelPoint):void;
  face(ink:PanelInk,points:readonly PanelPoint[],uv?:ReadonlyArray<readonly [number,number]>):void;
  pad(frame:PanelFrame,ink:PanelInk,x:number,y:number,z:number,width:number,height:number,radius?:number,depth?:number,bevel?:number,steps?:number):void;
  disc(frame:PanelFrame,ink:PanelInk,x:number,y:number,z:number,radius:number,depth?:number,bevel?:number,steps?:number):void;
  ring(frame:PanelFrame,ink:PanelInk,x:number,y:number,z:number,radius:number,profile:ReadonlyArray<readonly [number,number,number?]>,steps?:number,start?:number,span?:number):void;
  strip(frame:PanelFrame,ink:PanelInk,x:number,y:number,z:number,width:number,height:number):void;
  type(frame:PanelFrame,text:string|readonly (string|number)[],x:number,y:number,z:number,height:number,ink?:PanelInk,step?:number):void;
  geometry():BufferGeometry;
}
export function panelBank(options?:PanelBankOptions):PanelBank;
export interface GaugeFrame {
  time?:number; dt?:number; speed?:number; pitch?:number; roll?:number;
  steer?:number; indicator?:number; gear?:number; rpm?:number;
}
export class DriveGauge {
  constructor(options?:{ratios?:readonly number[];shifts?:readonly number[];finalDrive?:number});
  readonly rpm:number; readonly gear:number; readonly glyph:number;
  readonly kmh:number; readonly turn:number;
  /** A finite rpm and integer gear override the optional speed-based approximation. */
  update(frame?:GaugeFrame,radius?:number):this;
}

/** Distance to decimal glyph strokes in a centred local chart. IDs 10 and 11 draw Q and A. */
export const plateDigitsGLSL:string;
