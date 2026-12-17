import type {Mixer} from './audio.js';

export type RoomTriple = readonly [number,number,number];
export type RoomFace = 'left' | 'right' | 'floor' | 'ceiling' | 'front' | 'back';
/** Named surface or absorption fractions at 125, 1000 and 4000 Hz. */
export type RoomMaterial = 'brick' | 'concrete' | 'curtain' | 'glass' | 'tile' | 'wood' | 'metal'
  | 'acoustic' | 'open' | RoomTriple;
export interface RoomShape {
  /** Width, height and depth in meters. */
  size?:RoomTriple;
  /** Fractional coordinates measured from left, floor and front. */
  listener?:RoomTriple;
  material?:RoomMaterial;
  surfaces?:Partial<Record<RoomFace,RoomMaterial>>;
  maxSeconds?:number;
}
export interface RoomResponse {
  absorption:RoomTriple;
  /** Modeled seconds to decay by 60 dB. The impulse duration is separately capped. */
  rt60:RoomTriple;
  predelay:number;
  duration:number;
  taps:{face:RoomFace;delay:number;gain:number;pan:number}[];
}
export interface RoomRecipe extends RoomShape {seed?:number}
export function roomResponse(options?:RoomShape):RoomResponse;
export function bakeRoom(context:BaseAudioContext,options?:RoomRecipe & {bytes?:number}):AudioBuffer;

export interface ReverbOptions {
  groups?:readonly string[];
  returnGroup?:string;
  wet?:number;
  bytes?:number;
}
export interface ReverbReport {
  rooms:number;
  bytes:number;
  limit:number;
  wet:number;
  active:string|null;
  /** Undefined for an empty queue, null for a queued dry transition. */
  pending:string|null|undefined;
  fading:boolean;
  processors:number;
}
export class RoomReverb {
  constructor(mixer:Pick<Mixer,'context'|'bus'|'closed'>,options?:ReverbOptions);
  readonly closed:boolean;
  prepare(name:string,options?:RoomRecipe):this;
  remove(name:string):this;
  wet(level:number,seconds?:number):this;
  /** Pass null to fade back to the dry mix. */
  enter(name:string|null,seconds?:number):this;
  /** Flush the active tail and keep its selected preset. */
  clear():this;
  report():ReverbReport;
  dispose():void;
}
