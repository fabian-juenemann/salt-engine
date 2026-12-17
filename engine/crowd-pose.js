import {
  BufferAttribute,BufferGeometry,DataTexture,DataUtils,Float16BufferAttribute,Float32BufferAttribute,HalfFloatType,InstancedBufferGeometry,
  LinearFilter,Matrix4,Mesh,RGBAFormat
} from 'three';

function layout(mesh){
  const g=mesh?.geometry,a=g?.attributes,n=a?.position?.count;
  if(!mesh?.isSkinnedMesh||!g.index?.count||g.index.count%3||!Number.isInteger(n)||n<1||
    a.position.itemSize!==3||a.normal?.count!==n||a.normal.itemSize!==3||
    a.uv&&(a.uv.count!==n||a.uv.itemSize!==2)||a.skinIndex?.count!==n||
    a.skinWeight?.count!==n||a.skinIndex.itemSize!==4||a.skinWeight.itemSize!==4)
    throw TypeError('Expected indexed triangles, normals and four skin influences per vertex');
  return a
}

// A reduced part contains references into the imported mesh. Both index
// levels point at the same compact list, retaining skin and expression IDs.
export function skinPart(mesh){
  const {position}=layout(mesh),tris=mesh.geometry.index.array;
  return {mesh,vertices:Uint32Array.from({length:position.count},(_,i)=>i),tris,far:tris,error:0}
}

export function simplifySkin(mesh,target,simplifier,{
  normalWeight=.01,uvWeight=.05,locks=null,farLocks=locks,permissive=false,
  farRatio=.36,farError=.016,farNormalWeight=.004,farUvWeight=.011
}={}){
  const {position:p,normal:n,uv}=layout(mesh);
  if(!Number.isSafeInteger(target)||target<1||!(farRatio>0&&farRatio<=1)||
    ![normalWeight,uvWeight,farError,farNormalWeight,farUvWeight].every(x=>Number.isFinite(x)&&x>=0))
    throw RangeError('Invalid simplification budget or weights');
  if(typeof simplifier?.simplifyWithAttributes!=='function')throw TypeError('Await MeshoptSimplifier.ready first');
  for(const a of [locks,farLocks])if(a!==null&&(!(a instanceof Uint8Array)||a.length!==p.count))
    throw RangeError('Expected a Uint8 lock per source vertex');
  const idx=Uint32Array.from(mesh.geometry.index.array);
  for(const id of idx)if(id>=p.count)throw RangeError('Source triangle outside mesh');
  target=Math.min(target,idx.length/3);
  const points=new Float32Array(p.count*3),features=new Float32Array(p.count*5);
  for(let i=0;i<p.count;i++){
    points[3*i]=p.getX(i);points[3*i+1]=p.getY(i);points[3*i+2]=p.getZ(i);
    features[5*i]=n.getX(i);features[5*i+1]=n.getY(i);features[5*i+2]=n.getZ(i);
    if(uv){features[5*i+3]=uv.getX(i);features[5*i+4]=uv.getY(i)}
  }
  const weights=(n,u)=>[n,n,n,u,u];
  const [out,error]=simplifier.simplifyWithAttributes(idx,points,3,features,5,weights(normalWeight,uvWeight),
    locks,target*3,1,permissive?['Permissive','Prune']:['Prune']);
  if(!out.length)throw RangeError('Simplification removed every triangle');
  const remap=new Map(),vertices=[];
  for(const id of out)if(!remap.has(id)){remap.set(id,vertices.length);vertices.push(id)}
  const Type=vertices.length<=65535?Uint16Array:Uint32Array;
  const tris=Type.from(out,k=>remap.get(k));
  const [low]=simplifier.simplifyWithAttributes(out,points,3,features,5,weights(farNormalWeight,farUvWeight),
    farLocks,Math.min(out.length,Math.max(1,Math.floor(target*farRatio))*3),farError,['ErrorAbsolute','Permissive','Prune']);
  const far=low.length?Type.from(low,id=>{
    if(!remap.has(id))throw RangeError('Far triangle references a missing vertex');
    return remap.get(id)
  }):tris;
  return {mesh,vertices,tris,error,far}
}

