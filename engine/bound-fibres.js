import {Mesh,Vector2,Vector3,AttachedBindMode,DynamicDrawUsage} from 'three';
import {Fibres} from './fibres.js';
import {clamp,random,TAU} from './math.js';

/*!
 * Tangent basis and follower offsets adapted from GetTangentVectors and
 * GenerateFollowHairs in AMD TressFX v4.1.0, src/TressFX/TressFXAsset.cpp
 * https://github.com/GPUOpen-Effects/TressFX/blob/ba0bdacdfb964e38522fda812bf23169bc5fa603/src/TressFX/TressFXAsset.cpp
 * Copyright (c) 2019 Advanced Micro Devices, Inc. All rights reserved.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

// Project offsets into the skin tangent plane. A guide's initial tangent
// can be nearly parallel to a brow or temple, placing roots in the air.
function basis(n,u,v){
  if(Math.abs(n.z)>.707){
    const d=n.y*n.y+n.z*n.z,k=1/Math.sqrt(d);
    u.set(0,-n.z*k,n.y*k);
    v.set(d*k,-n.x*u.z,n.x*u.y)
  }else{
    const d=n.x*n.x+n.y*n.y,k=1/Math.sqrt(d);
    u.set(-n.y*k,n.x*k,0);
    v.set(-n.z*u.y,n.z*u.x,d*k)
  }
}
function follower(s,offset,root,guide){
  root.addVectors(s.position,offset).addScaledVector(s.normal,-s.inset);
  // Add offset*(1+t*separation) to a quadratic guide, without storing
  // a table of vertices for every strand. Negative separation bunches tips.
  guide.copy(s.guide).addScaledVector(offset,s.separation)
}
function interpolate(out,a,i,j,k,x,y,z){
  return out.set(a.getX(i)*x+a.getX(j)*y+a.getX(k)*z,
    a.getY(i)*x+a.getY(j)*y+a.getY(k)*z,
    a.getZ(i)*x+a.getZ(j)*y+a.getZ(k)*z)
}
function sample(s,g,i,j,k,x,y,z){
  const {position,normal,uv}=g.attributes;
  interpolate(s.position,position,i,j,k,x,y,z);
  interpolate(s.normal,normal,i,j,k,x,y,z).normalize();
  s.uv.set(uv.getX(i)*x+uv.getX(j)*y+uv.getX(k)*z,
    uv.getY(i)*x+uv.getY(j)*y+uv.getY(k)*z)
}

function distribution(g,s,mask){
  const {index,attributes:{position:p,normal:n,uv}}=g;
  const size=index?.count??p?.count;
  if(!p||p.itemSize!==3||!n||n.itemSize!==3||n.count!==p.count||!uv||uv.itemSize!==2||
    uv.count!==p.count||size<3||size%3||size>3000000||p.count>1000000)throw RangeError('Expected triangle geometry with normals and UVs');
  const a=new Vector3(),b=new Vector3(),c=new Vector3();
  const weights=new Float32Array(p.count),maxima=new Float32Array(size/3);
  const cumulative=new Float64Array(size/3);
  function density(){
    const w=mask(s);
    if(!(w>=0&&w<=1&&Number.isFinite(w)))throw RangeError('Expected a finite hair mask in [0,1]');
    return w
  }
  for(let i=0;i<p.count;i++){
    s.position.fromBufferAttribute(p,i);s.normal.fromBufferAttribute(n,i).normalize();s.uv.fromBufferAttribute(uv,i);
    if(!Number.isFinite(s.position.lengthSq()+s.normal.lengthSq()+s.uv.lengthSq()))throw RangeError('Non-finite hair surface');
    weights[i]=density()
  }
  let total=0;
  const vertex=index?i=>index.getX(i):i=>i;
  for(let t=0;t<size;t+=3){
    const i=vertex(t),j=vertex(t+1),k=vertex(t+2);
    if(!(Number.isInteger(i)&&Number.isInteger(j)&&Number.isInteger(k))||Math.min(i,j,k)<0||Math.max(i,j,k)>=p.count)throw RangeError('Invalid surface index');
    sample(s,g,i,j,k,1/3,1/3,1/3);
    const strength=Math.max(weights[i],weights[j],weights[k],density());
    if(strength>0){
      a.fromBufferAttribute(p,i);
      b.fromBufferAttribute(p,j).sub(a);c.fromBufferAttribute(p,k).sub(a);
      total+=strength*b.cross(c).length();
      maxima[t/3]=strength
    }
    cumulative[t/3]=total
  }
  if(!(total>0&&Number.isFinite(total)))throw RangeError('Empty hair mask or degenerate geometry');
  return (next,bind,slot)=>{
    // Reject samples outside the selected patch, including in triangles
    // straddling a narrow hairline. Keep a strict upper bound on attempts.
    for(let attempt=0;attempt<80;attempt++){
      const target=next()*total;
      let l=0,r=cumulative.length-1;
      while(l<r){
        const m=(l+r)>>>1;
        if(cumulative[m]<=target)l=m+1;
        else r=m
      }
      const i=vertex(3*l),j=vertex(3*l+1),k=vertex(3*l+2);
      const u=Math.sqrt(next()),v=next(),x=1-u,y=u*(1-v);
      sample(s,g,i,j,k,x,y,1-x-y);
      if(density()<=next()*maxima[l]||s.normal.lengthSq()<.5)continue;
      if(bind){
        const q=slot*3;
        bind.index[q]=i;bind.index[q+1]=j;bind.index[q+2]=k;
        bind.uv[slot*2]=x;bind.uv[slot*2+1]=y;
      }
      return
    }
    throw RangeError('Hair mask too sparse for triangle sampling')
  }
}

function populate(layer,mesh,guides,followers,next,sample,style,s){
  const u=new Vector3(),v=new Vector3(),root=new Vector3(),guide=new Vector3(),offset=new Vector3();
  for(let i=0;i<guides;i++){
    sample(next,layer.binding,i);
    s.guide.copy(s.normal).multiplyScalar(.01);s.bow.set(0,0,0);
    s.inset=.0001;s.width=.00035;s.curl=0;s.turn=0;
    s.tone=next();s.spread=.001;s.separation=.16;
    style(s,next);
    if(!(s.width>0&&s.curl>=0&&s.spread>=0&&s.tone>=0&&s.tone<=1&&s.guide.lengthSq()>1e-14)
      ||!Number.isFinite(s.width+s.curl+s.spread+s.turn+s.inset+s.separation+s.guide.lengthSq()+s.bow.lengthSq()))
      throw RangeError('Invalid hair guide');
    basis(s.normal,u,v);
    for(let j=0;j<=followers;j++){
      if(j){
        const distance=s.spread*Math.sqrt(next()),phi=next()*TAU;
        offset.copy(u).multiplyScalar(distance*Math.cos(phi)).addScaledVector(v,distance*Math.sin(phi))
      }else offset.set(0,0,0);
      follower(s,offset,root,guide);
      const variation=j ? .91+next()*.18:1;
      const tone=j?clamp(s.tone+(next()-.5)*.084):s.tone;
      guide.multiplyScalar(variation);
      const slot=i+j*guides;
      if(layer.binding){
        const {offsets}=layer.binding;
        offsets[3*slot]=root.x-s.position.x;offsets[3*slot+1]=root.y-s.position.y;offsets[3*slot+2]=root.z-s.position.z
      }
      mesh.set(slot,root,guide,s.bow,s.normal,
        s.width*(j ? .65+.32*next():1),s.curl*variation,s.turn*variation,tone)
    }
  }
}

// The first layer holds every guide. Remaining layers add one follower
// per guide. The active prefix stays evenly spread over the entire patch.
function adapt(material,capacity,blend,coil){
  // On a transparent canvas alpha-to-coverage would also write coverage
  // as the canvas alpha. Use a single blend operation instead.
  if(blend){
    material.transparent=true;material.depthWrite=false;material.alphaToCoverage=false;
    material.forceSinglePass=true;material.defines.COVERAGE=1
  }
  if(coil){
    const curl='vec3 curl=c*across+s*n;';
    const velocity='(c*n-s*across)';
    const source=material.vertexShader;
    const axis='vec3 p=root+t*(guide+t*bend+spec.y*curl);';
    const slope='spec.y*(curl+t*spec.z*';
    if([curl,velocity,axis,slope].every(needle=>source.includes(needle))){
      material.vertexShader=source
        .replace('normalize(across):vec3(1.,0.,0.)',
          'normalize(across):normalize(cross(n,abs(n.y)<.9?vec3(0.,1.,0.):vec3(1.,0.,0.)))')
        .replace(curl,`
        vec3 shaft=guide+.72*bow;
        vec3 radial=cross(shaft,across);
        radial=dot(radial,radial)>1.e-14?normalize(radial):n;
        vec3 curl=c*across+s*radial;
        `).replace(velocity,'(c*radial-s*across)')
        .replace(axis,`
          float envelope=t*(1.85-.85*t);
          vec3 p=root+t*(guide+t*bend)+envelope*spec.y*curl;
        `).replace(slope,'spec.y*((1.85-1.7*t)*curl+envelope*spec.z*')
    }
  }
  const needle='float width=spec.x*scale*(1.-t*t*.92);';
  if(!material.vertexShader.includes(needle))return;
  material.uniforms.fibreLimit={value:1.14};
  material.vertexShader='uniform float fibreLimit;\n'+material.vertexShader.replace(needle,needle+`
    float rank=(float(gl_InstanceID)+.5)/${capacity}.;
    width*=smoothstep(0.,.14,fibreLimit-rank);
  `)
}

export class BoundFibres{
  constructor(body,bone,light,{guides,followers=0,segments=7,mask,style,seed=1407,
    dynamic=false,padding=.017,blend=false,coil=false,...options}={}){
    const joint=body?.skeleton?.bones.indexOf(bone)??-1;
    if(!body?.isSkinnedMesh||joint<0||body.bindMode!==AttachedBindMode)throw TypeError('Expected an attached skinned mesh and one of its joints');
    if(!['mainDir','edgeDir','mainLux','edgeLux','skyLux','groundLux'].every(k=>light?.uniforms?.[k]?.value))throw TypeError('Expected fibre light uniforms');
    if(typeof style!=='function'||typeof mask!=='function'||!Number.isSafeInteger(seed))throw TypeError('Expected style, mask and integer seed');
    const count=guides*(1+followers);
    if(!Number.isInteger(guides)||guides<1||!Number.isInteger(followers)||followers<0||count>65535||
       !Number.isInteger(segments)||segments<2||segments>64||segments*count>1048576||
       !(padding>=0&&Number.isFinite(padding)))throw RangeError('Bad hair budget');
    const s={position:new Vector3(),normal:new Vector3(),uv:new Vector2(),guide:new Vector3(),bow:new Vector3()};
    const sampler=distribution(body.geometry,s,mask);
    this.body=body;this.guides=guides;this.count=count;
    this.binding=dynamic?{
      index:new Uint32Array(3*guides),uv:new Float32Array(2*guides),offsets:new Float32Array(3*count),
      a:new Vector3(),b:new Vector3(),c:new Vector3(),point:new Vector3()
    }:null;
    const mesh=this.mesh=new Fibres(light,{...options,count,segments});
    mesh.name='Bound fibres';
    if(dynamic)mesh.geometry.attributes.root.setUsage(DynamicDrawUsage);
    try{
      populate(this,mesh,guides,followers,random(seed),sampler,style,s);
      mesh.commit({padding});
      adapt(mesh.material,count,blend,coil);
      // The guide coordinates live in bind space. One local matrix ties
      // the layer to its joint, even under a transformed actor root.
      mesh.matrix.multiplyMatrices(body.skeleton.boneInverses[joint],body.bindMatrix);
      mesh.matrixAutoUpdate=false;
      bone.add(mesh)
    }catch(error){mesh.dispose();throw error}
    this.disposed=false;this.amount=1;
    this.bufferBytes=Object.values(mesh.geometry.attributes).reduce((sum,a)=>sum+a.array.byteLength,
      mesh.geometry.index.array.byteLength)+(this.binding?20*guides+12*count:0)
  }
  get detail(){return this.amount}
  set detail(value){
    if(!Number.isFinite(value))throw RangeError('Invalid hair detail');
    const amount=this.amount=clamp(value),limit=this.mesh.material.uniforms.fibreLimit;
    if(limit)limit.value=1.14*amount;
    this.mesh.visible=amount>0;
    this.mesh.geometry.instanceCount=Math.ceil(this.count*Math.min(1,limit?limit.value:amount))
  }
  // Update only the root positions of a small patch such as the brows.
  // Read CPU-streamed positions or ordinary Three morph targets. Facial
  // bones that rotate separately from the parent joint need their own layer.
  follow(){
    if(this.disposed)throw Error('Bound fibres disposed');
    const binding=this.binding;
    if(!binding||!this.mesh.visible)return false;
    const {index,uv,offsets,a,b,c,point}=binding;
    const g=this.body.geometry,positions=g.attributes.position;
    const roots=this.mesh.geometry.attributes.root;
    const morph=g.morphAttributes.position?.length&&this.body.morphTargetInfluences;
    let dirty=false;
    for(let i=0;i<this.guides;i++){
      const q=3*i,x=uv[2*i],y=uv[2*i+1],z=1-x-y;
      if(morph){
        Mesh.prototype.getVertexPosition.call(this.body,index[q],a);
        Mesh.prototype.getVertexPosition.call(this.body,index[q+1],b);
        Mesh.prototype.getVertexPosition.call(this.body,index[q+2],c);
        point.copy(a).multiplyScalar(x).addScaledVector(b,y).addScaledVector(c,z)
      }else interpolate(point,positions,index[q],index[q+1],index[q+2],x,y,z);
      for(let j=i;j<this.count;j+=this.guides){
        const k=3*j,rx=Math.fround(point.x+offsets[k]),ry=Math.fround(point.y+offsets[k+1]),rz=Math.fround(point.z+offsets[k+2]);
        if(roots.getX(j)===rx&&roots.getY(j)===ry&&roots.getZ(j)===rz)continue;
        roots.setXYZ(j,rx,ry,rz);dirty=true
      }
    }
    if(dirty)roots.needsUpdate=true;
    return dirty
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.mesh.removeFromParent();this.mesh.dispose();
    this.binding=null;this.body=null
  }
}
