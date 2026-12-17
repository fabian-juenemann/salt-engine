import {
  Frustum,Matrix4,Sphere,Vector3,Group,BufferGeometry,MeshDepthMaterial,MeshDistanceMaterial,RGBADepthPacking,
  InstancedMesh,InstancedBufferAttribute,DynamicDrawUsage
} from 'three';
import {clamp} from './math.js';

const identity=new Matrix4(),scratch=new Sphere(),none=[];
const options={};
// The row sum of the absolute Gram matrix bounds the squared scale even
// when a non-uniformly scaled parent and a rotated child introduce shear.
function scaleBound(m){
  const e=m.elements,x=e[0],y=e[1],z=e[2],a=e[4],b=e[5],c=e[6],u=e[8],v=e[9],w=e[10];
  const ab=Math.abs(x*a+y*b+z*c),ac=Math.abs(x*u+y*v+z*w),bc=Math.abs(a*u+b*v+c*w);
  return Math.sqrt(Math.max(x*x+y*y+z*z+ab+ac,a*a+b*b+c*c+ab+bc,u*u+v*v+w*w+ac+bc))
}
export function tiers(levels){
  if(!Array.isArray(levels)||!levels.length)throw TypeError('Expected one or more levels');
  if(levels.some(l=>!Number.isFinite(l.minPixels??0)||(l.minPixels??0)<0))throw RangeError('minPixels must be non-negative');
  return levels.slice().sort((a,b)=>(b.minPixels??0)-(a.minPixels??0))
}

// Camera planes are transformed once into sector space. A conservative near-face estimate
// avoids accidentally shrinking a big object when the camera is just outside its bounds.
export class View{
  constructor(){
    this.frustum=new Frustum();this.vp=new Matrix4();this.view=new Matrix4();this.eye=new Vector3();
    this.factor=0;this.scale=1;this.height=0;this.near=.01;this.ortho=false;
    this._model=new Matrix4();this._projection=new Matrix4();this._inverse=new Matrix4();this.version=0
  }
  update(camera,height,model=identity){
    camera.updateWorldMatrix(true,false);
    if(this.version&&height===this.height&&this._near===camera.near&&this._system===camera.coordinateSystem&&
      this._reversed===camera.reversedDepth&&this.ortho===!!camera.isOrthographicCamera&&
      this._inverse.equals(camera.matrixWorldInverse)&&this._projection.equals(camera.projectionMatrix)&&this._model.equals(model))return this;
    this._model.copy(model);this._projection.copy(camera.projectionMatrix);this._inverse.copy(camera.matrixWorldInverse);
    this._near=camera.near;this._system=camera.coordinateSystem;this._reversed=camera.reversedDepth;this.version++;
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.view.multiplyMatrices(camera.matrixWorldInverse,model);
    this.vp.multiplyMatrices(camera.projectionMatrix,this.view);
    this.frustum.setFromProjectionMatrix(this.vp,camera.coordinateSystem,camera.reversedDepth);
    this.scale=scaleBound(model);this.height=height;
    this.factor=height*Math.abs(camera.projectionMatrix.elements[5])*this.scale;
    this.ortho=!!camera.isOrthographicCamera;this.near=Math.max(.0001,camera.near);return this
  }
  distance(x,y,z){
    const e=this.view.elements;return -(e[2]*x+e[6]*y+e[10]*z+e[14])
  }
  // Returns the closest inward distance to a frustum plane. Negative values are outside.
  coverage(x,y,z,early=-Infinity){
    const p=this.frustum.planes;let m=Infinity;
    for(let i=0;i<6;i++){
      const n=p[i].normal,t=n.x*x+n.y*y+n.z*z+p[i].constant;
      if(t<early)return t;
      if(t<m)m=t
    }
    return m
  }
  diameter(x,y,z,r){
    return this.ortho?r*this.factor:r*this.factor/Math.max(this.near,this.distance(x,y,z)-r*this.scale)
  }
  pixels(x,y,z,r,pad=1){const limit=-r*pad;return this.coverage(x,y,z,limit)<limit?0:this.diameter(x,y,z,r)}
  level(pixels,levels,previous=-1,h=.12){
    if(!(pixels>0))return -1;
    for(let i=0;i<levels.length;i++){
      const threshold=levels[i].minPixels??0;
      if(pixels>=threshold*(i===previous?1-h:previous>=0&&i<previous?1+h:1))return i;
    }
    return -1
  }
}

