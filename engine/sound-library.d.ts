import type {Object3D} from 'three';
import type {Mixer,MixerOptions,MixerReport,PlayOptions,SoundPosition,Voice} from './audio.js';
import type {SoundDefinition,SoundEntry,SoundSearch} from './sound-search.js';
export type {SoundDefinition,SoundEntry,SoundSearch} from './sound-search.js';

export interface SoundCatalog {
  version:1;
  entries:readonly SoundDefinition[];
}
export type SoundLibraryOptions = (MixerOptions & {mixer?:never}) | ({mixer:Mixer} & {
  [K in keyof MixerOptions]?:never;
});
export interface SoundPlayOptions extends PlayOptions {
  /** Aborts a pending request and stops a playing voice. */
  signal?:AbortSignal;
  /** Streaming uses HTML audio. It can introduce gaps at loop boundaries. */
  mode?:'auto'|'buffer'|'stream';
}
export interface SoundLease {
  /** Valid until release, abort, release(id) or disposal of this library. */
  readonly buffer:AudioBuffer;
  release():void;
}
export interface SoundLibraryReport extends MixerReport {
  ready:boolean;
  sounds:number;
  ownVoices:number;
  leases:number;
  /** Shared SoundLibrary PCM playing, borrowed or being loaded. Excludes idle cache and external Mixer users. */
  reserved:number;
}
export class SoundLibrary {
  static open(url:string|URL,options?:SoundLibraryOptions & {signal?:AbortSignal}):Promise<SoundLibrary>;
  /** Supply an absolute catalog URL to resolve the files without fetching anything. */
  constructor(data:SoundCatalog,url:string|URL,options?:SoundLibraryOptions);
  /** Snapshot. Reusing the result avoids copying the map again. */
  readonly entries:ReadonlyMap<string,SoundEntry>;
  readonly mixer:Mixer|null;
  readonly ready:boolean;
  get(id:string):SoundEntry;
  url(id:string):string;
  estimate(id:string,rate?:number):number;
  /** Estimate how to audition without displacing playing, leased or loading catalog PCM. */
  playbackMode(id:string):'buffer'|'stream';
  search(query?:string,options?:SoundSearch):SoundEntry[];
  /** Invoke directly from a click or equivalent activation. */
  unlock():Promise<boolean>;
  /** Warm the evictable cache, returning metadata rather than a pinned AudioBuffer. */
  load(id:string,options?:{signal?:AbortSignal}):Promise<SoundEntry>;
  /** Retain the shared PCM until the lease is released. */
  acquire(id:string,options?:{signal?:AbortSignal;transient?:boolean}):Promise<SoundLease>;
  play(id:string,options?:SoundPlayOptions):Promise<Voice>;
  loop(id:string,options?:Omit<SoundPlayOptions,'loop'>):Promise<Voice>;
  at(id:string,position:SoundPosition,options?:Omit<SoundPlayOptions,'position'>):Promise<Voice>;
  update(camera?:Object3D|null,scale?:number):this;
  /** Cancel this owner's requests and voices. The last owner unloads the clip. */
  release(id:string):this;
  report():SoundLibraryReport;
  /** Release pending work, voices and leases. Dispose only an owned mixer. */
  dispose():void;
}
