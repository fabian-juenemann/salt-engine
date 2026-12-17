import {BufferAttribute, DynamicDrawUsage} from 'three';

// Per-shape, sparse deltas. A face with dozens of shapes often uses just two
// or three at once. Keep the table in main memory, stream the final pose.
// Header, little endian: magic, vertex count, shape count, stride in shorts.
// Per shape: cumulative entry count, position scale, normal scale.
const magic=0x31524d53;
const check=a=>a instanceof Float32Array;
function reject(){throw new RangeError('Corrupt sparse morph table')}
function valid(a,n){if(!check(a)||a.length!==n)throw TypeError('Expected tightly packed Float32 xyz attribute')}
function maxAbs(a,i){return Math.max(Math.abs(a[i]),Math.abs(a[i+1]),Math.abs(a[i+2]))}
export function encodeMorphs(positions,normals=null,{positionEpsilon=0,normalEpsilon=0}={}){
  const n=positions?.[0]?.length/3,k=positions?.length,stride=normals?7:4;
  if(!Number.isInteger(n)||n<=0||n>65536||k>4096||!(positionEpsilon>=0&&normalEpsilon>=0)
    ||normals&&normals.length!==k)throw RangeError('Expected 1 to 65536 vertices per shape and matching deltas');
  const end=new Uint32Array(k),scale=new Float32Array(2*k);
  let entries=0;
  for(let t=0;t<k;t++){
    const p=positions[t],q=normals?.[t];
    valid(p,n*3);if(normals)valid(q,n*3);
    let extent=0,angle=0;
    for(let i=0;i<3*n;i+=3){
      const a=maxAbs(p,i),b=q?maxAbs(q,i):0;
      if(a>positionEpsilon||b>normalEpsilon)entries++;
      extent=Math.max(extent,a);angle=Math.max(angle,b)
    }
    if(!Number.isFinite(extent+angle))throw RangeError('Non-finite morph delta');
    scale[t*2]=extent/32767;scale[t*2+1]=angle/32767;end[t]=entries
  }
  const header=4+3*k,b=new ArrayBuffer(header*4+Math.ceil(entries*stride/2)*4);
  const u=new Uint32Array(b),f=new Float32Array(b),d=new Int16Array(b,header*4);
  u.set([magic,n,k,stride]);
  let j=0;
  for(let t=0;t<k;t++){
    const p=positions[t],q=normals?.[t],s=scale[t*2],a=scale[t*2+1],m=4+3*t;
    u[m]=end[t];f[m+1]=s;f[m+2]=a;
    const gain=s?1/s:0,turn=a?1/a:0;
    for(let i=0;i<3*n;i+=3){
      if(maxAbs(p,i)<=positionEpsilon&&(!q||maxAbs(q,i)<=normalEpsilon))continue;
      d[j++]=i/3;
      d[j++]=Math.round(p[i]*gain);d[j++]=Math.round(p[i+1]*gain);d[j++]=Math.round(p[i+2]*gain);
      if(q){d[j++]=Math.round(q[i]*turn);d[j++]=Math.round(q[i+1]*turn);d[j++]=Math.round(q[i+2]*turn)}
    }
  }
  return b
}
function parse(buffer){
  if(!(buffer instanceof ArrayBuffer)||buffer.byteLength<16||buffer.byteLength%4)reject();
  const u=new Uint32Array(buffer),f=new Float32Array(buffer),n=u[1],k=u[2],s=u[3],h=4+3*k;
  if(u[0]!==magic||!n||n>65536||k>4096||!k||(s!==4&&s!==7)||h>u.length)reject();
  const d=new Int16Array(buffer,h*4);
  let end=0;
  for(let j=4;j<h;j+=3){
    const stop=u[j]*s;
    if(stop<end||stop>d.length||!(f[j+1]>=0&&f[j+2]>=0&&Number.isFinite(f[j+1]+f[j+2])))reject();
    let prev=-1;
    for(let m=end;m<stop;m+=s){const ix=d[m]&65535;if(ix>=n||ix<=prev)reject();prev=ix}
    end=stop
  }
  if(d.length-end>1)reject();
  return {u,f,n,k,s,d}
}

// Offline stable partition. An animation that only changes frequent channels
// then touches a dense prefix instead of scattering writes over the whole mesh.
export function clusterMorphs(buffer,channels,index,attributes){
  const {u,n,k,s,d}=parse(buffer);
  if(!(index instanceof Uint16Array||index instanceof Uint32Array))throw TypeError('Expected unsigned indices');
  const hot=new Uint8Array(n),remap=new Uint16Array(n);
  for(const channel of channels){
    if(!Number.isInteger(channel)||channel<0||channel>=k)throw RangeError('Bad morph channel');
    const j=4+3*channel;
    for(let i=channel?u[j-3]*s:0;i<u[j]*s;i+=s)hot[d[i]&65535]=1
  }
  let count=0;
  for(let i=0;i<n;i++)if(hot[i])remap[i]=count++;
  for(let i=0,cold=count;i<n;i++)if(!hot[i])remap[i]=cold++;
  const packed=buffer.slice(0),out=new Int16Array(packed,d.byteOffset);
  for(let t=0,a=0;t<k;t++){
    const end=u[4+3*t]*s;
    let write=a;
    for(let h=1;h>=0;h--)for(let i=a;i<end;i+=s){
      const v=d[i]&65535;
      if(hot[v]===h){
        out[write++]=remap[v];
        for(let j=1;j<s;j++)out[write++]=d[i+j]
      }
    }
    a=end
  }
  const topology=index.map(v=>{if(v>=n)throw RangeError('Bad vertex index');return remap[v]});
  const rows=attributes.map(a=>{
    const w=a.length/n;
    if(!ArrayBuffer.isView(a)||!Number.isInteger(w)||w<1||typeof a[0]!=='number')throw TypeError('Expected dense vertex arrays');
    const result=new a.constructor(a.length);
    for(let i=0;i<n;i++)for(let j=0;j<w;j++)result[remap[i]*w+j]=a[i*w+j];
    return result
  });
  return {buffer:packed,index:topology,attributes:rows,remap,count}
}

