import type {Mixer,Voice,PlayOptions} from './audio.js';

export interface AudioCadenceOptions {
  carry?:boolean;
  maxDelta?:number;
  immediate?:boolean;
}
export class AudioCadence {
  constructor(interval:number,options?:AudioCadenceOptions);
  readonly phase:number;
  readonly elapsed:number;
  readonly interval:number;
  reset(immediate?:boolean):this;
  /** Elapsed control seconds, or -1 between ticks. */
  advance(dt:number,force?:boolean):number;
}
export type AudioTarget=(param:AudioParam,value:number,seconds?:number,epsilon?:number)=>boolean;
export function audioTargets(context:Pick<BaseAudioContext,'currentTime'>,options?:{linear?:boolean}):AudioTarget;
export function fadeVoice(voice:Pick<Voice,'fade'>,previous:number|undefined,value:number,seconds?:number,epsilon?:number):number;
export class AudioBed {
  constructor(mixer:Mixer,key:string,options?:Omit<PlayOptions,'loop'>);
  readonly level:number;
  readonly voice:Voice;
  set(level:number,loss?:number,seconds?:number):this;
  dispose():void;
}
export class AudioReflection {
  constructor(context:BaseAudioContext,source:AudioNode,destination:AudioNode,options?:{
    seconds?:number;
    cutoff?:number;
  });
  readonly level:number;
  set(level:number,seconds?:number,epsilon?:number):this;
  dispose():void;
}
export interface AudioPoint {x:number;y:number;z:number}
export function audioPoint(position:AudioPoint|readonly [number,number,number],
  camera?:{matrixWorld:{elements:ArrayLike<number>}}|null,side?:number,ahead?:number,out?:AudioPoint):AudioPoint;

export class AudioIdle {
  constructor(mixer:Pick<Mixer,'pause'|'paused'|'closed'>,delayMs?:number);
  readonly pending:boolean;
  rest():void;
  cancel():void;
  wake(visible?:boolean):void;
  dispose():void;
}
export function audioRamp(param:AudioParam,at:number,value:number,duration:number):void;
export interface AudioQueueOptions {
  ahead?:number;
  lead?:number;
  period?:number;
}
export class AudioQueue {
  constructor(context:Pick<BaseAudioContext,'currentTime'> &
    Partial<Pick<BaseAudioContext,'state'|'addEventListener'|'removeEventListener'>>,schedule:(when:number)=>number,options?:AudioQueueOptions);
  readonly active:boolean;
  fill():void;
  start():this;
  stop():this;
  dispose():void;
}
export function tonePulse(destination:AudioNode,frequency:number,start:number,length:number,level:number,
  type?:Exclude<OscillatorType,'custom'>):OscillatorNode;