// Adapted from Three r187 Frustum.intersectsBox (MIT, see NOTICE.txt).
// Test both support corners via center and projected extent. A child only
// needs planes that intersect the parent. -1 rejects the entire block.
function blockMask(view,box,j,mask=63){
  const planes=view.frustum.planes;
  const x=box[j],y=box[j+1],z=box[j+2],a=box[j+3],b=box[j+4],c=box[j+5];
  let partial=0;
  for(;mask;mask&=mask-1){
    const i=31-Math.clz32(mask&-mask);
    const p=planes[i],n=p.normal;
    const d=n.x*x+n.y*y+n.z*z+p.constant,r=Math.abs(n.x)*a+Math.abs(n.y)*b+Math.abs(n.z)*c;
    if(d < -r)return -1;
    if(d<r)partial|=1<<i
  }
  return partial
}
function inside(view,mask,x,y,z,limit){
  if(mask<0)return false;
  const planes=view.frustum.planes;
  for(;mask;mask&=mask-1){
    const p=planes[31-Math.clz32(mask&-mask)],n=p.normal;
    if(n.x*x+n.y*y+n.z*z+p.constant<limit)return false
  }
  return true
}

const main=/void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/;
let depth,distance;
const screenMask=`if(vSaltFade!=0.){
 float h=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
 if((h<abs(vSaltFade)-1.)!=(vSaltFade>0.))discard;
}`;
// Complementary coverage. Each pixel chooses either the old or the new surface during a change.
// Unlike alpha blending, these fragments can still write depth and do not need a sort.
export function fadeMaterial(original,clock,instanced=false,uniform=null){
  if(Array.isArray(original))return original.map(m=>fadeMaterial(m,clock,instanced,uniform));
  const clone=original.clone();
  if(original.isShaderMaterial)clone.uniforms={...original.uniforms};
  const prior=original.onBeforeCompile,priorKey=original.customProgramCacheKey();
  // A streamed cell can contain its own instanced LOD field.
  const name=instanced?'vSaltFade':'vSaltCellFade',raw=original.isRawShaderMaterial;
  const modern=raw&&original.glslVersion==='300 es';
  const header=(modern?'flat out':raw?'varying':'flat varying')+' highp float '+name+';\n';
  const fragment=modern?header.replace(' out ',' in '):header;
  const mask=instanced?screenMask:screenMask.replaceAll('vSaltFade',name);
  if(!instanced)uniform??={value:1};
  clone.customProgramCacheKey=()=>priorKey+(instanced?'_saltMatrixFade':'_saltFade');
  clone.onBeforeCompile=function(shader,renderer){
    prior?.call(this,shader,renderer);
    if(!main.test(shader.vertexShader)||!main.test(shader.fragmentShader))throw Error('Missing GLSL main() for fade');
    if(instanced){
      shader.uniforms.saltClock=clock;
      const decl=(modern?'in':'attribute')+' highp vec2 saltFade;\nuniform highp vec2 saltClock;\n';
      // Sign reverses time, magnitude preserves which side of the threshold each mesh owns.
      const code=`
        float saltT=clamp((saltClock.x-saltFade.x)*saltClock.y,0.,1.);
        saltT=saltT*saltT*(3.-2.*saltT);
        if(saltFade.y<0.)saltT=1.-saltT;
        vSaltFade=abs(saltFade.y)<1.5?1.+saltT:-(1.+saltT);
        if(saltFade.y==0.||vSaltFade==2.||vSaltFade==-1.)vSaltFade=0.;`;
      shader.vertexShader=header+decl+shader.vertexShader.replace(main,'$&\n'+code+'\n');
    }else{
      shader.uniforms.saltVisibility=uniform;
      shader.vertexShader=header+'uniform highp float saltVisibility;\n'+shader.vertexShader.replace(main,'$&\nvSaltCellFade=abs(saltVisibility)>=1.?0.:(saltVisibility<0.?-2.-saltVisibility:1.+saltVisibility);\n')
    }
    shader.fragmentShader=fragment+shader.fragmentShader.replace(main,'$&\n'+mask+'\n')
  };
  return clone
}

