// Static mesh damage driven only by local contacts. All offsets are measured
// from the undeformed skin so split patches stay aligned across repeated hits.
import {BufferAttribute,BufferGeometry,DynamicDrawUsage} from 'three';

const {abs,min,max,sqrt}=Math;
const positive=x=>Number.isFinite(x)&&x>0;
const vector=v=>Number.isFinite(v?.[0])&&Number.isFinite(v[1])&&Number.isFinite(v[2]);
const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x);
const ridge=x=>max(0,1-abs(x));

// Static streams keep their original BufferAttribute identities, so the
// WebGL renderer can reuse their buffers. Three disposes all attributes it
// sees on the geometry. Only expose the owned streams during that event.
class DentSkin extends BufferGeometry{
  dispose(){
    if(!this.borrowed)return super.dispose();
    const {index,attributes}=this,owned={position:attributes.position};
    if(attributes.normal)owned.normal=attributes.normal;
    if(this.ownsDent)owned.dent=attributes.dent;
    this.index=null;this.attributes=owned;
    try{super.dispose()}finally{this.index=index;this.attributes=attributes}
  }
}
function privateSkin(g,damage,depth){
  const copy=new DentSkin(),a=g.attributes;
  copy.borrowed=true;copy.ownsDent=damage;
  copy.name=g.name;copy.userData={...g.userData};
  copy.setDrawRange(g.drawRange.start,g.drawRange.count);
  for(const group of g.groups)copy.addGroup(group.start,group.count,group.materialIndex);
  copy.setIndex(g.index);Object.assign(copy.attributes,a);
  copy.setAttribute('position',a.position.clone().setUsage(DynamicDrawUsage));
  if(a.normal)copy.setAttribute('normal',a.normal.clone().setUsage(DynamicDrawUsage));
  if(damage)copy.setAttribute('dent',new BufferAttribute(new Uint8Array(a.position.count),1,true).setUsage(DynamicDrawUsage));
  // Preserve any steering or suspension padding. Capped travel permits
  // conservative bounds without another geometry scan on future hits.
  if(g.boundingSphere)copy.boundingSphere=g.boundingSphere.clone();
  else copy.computeBoundingSphere();
  copy.boundingSphere.radius+=depth;
  if(g.boundingBox)copy.boundingBox=g.boundingBox.clone().expandByScalar(depth);
  return copy
}

// The first draw uploads the whole new buffer. Clear the first descriptor
// then, so it cannot unnecessarily widen the next contact's partial upload.
function uploaded(){this.clearUpdateRanges()}
function dirty(attr,lo,hi,flags,level){
  const n=attr.itemSize,stride=n*attr.array.BYTES_PER_ELEMENT;
  if(!attr.version)attr.onUpload(uploaded);
  // One large clean gap can separate lighting strips from a nearby panel.
  // Limit each stream to two writes. Consecutive hits before a draw merge.
  if(attr.version&&!attr.updateRanges.length&&(hi-lo)*stride>24576){
    let gap=0,stop=lo,last=lo;
    for(let i=lo+1;i<=hi;i++)if(flags[i]>=level){
      if(i-last-1>gap){gap=i-last-1;stop=last}
      last=i
    }
    if(gap*stride>=12288){
      attr.addUpdateRange(lo*n,(stop+1-lo)*n);
      attr.addUpdateRange((stop+1+gap)*n,(hi-stop-gap)*n);
      attr.needsUpdate=true;return
    }
  }
  let start=lo*n,end=(hi+1)*n;
  for(const r of attr.updateRanges){
    start=min(start,r.start);end=max(end,r.start+r.count)
  }
  attr.clearUpdateRanges();attr.addUpdateRange(start,end-start);attr.needsUpdate=true
}