// Caller supplies one reusable six-component scratch vector. Inputs and
// outputs are in the palette's coordinate space. Normals stay unnormalised.
export function skinVertex(out,b,index,weights,i,x,y,z,nx,ny,nz){
  let X=0,Y=0,Z=0,U=0,V=0,W=0;
  for(let l=0;l<4;l++){
    const w=weights.getComponent(i,l);if(w===0)continue;
    const k=index.getComponent(i,l)*16;
    X+=w*(x*b[k]+y*b[k+4]+z*b[k+8]+b[k+12]);
    Y+=w*(x*b[k+1]+y*b[k+5]+z*b[k+9]+b[k+13]);
    Z+=w*(x*b[k+2]+y*b[k+6]+z*b[k+10]+b[k+14]);
    U+=w*(nx*b[k]+ny*b[k+4]+nz*b[k+8]);
    V+=w*(nx*b[k+1]+ny*b[k+5]+nz*b[k+9]);
    W+=w*(nx*b[k+2]+ny*b[k+6]+nz*b[k+10])
  }
  out[0]=X;out[1]=Y;out[2]=Z;out[3]=U;out[4]=V;out[5]=W;
  return out
}

function partState({mesh,vertices,tris,far},start){
  const a=layout(mesh),bones=mesh.skeleton?.bones?.length;
  if(!bones)throw TypeError('Missing source skeleton');
  for(const id of vertices){
    if(!Number.isInteger(id)||id<0||id>=a.position.count)throw RangeError('Bad source vertex');
    let sum=0;
    for(let k=0;k<4;k++){
      const b=a.skinIndex.getComponent(id,k),w=a.skinWeight.getComponent(id,k);
      if(!(w>=0&&w<=1)||w!==0&&(!Number.isInteger(b)||b<0||b>=bones))
        throw RangeError('Bad bone index or weight');
      sum+=w
    }
    if(!sum)throw RangeError('Missing skin influence')
  }
  for(const arr of [tris,far]){
    if(!arr?.length||arr.length%3)throw RangeError('Expected triangles for each level');
    for(const id of arr)if(!Number.isInteger(id)||id<0||id>=vertices.length)
      throw RangeError('Triangle outside compact part')
  }
  return {mesh,vertices,start,palette:null}
}

// Account for non-identity bind transforms once per bone instead of twice
// per vertex. Many exported rigs already share palette and mesh coordinates.
function paletteOf(state,identity,matrix){
  const {mesh}=state,b=mesh.skeleton.boneMatrices;
  if(mesh.bindMatrix.equals(identity)&&mesh.bindMatrixInverse.equals(identity))return b;
  const out=state.palette??=new Float32Array(mesh.skeleton.bones.length*16);
  for(let k=0;k<out.length;k+=16)matrix.fromArray(b,k).multiply(mesh.bindMatrix)
    .premultiply(mesh.bindMatrixInverse).toArray(out,k);
  return out
}

