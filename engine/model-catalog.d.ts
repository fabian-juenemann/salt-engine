import type {WebGLRenderer} from 'three';
import type {ModelAsset} from './models.js';
import type {AssetLease,AssetPoolReport} from './lifetime.js';
import type {UploadQueue} from './upload-queue.js';

export interface ModelEntry {
  key:string;title:string;category:string;style:string;file:string;preview:string;
  author:string;license:string;source:string;bytes:number;triangles:number;
  draws:number;vertices:number;textures:number;memory:number;clips:string[];skins:number;
  ktx:boolean;meshopt:boolean;sha256:string;parts?:string[];
  bounds?:[[number,number,number],[number,number,number]];
}
export type KTX2Mode='gpu'|'rgba'|'geometry';
export interface CatalogOptions {
  /** gpu is the default. rgba decodes for a CPU sampler. geometry avoids the Basis worker. */
  ktx2?:KTX2Mode;
  renderer?:WebGLRenderer;bytes?:number;idleBytes?:number;decoderURL?:string|URL;workers?:number;
  uploadQueue?:UploadQueue|null;anisotropy?:number|null;
}
export class ModelCatalog {
  static open(url:string|URL,options?:CatalogOptions & {signal?:AbortSignal}):Promise<ModelCatalog>;
  constructor(data:{version:1;entries:ModelEntry[]},url:string|URL,options?:CatalogOptions);
  readonly base:URL;
  readonly ktx2:KTX2Mode;
  readonly entries:ReadonlyMap<string,Readonly<ModelEntry>>;
  url(key:string,preview?:boolean):string;
  get(key:string):Readonly<ModelEntry>;
  acquire(key:string):AssetLease<ModelAsset>;
  report():AssetPoolReport;
  trim(bytes?:number):void;
  dispose():void;
}
