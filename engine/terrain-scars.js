// Compact world-space edits. The base road and its weather remain caller-owned.
// Records store endpoints, radius, cut, rim, stain, edge, seed, lane, inverse
// segment length squared and a pre-scaled noise rotation. Links are 1-based.
const stride=14,empty=new Int32Array(0),blank=new Float64Array(0);
const finite=Number.isFinite,integer=Number.isSafeInteger;
const unit=x=>finite(x)&&x>=0&&x<=1;
const coord=x=>finite(x)&&Math.abs(x)<=1e7;
function include(b,x,z,X,Z){
  if(!b)return {minX:x,minZ:z,maxX:X,maxZ:Z};
  if(x<b.minX)b.minX=x;if(z<b.minZ)b.minZ=z;
  if(X>b.maxX)b.maxX=X;if(Z>b.maxZ)b.maxZ=Z;
  return b
}
// Preserve the public union rectangle. Keep disjoint areas only when needed,
// including for callers who consume the bounds before visiting their chunks.
const regions=new WeakMap();
function mark(b,x,z,X,Z){
  if(!b)return include(null,x,z,X,Z);
  let rows=regions.get(b);
  if(!rows&&(x>b.maxX||z>b.maxZ||X<b.minX||Z<b.minZ)){
    rows=[{...b}];regions.set(b,rows)
  }
  if(rows?.length){
    let target=null;
    for(let i=rows.length-1;i>=0;i--){
      const r=rows[i];
      if(x>r.maxX||z>r.maxZ||X<r.minX||Z<r.minZ)continue;
      if(!target)target=include(r,x,z,X,Z);
      else{
        include(target,r.minX,r.minZ,r.maxX,r.maxZ);
        rows[i]=rows[rows.length-1];rows.pop()
      }
    }
    if(!target){
      if(rows.length===16)rows.length=0;
      else rows.push(include(null,x,z,X,Z))
    }
  }
  return include(b,x,z,X,Z)
}
function reserve(data,n,limit){
  if(data.length>=n)return data;
  const next=new data.constructor(Math.min(limit,Math.max(64,n,data.length*2)));
  next.set(data);return next
}
// Exact cell coordinates distinguish even adversarial hash collisions.
function slot(cells,mask,x,z){
  let h=Math.imul(x,73856093)^Math.imul(z,19349663);
  h=Math.imul(h^(h>>>16),0x7feb352d);h=(h^(h>>>15))&mask;
  while(cells[3*h+2]&&(cells[3*h]!==x||cells[3*h+1]!==z))h=(h+1)&mask;
  return 3*h
}

