// Helpers used only while baking the port. No per-house Object3D or frame callbacks.
import * as T from 'three';
import {TAU} from '../engine/math.js';

const {sin,cos,abs}=Math;
export const tint=(c,k)=>new T.Color(c).multiplyScalar(k);

export function frame(x,z,a=0,y=0){
  const u=cos(a),v=sin(a);
  const p=(s,h,t,shade=1,opacity=1)=>[x+u*s+v*t,y+h,z-v*s+u*t,shade,opacity];
  p.angle=a;
  return p;
}

export function local(p,s,h,t,a=0){
  const [x,y,z]=p(s,h,t);
  return frame(x,z,p.angle+a,y);
}

export {PackedFaces as Batch} from '../engine/face-batch.js';

// Boxes and solids start at y. Omit the underside when sitting on another surface.
export function box(batch,p,x,y,z,w,h,d,c,base=false){
  const a=x-w/2,b=x+w/2,l=z-d/2,r=z+d/2,t=y+h;
  const al=p(a,y,l,.76),ar=p(a,y,r,.76),bl=p(b,y,l,.76),br=p(b,y,r,.76);
  const AL=p(a,t,l),AR=p(a,t,r),BL=p(b,t,l),BR=p(b,t,r);
  batch.face(c,ar,br,BR,AR);
  batch.face(c,br,bl,BL,BR);
  batch.face(c,bl,al,AL,BL);
  batch.face(c,al,ar,AR,AL);
  batch.face(c,AR,BR,BL,AL);
  if(base) batch.face(c,al,bl,br,ar);
}

// Multiple levels of a circular or oval solid. A zero radius forms an apex.
export function turned(batch,p,levels,n=8){
  let prev;
  for(const [h,r,c,depth=r,shade=1] of levels){
    const ring=Array.from({length:n},(_,i)=>p(r*sin(i*TAU/n),h,depth*cos(i*TAU/n),shade));
    if(prev) for(let i=0;i<n;i++){
      const j=(i+1)%n;
      if(r===0) batch.face(c,prev[i],prev[j],ring[i]);
      else batch.face(c,prev[i],prev[j],ring[j],ring[i]);
    }
    prev=ring;
  }
}

export function pole(batch,a,b,r,c,sides=4){
  const u=new T.Vector3().fromArray(a),v=new T.Vector3().fromArray(b);
  const axis=v.clone().sub(u).normalize();
  const x=new T.Vector3().crossVectors(axis,abs(axis.y)>.94?new T.Vector3(1,0,0):new T.Vector3(0,1,0)).normalize().multiplyScalar(r);
  const y=new T.Vector3().crossVectors(axis,x);
  let pa,pb;
  for(let i=0;i<=sides;i++){
    const t=i*TAU/sides,d=x.clone().multiplyScalar(cos(t)).addScaledVector(y,sin(t));
    const a1=[u.x+d.x,u.y+d.y,u.z+d.z],b1=[v.x+d.x,v.y+d.y,v.z+d.z];
    if(i) batch.face(c,pa,a1,b1,pb);
    pa=a1; pb=b1;
  }
}

export function roof(batch,p,w,d,y,rise,c){
  const a=w/2,b=d/2,t=y+rise;
  const l=p(-a,y,b,.82),r=p(a,y,b,.82),k=p(a,y,-b,.82),j=p(-a,y,-b,.82);
  const h=w*.26,A=p(-h,t,0,1.08),B=p(h,t,0,1.08);
  batch.face(c,l,r,B,A);
  batch.face(c,r,k,B);
  batch.face(c,k,j,A,B);
  batch.face(c,j,l,A);
}
