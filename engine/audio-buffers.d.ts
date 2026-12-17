import type {RoomResponse} from './room.js';

type AudioWriter=Pick<BaseAudioContext,'sampleRate'|'createBuffer'>;
export class ImpulseReturn {
  constructor(context:BaseAudioContext,impulse:AudioBuffer,inputs:AudioNode|readonly AudioNode[],output:AudioNode);
  readonly active:boolean;
  /** Clear all tails behind an already closed gate. */
  reset():this;
  dispose():void;
}
export interface ImpulseOptions {seed?:number;bytes?:number}
export interface DiffuseImpulseOptions extends ImpulseOptions {
  seconds?:number;
  level?:number;
  predelay?:number;
  stereoDelay?:number;
  taps?:readonly (readonly [seconds:number,gain:number])[];
}
export function roomImpulse(context:AudioWriter,model:RoomResponse,options?:ImpulseOptions & {
  maxFrames?:number;
}):Generator<void,AudioBuffer>;
export function diffuseImpulse(context:AudioWriter,options?:DiffuseImpulseOptions):Generator<void,AudioBuffer>;

export function noiseBuffer(context:AudioWriter,options?:{rate?:number;frames?:number;rng?:()=>number}):AudioBuffer;
export function filteredNoise(samples:Float32Array,rng:()=>number,poles:readonly number[],
  combine:(index:number,raw:number,low:number,body:number,mid:number,top:number)=>number,
  warmup?:number):Generator<void,void>;
/** Step is radians per sample. Decay is the exponent of loss per sample. */
export function addPartial(samples:Float32Array,step:number,amplitude:number,phase?:number,
  decay?:number):Generator<void,void>;
export function modulateLoop(samples:Float32Array,delay:(phase:number)=>number,
  pressure:(phase:number)=>number):Generator<void,void>;
export interface DropOptions {
  attack?:number;
  drift?:number;
  tone?:number;
  grain?:number;
  rng?:()=>number;
}
export function addDrop(samples:Float32Array,at:number,rate:number,hz:number,level:number,
  seconds:number,options?:DropOptions):void;