export class TerrainScars{
  constructor(ground,{cellSize=4,maxScars=8192,maxLinks=65536,maxDepth=.6,maxRim=.2}={}){
    if(typeof ground?.sample!=='function')throw TypeError('Expected a road sampler');
    if(!(finite(cellSize)&&cellSize>=.01&&cellSize<=65536&&integer(maxScars)&&maxScars>=0&&maxScars<=262144&&
      integer(maxLinks)&&maxLinks>=0&&maxLinks<=1048576&&finite(maxDepth)&&maxDepth>=0&&maxDepth<=1e5&&
      finite(maxRim)&&maxRim>=0&&maxRim<=1e5))throw RangeError('Bad terrain scar budget');
    this.ground=ground;this.cellSize=cellSize;this.maxScars=maxScars;this.maxLinks=maxLinks;
    this.maxDepth=maxDepth;this.maxRim=maxRim;this.revision=0;this.dirty=null;
    this._lanes=new Int32Array(16);this._clear()
  }
  get wetness(){return this.ground.wetness}
  _clear(){
    this.count=this.links=this.cells=0;
    this._marks=blank;this._index=this._chain=empty;this._mask=0;
    this._lanes.fill(-1);this._bounds=null
  }
  get bytes(){return this._marks.byteLength+this._index.byteLength+this._chain.byteLength+this._lanes.byteLength}
  _grow(){
    const a=this._index,n=Math.max(16,2*(this._mask+1)),b=this._index=new Int32Array(n*3);
    const mask=this._mask=n-1;
    for(let i=0;i<a.length;i+=3)if(a[i+2]){
      const j=slot(b,mask,a[i],a[i+1]);
      b[j]=a[i];b[j+1]=a[i+1];b[j+2]=a[i+2]
    }
  }
  _insert(x,z,mark){
    if(!this._mask)this._grow();
    let g=this._index,k=slot(g,this._mask,x,z);
    if(!g[k+2]){
      if(++this.cells*2>this._mask+1){this._grow();g=this._index;k=slot(g,this._mask,x,z)}
      g[k]=x;g[k+1]=z
    }
    const p=this.links++*2;
    this._chain[p]=mark;this._chain[p+1]=g[k+2];g[k+2]=this.links
  }
  // Rasterize a conservative square-ended corridor one row at a time.
  // An extension shares exactly the cells of the join's endpoint square.
  // Count first, so an exhausted link budget cannot leave a partial edit.
  _cover(x,z,X,Z,r,extend,mark){
    const s=this.cellSize,limit=this.maxLinks-this.links,u=X-x,v=Z-z;
    // Leave a few coordinate ULPs on diagonal cell corners. Rebuilding one
    // long stroke after a save must use the same corridor as its parts.
    if(u&&v)r+=32*Number.EPSILON*1e7;
    const min=Math.floor((Math.min(z,Z)-r)/s),max=Math.floor((Math.max(z,Z)+r)/s);
    const low=Math.floor((z-r)/s),high=Math.floor((z+r)/s);
    const left=Math.floor((x-r)/s),right=Math.floor((x+r)/s);
    let n=0;
    for(let j=min;j<=max;j++){
      let a=x,b=X;
      if(v){
        const t=(j*s-r-z)/v,T=((j+1)*s+r-z)/v;
        a=t<=0?x:t>=1?X:x+t*u;
        b=T<=0?x:T>=1?X:x+T*u
      }
      let i=Math.floor((Math.min(a,b)-r)/s),end=Math.floor((Math.max(a,b)+r)/s);
      if(extend&&j>=low&&j<=high){
        if(u>=0)i=Math.max(i,right+1);else end=Math.min(end,left-1)
      }
      if(i>end)continue;
      n+=end-i+1;
      if(mark<0){if(n>limit)return -1}
      else for(;i<=end;i++)this._insert(i,j,mark)
    }
    return n
  }
  stamp({x,z,radius,depth,rim=0,edge=.5,seed=0,strength=1}){
    return this._write(x,z,x,z,radius,depth,rim,strength,edge,seed,-1,false)
  }
  track({x,z,toX,toZ,radius,depth,rim=0,strength=1,lane}){
    if(lane!==undefined&&(!integer(lane)||lane<0||lane>=16))throw RangeError('Expected a lane in 0..15');
    return this._write(x,z,toX,toZ,radius,depth,rim,strength,0,0,lane??-1,true)
  }
  _write(x,z,X,Z,r,d,rim,strength,edge,seed,lane,track){
    if(!coord(x)||!coord(z)||!coord(X)||!coord(Z)||!finite(r)||r<.0001||r>1e5||
      !finite(d)||d<0||d>this.maxDepth||!finite(rim)||rim<0||rim>this.maxRim||
      !unit(strength)||!unit(edge)||!integer(seed)||seed<0||seed>4294967295)
      throw RangeError('Bad terrain scar dimensions, edge, strength or seed');
    if(!(d||rim||strength)||track&&Math.abs(x-X)+Math.abs(z-Z)<1e-8)return false;
    let p=this._marks,o=lane<0?-1:this._lanes[lane];
    if(o>=0){
      const a=x-p[o],b=z-p[o+1],u=X-x,v=Z-z;
      if(p[o+2]!==x||p[o+3]!==z||r!==p[o+4]||d!==p[o+5]||rim!==p[o+6]||
        strength!==p[o+7]||a*u+b*v<=0||a*v!==b*u)o=-1
    }
    const extend=o>=0;
    if(!extend&&this.count>=this.maxScars)return false;
    const links=this._cover(x,z,X,Z,r,extend,-1);
    if(links<0)return false;
    this._chain=reserve(this._chain,(this.links+links)*2,this.maxLinks*2);
    if(!extend){
      o=this.count*stride;
      p=this._marks=reserve(p,o+stride,this.maxScars*stride);
      p[o]=x;p[o+1]=z;p[o+4]=r;p[o+5]=d;p[o+6]=rim;p[o+7]=strength;
      p[o+8]=edge;p[o+9]=seed;p[o+10]=lane;
      if(edge){
        const key=seed||(Math.imul(Math.round(x*1000),1013)^Math.imul(Math.round(z*1000),3571));
        const angle=Math.imul(key,0x9e3779b1)*(2*Math.PI/4294967296);
        p[o+12]=Math.cos(angle)/r;p[o+13]=Math.sin(angle)/r
      }
      if(lane>=0)this._lanes[lane]=o;
      this.count++
    }
    p[o+2]=X;p[o+3]=Z;
    const dx=X-p[o],dz=Z-p[o+1];
    p[o+11]=track?1/(dx*dx+dz*dz):0;
    if(links)this._cover(x,z,X,Z,r,extend,o);
    const x0=Math.min(x,X)-r,x1=Math.max(x,X)+r,z0=Math.min(z,Z)-r,z1=Math.max(z,Z)+r;
    this._bounds=include(this._bounds,x0,z0,x1,z1);
    this.dirty=mark(this.dirty,x0,z0,x1,z1);this.revision++;
    return true
  }
  sample(x,z,out={}){
    const base=this.ground.sample(x,z,out);
    if(base!==out)Object.assign(out,base);
    out.offset=out.scar=0;
    const b=this._bounds;
    if(!b||x<=b.minX||x>=b.maxX||z<=b.minZ||z>=b.maxZ)return out;
    const cells=this._index,s=this.cellSize;
    let h=cells[slot(cells,this._mask,Math.floor(x/s),Math.floor(z/s))+2];
    if(!h)return out;
    const p=this._marks,chain=this._chain;
    let cut=0,cx=0,cz=0,lip=0,lx=0,lz=0,qMin=1,mx=0,mz=0;
    let cutId=-1,lipId=-1,minId=-1;
    while(h){
      const o=chain[h*2-2];h=chain[h*2-1];
      let a=x-p[o],b=z-p[o+1];
      const inv=p[o+11];
      if(inv){
        const vx=p[o+2]-p[o],vz=p[o+3]-p[o+1],t=(a*vx+b*vz)*inv;
        if(t>=1){a=x-p[o+2];b=z-p[o+3]}
        else if(t>0){a-=t*vx;b-=t*vz}
      }
      const d2=a*a+b*b,r=p[o+4],r2=r*r;
      if(d2>=r2)continue;
      let q=d2/r2,gx=2*a/r2,gz=2*b/r2;
      const edge=p[o+8];
      if(edge){
        // Two angular harmonics times their radial powers. The polynomial
        // has no angular singularity at the centre, and q only grows.
        const c=p[o+12],s=p[o+13],u=c*a+s*b,v=c*b-s*a,U=u*u,V=v*v;
        const k=.4*edge,m=1+k*(1+.55*u*(U-3*V)+1.8*u*v*(U-V));
        if(q*m>=1)continue;
        const du=1.65*(U-V)+1.8*v*(3*U-V),dv=-3.3*u*v+1.8*u*(U-3*V);
        gx=gx*m+q*k*(c*du-s*dv);gz=gz*m+q*k*(s*du+c*dv);q*=m
      }
      const w=Math.min(1,(1-q)/.45);
      out.scar=Math.max(out.scar,p[o+7]*w*w*(3-2*w));
      // The strongest depression wins. Repeated tire samples cannot dig
      // an arbitrarily deep seam. Stable ids break ties after replay.
      if(q<.49&&p[o+5]){
        const a=1-q/.49,d=p[o+5]*a*a;
        if(d>cut||d===cut&&o>cutId){
          const k=-2*p[o+5]*a/.49;
          cut=d;cx=k*gx;cz=k*gz;cutId=o
        }
        if(q<qMin||q===qMin&&o>minId){qMin=q;mx=gx;mz=gz;minId=o}
      }else if(q>.49&&p[o+6]){
        const u=(q-.49)/.51,v=4*u*(1-u),d=p[o+6]*v*v;
        if(d>lip||d===lip&&o>lipId){
          const k=8*p[o+6]*v*(1-2*u)/.51;
          lip=d;lx=k*gx;lz=k*gz;lipId=o
        }
      }
    }
    // Hide an older rim across a fresh channel, with continuous slopes.
    if(lip&&qMin<.49){
      const t=Math.max(0,(qMin-.25)/.24),w=t*t*(3-2*t),d=lip*6*t*(1-t)/.24;
      lx=w*lx+d*mx;lz=w*lz+d*mz;lip*=w
    }
    if(!lip&&!cut)return out;
    out.offset=lip-cut;
    out.height+=out.offset;out.dx+=lx-cx;out.dz+=lz-cz;
    return out
  }
  consumeDirty(){const b=this.dirty;this.dirty=null;return b}
  reset(){
    const b=this._bounds;
    if(b){
      regions.delete(this.dirty);
      this.dirty=include(this.dirty,b.minX,b.minZ,b.maxX,b.maxZ);this._clear();this.revision++
    }
    return this
  }
  // Trailing defaults are omitted. Only the edits are stored. Ground and
  // budgets come from the destination, allowing a different index spacing.
  toJSON(){
    const marks=[],p=this._marks;
    for(let i=0;i<this.count*stride;i+=stride){
      const row=p[i+11]?[1,p[i],p[i+1],p[i+2],p[i+3],p[i+4],p[i+5]]:[0,p[i],p[i+1],p[i+4],p[i+5]];
      if(p[i+11]){
        if(p[i+6]||p[i+7]!==1||p[i+10]>=0)row.push(p[i+6]);
        if(p[i+7]!==1||p[i+10]>=0)row.push(p[i+7]);
        if(p[i+10]>=0)row.push(p[i+10])
      }else{
        if(p[i+6]||p[i+8]!==.5||p[i+9]||p[i+7]!==1)row.push(p[i+6]);
        if(p[i+8]!==.5||p[i+9]||p[i+7]!==1)row.push(p[i+8]);
        if(p[i+9]||p[i+7]!==1)row.push(p[i+9]);
        if(p[i+7]!==1)row.push(p[i+7])
      }
      marks.push(row)
    }
    return {v:1,marks}
  }
  restore(data){
    const rows=data?.marks;
    if(data?.v!==1||!Array.isArray(rows)||rows.length>this.maxScars)
      throw RangeError('Bad terrain scar snapshot version or count');
    const fresh=new TerrainScars(this.ground,this);
    for(let i=0;i<rows.length;i++){
      const a=rows[i],tag=a?.[0];
      if(!Array.isArray(a)||!(tag===0&&a.length>=5&&a.length<=9||tag===1&&a.length>=7&&a.length<=10))
        throw RangeError('Bad terrain scar row '+i);
      for(let j=0;j<a.length;j++)if(!finite(a[j]))throw RangeError('Bad terrain scar value in row '+i);
      // Restore existing records one for one. A stroke's final endpoints may
      // now compare collinear with a previous record after later extensions.
      if(tag&&a.length===10&&integer(a[9])&&a[9]>=0&&a[9]<16)fresh._lanes[a[9]]=-1;
      const ok=tag===0?
        fresh.stamp({x:a[1],z:a[2],radius:a[3],depth:a[4],rim:a[5],edge:a[6],seed:a[7],strength:a[8]}):
        fresh.track({x:a[1],z:a[2],toX:a[3],toZ:a[4],radius:a[5],depth:a[6],rim:a[7],strength:a[8],lane:a[9]});
      if(!ok||fresh.count!==i+1)throw RangeError('Redundant mark or exceeded link budget in row '+i)
    }
    const b=this._bounds;
    if(b)includePrevious(fresh,b);
    if(this.dirty)includePrevious(fresh,this.dirty);
    fresh.revision=this.revision+1;Object.assign(this,fresh);
    return this
  }
}
function includePrevious(layer,b){
  regions.delete(layer.dirty);
  layer.dirty=include(layer.dirty,b.minX,b.minZ,b.maxX,b.maxZ)
}

