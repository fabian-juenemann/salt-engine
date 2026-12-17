import {Group,InstancedMesh,Matrix4,Object3D} from 'three';
import {groundModel} from './model-prep.js';

// Stamp a multi-part catalog asset without cloning a hierarchy per copy.
// The caller keeps its actor and all materials alive for the lifetime of the stand.
export function modelStand(root,bounds,placements,material=part=>part.material){
  if(!root?.isObject3D||!Array.isArray(placements)||!placements.length||typeof material!=='function')
    throw TypeError('Expected model, placements and material resolver');
  const group=new Group(),pivot=new Object3D(),m=new Matrix4(),parts=[];
  const matrices=placements.map(({x,y,z,height,yaw=0})=>{
    groundModel(pivot,bounds,[x,y,z],height,yaw);
    pivot.updateMatrix();
    return pivot.matrix.clone()
  });
  const dispose=()=>{group.removeFromParent();for(const mesh of parts)mesh.dispose();parts.length=0;group.clear()};
  root.updateWorldMatrix(true,true);
  // Retain the source transform but remove any inherited parent placement.
  const source=new Matrix4();
  if(root.parent){
    if(root.parent.matrixWorld.determinant()===0)throw RangeError('Singular model parent');
    source.copy(root.parent.matrixWorld).invert()
  }
  try{
    root.traverseVisible(node=>{
      if(!node.isMesh)return;
      if(node.isSkinnedMesh||node.isInstancedMesh||node.morphTargetInfluences?.length)
        throw TypeError('Static mesh required');
      const surface=material(node);
      if(!surface)return;
      const local=source.clone().multiply(node.matrixWorld);
      if(!(local.determinant()>0))throw RangeError('Mirrored or singular instance');
      const mesh=new InstancedMesh(node.geometry,surface,matrices.length);
      mesh.name=node.name;mesh.renderOrder=node.renderOrder;
      for(let i=0;i<matrices.length;i++)mesh.setMatrixAt(i,m.multiplyMatrices(matrices[i],local));
      parts.push(mesh);group.add(mesh)
    });
    if(!parts.length)throw Error('No visible static model parts');
    return {group,parts,dispose}
  }catch(e){dispose();throw e}
}
