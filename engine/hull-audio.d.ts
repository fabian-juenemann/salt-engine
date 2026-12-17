import type {HullState} from './sea-motion.js';
export type HullAudioState=Partial<HullState>&{speed?:number;distance?:number;pan?:number;rpm?:number;muted?:boolean};
export class HullAudio {
  constructor(context:BaseAudioContext,options?:{volume?:number;output?:AudioNode;seed?:number});
  start():void;
  update(seconds:number,state?:HullAudioState):void;
  setMuted(muted:boolean):void;
  stop():void;
  dispose():void;
}