function bound(d,s,a,b,x){
  while(a<b){
    const mid=a+Math.floor((b-a)/(s*2))*s;
    if((d[mid]&65535)<x)a=mid+s;else b=mid
  }
  return a
}
function span(attribute,start,end){
  // If the view skipped a draw, retain the previous pending interval too.
  const ranges=attribute.updateRanges;
  if(ranges.length){
    const r=ranges[0],x=Math.min(start,r.start);
    r.count=Math.max(end,r.start+r.count)-x;r.start=x
  }else attribute.addUpdateRange(start,end-start)
}
function uploaded(){this.clearUpdateRanges()}
export class SparseMorphs{
  #partial;
  constructor(geometry,buffer,{partial=false}={}){
    const {u,f,n,k,s,d}=parse(buffer);
    this.#partial=partial;
    const p=geometry.getAttribute('position'),q=s===7?geometry.getAttribute('normal'):null;
    valid(p?.array,n*3);if(s===7)valid(q?.array,n*3);
    if(p.itemSize!==3||p.normalized||p.isInterleavedBufferAttribute||q&&(q.itemSize!==3||q.normalized||q.isInterleavedBufferAttribute))
      throw TypeError('Expected unpacked xyz attributes');
    this.base=p.array;this.baseNormal=q?.array;
    this.position=new BufferAttribute(p.array.slice(),3).setUsage(DynamicDrawUsage);
    geometry.setAttribute('position',this.position);
    if(q){
      this.normal=new BufferAttribute(q.array.slice(),3).setUsage(DynamicDrawUsage);
      geometry.setAttribute('normal',this.normal)
    }
    if(partial){this.position.onUpload(uploaded);this.normal?.onUpload(uploaded)}
    this.weights=new Float32Array(k);this.last=new Float32Array(k);
    this.flags=u;this.scales=f;this.deltas=d;this.stride=s;
    this.bytes=buffer.byteLength+this.base.byteLength+(this.baseNormal?.byteLength||0)+k*8
  }
  apply(values=this.weights){
    const last=this.last,k=last.length;
    if(values.length!==k)throw RangeError('Wrong number of weights');
    const d=this.deltas,s=this.stride,f=this.scales,u=this.flags;
    let dirty=false,lo=65536,hi=0;
    for(let t=0;t<k;t++){
      if(!Number.isFinite(values[t])||Math.abs(values[t])>1e4)throw RangeError('Invalid morph weight');
      if(last[t]===Math.fround(values[t]))continue;
      dirty=true;
      if(this.#partial){
        const j=4+t*3,a=t?u[j-3]*s:0,b=u[j]*s;
        if(a<b){lo=Math.min(lo,d[a]&65535);hi=Math.max(hi,(d[b-s]&65535)+1)}
      }
    }
    if(!dirty)return false;
    last.set(values);
    const p=this.position.array,q=this.normal?.array;
    if(this.#partial&&!hi)return true;
    const local=this.#partial&&(hi-lo)*4<u[1]*3;
    if(local){
      p.set(this.base.subarray(lo*3,hi*3),lo*3);
      if(q)q.set(this.baseNormal.subarray(lo*3,hi*3),lo*3)
    }else{
      lo=0;hi=u[1];p.set(this.base);if(q)q.set(this.baseNormal)
    }
    if(this.#partial){span(this.position,lo*3,hi*3);if(q)span(this.normal,lo*3,hi*3)}
    for(let t=0,j=4,start=0;t<k;t++,j+=3){
      const end=u[j]*s,w=last[t];
      if(w){
        const scale=w*f[j+1],angle=w*f[j+2];
        const begin=local&&lo?bound(d,s,start,end,lo):start;
        const stop=local?bound(d,s,begin,end,hi):end;
        for(let i=begin;i<stop;i+=s){
          const v=(d[i]&65535)*3;
          p[v]+=d[i+1]*scale;p[v+1]+=d[i+2]*scale;p[v+2]+=d[i+3]*scale;
          if(q){q[v]+=d[i+4]*angle;q[v+1]+=d[i+5]*angle;q[v+2]+=d[i+6]*angle}
        }
      }
      start=end
    }
    this.position.needsUpdate=true;
    if(q)this.normal.needsUpdate=true;
    return true
  }
}
