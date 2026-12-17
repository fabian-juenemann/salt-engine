// Static rest-pose queries over indexed CPU geometry. Store attachments
// once, then stream only the changed root and hinge components.
import {DynamicDrawUsage,Vector3} from 'three';

function surface(g){
  const pos=g?.attributes?.position,index=g?.index;
  if(!packed(pos)||
     !index||index.itemSize!==1||index.isInterleavedBufferAttribute||index.normalized||index.count%3||index.count>3000000||
     !(index.array instanceof Uint16Array||index.array instanceof Uint32Array))
    throw TypeError('Expected indexed triangles and packed float positions');
  for(let i=0;i<index.count;i++)if(index.array[i]>=pos.count)throw RangeError('Triangle outside vertex buffer');
  for(let i=0;i<pos.array.length;i++)if(!Number.isFinite(pos.array[i]))throw RangeError('Invalid surface point');
  return pos
}

// A short walk inside a cumulative-weight bin replaces a binary search
// for every root. Weight is a density per unit area, evaluated once.
export function weightedSurface(geometry,weight=()=>1){
  const p=surface(geometry).array,I=geometry.index.array,n=geometry.attributes.normal;
  if(n?.itemSize!==3||n.count*3!==p.length||typeof weight!=='function')
    throw TypeError('Expected vertex normals and a triangle weight callback');
  const a=new Vector3(),b=new Vector3(),c=new Vector3();
  const triangles=new Uint32Array(I.length/3),cdf=new Float64Array(triangles.length);
  let length=0,total=0;
  for(let i=0;i<I.length;i+=3){
    const j=I[i],k=I[i+1],l=I[i+2];
    a.fromArray(p,3*j);b.fromArray(p,3*k);c.fromArray(p,3*l);
    const w=weight(j,k,l,(a.x+b.x+c.x)/3,(a.y+b.y+c.y)/3,(a.z+b.z+c.z)/3);
    if(!(Number.isFinite(w)&&w>=0))throw RangeError('Invalid surface weight');
    if(!w)continue;
    const area=b.sub(a).cross(c.sub(a)).length();
    if(area<=1e-10)continue;
    total+=area*w;
    triangles[length]=i;cdf[length++]=total
  }
  if(!(total>0&&Number.isFinite(total)))throw RangeError('Empty or invalid surface');
  const bins=new Uint32Array(512);
  for(let i=0,j=0;i<bins.length;i++){
    while(j<length-1&&cdf[j]<i*total/bins.length)j++;
    bins[i]=j
  }
  return (position,normal,next=Math.random)=>{
    const sample=next(),alpha=next(),bary=next();
    if(!(sample>=0&&sample<1&&alpha>=0&&alpha<1&&bary>=0&&bary<1&&Number.isFinite(sample+alpha+bary)))
      throw RangeError('Expected random numbers in [0,1)');
    const target=sample*total;
    let h=bins[sample*512|0];
    while(cdf[h]<target)h++;
    const i=triangles[h],j=I[i],k=I[i+1],l=I[i+2];
    const u=Math.sqrt(alpha),v=u*bary;
    position.fromArray(p,3*j).multiplyScalar(1-u).addScaledVector(b.fromArray(p,3*k),u-v)
      .addScaledVector(c.fromArray(p,3*l),v);
    normal.fromBufferAttribute(n,j).multiplyScalar(1-u).addScaledVector(b.fromBufferAttribute(n,k),u-v)
      .addScaledVector(c.fromBufferAttribute(n,l),v).normalize()
    if(!(normal.lengthSq()>.99)){
      a.fromArray(p,3*j);
      normal.crossVectors(b.fromArray(p,3*k).sub(a),c.fromArray(p,3*l).sub(a)).normalize()
    }
  }
}

function packed(a){
  return a?.itemSize===3&&!a.isInterleavedBufferAttribute&&!a.normalized&&
    a.array instanceof Float32Array&&Number.isInteger(a.count)
}
function overlaps({array:a},{array:b}){
  return a.buffer===b.buffer&&a.byteOffset<b.byteOffset+b.byteLength&&b.byteOffset<a.byteOffset+a.byteLength
}
// Keep pending spans from skipped draws. Reuse an existing one for
// repeated updates of a hidden layer. Three consumes the ranges on draw.
function upload(a,lo,hi){
  for(const r of a.updateRanges){
    if(hi<r.start||lo>r.start+r.count)continue;
    const end=Math.max(hi,r.start+r.count);
    r.start=Math.min(lo,r.start);r.count=end-r.start;
    return
  }
  // A hidden layer can accumulate disjoint spans before any draw.
  if(a.updateRanges.length>=16){
    for(const r of a.updateRanges){lo=Math.min(lo,r.start);hi=Math.max(hi,r.start+r.count)}
    a.clearUpdateRanges()
  }
  a.addUpdateRange(lo,hi-lo)
}

