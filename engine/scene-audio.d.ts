import type {Object3D} from 'three';
import type {ScoreCue} from './score.js';
import type {SoundCatalog} from './sound-library.js';
export interface SceneAudioOptions {
  camera?:Object3D;objects?:Readonly<Record<string,Object3D>>;
  cues?:readonly ScoreCue[];duration?:number;bpm?:number;
  group?:string;wet?:number;volume?:number;maxVoices?:number;bytes?:number;
  catalog?:SoundCatalog;url?:string|URL;eventTarget?:EventTarget|null;
  /** No catalog requests, score, AudioContext or mixer. Record up to eight events. */
  silent?:boolean;
}
export interface SceneSound {sound:string;gain?:number;pitch?:number;follow?:string}
export interface SceneAudioReport {
  enabled:boolean;active:boolean;voices:number;cues:string[];
  triggered?:(SceneSound&{time:number;gain:number;pitch:number})[];triggerCount?:number;
}
export class SceneAudio{
  static open(url:string|URL,options?:Omit<SceneAudioOptions,'url'|'catalog'>&{signal?:AbortSignal}):Promise<SceneAudio>;
  constructor(options?:SceneAudioOptions);
  readonly enabled:boolean;
  /** Call set(true) directly in a user gesture. A rejection permits a new attempt. */
  set(on:boolean):Promise<void>;
  play(action:SceneSound,seconds?:number):void;
  tick(seconds:number):void;
  pause(flag?:boolean):void;
  clear():void;
  report():SceneAudioReport;
  dispose():void;
}