export function createPoseAtlas(parts,steps,{
  positionW,normalW,variantMask,variantAttribute='variant',maxSize=2048,maxBytes=16*1024*1024
}={}){
  const count=parts.reduce((sum,p)=>sum+p.vertices.length,0);
  if(!Number.isSafeInteger(count)||count<=0||!Number.isSafeInteger(steps)||steps<=0||
    !Number.isSafeInteger(maxSize)||maxSize<=0||!Number.isSafeInteger(maxBytes)||maxBytes<=0)
    throw RangeError('Invalid pose atlas dimensions or limits');
  for(const a of [positionW,normalW,variantMask])if(a!=null&&a.length!==count)
    throw RangeError('Expected one mask value per compact vertex');
  if(variantMask&&(!/^[a-zA-Z_]\w*$/.test(variantAttribute)||['position','uv','__proto__','constructor'].includes(variantAttribute)))
    throw TypeError('Invalid variant attribute');
  let columns=count;
  if(variantMask)for(let i=0;i<count;i++)if(variantMask[i])columns++;
  const banks=Math.ceil(columns/maxSize),width=Math.ceil(columns/banks),rows=steps+1;
  const height=2*banks*rows,bytes=8*width*height;
  if(height>maxSize||bytes>maxBytes||!Number.isSafeInteger(bytes)||columns>16777216)
    throw RangeError('Pose atlas exceeds texture or memory budget');
  const states=[],indices=[],low=[],variant=variantMask?new Float32Array(count):null;
  const pos=new Float32Array(count*3),uv=new Float32Array(count*2),metadata=new Uint16Array(count*2);
  let offset=0,extra=count;
  const half=DataUtils.toHalfFloat;
  for(const part of parts){
    states.push(partState(part,offset));
    const a=part.mesh.geometry.attributes;
    for(const k of part.tris)indices.push(k+offset);
    for(const k of part.far)low.push(k+offset);
    for(const i of part.vertices){
      pos[offset*3]=a.position.getX(i);pos[offset*3+1]=a.position.getY(i);pos[offset*3+2]=a.position.getZ(i);
      if(a.uv){uv[offset*2]=a.uv.getX(i);uv[offset*2+1]=a.uv.getY(i)}
      if(variantMask?.[offset])variant[offset]=extra++;
      if(positionW&&!(Math.abs(positionW[offset])<=65504)||normalW&&!(Math.abs(normalW[offset])<=65504))
        throw RangeError('Invalid half-float pose metadata');
      if(positionW)metadata[2*offset]=half(positionW[offset]);
      if(normalW)metadata[2*offset+1]=half(normalW[offset]);
      offset++
    }
  }
  const geometry=new InstancedBufferGeometry(),distant=new InstancedBufferGeometry();
  if(variant)geometry.setAttribute(variantAttribute,new BufferAttribute(variant,1));
  geometry.setIndex(indices);geometry.setAttribute('position',new BufferAttribute(pos,3));
  geometry.setAttribute('uv',new BufferAttribute(uv,2));distant.setIndex(low);
  geometry.instanceCount=distant.instanceCount=0;
  const data=new Uint16Array(bytes/2),map=new DataTexture(data,width,height,RGBAFormat,HalfFloatType);
  map.magFilter=map.minFilter=LinearFilter;
  const atlas={geometry,distant,map,steps,columns,bytes};
  // Keep the source graph and temporary arrays in a disposable writer, so
  // a finished atlas never pins the GLB and its skeleton through a closure.
  return bindWriter(atlas,states,metadata,variant,extra>count)
}

