import {Box3,Vector3} from 'three';
import {View} from './visibility.js';

// UV contains a local XZ pivot shared by adjacent corners. Each ribbon
// may swing through a full turn. Bound each run separately.
export function pivotBounds(geometry,{extraX=0,extraZ=0,stretch=1,pad=0,minY,maxY}={}){
  const {position,uv}=geometry.attributes,boxes=[];
  if(!position||!uv||position.count!==uv.count||!position.count||
     ![extraX,extraZ,stretch,pad,minY,maxY].every(Number.isFinite)||
     Math.min(extraX,extraZ,stretch,pad)<0||minY>maxY)throw RangeError('Invalid pivot bounds');
  let x,z,box;
  for(let i=0;i<position.count;i++){
    if(x!==uv.getX(i)||z!==uv.getY(i)){
      x=uv.getX(i);z=uv.getY(i);
      box=new Box3(new Vector3(x,minY,z),new Vector3(x,maxY,z));
      boxes.push(box)
    }
    const dx=Math.abs(position.getX(i)-x)+extraX;
    const dz=Math.abs(position.getZ(i)-z)*stretch+extraZ;
    const r=Math.hypot(dx,dz)+pad;
    if(!Number.isFinite(r))throw RangeError('Non-finite pivot');
    if(box.max.x<x+r){
      box.min.x=x-r;box.min.z=z-r;box.max.x=x+r;box.max.z=z+r
    }
  }
  return boxes
}

function bounds(node){
  if(!node.isMesh||node.isInstancedMesh||node.isSkinnedMesh)
    throw TypeError('Supply group-local bounds for non-static objects');
  if(node.matrixAutoUpdate)node.updateMatrix();
  if(!node.geometry.boundingBox)node.geometry.computeBoundingBox();
  return node.geometry.boundingBox.clone().applyMatrix4(node.matrix)
}

// Evaluate one group-local frustum, then stop at the first intersecting
// box of each draw. Reuse visibility when neither camera nor group moved.
export class BoxVisibility {
  constructor(group,measure=bounds){
    if(!group?.isObject3D||typeof measure!=='function')throw TypeError('Expected group and bounds');
    this.group=group;this.measure=measure;this.view=new View();
    this._sets=[];this.rebuild()
  }
  rebuild(){
    // An explicit restore lets the owner change flags before rebuilding.
    if(this._version!==-1)this.restore();
    this._sets=this.group.children.map(node=>{
      const value=this.measure(node),boxes=Array.isArray(value)?value:[value];
      if(!boxes.length||boxes.some(b=>!b?.isBox3||b.isEmpty()))throw RangeError('Expected non-empty local boxes');
      return {node,boxes,enabled:node.visible}
    });
    this.visible=this._sets.reduce((n,s)=>n+Number(s.enabled),0);
    return this
  }
  update(camera){
    if(!camera?.isCamera||camera.isArrayCamera)return this.restore();
    this.group.updateWorldMatrix(true,false);
    const view=this.view.update(camera,1,this.group.matrixWorld);
    if(this._version===view.version)return this.visible;
    this._version=view.version;
    let count=0;
    for(let i=0;i<this._sets.length;i++){
      const s=this._sets[i],parts=s.boxes;
      let show=false;
      for(let j=0;s.enabled&&!show&&j<parts.length;j++)show=view.frustum.intersectsBox(parts[j]);
      s.node.visible=show;if(show)count++
    }
    return this.visible=count
  }
  restore(){
    this._version=-1;this.visible=0;
    for(const s of this._sets){s.node.visible=s.enabled;if(s.enabled)this.visible++}
    return this.visible
  }
  dispose(){this.restore();this._sets.length=0;this.visible=0}
}
