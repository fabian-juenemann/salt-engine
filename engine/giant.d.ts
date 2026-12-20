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
 /** Reuse one world position when several planets share the same camera pose. */
 sample(time:number,camera:PerspectiveCamera|Vector3,direction:Vector3):this;
 dispose():void;
}
