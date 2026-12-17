export interface KitScene { version:1; kit:string; name?:string }
/** Read the page's generated scene.json, check the kit, then run its pure planning function. */
export function readKit<S extends KitScene=KitScene>(name:S['kit'],plan:(scene:S)=>unknown,
 options?:{signal?:AbortSignal;maxBytes?:number}):Promise<S>;
