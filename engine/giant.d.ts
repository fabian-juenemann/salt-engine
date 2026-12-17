import type {ColorRepresentation,Group,Mesh,PerspectiveCamera,Texture,Vector3} from 'three';
export interface GiantOptions{
 map?:Texture|null;
 rings?:boolean;
 flatten?:number;
 haze?:ColorRepresentation;
 seed?:number;
 lean?:boolean;
}
export class Giant{
 constructor(options?:GiantOptions);
 readonly root:Group;
 readonly shell:Mesh;
 readonly rings?:Mesh;
 sample(time:number,camera:PerspectiveCamera,direction:Vector3):this;
 dispose():void;
}