export class SurfacePins{
  #grid;#indices;#weights;#hinges=[];#source;#roots;#guide;#angle;#count=0;#version=-1;#track;
  constructor(geometry,roots,{guide,area,columns=32,rows=8,accept,minDepth=-Infinity,lift=0,trackVersion=false}={}){
    const src=surface(geometry);
    if(!packed(roots)||overlaps(src,roots)||roots.count>1000000||
       guide&&(!packed(guide)||guide.count!==roots.count||overlaps(guide,roots)||overlaps(guide,src)))
      throw TypeError('Expected dedicated packed float root and guide attributes');
    if(!Number.isFinite(lift)||!(Number.isFinite(minDepth)||minDepth===-Infinity))throw RangeError('Invalid pin offset');
    const Index=src.count<=65536?Uint16Array:Uint32Array;
    this.#indices=new Index(roots.count*3);
    this.#weights=new Float32Array(roots.count*3);
    this.#source=src;this.#roots=roots;this.#guide=guide;this.#track=trackVersion;
    this.lift=lift;this.minDepth=minDepth;
    if(area){
      const [x0,y0,x1,y1]=area;
      if(![x0,y0,x1,y1].every(Number.isFinite)||x0>=x1||y0>=y1||
         ![columns,rows].every(n=>Number.isInteger(n)&&n>=1&&n<=256))
        throw RangeError('Invalid pin grid');
      const p=src.array,I=geometry.index.array,bins=Array.from({length:columns*rows},()=>[]);
      const col=x=>Math.min(columns-1,Math.max(0,Math.floor((x-x0)*columns/(x1-x0))));
      const row=y=>Math.min(rows-1,Math.max(0,Math.floor((y-y0)*rows/(y1-y0))));
      let slots=0;
      for(let i=0;i<I.length;i+=3){
        if(accept&&!accept(I[i],I[i+1],I[i+2]))continue;
        const j=I[i]*3,k=I[i+1]*3,l=I[i+2]*3;
        const det=(p[k]-p[j])*(p[l+1]-p[j+1])-(p[k+1]-p[j+1])*(p[l]-p[j]);
        if(!(det>=2e-9))continue;
        const minX=Math.min(p[j],p[k],p[l]),maxX=Math.max(p[j],p[k],p[l]);
        const minY=Math.min(p[j+1],p[k+1],p[l+1]),maxY=Math.max(p[j+1],p[k+1],p[l+1]);
        const pad=2e-4*Math.max(maxX-minX,maxY-minY);
        if(minX>x1+pad||maxX<x0-pad||minY>y1+pad||maxY<y0-pad)continue;
        const x=col(minX-pad),X=col(maxX+pad),y=row(minY-pad),Y=row(maxY+pad);
        slots+=(Y-y+1)*(X-x+1);
        if(slots>4000000)throw RangeError('Use a coarser pin grid');
        for(let v=y;v<=Y;v++)for(let u=x;u<=X;u++)bins[v*columns+u].push(i)
      }
      this.#grid={I,query:(x,y)=>x<x0||x>x1||y<y0||y>y1?null:bins[row(y)*columns+col(x)]}
    }
    roots.setUsage(DynamicDrawUsage);guide?.setUsage(DynamicDrawUsage)
  }
  get count(){return this.#count}
  #add(i,j,k,x,y,z){
    if(this.#grid===null)throw Error('Pins already sealed');
    if(this.#count>=this.#roots.count)throw RangeError('Pin capacity exceeded');
    const at=this.#count++*3,ids=this.#indices,w=this.#weights;
    ids[at]=i;ids[at+1]=j;ids[at+2]=k;
    w[at]=x;w[at+1]=y;w[at+2]=z
  }
  project(x,y,out){
    if(!this.#grid)throw Error('An open projection grid is required');
    if(!out?.isVector3||!Number.isFinite(x+y))throw RangeError('Invalid pin coordinates');
    const {I,query}=this.#grid,p=this.#source.array,bin=query(x,y);
    if(!bin)return false;
    let best=-1,high=-Infinity,u,v;
    for(const i of bin){
      const j=I[i]*3,k=I[i+1]*3,l=I[i+2]*3;
      const x0=p[j],y0=p[j+1],x1=p[k]-x0,y1=p[k+1]-y0,x2=p[l]-x0,y2=p[l+1]-y0;
      const det=x1*y2-x2*y1;
      if(!(det>=2e-9))continue;
      const b=((x-x0)*y2-(y-y0)*x2)/det,c=((y-y0)*x1-(x-x0)*y1)/det,a=1-b-c;
      if(!(Math.min(a,b,c)>=-.0001))continue;
      const z=a*p[j+2]+b*p[k+2]+c*p[l+2];
      if(z>high){high=z;best=i;u=b;v=c}
    }
    if(best<0||high<this.minDepth)return false;
    this.#add(I[best],I[best+1],I[best+2],1-u-v,u,v);
    out.set(x,y,high+this.lift);return true
  }
  edge(i,j,t,out){
    const {count,array:p}=this.#source;
    if(!out?.isVector3||!Number.isInteger(i)||!Number.isInteger(j)||Math.min(i,j)<0||Math.max(i,j)>=count||
       !(t>=0&&t<=1&&Number.isFinite(t)))throw RangeError('Invalid pin edge');
    this.#add(i,j,j,1-t,t,0);
    const a=3*i,b=3*j;
    out.set(p[a]+(p[b]-p[a])*t,p[a+1]+(p[b+1]-p[a+1])*t,p[a+2]+(p[b+2]-p[a+2])*t+this.lift);
    return this
  }
  // Record a run of guides which rotate around local X, such as a lid rim.
  hinge(y,z){
    const i=this.#count-1;
    if(this.#grid===null||!this.#guide||i<0||!Number.isFinite(y+z))throw Error('Expected a new pin and guide');
    let run=this.#hinges.at(-1);
    if(run&&run.end>i)throw Error('Duplicate hinge');
    if(!run||run.end<i)this.#hinges.push(run={start:i,end:i,rest:[]});
    run.rest.push(y,z);run.end++;
    return this
  }
  seal(){
    if(this.#grid!==null){
      this.#grid=null;
      for(const run of this.#hinges)run.rest=new Float64Array(run.rest)
    }
    return this
  }
  update(angle=0){
    if(!Number.isFinite(angle))throw RangeError('Invalid hinge angle');
    if(this.#grid!==null)this.seal();
    const ids=this.#indices,w=this.#weights,p=this.#source.array,target=this.#roots,r=target.array;
    const stop=this.#track&&this.#version===this.#source.version?0:this.#count*3;
    this.#version=this.#source.version;
    let lo=stop,hi=0;
    for(let i=0;i<stop;i+=3){
      const j=3*ids[i],k=3*ids[i+1],l=3*ids[i+2],x=w[i],y=w[i+1],z=w[i+2];
      const a=Math.fround(x*p[j]+y*p[k]+z*p[l]);
      const b=Math.fround(x*p[j+1]+y*p[k+1]+z*p[l+1]);
      const c=Math.fround(x*p[j+2]+y*p[k+2]+z*p[l+2]+this.lift);
      if(r[i]===a&&r[i+1]===b&&r[i+2]===c)continue;
      r[i]=a;r[i+1]=b;r[i+2]=c;lo=Math.min(lo,i);hi=i+3
    }
    if(hi){upload(target,lo,hi);target.needsUpdate=true}
    let rotated=false;
    if(angle!==this.#angle&&this.#hinges.length){
      this.#angle=angle;
      const c=Math.cos(angle),s=Math.sin(angle),g=this.#guide;
      for(const {start,end,rest} of this.#hinges){
        let first=end,last=start;
        for(let j=start,i=0;j<end;j++,i+=2){
          const y=rest[i],z=rest[i+1],a=Math.fround(y*c-z*s),b=Math.fround(y*s+z*c);
          if(g.array[j*3+1]===a&&g.array[j*3+2]===b)continue;
          g.setY(j,a);g.setZ(j,b);first=Math.min(first,j);last=j+1
        }
        if(last>first){upload(g,3*first+1,3*last);rotated=true}
      }
      if(rotated)g.needsUpdate=true
    }
    return !!hi||rotated
  }
}
