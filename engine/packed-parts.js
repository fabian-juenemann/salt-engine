// Indexed construction for rigid parts. All static parts in the same rigid
// frame and finish share one draw, including bevels, trim and paintwork.
import {
  BufferGeometry,Float32BufferAttribute,BufferAttribute,Mesh,
  Uint8BufferAttribute,Uint16BufferAttribute
} from 'three';
import {TAU,clamp} from './math.js';
export {packFinish as finish} from './packed-surface.js';

const {cos,sin,abs,hypot,min,max,round}=Math;
export const X=/* @__PURE__ */ Object.freeze([1,0,0]),Y=/* @__PURE__ */ Object.freeze([0,1,0]),Z=/* @__PURE__ */ Object.freeze([0,0,1]);
export const add=(a,x=0,y=0,z=0)=>[a[0]+x,a[1]+y,a[2]+z];
export const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
export const unit=a=>{const s=1/(hypot(...a)||1);return [a[0]*s,a[1]*s,a[2]*s]};
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const plane=(o,x,y,z=cross(x,y))=>(a,b,c=0)=>[
  o[0]+x[0]*a+y[0]*b+z[0]*c,
  o[1]+x[1]*a+y[1]*b+z[1]*c,
  o[2]+x[2]*a+y[2]*b+z[2]*c
];
function frame(origin,n){
  const u=unit(cross(abs(n[1])<.9?Y:Z,n));
  return plane(origin,u,cross(n,u),n)
}

