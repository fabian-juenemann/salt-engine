import * as T from 'three';

import {facePoint as local} from '../engine/face-batch.js';
export {local};
export {PrelitBatch as Batch,faceFrame as fixed} from '../engine/face-batch.js';
export const rgb=color=>typeof color==='object'?color:new T.Color(color);
export const spot=(t,s,u,y=0)=>local(t.at(s),u,y);

export class Assembly {
  constructor(parent,name){
    this.root=new T.Group();this.root.name=name;parent.add(this.root);
    this.resources=new Set()
  }
  keep(item){this.resources.add(item);return item}
  basic(options={}){return this.keep(new T.MeshBasicMaterial({side:T.DoubleSide,vertexColors:true,...options}))}
  mesh(geometry,material,name){
    const mesh=new T.Mesh(this.keep(geometry),material);
    mesh.name=name;mesh.matrixAutoUpdate=false;this.root.add(mesh);return mesh
  }
  report(){
    let triangles=0,draws=0,bytes=0;
    this.root.traverse(m=>{
      if(!m.isMesh)return;
      const g=m.geometry;
      triangles+=(g.index?.count??g.attributes.position.count)/3*(g.isInstancedBufferGeometry?g.instanceCount:m.count??1);
      for(const attr of Object.values(g.attributes))bytes+=attr.array.byteLength;
      bytes+=g.index?.array.byteLength??0;
      draws++
    });
    return {triangles,draws,bytes}
  }
  dispose(){
    this.root.removeFromParent();
    for(const r of this.resources)r.dispose();
    this.resources.clear()
  }
}

export function paintCanvas(width,height,paint){
  const c=document.createElement('canvas');
  c.width=width;c.height=height;
  const g=c.getContext('2d',{alpha:true});
  if(!g)throw Error('Canvas 2D nicht verfügbar');
  paint(g);
  const texture=new T.CanvasTexture(c);
  texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=4;
  return texture
}
