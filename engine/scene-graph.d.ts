/** RFC 6901 paths, add/replace/remove/test from JSON Patch and object merge. */
export type SceneOperation =
  | {readonly op:'add'|'replace'|'test'|'merge';readonly path:string;readonly value:unknown}
  | {readonly op:'remove';readonly path:string;readonly value?:never};

export type SceneErrorCode='data'|'path'|'limit'|'operation'|'test'|'revision'|'validation'|'id'|'gather'|'query';

export class SceneGraphError extends Error {
  constructor(code:SceneErrorCode,path:string,message:string,index?:number|null);
  readonly path:string;
  readonly code:SceneErrorCode;
  /** Zero-based operation index or null for a scene, validator or query error. */
  readonly index:number|null;
  toJSON():{name:string;code:SceneErrorCode;path:string;index:number|null;message:string};
}

export interface ScenePatchOptions<S extends object> {
  /** Current nonnegative integer revision, default zero. */
  readonly revision?:number;
  /** Reject an operation sequence based on a different revision. */
  readonly expectedRevision?:number;
  /** Called once on an isolated frozen draft. Throw or return false to reject. */
  readonly validate?:(candidate:Readonly<S>)=>unknown;
}
export interface SceneChange<S extends object> {
  readonly scene:S;
  readonly revision:number;
  /** Sorted local identifiers of added, removed, moved or modified nodes. */
  readonly changed:readonly string[];
  /** A net patch valid against this returned scene. */
  readonly inverse:readonly SceneOperation[];
}

/** Pure transaction. Supply a synchronous domain validator to enforce your type S. */
export function patchScene<S extends object>(scene:S,operations:readonly SceneOperation[],options?:ScenePatchOptions<S>):SceneChange<S>;

export interface SceneReference { readonly from:string; readonly to:string; readonly path:string }
export type SceneAddReference=(from:string,to:string,path:string)=>void;
/** Replace the default edge collector, or call gatherScene first to extend it. */
export type SceneGather<S extends object>=(scene:Readonly<S>,add:SceneAddReference)=>void;
export interface ScenePage {
  readonly offset?:number;
  readonly limit?:number;
}
export interface SceneTraversal extends ScenePage {
  /** Follow indirect edges, shortest path first. Default false. */
  readonly transitive?:boolean;
}
export interface SceneReferences extends ScenePage {
  /** Incoming edges by default. Omit the ID to query all edges. */
  readonly direction?:'in'|'out';
}
export interface SceneIndex {
  usedBy(id:string,options?:SceneTraversal):string[];
  uses(id:string,options?:SceneTraversal):string[];
  refs(id?:string,options?:SceneReferences):SceneReference[];
  ids(options?:ScenePage):string[];
  stats():{declared:number;nodes:number;edges:number};
}

/** Visit explicit material, model, sound, shot and object links in a Salt scene. */
export function gatherScene(scene:object,add:SceneAddReference):void;
/** Static snapshot. No scene values are needed after construction. */
export function indexScene<S extends object>(scene:S,options?:{readonly gather?:SceneGather<S>}):SceneIndex;