export function skin(lean=false,textured=false){
  const pos=[],ink=[],pbr=[],uv=[],indices=[];
  function vertex(m,p,u=0,v=0){
    pos.push(p[0],p[1],p[2]);
    ink.push(m[0],m[1],m[2]);
    pbr.push(m[3],m[4],m[5],round(m[6]*(p[3]??1)));
    if(textured)uv.push(round(clamp(p[4]??u)*65535),round(clamp(p[5]??v)*65535))
  }
  // Two reusable rows close the circumference and weld collapsed poles.
  // Normals therefore stay smooth on a tapered part, even at a rounded tip.
  let ids=new Uint32Array(128);
  function coincides(i,p){
    return abs(pos[3*i]-p[0])<1e-7&&abs(pos[3*i+1]-p[1])<1e-7&&abs(pos[3*i+2]-p[2])<1e-7
  }
  function grid(m,n,k,point,loop=false,weld=!textured){
    if(!Number.isSafeInteger(n)||!Number.isSafeInteger(k)||n<(loop?3:1)||k<1||typeof point!=='function')
      throw RangeError('Expected valid grid divisions and a surface function');
    const step=loop?n:n+1;
    if(ids.length<step*2)ids=new Uint32Array(step*2);
    for(let j=0;j<=k;j++){
      const row=(j%2)*step,prev=step-row;
      for(let i=0;i<step;i++){
        const p=point(i/n,j/k,i,j),idx=row+i;
        if(weld&&j&&(i===0||i===step-1)&&coincides(ids[prev+i],p))ids[idx]=ids[prev+i];
        else if(weld&&i&&coincides(ids[idx-1],p))ids[idx]=ids[idx-1];
        else if(weld&&loop&&i===step-1&&coincides(ids[row],p))ids[idx]=ids[row];
        else{ids[idx]=pos.length/3;vertex(m,p,i/n,j/k)}
      }
      if(!j)continue;
      for(let i=0;i<n;i++){
        const next=i+1===step?0:i+1;
        const a=ids[prev+i],b=ids[prev+next],c=ids[row+i],d=ids[row+next];
        if(a!==b&&a!==c&&b!==c)indices.push(a,b,c);
        if(c!==d&&b!==d&&b!==c)indices.push(b,d,c)
      }
    }
  }
  function face(m,points){
    const base=pos.length/3;
    for(const p of points){
      const i=pos.length/3;
      if(i>base&&(coincides(i-1,p)||coincides(base,p)))continue;
      vertex(m,p);
      if(i>=base+2)indices.push(base,i-1,i)
    }
  }
  function bulb(m,o,rx,ry,rz,n=lean?7:10,k=lean?4:6){
    grid(m,n,k,(u,v)=>{
      const h=(v-.5)*Math.PI,a=u*TAU;
      return add(o,rx*cos(a)*cos(h),ry*sin(h),rz*sin(a)*cos(h))
    },true)
  }
  // Profile pairs are axial distance and radius. Extra values bake local
  // occlusion into grooves, recesses and the shadow under the glare shield.
  function lathe(m,o,axis,profile,n=lean?8:13){
    if(!profile||profile.length<2)throw RangeError('Expected at least two profile points');
    const d=hypot(...axis);
    if(!Number.isFinite(d)||!d)throw RangeError('Expected a nonzero lathe axis');
    const f=frame(o,axis);
    grid(m,n,profile.length-1,(u,v,i,j)=>{
      const [d,r,ao=1]=profile[j],a=TAU*u,p=f(r*cos(a),r*sin(a),d);
      p[3]=ao;return p
    },true)
  }
  // Independent rings allow a sharp lip and a different finish on each
  // band. UVs are constant around a ring, so its collapsed poles can weld.
  function profile(o,rows,n=lean?8:13,stretch=1,yaw=0){
    if(!rows||rows.length<2||!Number.isFinite(stretch)||stretch<=0||!Number.isFinite(yaw))
      throw RangeError('Expected profile rows, positive width and finite yaw');
    for(let i=0;i<rows.length;i++){
      const row=rows[i];
      if(!Number.isFinite(row?.[0])||row[0]<0||!Number.isFinite(row[1])||
          i<rows.length-1&&row[2]?.length!==7)
        throw RangeError('Expected finite profile bands with radius, height and finish')
    }
    const ca=cos(yaw),sa=sin(yaw);
    for(let j=1;j<rows.length;j++){
      grid(rows[j-1][2],n,1,(t,v,i,k)=>{
        const [r,h,,u=0,w=0]=rows[j-1+k],x=sin(t*TAU)*r*stretch,z=cos(t*TAU)*r;
        return [o[0]+x*ca+z*sa,o[1]+h,o[2]-x*sa+z*ca,1,u,w]
      },true,true)
    }
  }
  function rod(m,a,b,r,r2=r,n=lean?6:9){
    const axis=sub(b,a),d=hypot(...axis);
    lathe(m,a,unit(axis),[[0,r],[d,r2]],n)
  }
  function tube(m,points,r,n=lean?4:6){
    if(!points||points.length<2)throw RangeError('Expected at least two tube points');
    // Parallel transport keeps a long curved trim strip from twisting.
    const frames=[];
    let u,v;
    for(let j=0;j<points.length;j++){
      const t=unit(sub(points[min(j+1,points.length-1)],points[max(j-1,0)]));
      if(!(abs(t[0])+abs(t[1])+abs(t[2])>0))throw RangeError('Expected a nonzero tube tangent');
      const side=u?cross(t,cross(u,t)):cross(abs(t[1])<.9?Y:Z,t);
      u=unit(v&&abs(side[0])+abs(side[1])+abs(side[2])<1e-7?cross(v,t):side);
      v=cross(t,u);
      frames.push(plane(points[j],u,v,t))
    }
    grid(m,n,frames.length-1,(a,v,i,j)=>{
      const s=typeof r==='number'?r:r(v);
      return frames[j](s*cos(TAU*a),s*sin(TAU*a))
    },true)
  }
  function trim(m,n,curve,r,sides){
    if(!Number.isSafeInteger(n)||n<1)throw RangeError('Expected positive trim divisions');
    const points=[];
    for(let i=0;i<=n;i++)points.push(curve(i/n));
    tube(m,points,r,sides)
  }
  // Front-oriented rounded plate with a narrow edge highlight. A panel
  // coordinate frame can be flat or curved. Positive offset is toward the eye.
  function pad(f,m,x,y,z,w,h,r=0,d=0,b=0,k=lean?2:4){
    r=min(r,w*.5,h*.5);b=min(b,r*.85,d*.91);
    k=min(k,!r?0:r<.005?1:r<.018?2:lean?2:4);
    const edge=[];
    for(let i=0;i<4;i++)for(let j=0;j<=k;j++){
      const a=(i+(k?j/k:0))*TAU*.25,sx=i===0||i===3?1:-1,sy=i<2?1:-1;
      const dx=k?cos(a):sx,dy=k?sin(a):sy;
      edge.push([x+(w*.5-r)*sx+r*dx,y+(h*.5-r)*sy+r*dy,dx,dy])
    }
    const p=(i,t=0,q=0)=>{
      const [u,v,a,b]=edge[i];return f(u-t*a,v-t*b,z-q)
    };
    face(m,edge.map((_,i)=>p(i,b)));
    if(d){
      const layers=b?[[0,d,.61],[0,b,.86],[b,0,1]]:[[0,d,.75],[0,0,1]];
      grid(m,edge.length,layers.length-1,(u,v,i,j)=>{
        const [t,q,ao]=layers[j],pt=p(i,t,q);pt[3]=ao;return pt
      },true)
    }
  }
  function mesh(parent,material,name='',pivot=[0,0,0]){
    if(!parent?.isObject3D||!material?.isMaterial)throw TypeError('Expected an Object3D and a material');
    const g=new BufferGeometry();
    g.setAttribute('position',new Float32BufferAttribute(pos,3));
    g.setAttribute('color',new Uint8BufferAttribute(ink,3,true));
    g.setAttribute('saltPbr',new Uint8BufferAttribute(pbr,4,true));
    if(textured)g.setAttribute('uv',new Uint16BufferAttribute(uv,2,true));
    g.setIndex(indices);g.computeVertexNormals();
    const src=g.attributes.normal.array,normals=new Int16Array(src.length);
    for(let j=0;j<src.length;j++)normals[j]=round(src[j]*32767);
    g.setAttribute('normal',new BufferAttribute(normals,3,true));
    if(pivot[0]||pivot[1]||pivot[2])g.translate(-pivot[0],-pivot[1],-pivot[2]);
    g.computeBoundingSphere();
    const o=new Mesh(g,material);
    o.position.fromArray(pivot);o.name=name;o.userData.noBake=true;
    o.castShadow=o.receiveShadow=!material.transparent;
    parent.add(o);return o
  }
  return {grid,face,bulb,lathe,profile,rod,tube,trim,pad,mesh,lean}
}
