import type {Mixer,MixerOptions} from './audio.js';
import type {SoundParameters,SoundRecipe} from './synthesis.js';

export function yieldAudioTask():Promise<void>;
export interface PrepareAudioOptions {
  budgetMs?:number;
  offline?:boolean;
  signal?:AbortSignal;
  yieldTask?:()=>PromiseLike<unknown>;
}
export interface PreparedAudio<T> {
  value:T;
  maxSliceMs:number;
  yields:number;
}
export function prepareAudio<T>(job:Iterator<unknown,T>,options?:PrepareAudioOptions):Promise<PreparedAudio<T>>;
export interface AudioSamples {channels:readonly Float32Array[];sampleRate:number}
export function pcmBuffer(context:Pick<BaseAudioContext,'createBuffer'>,pcm:AudioSamples):AudioBuffer;
export interface SoundBankOptions {
  prefix?:string;
  defaults?:SoundParameters;
}
export function registerSounds(mixer:Mixer,recipes:Readonly<Record<string,SoundRecipe>>,options?:SoundBankOptions):Mixer;
export function registerSounds<T>(mixer:Mixer,recipes:Readonly<Record<string,T>>,options:{
  prefix?:string;
  defaults?:Partial<T>;
  render:(context:AudioContext|OfflineAudioContext,recipe:T)=>AudioBuffer;
}):Mixer;

export interface AudioStartupOptions extends MixerOptions {
  /** Overlap preparation with opening the default output where supported. */
  asyncOutput?:boolean;
  /** Optional rate for the silent-output path only. */
  asyncSampleRate?:number;
  /** Budget per generator slice. */
  budgetMs?:number;
}
export interface AudioSetupScope {
  readonly signal:AbortSignal;
  own<T extends {dispose():void}>(item:T):T;
}
export interface AudioStartOptions {
  /** Cancel a pending start. After success use reset or dispose. */
  signal?:AbortSignal;
  unlock?:(mixer:Mixer,scope:AudioSetupScope)=>boolean|PromiseLike<boolean>;
}
export class AudioStartup<T=unknown> {
  constructor(options?:AudioStartupOptions);
  readonly mixer:Mixer|null;
  readonly silentContext:AudioContext|null;
  readonly asyncOutput:boolean;
  readonly ready:boolean;
  readonly running:boolean;
  readonly closed:boolean;
  readonly value:T|undefined;
  readonly maxSliceMs:number;
  start<V extends T=T>(prepare?:(mixer:Mixer,scope:AudioSetupScope)=>Iterator<unknown,V>|V|PromiseLike<V>,
    options?:AudioStartOptions):Promise<V>;
  /** Cancel only an unfinished attempt. */
  cancel():boolean;
  /** Release the current setup, allowing a new gesture to start another. */
  reset(reason?:unknown):void;
  dispose():void;
}