function dynamic(size,count){
  const a=new InstancedBufferAttribute(new Float32Array(size*count),size).setUsage(DynamicDrawUsage);
  a.onUpload(()=>a.clearUpdateRanges());return a
}
function reserveAttribute(attr,size){
  const next=dynamic(attr.itemSize,size);
  next.array.set(attr.array);return next
}
// WebGL keys VBOs by attribute identity. Fields using the same geometry share
// one set of field-owned keys and borrow the underlying typed arrays. A raw
// draw of the source may have its own VBOs and survives field disposal.
const fieldBuffers=new WeakMap();
function sharedGeometry(g,slots){
  let owner=fieldBuffers.get(g);
  if(!owner)fieldBuffers.set(g,owner={keys:new WeakMap(),live:0});
  slots.owner=owner;
  function key(attr){
    if(!attr)return attr;
    let copy=owner.keys.get(attr);
    if(!copy){
      copy=Object.create(attr);
      if(attr.isInterleavedBufferAttribute)copy.data=key(attr.data);
      owner.keys.set(attr,copy)
    }
    return copy
  }
  const own=new BufferGeometry();
  own.index=key(g.index);
  for(const name in g.attributes)own.setAttribute(name,key(g.attributes[name]));
  own.groups=g.groups;own.drawRange=g.drawRange;
  own.boundingBox=g.boundingBox;own.boundingSphere=g.boundingSphere;own.morphAttributes=g.morphAttributes;own.morphTargetsRelative=g.morphTargetsRelative;
  return own
}
function flag(attr,start,count){
  if(!count)return;
  // Three merges adjacent ranges. Bound retained metadata when update runs more often than draw.
  if(attr.updateRanges.length>=48){attr.clearUpdateRanges();attr.addUpdateRange(0,attr.array.length)}
  else attr.addUpdateRange(start,count);
  attr.needsUpdate=true
}
// WebGL releases instance attributes on mesh/geometry disposal. Disposing
// BufferAttribute alone would only release them on the WebGPU backend.
function releaseFade(g,attr){
  const {index,attributes,morphAttributes}=g;
  g.index=null;g.attributes={saltFade:attr};g.morphAttributes={};
  try{g.dispose()}finally{g.index=index;g.attributes=attributes;g.morphAttributes=morphAttributes}
}
class Slots{
  constructor(def,limit,initial,clock){
    this.limit=limit;
    this.ids=new Uint32Array(initial);
    const g=clock?sharedGeometry(def.geometry,this):def.geometry;
    this.mesh=new InstancedMesh(g,clock?fadeMaterial(def.material,clock,true):def.material,initial);
    this.mesh.count=0;this.mesh.visible=false;this.mesh.frustumCulled=false;
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);this._watch();
    this.mesh.castShadow=!!def.castShadow;this.mesh.receiveShadow=!!def.receiveShadow;
    if(clock&&def.castShadow){
      this.ownsShadows=true;
      this.mesh.customDepthMaterial=fadeMaterial(def.customDepthMaterial||(depth??=new MeshDepthMaterial({depthPacking:RGBADepthPacking})),clock,true);
      this.mesh.customDistanceMaterial=fadeMaterial(def.customDistanceMaterial||(distance??=new MeshDistanceMaterial()),clock,true)
    }else{
      this.mesh.customDepthMaterial=def.customDepthMaterial;this.mesh.customDistanceMaterial=def.customDistanceMaterial
    }
    if(clock){this.fade=dynamic(2,initial);g.setAttribute('saltFade',this.fade)}
    this.mesh.name=def.name||'LOD';this.mesh.renderOrder=def.renderOrder||0;
    this.slots=new Int32Array(limit).fill(-1);
    this.markers=new Int32Array(24);
    this.reset()
  }
  _watch(){
    this.uploaded=false;
    this.mesh.instanceMatrix.onUpload(()=>{
      if(!this.uploaded&&this.owner)this.owner.live++;
      this.uploaded=true;this.mesh.instanceMatrix.clearUpdateRanges()
    })
  }
  _release(){
    this.mesh.dispose();
    if(this.fade){
      if(this.uploaded&&!--this.owner.live)this.mesh.geometry.dispose();
      else releaseFade(this.mesh.geometry,this.fade)
    }
    this.uploaded=false
  }
  enableColors(source){
    this.colors=source;
    this.mesh.instanceColor=dynamic(3,this.ids.length);this.mesh.instanceColor.array.fill(1);
    for(const i of Array.isArray(this.mesh.material)?this.mesh.material:[this.mesh.material])i.needsUpdate=true
  }
  reset(){this.min=Infinity;this.max=-1;this.written=0;this.grew=false}
  grow(){
    const m=this.mesh,size=Math.min(this.limit,Math.max(4,this.ids.length*2));
    if(size<=this.ids.length)throw RangeError('Instance capacity exceeded');
    const ids=new Uint32Array(size);ids.set(this.ids);this.ids=ids;
    if(this.uploaded)this._release();
    m.instanceMatrix=reserveAttribute(m.instanceMatrix,size);this._watch();
    if(this.colors)m.instanceColor=reserveAttribute(m.instanceColor,size);
    if(this.fade){this.fade=reserveAttribute(this.fade,size);m.geometry.setAttribute('saltFade',this.fade)}
    this.grew=true;
  }
  mark(at){if(this.written<this.markers.length)this.markers[this.written]=at;this.written++;
    if(at<this.min)this.min=at;if(at>this.max)this.max=at}
  set(id,base,start,sign){
    const m=this.mesh;let slot=this.slots[id];
    if(slot<0){
      if(m.count===this.ids.length)this.grow();
      slot=m.count++;this.ids[slot]=id;this.slots[id]=slot
    }
    const a=m.instanceMatrix.array;
    for(let i=0,b=id*16,d=slot*16;i<16;i++)a[d+i]=base[b+i];
    if(this.fade&&sign!==undefined)this.fade.setXY(slot,start,sign);
    if(this.colors)m.instanceColor.setXYZ(slot,this.colors[id*3],this.colors[id*3+1],this.colors[id*3+2]);
    this.mark(slot);
  }
  remove(id){
    const at=this.slots[id];if(at<0)return;
    const m=this.mesh,last=--m.count;this.slots[id]=-1;
    if(last===at)return;
    const swapped=this.ids[last];this.slots[swapped]=at;this.ids[at]=swapped;
    m.instanceMatrix.array.copyWithin(at*16,last*16,last*16+16);
    if(this.fade)this.fade.array.copyWithin(at*2,last*2,last*2+2);
    if(this.colors)m.instanceColor.array.copyWithin(at*3,last*3,last*3+3);
    this.mark(at)
  }
  _flag(start,count){
    flag(this.mesh.instanceMatrix,start*16,count*16);
    if(this.fade)flag(this.fade,start*2,count*2);
    if(this.colors)flag(this.mesh.instanceColor,start*3,count*3)
  }
  finish(){
    const m=this.mesh,n=m.count;m.visible=n>0;
    if(!n||!this.written)return 0;
    const stride=(this.fade?72:64)+(this.colors?12:0);
    const changed=this.max-this.min+1;
    if(this.grew){m.instanceMatrix.needsUpdate=true;if(this.fade)this.fade.needsUpdate=true;if(this.colors)m.instanceColor.needsUpdate=true;return stride*this.ids.length}
    if(this.written<=this.markers.length&&changed>this.written*2){
      let bytes=0;
      for(let j=0;j<this.written;j++){
        const s=this.markers[j];if(s>=n)continue;
        this._flag(s,1);
        bytes+=stride;
      }
      return bytes
    }
    const len=Math.max(0,Math.min(n-1,this.max)-this.min+1);
    this._flag(this.min,len);return len*stride
  }
  dispose(){
    this._release();
    if(this.fade){
      for(const m of Array.isArray(this.mesh.material)?this.mesh.material:[this.mesh.material])m.dispose();
      if(this.ownsShadows){this.mesh.customDepthMaterial?.dispose();this.mesh.customDistanceMaterial?.dispose()}
    }
  }
}

