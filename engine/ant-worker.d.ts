/** A single-use dedicated worker scope or MessagePort. */
export interface AntWorkerPort {
  onmessage:((event:MessageEvent)=>void)|null;
  postMessage(message:unknown,transfer:Transferable[]):void;
  close():void;
}

/** Own the port and close it after one reply. For custom Ant worker entries only. */
export function installAntWorker(port:AntWorkerPort):void;
