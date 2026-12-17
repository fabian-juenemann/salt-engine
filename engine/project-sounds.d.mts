import type {SoundEntry} from './sound-search.js';

/** The host supplies these once, outside scene and tool input. */
export interface ProjectSoundLimits {
  /** Installed sound ids with or without the sound/ prefix. */
  reserved?:Iterable<string>;
  /** Default 128, at most 1024 recordings. */
  maxEntries?:number;
  /** Encoded bytes per recording. Default 8 MiB, at most 256 MiB. */
  maxBytes?:number;
  /** Encoded bytes across the catalog. Default 64 MiB, at most 8 GiB. */
  maxTotalBytes?:number;
  /** Seconds per recording. Default 120, at most 86400. */
  maxDuration?:number;
  /** Lifetime cancellation applies to all operations on this store. */
  signal?:AbortSignal;
}
export interface ProjectSoundImport {
  /** A direct child of inbox such as take-03.wav or theme.mp3. */
  file:string;
  /** Defaults to the input basename without extension. */
  id?:string;
  title?:string;
  tags?:readonly string[];
  category?:string;
  author?:string;
  /** Defaults to private. Other labels require explicit author and source. */
  license?:string;
  /** Descriptive credit only, local:filename.wav or an HTTPS credit URL. */
  source?:string;
  loop?:boolean;
  /** Verify and compute metadata without writing. Defaults to false. */
  dryRun?:boolean;
}
export type ProjectSoundEntry=SoundEntry & Readonly<{
  author:string;
  license:string;
  source:string;
  sha256:string;
}>;
export interface ProjectSoundCall {signal?:AbortSignal}
export interface ProjectSounds {
  inbox(options?:ProjectSoundCall):Promise<{file:string;bytes:number}[]>;
  list(options?:ProjectSoundCall):Promise<ProjectSoundEntry[]>;
  import(input:ProjectSoundImport,options?:ProjectSoundCall):Promise<{entry:ProjectSoundEntry;dryRun:boolean}>;
  read(id:string,options?:ProjectSoundCall):Promise<{entry:ProjectSoundEntry;bytes:Uint8Array}>;
}
export class ProjectSoundError extends Error {
  constructor(code:string,message:string,path?:string);
  readonly code:string;
  /** Input field pointer or an empty string. No filesystem path. */
  readonly path:string;
}
/** Node only. Create the private inbox and sounds directories if needed. */
export function openProjectSounds(root:string,options?:ProjectSoundLimits):Promise<ProjectSounds>;
