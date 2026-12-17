import type {SceneOperation} from './scene-graph.js';

export type SceneStoreCode='base'|'busy'|'conflict'|'corrupt'|'exists'|'id'|'io'|'limit'|'missing'|
  'option'|'resource'|'undo'|'unsafe'|'validation';

export class SceneStoreError extends Error {
  constructor(code:SceneStoreCode,id:string|null,message:string,path?:string);
  readonly code:SceneStoreCode;
  readonly id:string|null;
  readonly path:string;
  toJSON():{name:string;code:SceneStoreCode;id:string|null;path:string;message:string};
}

export type FrozenScene<T> = T extends object ? {readonly [K in keyof T]:FrozenScene<T[K]>} : T;

export interface SceneRequest { readonly signal?:AbortSignal }
export interface SceneCreateOptions extends SceneRequest { readonly dryRun?:boolean }
export interface SceneCommitOptions extends SceneCreateOptions {
  /** Exact token of the snapshot the change was prepared against. */
  readonly base:string;
}
export interface SceneStoreOptions<S extends object> extends SceneRequest {
  /** Called on a frozen scene during read and before publishing a candidate.
   * Return false, throw or reject to refuse. Promises are awaited.
   */
  readonly validate?:(scene:FrozenScene<S>)=>unknown;
}

export interface SceneSnapshot<S extends object> {
  readonly id:string;
  readonly scene:FrozenScene<S>;
  readonly revision:number;
  /** SHA-256 over the scope, ID and complete generation-bound document. */
  readonly token:string;
  readonly changed:readonly string[];
  readonly canUndo:boolean;
  readonly manual:boolean;
  readonly dryRun:boolean;
}
export interface SceneWrite<S extends object> extends SceneSnapshot<S> {
  /** Empty for create and for a write without net changes. */
  readonly inverse:readonly SceneOperation[];
}
export interface SceneListOptions extends SceneRequest {
  readonly offset?:number;
  /** Default 50, maximum 256. */
  readonly limit?:number;
}
export interface SceneList {
  readonly offset:number;
  readonly limit:number;
  readonly total:number;
  readonly items:readonly {readonly id:string}[];
}

export interface SceneStore<S extends object=Record<string,unknown>> {
  list(options?:SceneListOptions):Promise<SceneList>;
  read(id:string,options?:SceneRequest):Promise<SceneSnapshot<S>>;
  create(id:string,scene:S,options?:SceneCreateOptions):Promise<SceneWrite<S>>;
  patch(id:string,operations:readonly SceneOperation[],options:SceneCommitOptions):Promise<SceneWrite<S>>;
  undo(id:string,options:SceneCommitOptions):Promise<SceneWrite<S>>;
  /** Retire abandoned stages for this ID. Never apply an interrupted change. */
  recover(id:string,options?:SceneRequest):Promise<{readonly id:string; readonly recovered:boolean}>;
}

/** Open or initialize a private, local, host-selected scene directory.
 * Supply a validator to enforce S at runtime. The optional signal covers the store lifetime.
 */
export function openSceneStore<S extends object=Record<string,unknown>>(root:string,options?:SceneStoreOptions<S>):Promise<SceneStore<S>>;
