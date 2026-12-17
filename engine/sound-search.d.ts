export interface SoundDefinition {
  id:string;
  /** A local file with this id as basename, e.g. rain-window.mp3. */
  file:string;
  title?:string;
  category?:string;
  tags?:readonly string[];
  /** A hint that the source is suitable for looping. */
  loop?:boolean;
  duration:number;
  channels:number;
  /** Sample rate of the original file in Hz. */
  rate:number;
  /** Encoded length in bytes. */
  bytes:number;
  author?:string;
  source?:string;
  license?:string;
  sha256?:string;
  peak?:number;
  rms?:number;
}
export type SoundEntry = Readonly<SoundDefinition & {
  title:string; category:string; tags:readonly string[]; loop:boolean;
}>;
export interface SoundSearch {
  /** Target sample rate used by the maxMemory filter. Defaults to 48 kHz. */
  rate?:number;
  limit?:number;
  category?:string;
  loop?:boolean;
  /** Limit the size of the file. */
  maxBytes?:number;
  /** Limit the estimated decoded PCM bytes at the context rate, default 48 kHz. */
  maxMemory?:number;
  /** Seconds. */
  maxDuration?:number;
}
export interface SoundIndex {
  readonly size:number;
  /** A snapshot. */
  readonly entries:ReadonlyMap<string,SoundEntry>;
  get(id:string):SoundEntry;
  search(query?:string,options?:SoundSearch):SoundEntry[];
}
export function soundTerms(text:string):Set<string>;
export function estimateSound(row:Pick<SoundDefinition,'duration'|'rate'|'channels'>,rate?:number):number;
export function indexSounds(entries:Iterable<SoundDefinition>):SoundIndex;
