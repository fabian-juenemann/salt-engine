import type {ScoreCue} from './score.js';
import type {SoundEntry,SoundIndex} from './sound-search.js';
type Catalog=Pick<SoundIndex,'get'>;
export interface ScoreTrack {
  id:string;sound:string;title:string;
  time:number;duration:number;gain:number;pan:number;to:number;
  loop:boolean;muted:boolean;fadeIn:number;fadeOut:number;
  curve?:readonly (readonly [fraction:number,multiplier:number,sourceTime?:number,sourceGain?:number])[];
  originalDuration?:number;originalGain?:number;
}
export class ScoreImportError extends RangeError {
  constructor(path:string,issue:string,detail?:string|number);
  readonly path:string;
  readonly issue:string;
  readonly detail:string;
}
export function trackLevel(track:ScoreTrack,localSeconds:number):number;
export function trackCost(tracks:Iterable<{sound:string;muted?:boolean;gain?:number}>,catalog:Catalog,rate?:number):{
  bytes:number;pcm:number;ids:Set<string>;
};
export interface TrackSelection {selected:number;tracks:ScoreTrack[]}
export class TrackHistory {
  constructor(capacity?:number);
  readonly length:number;
  begin(selection:TrackSelection):this;
  cancel():void;
  commit():boolean;
  undo():TrackSelection|undefined;
  clear():void;
}
export class ScoreEditor {
  constructor(options?:{seconds?:number;bytes?:number;maxTracks?:number});
  readonly seconds:number;
  readonly bytes:number;
  readonly maxTracks:number;
  create(row:Pick<SoundEntry,'id'|'duration'> & Partial<Pick<SoundEntry,'title'|'loop'>>,id:string,time?:number):ScoreTrack;
  edit(track:ScoreTrack,field:'time'|'duration'|'pan'|'to'|'gain',value:number,catalog:Catalog):ScoreTrack;
  edit(track:ScoreTrack,field:'muted'|'loop',value:boolean,catalog:Catalog):ScoreTrack;
  data(tracks:Iterable<ScoreTrack>,scene?:false):{duration:number;cues:ScoreCue[]};
  data(tracks:Iterable<ScoreTrack>,scene:true):{duration:number;sounds:ScoreCue[]};
  data(tracks:Iterable<ScoreTrack>,scene:boolean):{duration:number;cues:ScoreCue[]}|{duration:number;sounds:ScoreCue[]};
  parse(text:string,catalog:Catalog,rate?:number):ScoreTrack[];
}