// Signed area projected on the original face normal must stay positive.
// Under linear vertex motion the area is quadratic in the applied fraction.
// Solve only the failing faces, then use one fraction for the whole impact.
// This keeps coincident vertices on disconnected trim patches in lockstep.
function faceLimit(rest,p,old,flags,a,b,c,limit){
  const i=a*3,j=b*3,k=c*3;
  const ax=rest[j]-rest[i],ay=rest[j+1]-rest[i+1],az=rest[j+2]-rest[i+2];
  const bx=rest[k]-rest[i],by=rest[k+1]-rest[i+1],bz=rest[k+2]-rest[i+2];
  const x=ay*bz-az*by,y=az*bx-ax*bz,z=ax*by-ay*bx,size=x*x+y*y+z*z;
  const u=p[j]-p[i],v=p[j+1]-p[i+1],w=p[j+2]-p[i+2];
  const r=p[k]-p[i],s=p[k+1]-p[i+1],t=p[k+2]-p[i+2];
  const end=x*(v*t-w*s)+y*(w*r-u*t)+z*(u*s-v*r);
  if(size<1e-16||end>=.055*size)return limit;
  const A=flags[a]===3?old:p,B=flags[b]===3?old:p,C=flags[c]===3?old:p;
  const dx=B[j]-A[i],dy=B[j+1]-A[i+1],dz=B[j+2]-A[i+2];
  const ex=C[k]-A[i],ey=C[k+1]-A[i+1],ez=C[k+2]-A[i+2];
  const start=x*(dy*ez-dz*ey)+y*(dz*ex-dx*ez)+z*(dx*ey-dy*ex);
  if(!(start>0))return 0;
  const floor=min(start*.55,size*.055);
  if(end>=floor)return limit;
  const quadratic=x*((v-dy)*(t-ez)-(w-dz)*(s-ey))+y*((w-dz)*(r-ex)-(u-dx)*(t-ez))+
    z*((u-dx)*(s-ey)-(v-dy)*(r-ex));
  const linear=end-start-quadratic,gap=start-floor;
  return min(limit,1.98*gap/(sqrt(max(0,linear*linear-4*quadratic*gap))-linear))
}

// Flags: 0 excluded, 1 clean, 2 adjacent, 3 moved. The work buffer first
// holds the previous positions of moved vertices, then the normal sums.
function settle(g,rest,flags,work,end,lo,hi,dent,depth){
  const pos=g.attributes.position,p=pos.array,index=g.index?.array;
  let limit=1,from=lo,to=hi;
  for(let j=index?0:lo-lo%3;j<(index?end:hi+1);j+=3){
    const a=index?index[j]:j,b=index?index[j+1]:j+1,c=index?index[j+2]:j+2;
    if(flags[a]!==3&&flags[b]!==3&&flags[c]!==3)continue;
    limit=faceLimit(rest,p,work,flags,a,b,c,limit);
    if(flags[a]===1)flags[a]=2;
    if(flags[b]===1)flags[b]=2;
    if(flags[c]===1)flags[c]=2;
    from=min(from,a,b,c);to=max(to,a,b,c)
  }
  let changed=0;
  for(let i=lo;i<=hi;i++)if(flags[i]===3){
    const j=i*3;
    if(limit<1){
      const x=p[j]-work[j],y=p[j+1]-work[j+1],z=p[j+2]-work[j+2];
      const f=limit*limit*(x*x+y*y+z*z)<1e-8?0:limit;
      p[j]=work[j]+f*x;p[j+1]=work[j+1]+f*y;p[j+2]=work[j+2]+f*z;
      if(!f)continue
    }
    changed++;
    if(dent){
      const x=p[j]-rest[j],y=p[j+1]-rest[j+1],z=p[j+2]-rest[j+2];
      dent[i]=max(dent[i],min(255,Math.round(255*sqrt(x*x+y*y+z*z)/depth)))
    }
  }
  if(changed){
    dirty(pos,lo,hi,flags,3);
    if(dent)dirty(g.attributes.dent,lo,hi,flags,3);
    if(g.attributes.normal)normals(g,flags,work,end,from,to)
  }
  if(!changed||!g.attributes.normal)for(let i=from;i<=to;i++)if(flags[i]>1)flags[i]=1;
  return changed
}