function bindWriter(atlas,states,metadata,variant,hasVariant){
  const {geometry,distant,map,steps}=atlas,{data,width,height}=map.image,plane=4*(steps+1)*width;
  const identity=new Matrix4(),matrix=new Matrix4(),sample=new Float64Array(6),written=new Uint8Array(steps);
  const half=DataUtils.toHalfFloat;
  let closed=false;
  function encode(frame,alternate=false,inspect){
    if(!states)throw Error('Pose atlas has already been closed');
    if(!Number.isInteger(frame)||frame<0||frame>=steps)throw RangeError('Bad pose sample');
    if(alternate&&!hasVariant)return;
    const bit=alternate?2:1;
    written[frame]&=~bit;
    for(const state of states){
      const {mesh,vertices,start}=state,{position:p,normal:n,skinIndex:index,skinWeight:weights}=mesh.geometry.attributes;
      const b=paletteOf(state,identity,matrix);
      for(let j=0;j<vertices.length;j++){
        const slot=start+j,id=alternate?variant[slot]:slot;
        if(alternate&&!id)continue;
        const i=vertices[j],q=4*(id%width+width*frame)+Math.floor(id/width)*2*plane,r=q+plane;
        const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
        skinVertex(sample,b,index,weights,i,x,y,z,n.getX(i),n.getY(i),n.getZ(i));
        if(!Number.isFinite(sample[0]+sample[1]+sample[2]+sample[3]+sample[4]+sample[5]))
          throw RangeError('Non-finite pose sample');
        data[q]=half(sample[0]);data[q+1]=half(sample[1]);data[q+2]=half(sample[2]);data[q+3]=metadata[2*slot];
        data[r]=half(sample[3]);data[r+1]=half(sample[4]);data[r+2]=half(sample[5]);data[r+3]=metadata[2*slot+1];
        if(inspect)inspect(slot,x,y,z,sample[0],sample[1],sample[2])
      }
    }
    written[frame]|=bit
  }
  function finish(){
    if(closed)throw Error('Pose atlas is disposed');
    if(!states)return;
    const required=hasVariant?3:1;
    if(written.some(bits=>bits!==required))throw Error('Pose atlas is missing frames');
    const span=4*width;
    for(let j=0;j<height*span;j+=plane)data.copyWithin(j+steps*span,j,j+span);
    for(const name of Object.keys(geometry.attributes))distant.setAttribute(name,geometry.attributes[name]);
    map.needsUpdate=true;
    states=metadata=null
  }
  function dispose(){
    if(closed)return;
    closed=true;states=metadata=null;
    geometry.dispose();distant.dispose();map.dispose()
  }
  Object.defineProperty(atlas,'ready',{get:()=>!closed&&!states});
  return Object.assign(atlas,{encode,finish,dispose})
}

export function poseAtlasGLSL(map,steps){
  const {width,height}=map.image,banks=height/(steps+1)/2;
  if(!(Number.isInteger(width)&&width>0&&Number.isInteger(steps)&&steps>0&&Number.isInteger(banks)&&banks>0))
    throw RangeError('Invalid atlas layout');
  return `
    vec2 poseTexel(float vertex,float phase){
      highp int id=int(vertex),bank=id/${width};
      return vec2((float(id-bank*${width})+.5)/${width}.,float(bank)/${banks}.+
        (phase*${steps}.+.5)/${height}.);
    }
    const vec2 normalRow=vec2(0.,${.5/banks});
  `
}