// Interleaved 10-bit coordinates keep nearby static instances together. IDs,
// transforms and the renderer's compacted draw slots stay in caller order.
let spread;

export class InstanceField{
  constructor(levels,capacity,{minPixels=1,hysteresis=.13,fade=.22,margin=1.2,reserve=16,spatial=false,blockSize=spatial?32:64}={}){
    if(!Number.isInteger(capacity)||capacity<1)throw RangeError('Positive integer capacity required');
    this.group=new Group();this.levels=tiers(levels);this.capacity=capacity;
    this.minPixels=Math.max(0,minPixels);this.h=clamp(hysteresis,0,.49);
    this.fade=Math.max(0,fade);this.margin=Math.max(1,margin);this.size=0;
    this.base=new Float32Array(16*capacity);this.bounds=new Float32Array(4*capacity);
    this.lod=new Int16Array(capacity).fill(-1);this.previous=new Int16Array(capacity).fill(-1);
    this.starts=this.fade?new Float64Array(capacity):null;this.transitions=new Set();this.deferred=new Set();
    this.within=this.fade?new Uint8Array(capacity):null;
    this.clock=this.fade?{value:{x:0,y:1/this.fade}}:null;
    this.view=new View();this.shadows=[];this.lastReference=false;this.spatial=spatial;
    this.sources=this.levels.map(l=>new Slots(l,capacity,clamp(reserve|0,1,capacity),this.clock));
    this.meshes=this.sources.map(s=>s.mesh);this.group.add(...this.meshes);
    this.blockSize=Math.max(1,blockSize|0);
    const count=Math.ceil(capacity/this.blockSize);
    this.blocks=new Float64Array(8*count);this.blockVisible=new Uint8Array(count);
    this.blockDirty=new Uint8Array(count);this.uniform=new Int16Array(count).fill(-2);
    this.edits=new Set();this.visible=this.writes=this.tested=this.rejectedBlocks=this.stableBlocks=0;
    this.version=0;this.first=true
  }
  _shape(){
    if(!this.shape){
      const shape=new Sphere();
      for(const {geometry:g} of this.levels){
        if(!g.boundingSphere)g.computeBoundingSphere();
        shape.union(g.boundingSphere)
      }
      this.shape=shape
    }
    return this.shape
  }
  _block(i){return Math.floor((this.order?this.reverse[i]:i)/this.blockSize)}
  _dirty(i){
    const b=this._block(i);this.blockDirty[b]=1;
    if(this.parents){this.refit=true;this.parentDirty[b>>3]=this.parentVisible[b>>3]=1}
  }
  set(i,matrix,sphere){
    if(!Number.isInteger(i)||i<0||i>this.size||i>=this.capacity)throw RangeError('Set instances consecutively within capacity');
    const fresh=i===this.size,b=i*4,a=this.bounds;
    scratch.copy(sphere||this._shape());scratch.center.applyMatrix4(matrix);
    const x=Math.fround(scratch.center.x),y=Math.fround(scratch.center.y),z=Math.fround(scratch.center.z);
    const error=Math.abs(x-scratch.center.x)+Math.abs(y-scratch.center.y)+Math.abs(z-scratch.center.z);
    const r=Math.fround((scratch.radius*scaleBound(matrix)+error)*1.0000001);
    if(!(Number.isFinite(r)&&r>=0))throw RangeError('Expected finite bounds');
    if(fresh){
      this.size++;if(this.order)this.order[i]=this.reverse[i]=i
    }else if(x===a[b]&&y===a[b+1]&&z===a[b+2]&&r===a[b+3]){
      let j=0;while(j<16&&this.base[16*i+j]===Math.fround(matrix.elements[j]))j++;
      if(j===16)return this
    }
    matrix.toArray(this.base,i*16);a[b]=x;a[b+1]=y;a[b+2]=z;a[b+3]=r;
    this._dirty(i);
    if(!this.first)this.edits.add(i);return this
  }
  setColorAt(i,color){
    if(!Number.isInteger(i)||i<0||i>=this.size)throw RangeError('Set a transform before its color');
    if(!this.colors){
      this.colors=new Float32Array(this.capacity*3).fill(1);
      for(const s of this.sources)s.enableColors(this.colors)
    }
    const a=this.colors,j=3*i;
    if(a[j]===Math.fround(color.r)&&a[j+1]===Math.fround(color.g)&&a[j+2]===Math.fround(color.b))return this;
    color.toArray(a,j);
    if(!this.first){this.edits.add(i);this._dirty(i)}
    return this
  }
  // Optional one-time spatial ordering. Refits are incremental until the caller
  // explicitly reorders a heavily rearranged scene.
  reorder(){
    const a=this.bounds,n=this.size;
    if(!this.order){this.order=new Uint32Array(this.capacity);this.reverse=new Uint32Array(this.capacity)}
    let x=Infinity,y=Infinity,z=Infinity,X=-Infinity,Y=-Infinity,Z=-Infinity;
    for(let i=0;i<4*n;i+=4){
      x=Math.min(x,a[i]);y=Math.min(y,a[i+1]);z=Math.min(z,a[i+2]);
      X=Math.max(X,a[i]);Y=Math.max(Y,a[i+1]);Z=Math.max(Z,a[i+2])
    }
    if(!spread){
      spread=new Uint32Array(1024);
      for(let v=1;v<1024;v++)spread[v]=(spread[v>>1]<<3)|(v&1)
    }
    const scale=1023/(Math.max(X-x,Y-y,Z-z)||1),codes=new Uint32Array(n);
    let order=this.order,temp=this.reverse;
    for(let i=0;i<n;i++){
      const j=4*i;order[i]=i;
      codes[i]=spread[(a[j]-x)*scale|0]|spread[(a[j+1]-y)*scale|0]<<1|spread[(a[j+2]-z)*scale|0]<<2
    }
    // Three stable radix passes reuse the reverse map as scratch.
    const bins=new Uint32Array(1024);
    for(let shift=0;shift<30;shift+=10){
      bins.fill(0);
      for(let i=0;i<n;i++)bins[codes[order[i]]>>>shift&1023]++;
      for(let i=0,sum=0;i<1024;i++){const count=bins[i];bins[i]=sum;sum+=count}
      for(let i=0;i<n;i++){const id=order[i];temp[bins[codes[id]>>>shift&1023]++]=id}
      const swap=order;order=temp;temp=swap
    }
    this.order=order;this.reverse=temp;
    for(let i=0;i<n;i++)temp[order[i]]=i;
    // On the first visit there are no old slots to purge in rejected groups.
    const pending=this.first?0:1;
    this.blockDirty.fill(1);this.blockVisible.fill(pending);this.reordered=true;
    const groups=Math.ceil(this.blockDirty.length/8);
    if(groups>=8){
      this.parents??=new Float64Array(groups*6);this.parentDirty??=new Uint8Array(groups);
      this.parentVisible??=new Uint8Array(groups);
      this.refit=true;this.parentDirty.fill(1);this.parentVisible.fill(pending)
    }
    return this
  }
  clear(){
    for(const s of this.sources){s.mesh.count=0;s.mesh.visible=false;s.slots.fill(-1)}
    this.size=this.visible=0;this.lod.fill(-1);this.previous.fill(-1);this.blockVisible.fill(0);
    this.colors?.fill(1);this.within?.fill(0);this.uniform.fill(-2);this.reordered=false;
    this.edits.clear();this.transitions.clear();this.deferred.clear();this.first=true;return this
  }
  _measure(b,start,end){
    let x=Infinity,y=Infinity,z=Infinity,X=-Infinity,Y=-Infinity,Z=-Infinity,lo=Infinity,hi=0;
    const a=this.bounds;
    for(let at=start;at<end;at++){
      const i=(this.order?this.order[at]:at)*4,r=a[i+3]*this.margin;
      lo=Math.min(lo,a[i+3]);hi=Math.max(hi,a[i+3]);
      x=Math.min(x,a[i]-r);y=Math.min(y,a[i+1]-r);z=Math.min(z,a[i+2]-r);
      X=Math.max(X,a[i]+r);Y=Math.max(Y,a[i+1]+r);Z=Math.max(Z,a[i+2]+r)
    }
    const j=b*8,q=this.blocks;
    q[j]=(x+X)*.5;q[j+1]=(y+Y)*.5;q[j+2]=(z+Z)*.5;
    q[j+3]=(X-x)*.5;q[j+4]=(Y-y)*.5;q[j+5]=(Z-z)*.5;q[j+6]=lo;q[j+7]=hi;
    this.blockDirty[b]=0
  }
  // A second level over eight consecutive Morton blocks cheaply skips
  // distant groups. Only modified groups need refitting after sparse edits.
  _refit(){
    const n=Math.ceil(this.size/this.blockSize),a=this.blocks,q=this.parents;
    for(let i=0;i<Math.ceil(n/8);i++){
      if(!this.parentDirty[i])continue;
      let x=Infinity,y=Infinity,z=Infinity,X=-Infinity,Y=-Infinity,Z=-Infinity;
      for(let b=8*i;b<Math.min(n,8*i+8);b++){
        if(this.blockDirty[b]){
          this._measure(b,b*this.blockSize,Math.min(this.size,(b+1)*this.blockSize));this.uniform[b]=-2
        }
        const j=b*8;
        x=Math.min(x,a[j]-a[j+3]);y=Math.min(y,a[j+1]-a[j+4]);z=Math.min(z,a[j+2]-a[j+5]);
        X=Math.max(X,a[j]+a[j+3]);Y=Math.max(Y,a[j+1]+a[j+4]);Z=Math.max(Z,a[j+2]+a[j+5])
      }
      const j=6*i;
      q[j]=(X+x)*.5;q[j+1]=(Y+y)*.5;q[j+2]=(Z+z)*.5;
      q[j+3]=(X-x)*.5;q[j+4]=(Y-y)*.5;q[j+5]=(Z-z)*.5;
      this.parentDirty[i]=0
    }
    this.refit=false
  }
  _stable(v,j,old){
    const q=this.blocks,e=v.view.elements;
    const d=v.distance(q[j],q[j+1],q[j+2]),span=Math.abs(e[2])*q[j+3]+Math.abs(e[6])*q[j+4]+Math.abs(e[10])*q[j+5];
    const a=q[j+6],b=q[j+7];
    const hi=b*v.factor/(v.ortho?1:Math.max(v.near,d-span-b*v.scale));
    if(old<0)return hi<this.minPixels||v.level(hi,this.levels,-1,this.h)<0;
    const lo=a*v.factor/(v.ortho?1:Math.max(v.near,d+span-a*v.scale));
    return lo>=this.minPixels*(1-this.h)&&v.level(lo,this.levels,old,this.h)===old&&v.level(hi,this.levels,old,this.h)===old
  }
  _change(i,l,t,animate){
    const src=this.sources,prior=this.previous[i],old=this.lod[i];
    let start=t,reverse=false;
    if(this.transitions.has(i)){
      if(animate&&prior===l){
        const elapsed=clamp(t-this.starts[i],0,this.fade);
        const live=src[old>=0?old:prior];
        reverse=live.fade.getY(live.slots[i])>0;
        start=t-this.fade+elapsed;
        if(elapsed<1e-6)animate=false
      }else if(prior>=0)src[prior].remove(i)
    }
    if(old>=0){
      if(animate)src[old].set(i,this.base,start-this.epoch,reverse?-1:2);
      else src[old].remove(i)
    }
    this.visible+=Number(l>=0)-Number(old>=0);
    if(l>=0)src[l].set(i,this.base,start-this.epoch,animate?(reverse?-2:1):0);
    this.previous[i]=animate?old:-1;
    this.lod[i]=l;if(this.starts)this.starts[i]=start;
    if(animate)this.transitions.add(i);else this.transitions.delete(i)
  }
  _visit(i,v,mask,reference,animate,time,edited){
    const b=this.bounds,a=4*i,x=b[a],y=b[a+1],z=b[a+2],radius=b[a+3],old=this.lod[i];
    let next=-1,within=false;
    if(mask>=0||this.shadows.length){
      this.tested++;
      const limit=-radius*this.margin;
      within=mask===0||inside(v,mask,x,y,z,limit);
      let pixels=within?(reference?Infinity:v.diameter(x,y,z,radius)):0;
      if(!within&&this.shadows.length)for(const light of this.shadows){
        if(inside(light,light.mask,x,y,z,limit)){
          within=true;pixels=Math.max(pixels,light.diameter(x,y,z,radius))
        }
      }
      if(within&&pixels>=this.minPixels*(old<0?1:1-this.h))next=v.level(pixels,this.levels,old,this.h)
    }
    const wasWithin=this.within?.[i];if(this.within)this.within[i]=within?1:0;
    if(old===next&&!edited)return false;
    const prior=this.previous[i];
    if(old!==next){
      // A third mesh waits for the current blend. Reverse a two-way change
      // immediately without reassigning the pixels already owned by either side.
      if(animate&&within&&next!==prior&&this.transitions.has(i)){
        this.deferred.add(i);
        if(old<0&&prior>=0){this._change(i,prior,time,true);return true}
      }else{
        this._change(i,next,time,animate&&within&&!!wasWithin);return true
      }
    }
    if(edited&&(old>=0||prior>=0)){
      if(old>=0)this.sources[old].set(i,this.base);
      if(prior>=0)this.sources[prior].set(i,this.base);
      return true
    }
    return false
  }
  update(camera,height,{reference=false,time=performance.now()*.001,cut=false,shadowCameras=none}=options){
    this.group.updateWorldMatrix(true,false);
    const model=this.group.matrixWorld,v=this.view.update(camera,height,model);
    this.writes=this.tested=this.rejectedBlocks=this.stableBlocks=0;
    const reset=cut||reference!==this.lastReference||time<this.lastTime;
    let viewDirty=this.first||reset||this.reordered||v.version!==this.viewVersion||this.shadows.length!==shadowCameras.length;
    this.shadows.length=shadowCameras.length;
    for(let i=0;i<shadowCameras.length;i++){
      const light=this.shadows[i]??=new View(),def=shadowCameras[i],last=light.version;
      light.update(def.camera??def,def.height??height,model);light.mask=63;
      if(light.version!==last)viewDirty=true
    }
    let changed=this.transitions.size>0&&this.lastTime!==time;
    this.lastTime=time;
    if(this.first||reset)this.epoch=time;
    if(this.clock)this.clock.value.x=time-this.epoch;
    if(!viewDirty&&!this.edits.size&&!this.transitions.size)return false;
    for(const s of this.sources)s.reset();
    for(const i of this.transitions){
      if(!reset&&time-this.starts[i]<this.fade)continue;
      if(this.previous[i]>=0){this.sources[this.previous[i]].remove(i);changed=true}
      if(this.deferred.delete(i)){this.edits.add(i);this._dirty(i)}
      this.previous[i]=-1;this.transitions.delete(i)
    }
    if(this.clock&&this.clock.value.x>=2048){
      this.epoch=time;this.clock.value.x=0;
      for(const s of this.sources){
        const n=s.mesh.count;
        for(let i=0;i<n;i++)s.fade.array[2*i]=Math.max(-2*this.fade,this.starts[s.ids[i]]-time);
        flag(s.fade,0,2*n);this.writes+=n*8
      }
    }
    const animate=!!this.clock&&!this.first&&!reset,step=this.blockSize;
    if(viewDirty){
      if(this.first&&this.spatial&&!this.reordered)this.reorder();
      const blocks=this.blocks,edited=this.edits.size>0;
      if(this.refit)this._refit();
      const hierarchy=this.parents&&!reference&&!this.shadows.length;
      if(this.parents&&!hierarchy)this.parentVisible.fill(1);
      let parentMask=63;
      for(let start=0,b=0;start<this.size;start+=step,b++){
        if(hierarchy&&!(b&7)){
          const parent=b>>3;parentMask=blockMask(v,this.parents,6*parent);
          if(parentMask<0&&!this.parentVisible[parent]){
            this.rejectedBlocks+=Math.min(8,Math.ceil((this.size-start)/step));b+=7;start+=7*step;continue
          }
          this.parentVisible[parent]=parentMask>=0?1:0
        }
        const end=Math.min(start+step,this.size),j=8*b,dirty=this.blockDirty[b];
        if(dirty)this._measure(b,start,end);
        const mask=reference?0:parentMask<=0?parentMask:blockMask(v,blocks,j,parentMask);
        let rejected=mask<0;
        if(mask&&this.shadows.length)for(const light of this.shadows){
          light.mask=blockMask(light,blocks,j);if(light.mask>=0)rejected=false
        }
        if(rejected){
          this.rejectedBlocks++;
          if(!this.blockVisible[b])continue
        }else if(!mask&&!dirty&&!reset&&!reference&&this.uniform[b]!==-2&&this._stable(v,j,this.uniform[b])){
          this.stableBlocks++;continue
        }
        this.blockVisible[b]=rejected?0:1;
        let uniform=-2;
        for(let at=start;at<end;at++){
          const i=this.order?this.order[at]:at;
          if(this._visit(i,v,mask,reference,animate,time,edited&&this.edits.has(i)))changed=true;
          if(at===start)uniform=this.lod[i];else if(uniform!==this.lod[i])uniform=-2
        }
        this.uniform[b]=uniform
      }
      if(reset&&this.clock){
        for(const s of this.sources){
          if(!s.mesh.count)continue;
          s.fade.array.fill(0,0,s.mesh.count*2);flag(s.fade,0,s.mesh.count*2);
          this.writes+=s.mesh.count*8;changed=true
        }
      }
      this.viewVersion=v.version;this.lastReference=reference;this.first=this.reordered=false
    }else{
      for(const i of this.edits){
        if(this._visit(i,v,reference?0:63,reference,animate,time,true))changed=true;
        if(this.lod[i]>=0||this.previous[i]>=0)this.blockVisible[this._block(i)]=1
      }
    }
    this.edits.clear();
    for(const s of this.sources)this.writes+=s.finish();
    if(changed)this.version++;
    return changed
  }
  report(){
    return {visible:this.visible,submitted:this.meshes.reduce((n,m)=>n+m.count,0),total:this.size,transitions:this.transitions.size,
      tested:this.tested,rejectedBlocks:this.rejectedBlocks,stableBlocks:this.stableBlocks,writes:this.writes,
      spatialBytes:(this.order?.byteLength||0)*2+(this.parents?.byteLength||0)+(this.parentDirty?.length||0)*2,
      allocated:this.sources.reduce((n,s)=>n+s.ids.length*((this.fade?72:64)+(this.colors?12:0)),0),counts:this.meshes.map(m=>m.count)}
  }
  dispose(){
    if(this.closed)return;this.closed=true;this.group.removeFromParent();
    for(const s of this.sources)s.dispose();
    this.transitions.clear();this.edits.clear();this.deferred.clear()
  }
}
