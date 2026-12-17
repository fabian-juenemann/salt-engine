import {
  BoxGeometry,BufferAttribute,BufferGeometry,Color,CylinderGeometry,LatheGeometry,
  Mesh,Quaternion,SphereGeometry,TorusGeometry,Vector2,Vector3
} from 'three';
import {GeometryTransfer} from './geometry-batch.js';

const byte=v=>Math.round(255*Math.min(1,Math.max(0,v)));
// Square-root encoded linear colour retains dark tones with one byte per channel.
export function packFinish(rgb,rough=.44,metal=.12,emit=0,ao=1){
  const c=new Color(rgb);
  return [byte(Math.sqrt(c.r)),byte(Math.sqrt(c.g)),byte(Math.sqrt(c.b)),byte(rough),byte(metal),byte(emit),byte(ao)]
}

export const packedSurfaceOptions={
  packed:true,vertexColors:true,
  deform:'tint*=tint;texcoord=(texcoord-.125)*(4./3.);'
};

const origin=[0,0,0];
const coord=v=>{
  // Leave half a segment of margin for the shifted UVs at sphere poles.
  const bits=Math.round(65535*(.125+.75*v));
  if(!(bits>=0&&bits<=65535))throw RangeError('UV outside packed range');
  return bits
};

// One indexed draw per rigid part. Keep the true normals at every bevel.
// Count first, then write directly into the final aligned vertex buffers.
export function packedSurfaceBatch(){
  const parts=[],owned=new Set(),shapes=new Map(),transfer=new GeometryTransfer();
  const up=new Vector3(0,1,0),dir=new Vector3(),start=new Vector3(),q=new Quaternion();
  let count=0,size=0;
  function own(g){owned.add(g);return g}
  function shape(key,create){
    if(!shapes.has(key))shapes.set(key,own(create()));
    return shapes.get(key)
  }
  function add(g,finish,at=origin,rotation,w=1,h=1,d=1){
    const {position,normal,uv}=g.attributes,n=position?.count;
    if(!n||normal?.count!==n||uv?.count!==n||position.itemSize<3||normal.itemSize<3||uv.itemSize<2)
      throw TypeError('Expected matching position, normal and UV attributes');
    if(!(w>0&&h>0&&d>0&&Number.isFinite(w+h+d)))throw RangeError('Expected positive scales');
    const [rgb,rough=.4,metal=.8,glow=0,ao=1]=finish;
    const turn=rotation?.clone?rotation.clone():rotation?.slice();
    parts.push({g,x:at[0],y:at[1],z:at[2],turn,w,h,d,ink:packFinish(rgb,rough,metal,glow,ao)});
    count+=n;size+=g.index?.count??n
  }
  function block(finish,at,w,h,d,angles){
    add(shape('box',()=>new BoxGeometry()),finish,at,angles,w,h,d)
  }
  function spindle(finish,a,b,radius,n=8){
    start.set(...a);dir.set(...b).sub(start);
    const length=dir.length();
    start.addScaledVector(dir,.5);
    add(shape('rod'+n,()=>new CylinderGeometry(1,1,1,n,1,true)),finish,start.toArray(),
      q.setFromUnitVectors(up,dir.normalize()),radius,length,radius)
  }
  function sphere(finish,at,r,n=18){
    add(shape('ball'+n,()=>new SphereGeometry(1,n,n/2)),finish,at,null,r,r,r)
  }
  function ring(finish,at,r,w,angles,n=96,sides=8){
    add(own(new TorusGeometry(r,w,sides,n)),finish,at,angles)
  }
  function lathe(finish,at,profile,n=96,angles){
    add(own(new LatheGeometry(profile.map(p=>new Vector2(...p)),n)),finish,at,angles)
  }
  function clear(){
    for(const g of owned)g.dispose();
    owned.clear();shapes.clear();parts.length=count=size=0
  }
  function geometry(){
    if(!count)throw RangeError('Empty packed surface batch');
    const pos=new Float32Array(3*count),idx=count>65535?new Uint32Array(size):new Uint16Array(size);
    const tint=new Uint8Array(4*count),pbr=new Uint8Array(4*count);
    const normals=new Int16Array(4*count),coords=new Uint16Array(2*count);
    let uv,ink,first=0,offset=0;
    function write(i,n,j){
      const k=i*4;
      normals[k]=Math.round(32767*n.x);normals[k+1]=Math.round(32767*n.y);normals[k+2]=Math.round(32767*n.z);
      tint[k]=ink[0];tint[k+1]=ink[1];tint[k+2]=ink[2];tint[k+3]=255;
      pbr[k]=ink[3];pbr[k+1]=ink[4];pbr[k+2]=ink[5];pbr[k+3]=ink[6];
      coords[2*i]=coord(uv.getX(j));coords[2*i+1]=coord(uv.getY(j))
    }
    try{
      for(const part of parts){
        const {g,x,y,z,w,h,d,turn}=part;
        uv=g.attributes.uv;ink=part.ink;
        transfer.write(g,pos,idx,first,offset,x,y,z,w,h,d,turn,write);
        first+=uv.count;offset+=g.index?.count??uv.count
      }
    }finally{clear()}
    const g=new BufferGeometry();
    g.setIndex(new BufferAttribute(idx,1));
    g.setAttribute('position',new BufferAttribute(pos,3));
    g.setAttribute('normal',new BufferAttribute(normals,4,true));
    g.setAttribute('uv',new BufferAttribute(coords,2,true));
    g.setAttribute('color',new BufferAttribute(tint,4,true));
    g.setAttribute('saltPbr',new BufferAttribute(pbr,4,true));
    return g
  }
  function mesh(stage,root,material,position=origin){
    const g=geometry();stage.own(g);
    const m=new Mesh(g,material);m.position.set(...position);root.add(m);return m
  }
  return {add,block,spindle,sphere,ring,lathe,geometry,mesh,clear}
}