// Bake many differently posed figures into one static geometry. Preserve
// a local pivot, a cue index and low-amplitude motion controls per vertex.
export function staticPoseGeometry({positions,normals,uv,pivots,motion,colors,rest,indices},{
  span=2,padding=0,pivotName='posePivot',cueName='poseCue',colorName='poseColor',restName='poseRest'
}={}){
  const count=positions.length/3,channels=[pivotName,cueName,colorName,restName];
  if(!Number.isInteger(count)||!count||normals.length!==3*count||uv.length!==2*count||
    [pivots,motion,colors,rest].some(a=>a.length!==4*count)||!indices.length||indices.length%3||
    !Number.isFinite(span)||span<=0||!Number.isFinite(padding)||padding<0)
    throw RangeError('Invalid pose batch dimensions');
  if(new Set(channels).size!==4||channels.some(n=>!/^[A-Za-z_]\w*$/.test(n)||
    ['position','normal','uv','constructor','__proto__'].includes(n)))throw TypeError('Invalid pose attribute');
  for(const id of indices)if(!Number.isInteger(id)||id<0||id>=count)throw RangeError('Bad pose triangle');
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(positions,3));
  function normalized(name,src,components,Type,scale,min=0){
    const dst=new Type(src.length);
    for(let i=0;i<dst.length;i++)dst[i]=Math.round(Math.min(1,Math.max(min,src[i]))*scale);
    g.setAttribute(name,new BufferAttribute(dst,components,true))
  }
  normalized('normal',normals,3,Int16Array,32767,-1);
  normalized('uv',uv,2,Uint16Array,65535);
  normalized(colorName,colors,4,Uint8Array,255);
  const local=new Int16Array(pivots.length),cues=new Int8Array(motion.length);
  const pack=(x,scale)=>Math.round(Math.min(1,Math.max(-1,x))*scale);
  for(let i=0;i<pivots.length;i+=4){
    for(let j=0;j<3;j++){
      const delta=positions[3*i/4+j]-pivots[i+j];
      if(!(Math.abs(delta)<=span))throw RangeError('Pose pivot exceeds local span');
      local[i+j]=Math.round(delta*(32767/span));
      cues[i+j+1]=pack(motion[i+j+1],127)
    }
    if(!Number.isInteger(motion[i])||motion[i]<0||motion[i]>127)throw RangeError('Bad pose cue index');
    cues[i]=motion[i];local[i+3]=pack(pivots[i+3],32767)
  }
  g.setAttribute(cueName,new BufferAttribute(cues,4,true));
  g.setAttribute(pivotName,new BufferAttribute(local,4,true));
  const resting=new Float16BufferAttribute(rest.length,4);
  for(let i=0;i<rest.length;i++)resting.array[i]=DataUtils.toHalfFloat(rest[i]);
  g.setAttribute(restName,resting);
  g.setIndex(Array.isArray(indices)?indices:new BufferAttribute(indices,1));
  g.computeBoundingSphere();g.boundingSphere.radius+=padding;
  return g
}

// Each draw owns a thin geometry wrapper and an independent count. The
// caller sets instanceCount after selecting visible rows in world space.
export function poseMesh(atlas,material,columns,{distant=false,prefix=''}={}){
  if(!atlas?.ready)throw Error('Expected a finished pose atlas');
  const source=distant?atlas.distant:atlas.geometry,geometry=new InstancedBufferGeometry();
  geometry.setIndex(source.index);
  for(const [name,a] of Object.entries(source.attributes))if(!a.isInstancedBufferAttribute)geometry.setAttribute(name,a);
  let rows;
  for(const [key,a] of Object.entries(columns)){
    const name=prefix+key;
    if(!a?.isInstancedBufferAttribute||a.meshPerAttribute!==1||name in geometry.attributes||
      rows!==undefined&&rows!==a.count)throw TypeError('Invalid or conflicting pose column '+name);
    rows=a.count;
    geometry.setAttribute(name,a)
  }
  if(rows===undefined)throw TypeError('At least one pose column is required');
  geometry.instanceCount=0;
  const mesh=new Mesh(geometry,material);
  mesh.name=material.name;mesh.frustumCulled=false;
  return mesh
}

// CPU contact probes read the same two half-float rows as the vertex shader.
// The caller supplies one reusable [x,y,z,mask,nx,ny,nz,mask] result.
export function samplePoseAtlas(atlas,vertex,phase,out){
  if(!atlas?.ready)throw Error('Expected a finished pose atlas');
  if(!Number.isInteger(vertex)||vertex<0||vertex>=atlas.columns||!Number.isFinite(phase)||!(out?.length>=8))
    throw RangeError('Bad pose sample or result buffer');
  const {steps,map}=atlas,{data,width}=map.image,frame=(phase-Math.floor(phase))*steps;
  const row=Math.min(steps-1,Math.floor(frame)),t=frame-row;
  const stride=width*4,plane=stride*(steps+1),base=(vertex%width)*4+row*stride+Math.floor(vertex/width)*2*plane;
  const decode=DataUtils.fromHalfFloat;
  for(let k=0;k<8;k++){
    const i=base+(k<4?k:plane+k-4),a=decode(data[i]);
    out[k]=a+(decode(data[i+stride])-a)*t
  }
  return out
}