// Rebuild just the one-ring normals using every incident face. Separate UV
// seams keep their own normals, including the packed octahedral format.
function normals(g,flags,sums,end,lo,hi){
  const n=g.attributes.normal,p=g.attributes.position.array,index=g.index?.array;
  sums.fill(0,lo*3,(hi+1)*3);
  for(let j=index?0:lo;j<(index?end:hi+1);j+=3){
    const a=index?index[j]:j,b=index?index[j+1]:j+1,c=index?index[j+2]:j+2;
    if(flags[a]<2&&flags[b]<2&&flags[c]<2)continue;
    const i=a*3,k=b*3,l=c*3;
    const u=p[k]-p[i],v=p[k+1]-p[i+1],w=p[k+2]-p[i+2];
    const x=p[l]-p[i],y=p[l+1]-p[i+1],z=p[l+2]-p[i+2];
    const nx=v*z-w*y,ny=w*x-u*z,nz=u*y-v*x;
    if(flags[a]>1){sums[i]+=nx;sums[i+1]+=ny;sums[i+2]+=nz}
    if(flags[b]>1){sums[k]+=nx;sums[k+1]+=ny;sums[k+2]+=nz}
    if(flags[c]>1){sums[l]+=nx;sums[l+1]+=ny;sums[l+2]+=nz}
  }
  dirty(n,lo,hi,flags,2);
  const out=n.array,oct=n.itemSize===2;
  for(let i=lo;i<=hi;i++)if(flags[i]>1){
    flags[i]=1;
    const j=i*3,x=sums[j],y=sums[j+1],z=sums[j+2];
    const len=oct?abs(x)+abs(y)+abs(z):sqrt(x*x+y*y+z*z);
    if(!(len>0))continue;
    if(oct){
      const u=x/len,v=y/len;
      out[2*i]=Math.round(32767*(z<0?(1-abs(v))*(u<0?-1:1):u));
      out[2*i+1]=Math.round(32767*(z<0?(1-abs(u))*(v<0?-1:1):v))
    }else{
      out[j]=x/len;out[j+1]=y/len;out[j+2]=z/len
    }
  }
}

export class Dents{
  constructor(mesh,{accept,hood,guards,damage=false,radius=.88,depth=.32,threshold=.04,maxVertices=65536}={}){
    const g=mesh?.geometry,p=g?.attributes?.position,n=g?.attributes?.normal;
    if(!mesh?.isMesh||mesh.isInstancedMesh||mesh.isSkinnedMesh||!g?.isBufferGeometry||g.isInstancedBufferGeometry||
       Object.keys(g.morphAttributes).length||!p?.isBufferAttribute||p.itemSize!==3||
       !(p.array instanceof Float32Array)||p.normalized||p.count<3||!Number.isSafeInteger(p.count))
      throw TypeError('Dents needs a static mesh with float32 positions');
    if(n&&(!n.isBufferAttribute||n.count!==p.count||!(
      n.itemSize===2&&n.normalized&&n.array instanceof Int16Array||
      n.itemSize===3&&!n.normalized&&n.array instanceof Float32Array)))
      throw TypeError('Dents needs float32 XYZ or normalized int16 octahedral normals');
    const index=g.index,count=index?.count??p.count;
    if(index&&(!index.isBufferAttribute||index.normalized||index.itemSize!==1||
       !(index.array instanceof Uint16Array||index.array instanceof Uint32Array||index.array instanceof Uint8Array)))
      throw TypeError('Dents needs unsigned triangle indices');
    if(!Number.isSafeInteger(maxVertices)||maxVertices<3||p.count>maxVertices||count>maxVertices*12||
       count%3||!count)throw RangeError('Dents needs a triangle mesh within budget');
    if(!positive(radius)||!positive(depth)||!positive(Math.fround(radius))||!positive(Math.fround(depth))||
       !(threshold>=0&&threshold<1&&Number.isFinite(threshold))||
       accept!==undefined&&typeof accept!=='function'||typeof damage!=='boolean'||damage&&g.attributes.dent)
      throw RangeError('Invalid dent options or conflicting dent attribute');
    if(hood!==undefined&&(!Number.isFinite(hood?.start)||!Number.isFinite(hood.end)||hood.end<=hood.start||
       !positive(hood.halfWidth)||!Number.isFinite(hood.height)))throw RangeError('Invalid hood dimensions');
    if(guards!==undefined&&(!Array.isArray(guards)||guards.length>16))throw RangeError('Invalid dent guards');
    if(guards)for(const g of guards)if(!vector(g?.center)||!positive(g.radius)||!positive(g.fade))
      throw RangeError('Invalid dent guards');
    this._guards=guards?.map(({center,radius,fade})=>({x:center[0],y:center[1],z:center[2],
      radius,inv:1/fade,limit:(radius+fade)**2}));
    this._mesh=mesh;this._source=g;this._accept=accept;this._hood=hood&&{...hood};
    this._damage=damage;this._radius=radius;this._depth=depth;this._threshold=threshold;
    this._copy=this._settled=null;this._hits=0;this._changed=0;this._bytes=0
  }
  get damaged(){return this._copy!==null}
  get hits(){return this._hits}
  get changed(){return this._changed}
  get bytes(){return this._bytes}

