import type {Score,ScoreCue} from './score.js';
import type {WaveformCache} from './audio-scope.js';
import type {Voice} from './audio.js';
import type {SoundLibrary} from './sound-library.js';

export interface ScoreSessionOptions {
  bytes?:number;
  parallel?:number;
  waveforms?:WaveformCache;
  previewVolume?:number;
  /** Called on preview status and thumbnail updates. Empty string means no audition. */
  onPreview?:(id:string)=>void;
}
export class ScoreSession {
  constructor(source:SoundLibrary|(()=>SoundLibrary|Promise<SoundLibrary>),options?:ScoreSessionOptions);
  readonly current:Score|null;
  readonly preview:string;
  readonly time:number;
  cancel():void;
  stopPreview():void;
  stop():void;
  clear():void;
  listen(id:string):Promise<Voice|null>;
  prepare(data:{duration:number;cues:readonly ScoreCue[]},revision?:unknown):Promise<Score>;
  play(time?:number):this;
  dispose():void;
}
