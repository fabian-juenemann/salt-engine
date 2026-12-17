import type {StormFrame} from './tempest.js';
export interface StormAudioOptions {seed?:number;output?:AudioNode;volume?:number}
export class StormAudio {
  constructor(context:BaseAudioContext,options?:StormAudioOptions);
  /** Run after an explicit user gesture. The caller resumes and owns the audio context. */
  start():void;
  update(frame:StormFrame & {rain?:number}):void;
  setVolume(volume:number):void;
  stop():void;
  dispose():void;
}
