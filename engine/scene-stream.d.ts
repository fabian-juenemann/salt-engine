export interface SceneScope{
 readonly signal:AbortSignal;
 own<T extends {dispose():void}|{release():void}>(value:T):T;
}
export class SceneStream<T extends object=object,K extends string|number=string|number>{
 constructor(load:(key:K,scope:SceneScope)=>T|Promise<T>);
 readonly key:K|undefined;
 readonly current:T|undefined;
 readonly incoming:T|undefined;
 readonly pending:K|undefined;
 readonly prepared:boolean;
 readonly disposed:boolean;
 /** Estimated milliseconds needed for a warm handover from observed successful loads. */
 leadMS(minimum?:number,maximum?:number):number;
 prepare(key:K):Promise<T>;
 activate(key:K):boolean;
 cancel():void;
 report():{key:K|undefined,pending:K|undefined,prepared:boolean,disposed:boolean,starts:number,exits:number,canceled:number};
 dispose():Promise<void>;
}