// Preserve outstanding writes until Three consumes them, including edits made
// to an offscreen chunk. Coalesce adjacent rows and bound the queue length.
function range(attr,first,last,gapBytes){
  if(first>last)return false;
  const n=attr.itemSize,r=attr.updateRanges,gap=gapBytes/attr.array.BYTES_PER_ELEMENT;
  let from=first*n,to=(last+1)*n,i=r.length;
  while(i&&r[i-1].start+r[i-1].count+gap>=from)i--;
  let j=i;
  while(j<r.length&&r[j].start<=to+gap){
    const row=r[j++];
    from=Math.min(from,row.start);to=Math.max(to,row.start+row.count)
  }
  if(j>i){
    r[i].start=from;r[i].count=to-from;
    if(j>i+1)r.splice(i+1,j-i-1)
  }else{
    if(r.length>=64){
      from=Math.min(from,r[0].start);to=Math.max(to,r.at(-1).start+r.at(-1).count);
      attr.clearUpdateRanges();i=0
    }
    attr.addUpdateRange(from,to-from);
    if(i<r.length-1)r.splice(i,0,r.pop())
  }
  return true
}
function attribute(a,n,length,mask=false){
  if(a?.itemSize!==n||a.count!==length||a.isInterleavedBufferAttribute||
    !(a.array instanceof Float32Array&&!a.normalized||mask&&a.array instanceof Uint8Array&&a.normalized)||
    typeof a.addUpdateRange!=='function'||typeof a.clearUpdateRanges!=='function'||!Array.isArray(a.updateRanges))
    throw TypeError('Expected a separate Float32 grid attribute or a normalized byte scar mask')
}

