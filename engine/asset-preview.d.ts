import type {ColorRepresentation,DirectionalLight,DirectionalLightShadow,Mesh,MeshBasicMaterial,
  Camera,Intersection,PerspectiveCamera,PlaneGeometry,Scene,Vector3,WebGLRenderer} from 'three';
import type {ModelCatalog,ModelEntry} from './model-catalog.js';
import type {Actor,ActorOptions,ModelMemory} from './models.js';

export function previewWindow(count:number,columns:number,pitch:number,height:number,scrollTop:number,
  options?:{overscan?:number;reveal?:number}):{
    start:number;end:number;lo:number;hi:number;scrollTop:number;total:number
  };
export class PreviewGrid<T,K=number>{
  constructor(root:HTMLElement,options:{
    make:(item:T,index:number)=>HTMLElement;
    key?:(item:T,index:number)=>K;
    update?:(node:HTMLElement,item:T,near:boolean,index:number)=>void
  });
  readonly tiles:ReadonlyMap<K,HTMLElement>;
  render(items:readonly T[],layout:{
    columns:number;pitch:number;height:number;scrollTop:number;cell:number;gap?:number;overscan?:number;mountAll?:boolean
  }):ReturnType<typeof previewWindow>;
  clear():void;
}
export function previewSize(width:number,height:number,options?:{
  pixelRatio?:number;maxDpr?:number;pixels?:number
}):[number,number];
export function previewDistance(size:Pick<Vector3,'x'|'y'|'z'>,
  camera:Pick<PerspectiveCamera,'fov'|'aspect'> & {zoom?:number},
  options?:{azimuth?:number;elevation?:number;padding?:number}):number;

type OrbitPose=[yaw:number,pitch:number,zoom:number,spread:number];
export class PreviewOrbit{
  constructor(initial?:readonly [yaw?:number,pitch?:number,zoom?:number,spread?:number]);
  readonly state:OrbitPose;
  readonly goal:OrbitPose;
  readonly aim:Vector3;
  readonly target:Vector3;
  turn(x:number,y:number,low?:number,high?:number):void;
  /** True while another frame is required. */
  step(seconds:number,instant?:boolean):boolean;
  /** Apply only when the orbit pose changes. Use on a camera controlled by this orbit alone. */
  pose(camera:Camera,distance:number,minY?:number):boolean
}
export function previewPose(camera:Camera,center:Vector3,distance:number,yaw:number,elevation:number,minY?:number):void;
export function previewHit<T extends Intersection>(hits:readonly T[],minOpacity?:number):T|undefined;

export class ModelPreview{
  constructor(catalog:ModelCatalog);
  readonly actor:Actor|undefined;
  readonly entry:Readonly<ModelEntry>|undefined;
  readonly memory:ModelMemory|undefined;
  /** A superseded or cancelled choice resolves to null. The preview owns the actor. */
  select(key:string,options?:ActorOptions):Promise<Actor|null>;
  release():void;
  dispose():void;
}
export function previewShadows(renderer:WebGLRenderer,light:DirectionalLight,options?:{
  size?:number;frame?:readonly [number,number,number,number,number,number];
  normalBias?:number;bias?:number;radius?:number
}):DirectionalLightShadow;
export function studioEnvironment(renderer:WebGLRenderer,scene:Scene,options?:{
  size?:number;blur?:number;intensity?:number;rotation?:number
}):{refresh():void;dispose():void};
export function lampSpill(size?:number):{
  make(width:number,height:number,color:ColorRepresentation,opacity:number):Mesh<PlaneGeometry,MeshBasicMaterial>;
  dispose():void
};
