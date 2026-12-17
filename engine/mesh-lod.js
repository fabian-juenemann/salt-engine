/*!
 * Uses meshoptimizer 1.1 from Three r187's meshopt_simplifier.module.js.
 * https://github.com/zeux/meshoptimizer/blob/dc9d09ed83e1004aef47a1c3c597e0ec64848a37/LICENSE.md
 *
 * MIT License
 *
 * Copyright (c) 2016-2026 Arseny Kapoulkine
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import {Box3,BufferAttribute,BufferGeometry,Float16BufferAttribute,Sphere,Vector3} from 'three';

const MiB=1024**2,missing=0xffffffff;
const arrays=new Set([Float32Array,Uint32Array,Int32Array,Uint16Array,Int16Array,Uint8Array,Int8Array]);
function range(value,low,high,name){
  if(!Number.isFinite(value)||value<low||value>high)throw RangeError('Invalid '+name);
  return value
}
function attribute(key,attr,count){
  if(!attr||attr.isInstancedBufferAttribute||attr.data?.isInstancedInterleavedBuffer||
    !(attr.isBufferAttribute||attr.isInterleavedBufferAttribute)||!arrays.has(attr.array?.constructor))
    throw TypeError('Expected CPU vertex data for '+key);
  const size=attr.itemSize,interleaved=attr.isInterleavedBufferAttribute;
  const stride=interleaved?attr.data.stride:size,offset=interleaved?attr.offset:0;
  if(attr.count!==count||!Number.isInteger(size)||size<1||size>4||
    !Number.isInteger(stride)||!Number.isInteger(offset)||offset<0||offset+size>stride||attr.array.length!==count*stride)
    throw RangeError('Invalid vertex layout for '+key);
  if((key==='normal'||key==='position')&&size!==3||key==='uv'&&size!==2)
    throw RangeError('Invalid item size for '+key);
  return {key,attr,size,stride,offset,array:attr.array}
}

function inspect(source,options){
  if(!source?.isBufferGeometry||source.isInstancedBufferGeometry||
    source.attributes.skinIndex||source.attributes.skinWeight||Object.values(source.morphAttributes).some(a=>a.length))
    throw TypeError('Expected static triangle geometry without skin, morphs or instancing');
  const {ratios=[.5,.2,.08],maxError=.025,pixelError=1.5,normalWeight=1,uvWeight=2,
    lockBorder=true,lockSeams=true,locks,maxBytes=128*MiB}=options;
  if(!Array.isArray(ratios)||!ratios.length||ratios.length>6)throw RangeError('Expected one to six ratios');
  let prior=1;
  for(const ratio of ratios){
    if(!(Number.isFinite(ratio)&&ratio>0&&ratio<prior))throw RangeError('Ratios must decrease strictly between one and zero');
    prior=ratio
  }
  range(maxError,0,1,'maxError');range(pixelError,1e-6,1e6,'pixelError');
  range(normalWeight,0,1e4,'normalWeight');range(uvWeight,0,1e4,'uvWeight');
  range(maxBytes,1,512*MiB,'maxBytes');
  const n=source.attributes.position?.count,m=source.index?.count??n;
  if(!Number.isSafeInteger(n)||n<3||!Number.isSafeInteger(m)||m<3||m%3)
    throw RangeError('Expected complete triangles with position data');
  if(source.drawRange.start!==0||!(source.drawRange.count>=m))
    throw RangeError('Partial draw ranges require a separate source geometry');
  const index=source.index;
  if(index&&(!index.isBufferAttribute||index.itemSize!==1||index.normalized||index.isFloat16BufferAttribute||
    !(index.array instanceof Uint16Array||index.array instanceof Uint32Array||index.array instanceof Uint8Array)||index.array.length!==m))
    throw TypeError('Expected unsigned integer triangle indices');
  if(locks&&(!(locks instanceof Uint8Array)||locks.length!==n))throw TypeError('Expected one lock byte per source vertex');
  const keys=Object.keys(source.attributes);
  if(keys.length>16||keys.some(k=>k==='__proto__'))throw RangeError('Invalid attribute set');
  const attrs=keys.map(key=>attribute(key,source.attributes[key],n));
  const stride=attrs.reduce((sum,c)=>sum+c.size*c.array.BYTES_PER_ELEMENT,0);
  const grouped=source.groups.length>0;
  if(source.groups.length>256)throw RangeError('Too many material groups');
  const groups=grouped?source.groups:[{start:0,count:m,materialIndex:0}];
  let cursor=0,largest=0;
  for(const group of groups){
    if(group.start!==cursor||!Number.isSafeInteger(group.count)||group.count<3||group.count%3||
      !Number.isSafeInteger(group.materialIndex)||group.materialIndex<0)throw RangeError('Expected contiguous material groups');
    cursor+=group.count;largest=Math.max(largest,group.count)
  }
  if(cursor!==m)throw RangeError('Material groups must cover every triangle exactly once');
  // Allow for source-side scratch, the largest isolated material, all candidate
  // index lists and a worst-case full copy per requested level. WASM is separate.
  const budgetBytes=n*40+m*8+Math.min(n,largest)*64+largest*8+ratios.length*(Math.min(n,m)*stride+8*m);
  if(!Number.isSafeInteger(budgetBytes)||budgetBytes>maxBytes)throw RangeError('Mesh work estimate exceeds maxBytes');
  return {source,n,m,attrs,stride,groups,grouped,budgetBytes,ratios:ratios.slice(),maxError,pixelError,
    normalWeight,uvWeight,lockBorder:lockBorder||groups.length>1,lockSeams,locks}
}

function equalVertex(attrs,i,j){
  for(const {array,size,offset,stride} of attrs){
    const a=offset+i*stride,b=offset+j*stride;
    for(let k=0;k<size;k++)if(array[a+k]!==array[b+k])return false
  }
  return true
}

function prepare(input,M){
  const {source,n,m,attrs,locks,lockSeams}=input;
  for(const {key,array,attr,size,offset,stride} of attrs){
    if(!(array instanceof Float32Array)&&!attr.isFloat16BufferAttribute)continue;
    for(let i=0;i<n;i++)for(let k=0;k<size;k++){
      const v=array[i*stride+offset+k];
      if(!Number.isFinite(v)||attr.isFloat16BufferAttribute&&(v&0x7c00)===0x7c00)
        throw RangeError('Non-finite attribute '+key)
    }
  }
  const pos=source.attributes.position,xyz=new Float32Array(3*n),idx=new Uint32Array(m);
  const used=new Uint8Array(n),fixed=new Uint8Array(n),p=new Vector3(),box=new Box3();
  for(let i=0;i<n;i++){
    p.fromBufferAttribute(pos,i).toArray(xyz,3*i);
    if(locks&&locks[i]>1)throw RangeError('Lock bytes must be zero or one')
  }
  const remap=lockSeams||!source.index?M.generatePositionRemap(xyz,3):null;
  if(source.index){
    for(let i=0;i<m;i++){
      const j=source.index.array[i];
      if(j>=n)throw RangeError('Triangle index outside vertex buffer');
      idx[i]=j;used[j]=1
    }
  }else{
    // Match complete tuples within each exact position bucket. A UV split or
    // different custom value keeps separate vertices. Bound pathological scans.
    const head=new Int32Array(n).fill(-1),next=new Int32Array(n);
    let remaining=Math.max(4096,64*n);
    for(let i=0;i<n;i++){
      const at=remap[i];
      let j=head[at];
      while(j>=0){
        if(--remaining<0)throw RangeError('Too many coincident vertex variants');
        if(equalVertex(attrs,i,j))break;
        j=next[j]
      }
      if(j<0){next[i]=head[at];head[at]=j=i}
      idx[i]=j;used[j]=1;
      if(locks?.[i])fixed[j]=1
    }
  }
  const first=lockSeams?new Int32Array(n).fill(-1):null;
  for(let i=0;i<n;i++){
    if(!used[i]){
      if(source.index&&locks?.[i])throw RangeError('Cannot lock an unused vertex');
      continue
    }
    box.expandByPoint(p.fromArray(xyz,3*i));
    if(locks?.[i])fixed[i]=1;
    if(lockSeams){
      const at=remap[i],j=first[at];
      if(j<0)first[at]=i;
      else fixed[i]=fixed[j]=1
    }
  }
  const bounds=new Sphere();
  box.getCenter(bounds.center);
  let r2=0;
  for(let i=0;i<n;i++)if(used[i])r2=Math.max(r2,bounds.center.distanceToSquared(p.fromArray(xyz,3*i)));
  bounds.radius=Math.sqrt(r2);
  const scale=Math.max(...box.getSize(p).toArray());
  if(!(scale>0&&Number.isFinite(Math.fround(scale))))throw RangeError('Expected nonzero finite mesh extent');
  for(let i=0;i<m;i+=3){
    if(idx[i]===idx[i+1]||idx[i+1]===idx[i+2]||idx[i+2]===idx[i])
      throw RangeError('Degenerate triangle with repeated vertex')
  }
  return {xyz,idx,fixed,bounds,scale}
}

// Work in compact group-local space. This keeps cost proportional to the
// triangles in the group instead of copying the whole asset for each material.
function reduceGroup(input,data,M,group,forward,plans){
  const {source,n,maxError,normalWeight,uvWeight,lockBorder}=input;
  const subset=data.idx.subarray(group.start,group.start+group.count);
  const local=new Uint32Array(group.count),back=new Uint32Array(Math.min(n,group.count));
  let count=0;
  for(let i=0;i<subset.length;i++){
    const src=subset[i];
    if(forward[src]<0){back[count]=src;forward[src]=count++}
    local[i]=forward[src]
  }
  const normal=normalWeight&&source.attributes.normal,uv=uvWeight&&source.attributes.uv;
  const weights=[];
  if(normal)weights.push(normalWeight,normalWeight,normalWeight);
  if(uv)weights.push(uvWeight,uvWeight);
  const width=weights.length,features=new Float32Array(count*width);
  const points=new Float32Array(count*3),fixed=new Uint8Array(count),kept=new Uint8Array(count);
  let required=0;
  for(let i=0;i<count;i++){
    const src=back[i],p=3*src;
    points[i*3]=data.xyz[p];points[i*3+1]=data.xyz[p+1];points[i*3+2]=data.xyz[p+2];
    let j=i*width;
    if(normal){features[j++]=normal.getX(src);features[j++]=normal.getY(src);features[j++]=normal.getZ(src)}
    if(uv){features[j++]=uv.getX(src);features[j]=uv.getY(src)}
    fixed[i]=data.fixed[src];required+=fixed[i];forward[src]=-1
  }
  // A split pole can use a separate UV vertex per triangle. Locking that
  // vertex alone still lets its only supporting triangle collapse next to it.
  if(required){
    for(const id of local)if(fixed[id]&&kept[id]<2)kept[id]++;
    for(let i=0;i<local.length;i+=3){
      const a=local[i],b=local[i+1],c=local[i+2];
      if(kept[a]===1||kept[b]===1||kept[c]===1)fixed[a]=fixed[b]=fixed[c]=1
    }
    required=0;
    for(const value of fixed)required+=value
  }
  const flags=lockBorder?['ErrorAbsolute','LockBorder']:['ErrorAbsolute'];
  const limit=maxError*data.scale;
  for(const plan of plans){
    const target=Math.max(1,Math.floor(group.count/3*plan.ratio))*3;
    let piece=subset,loss=0;
    if(target<group.count&&required<count){
      const [out,error]=M.simplifyWithAttributes(local,points,3,features,width,weights,fixed,target,limit,flags);
      if(!Number.isFinite(error)||error<0||out.length%3)throw Error('Invalid simplifier output');
      if(out.length&&out.length<group.count&&error<=limit){
        kept.fill(0);
        let found=0;
        for(let i=0;i<out.length;i++){
          const v=out[i];
          if(v>=count)throw Error('Invalid simplifier index');
          if(fixed[v]&&!kept[v]){found++;kept[v]=1}
          out[i]=back[v]
        }
        // Never lose a pinned vertex or remove the last triangle of a group.
        if(found===required){piece=out;loss=error}
      }
    }
    plan.parts.push(piece);plan.length+=piece.length;plan.error=Math.max(plan.error,loss)
  }
}

function compact(input,M,plan){
  const index=new Uint32Array(plan.length);
  let offset=0;
  for(const part of plan.parts){index.set(part,offset);offset+=part.length}
  // compactMesh renumbers its argument in place. Only pass our private copy.
  const [remap,vertices]=M.compactMesh(index),out=new BufferGeometry();
  out.setIndex(new BufferAttribute(vertices<=65535?new Uint16Array(index):index,1));
  for(const {key,attr,size,array,stride,offset} of input.attrs){
    const next=attr.isFloat16BufferAttribute?new Float16BufferAttribute(vertices*size,size,attr.normalized):
      new BufferAttribute(new array.constructor(vertices*size),size,attr.normalized);
    next.name=attr.name;
    if(attr.gpuType!==undefined)next.gpuType=attr.gpuType;
    for(let i=0;i<remap.length;i++){
      const target=remap[i];
      if(target===missing)continue;
      for(let j=0;j<size;j++)next.array[target*size+j]=array[i*stride+offset+j]
    }
    out.setAttribute(key,next)
  }
  if(input.grouped){
    offset=0;
    for(let i=0;i<plan.parts.length;i++){
      const count=plan.parts[i].length;
      out.addGroup(offset,count,input.groups[i].materialIndex);offset+=count
    }
  }
  out.computeBoundingBox();out.computeBoundingSphere();
  return out
}

function describe(input,data,geometry,absoluteError){
  const vertices=geometry.attributes.position.count,triangles=(geometry.index?.count??vertices)/3;
  const bytes=vertices*input.stride+(geometry.index?.array.byteLength??0);
  return {geometry,vertices,triangles,bytes,ratio:triangles/(input.m/3),absoluteError,
    error:absoluteError/data.scale,minPixels:0}
}

// One offline build. All simplifications refer to the original, so errors
// do not accumulate along the chain. Source geometry stays caller-owned.
export async function buildMeshLOD(source,options={}){
  const {MeshoptSimplifier:M}=await import('three/addons/libs/meshopt_simplifier.module.js');
  if(!M.supported)throw Error('Mesh LOD generation needs WebAssembly');
  await M.ready;
  const input=inspect(source,options),data=prepare(input,M);
  const plans=input.ratios.map(ratio=>({ratio,parts:[],length:0,error:0}));
  const forward=new Int32Array(input.n).fill(-1);
  for(const group of input.groups)reduceGroup(input,data,M,group,forward,plans);
  const levels=[describe(input,data,source,0)];
  let disposed=false;
  function dispose(){
    if(disposed)return;
    disposed=true;
    for(let i=1;i<levels.length;i++)levels[i].geometry.dispose()
  }
  try{
    for(const plan of plans){
      if(plan.length/3>=levels.at(-1).triangles)continue;
      const geometry=compact(input,M,plan),level=describe(input,data,geometry,plan.error);
      if(level.bytes>=levels.at(-1).bytes){geometry.dispose();continue}
      // A cheaper variant with equal or lower error dominates this tier.
      while(levels.length>1&&level.absoluteError<=levels.at(-1).absoluteError)levels.pop().geometry.dispose();
      const threshold=2*data.bounds.radius*input.pixelError/level.absoluteError;
      levels.at(-1).minPixels=Math.min(Number.MAX_SAFE_INTEGER,threshold);
      levels.push(level)
    }
    const generatedBytes=levels.reduce((sum,l,i)=>sum+(i?l.bytes:0),0);
    return {levels:Object.freeze(levels.map(Object.freeze)),bounds:data.bounds,scale:data.scale,
      generatedBytes,budgetBytes:input.budgetBytes,dispose}
  }catch(error){dispose();throw error}
}