// Vertex (i,j) lies at world (x+i*stepX,z+j*stepZ). XZ never change. The
// geometry may be translated by y, but its axes must remain world aligned.
export function updateScarGrid(geometry,land,layout,bounds=land.dirty){
  if(bounds===null)return 0;
  const parts=regions.get(bounds);
  if(parts?.length>1){
    let changed=0;
    for(const part of parts)changed+=updateScarGrid(geometry,land,layout,part);
    return changed
  }
  const {columns,rows,x=0,z=0,y=0,stepX=1,stepZ=stepX,mergeGapBytes=0}=layout;
  if(!integer(columns)||!integer(rows)||columns<1||rows<1||!integer(columns*rows)||
    !integer(mergeGapBytes)||mergeGapBytes<0||
    !finite(x)||!finite(z)||!finite(y)||!finite(stepX)||!finite(stepZ)||!stepX||!stepZ||
    !finite(x+(columns-1)*stepX)||!finite(z+(rows-1)*stepZ)||typeof land?.sample!=='function')
    throw RangeError('Bad scar grid layout');
  let i0=0,j0=0,i1=columns-1,j1=rows-1;
  if(bounds!=='all'){
    const {minX,minZ,maxX,maxZ}=bounds;
    if(!finite(minX)||!finite(minZ)||!finite(maxX)||!finite(maxZ)||minX>maxX||minZ>maxZ)
      throw RangeError('Bad scar bounds');
    const a=(minX-x)/stepX,b=(maxX-x)/stepX,c=(minZ-z)/stepZ,d=(maxZ-z)/stepZ;
    i0=Math.max(0,Math.ceil(Math.min(a,b)));i1=Math.min(i1,Math.floor(Math.max(a,b)));
    j0=Math.max(0,Math.ceil(Math.min(c,d)));j1=Math.min(j1,Math.floor(Math.max(c,d)));
    if(i0>i1||j0>j1)return 0
  }
  const {position,normal,scar}=geometry.attributes,n=columns*rows;
  attribute(position,3,n);if(normal)attribute(normal,3,n);if(scar)attribute(scar,1,n,true);
  const p=position.array,v=normal?.array,m=scar?.array,round=Math.fround;
  const box=geometry.boundingBox,sphere=geometry.boundingSphere,center=sphere?.center;
  let r2=sphere?sphere.radius*sphere.radius:0;
  let total=0,pos=false,nor=false,mask=false;
  const scratch={};
  for(let j=j0;j<=j1;j++){
    const Z=z+j*stepZ;
    let p0=n,p1=-1,n0=n,n1=-1,m0=n,m1=-1;
    for(let i=i0;i<=i1;i++){
      const k=i+j*columns,t=k*3;
      const q=land.sample(x+i*stepX,Z,scratch);
      const h=round(q.height-y);
      let changed=false;
      if(p[t+1]!==h){
        p[t+1]=h;p0=Math.min(k,p0);p1=k;changed=true;
        if(box){
          if(h<box.min.y)box.min.y=h;if(h>box.max.y)box.max.y=h
        }
        if(center){
          const dx=p[t]-center.x,dy=h-center.y,dz=p[t+2]-center.z;
          r2=Math.max(r2,dx*dx+dy*dy+dz*dz)
        }
      }
      if(v){
        const scale=1/Math.sqrt(1+q.dx*q.dx+q.dz*q.dz);
        const X=round(-q.dx*scale),Y=round(scale),Z=round(-q.dz*scale);
        if(v[t]!==X||v[t+1]!==Y||v[t+2]!==Z){
          v[t]=X;v[t+1]=Y;v[t+2]=Z;n0=Math.min(k,n0);n1=k;changed=true
        }
      }
      if(m){
        const a=scar.normalized?Math.round(q.scar*255):round(q.scar);
        if(m[k]!==a){m[k]=a;m0=Math.min(k,m0);m1=k;changed=true}
      }
      if(changed)total++
    }
    if(range(position,p0,p1,mergeGapBytes))pos=true;
    if(n1>=0){range(normal,n0,n1,mergeGapBytes);nor=true}
    if(m1>=0){range(scar,m0,m1,mergeGapBytes);mask=true}
  }
  if(pos){
    position.needsUpdate=true;
    if(sphere)sphere.radius=Math.sqrt(r2)
  }
  if(nor)normal.needsUpdate=true;if(mask)scar.needsUpdate=true;
  return total
}