  _prepare(hit){
    const g=this._source,count=g.attributes.position.count;
    const flags=new Uint8Array(count);
    let first=0,last=count-1;
    if(this._accept){
      for(let i=0;i<count;i++)if(i===hit||this._accept(i))flags[i]=1;
      while(!flags[first])first++;
      while(!flags[last])last--
    }else flags.fill(1);
    const index=g.index?.array;
    let end=index?0:count;
    if(index)for(let j=0;j<index.length;j+=3){
      const a=index[j],b=index[j+1],c=index[j+2];
      if(a>=count||b>=count||c>=count)throw RangeError('Dent triangle index outside position array');
      if(flags[a]||flags[b]||flags[c])end=j+3
    }
    const copy=privateSkin(g,this._damage,this._depth),{position,normal}=copy.attributes;
    this._flags=flags;this._first=first;this._last=last;this._end=end;
    this._work=new Float32Array((last+1)*3);
    this._bytes=flags.byteLength+this._work.byteLength+position.array.byteLength+
      (normal?.array.byteLength??0)+(this._damage?count:0);
    this._mesh.geometry=this._copy=copy
  }

  impact(point,inward,severity){
    this._changed=0;
    if(!this._mesh||!vector(point)||!vector(inward)||!Number.isFinite(severity)||severity<=this._threshold)return false;
    const length=Math.hypot(inward[0],inward[1],inward[2]);
    if(!positive(length))return false;
    if(this._mesh.geometry!==(this._copy??this._source))throw Error('Dents target geometry changed');
    const x=point[0],y=point[1],z=point[2],dx=inward[0]/length,dy=inward[1]/length,dz=inward[2]/length;
    const force=(min(1,severity)-this._threshold)/(1-this._threshold);
    // Some solvers keep emitting identical contacts after the metal settles.
    // Memoize only a proven no-op. A successful hit invalidates this result.
    const lastHit=this._settled;
    if(lastHit&&lastHit[0]===x&&lastHit[1]===y&&lastHit[2]===z&&lastHit[3]===dx&&
       lastHit[4]===dy&&lastHit[5]===dz&&lastHit[6]===force)return false;
    const depth=this._depth,r=this._radius*(.46+.54*force),ir=1/r;
    const horizontal=sqrt(dx*dx+dz*dz);
    const ux=horizontal>1e-8?dz/horizontal:1,uz=horizontal>1e-8?-dx/horizontal:0;
    const vx=dy*uz,vy=dz*ux-dx*uz,vz=-dy*ux;
    const iv=ir/(.76+.24*abs(dy));
    const h=this._hood;
    const buckle=h&&z>h.end-.46&&z<h.end+.26&&abs(x)<h.halfWidth+.17&&
      y>h.height-.91&&y<h.height+.26?
      smooth((force-.24)/.62)*smooth((-dz-.32)/.54)*smooth((z-h.end+.46)/.33):0;
    const original=this._source.attributes.position.array;
    let copy=this._copy,p=copy?.attributes.position.array,dent=this._damage?copy?.attributes.dent.array:null;
    let lo=this._source.attributes.position.count,hi=-1;
    const last=copy?this._last:lo-1;
    for(let i=copy?this._first:0;i<=last;i++){
      if(copy&&!this._flags[i])continue;
      const j=3*i,a=original[j],b=original[j+1],c=original[j+2];
      const px=a-x,py=b-y,pz=c-z;
      const hood=buckle&&c>h.start&&c<h.end&&abs(a)<h.halfWidth&&abs(b-h.height)<.235;
      if(!hood&&(abs(px)>=r||abs(py)>=r||abs(pz)>=r))continue;
      const u=(px*ux+pz*uz)*ir,v=(px*vx+py*vy+pz*vz)*iv;
      const t=(px*dx+py*dy+pz*dz)*ir*1.08;
      const q=u*u+v*v+t*t;
      let sx=0,sy=0,sz=0;
      if(q<1){
        // A compressed centre, a shallow lip and two oblique fold lines.
        // Every term vanishes with zero slope at the edge of the contact.
        const edge=(1-q)*(1-q);
        const fold=ridge(5.1*(u+.49*v-.23))-.85*ridge(5.6*(u-.69*v+.24));
        const crush=edge*(1-1.38*q+force*.105*fold);
        const pinch=-u*edge*.135,slip=-v*edge*.095;
        sx=dx*crush+ux*pinch+vx*slip;
        sy=dy*crush+vy*slip;
        sz=dz*crush+uz*pinch+vz*slip
      }
      if(hood){
        // The hinge and the painted edges remain seated. The fold line
        // tilts with the side of impact and runs out before the far wing.
        const f=(c-h.start)/(h.end-h.start),side=a/h.halfWidth;
        const span=(a-.82*x)/(h.halfWidth*(.70+.30*force));
        const grip=buckle*smooth(1-abs(span))*smooth((1-abs(side))*5)*smooth(1-abs(b-h.height)/.235);
        const peak=.56+.065*side+.09*side*x;
        const arch=smooth(f/peak)*smooth((1-f)/(1-peak));
        const line=ridge((f-peak)*4.3);
        sy+=grip*(.43*arch+.48*line);
        sz-=grip*(.23*arch+.11*line)
      }
      if(q>=1&&!hood)continue;
      if(this._guards){
        let flex=1;
        for(let k=0;k<this._guards.length;k++){
          const guard=this._guards[k],d=(a-guard.x)**2+(b-guard.y)**2+(c-guard.z)**2;
          if(d<guard.limit)flex=min(flex,smooth((sqrt(d)-guard.radius)*guard.inv))
        }
        sx*=flex;sy*=flex;sz*=flex
      }
      const strength=sx*sx+sy*sy+sz*sz;
      if(strength<1e-8||!copy&&this._accept&&!this._accept(i))continue;
      const ox=copy?p[j]-a:0,oy=copy?p[j+1]-b:0,oz=copy?p[j+2]-c:0;
      // Repeated contacts approach the same plastic limit. A different
      // direction may still fold the panel, always within the travel cap.
      const drive=force*max(0,depth-max(0,(ox*sx+oy*sy+oz*sz)/strength));
      let nx=ox+drive*sx,ny=oy+drive*sy,nz=oz+drive*sz;
      const distance2=nx*nx+ny*ny+nz*nz;
      if(distance2>depth*depth){
        const scale=depth/sqrt(distance2);nx*=scale;ny*=scale;nz*=scale
      }
      if((nx-ox)**2+(ny-oy)**2+(nz-oz)**2<1e-8)continue;
      if(!copy){
        this._prepare(i);copy=this._copy;p=copy.attributes.position.array;dent=this._damage?copy.attributes.dent.array:null
      }
      const work=this._work;
      work[j]=p[j];work[j+1]=p[j+1];work[j+2]=p[j+2];
      p[j]=a+nx;p[j+1]=b+ny;p[j+2]=c+nz;
      this._flags[i]=3;lo=min(lo,i);hi=i
    }
    if(hi>=0)this._changed=settle(copy,original,this._flags,this._work,this._end,lo,hi,dent,depth);
    if(!this._changed){
      if(this._hits){
        const memo=this._settled??=[];
        memo[0]=x;memo[1]=y;memo[2]=z;memo[3]=dx;memo[4]=dy;memo[5]=dz;memo[6]=force
      }else if(copy)this.reset();
      return false
    }
    this._settled=null;this._hits++;return true
  }
  reset(){
    const copy=this._copy;
    if(!copy)return false;
    if(this._mesh.geometry===copy)this._mesh.geometry=this._source;
    this._copy=this._flags=this._work=this._settled=null;
    this._hits=this._changed=this._bytes=0;copy.dispose();return true
  }
  dispose(){
    this.reset();this._mesh=this._source=this._accept=null
  }
}
