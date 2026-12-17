import {
  BackSide,Color,DoubleSide,Frustum,Matrix3,Matrix4,MirroredRepeatWrapping,
  RepeatWrapping,RGBAFormat,SRGBColorSpace,Sphere,Vector3
} from 'three';
import {features,chooseProfile,fitViewport} from './capabilities.js';
import {clamp,MiB} from './math.js';
import {Stage} from './runtime.js';

// This renderer targets small, opaque proxy scenes. The limits apply to input
// triangles, visited scene nodes, draw candidates and raster work independently.
function integer(value,min,max,key){
  if(!Number.isSafeInteger(value)||value<min||value>max)throw RangeError('Invalid '+key);
  return value
}
function makeCanvas(){
  return globalThis.document?.createElement('canvas')||
    (typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(2,2):null)
}

// A CPU-heavy frame benefits from fewer samples even without a GPU timer.
// Drop promptly under sustained pressure, recover in smaller, slower steps.
export class CanvasBudget{
  constructor({fps=0,minScale=.5,maxScale=1,scale=maxScale}={}){
    if(![fps,minScale,maxScale,scale].every(Number.isFinite)||fps<0||
      minScale<.25||maxScale>2||minScale>maxScale)throw RangeError('Invalid Canvas budget');
    // The CPU resolution target is independent of the uncapped frame scheduler.
    this.ms=1000/(fps||30);this.min=minScale;this.max=maxScale;
    this.reset(scale)
  }
  reset(scale=this.max){
    if(!Number.isFinite(scale))throw RangeError('Invalid Canvas scale');
    this.scale=clamp(scale,this.min,this.max);
    this.count=this.over=this.idle=this.windows=this.streak=this.elapsed=0;return this
  }
  sample(ms){
    if(!Number.isFinite(ms)||ms<0)return this.scale;
    // A real interaction can suddenly invalidate a mostly static frame.
    // Three consecutive overruns warrant action before the 16-frame window.
    if(ms>this.ms*.95){
      this.elapsed+=ms;
      if(++this.streak===3){
        const k=Math.sqrt(this.ms*.64*this.streak/this.elapsed);
        this.reset(this.scale*clamp(k,.6,.82));return this.scale
      }
    }else this.streak=this.elapsed=0;
    if(ms>this.ms*.75)this.over++;
    if(ms<this.ms*.38)this.idle++;
    if(++this.count<16)return this.scale;
    this.windows=this.idle>=15?this.windows+1:0;
    if(this.over>=5)this.reset(this.scale*.8);
    else if(this.windows>=4)this.reset(this.scale*1.1);
    this.count=this.over=this.idle=0;return this.scale
  }
}

function lookup(length,Type,fn){
  const table=new Type(length);
  for(let i=0;i<length;i++)table[i]=fn(i/(length-1));
  return table
}
function encode(lut,value){
  return lut[value>=1?4095:value>0?(value*4095+.5)|0:0]
}
function texel(x,size,wrap){
  if(wrap===RepeatWrapping)x-=Math.floor(x);
  else if(wrap===MirroredRepeatWrapping){
    const t=Math.floor(x);x=(t&1)?1-(x-t):x-t
  }
  return x<=0?0:x>=1?size-1:Math.floor(x*size)
}

// Compact RGBA8 copies. Do not retain decoded images in a hidden canvas.
// Entries used this frame are protected against eviction and re-upload loops.
class Textures{
  constructor(size,bytes){
    this.size=size;this.limit=bytes;this.bytes=0;this.cache=new Map()
  }
  remove(map){
    const entry=this.cache.get(map);
    if(!entry)return;
    map.removeEventListener('dispose',entry.release);
    this.cache.delete(map);this.bytes-=entry.data?.byteLength||0
  }
  clear(){for(const map of this.cache.keys())this.remove(map)}
  get(map,frame){
    const image=map.image,sw=image?.naturalWidth||image?.width,sh=image?.naturalHeight||image?.height;
    if(!this.limit||!Number.isSafeInteger(sw)||!Number.isSafeInteger(sh)||sw<=0||sh<=0)return null;
    const cached=this.cache.get(map);
    if(cached){
      if(cached.version===map.version&&cached.sw===sw&&cached.sh===sh){
        this.cache.delete(map);this.cache.set(map,cached);cached.used=frame.frame;
        return cached.data?cached:null
      }
      this.remove(map)
    }
    if(frame.uploads>=8)return null;
    const k=Math.min(1,this.size/Math.max(sw,sh),Math.sqrt(this.limit/4/sw/sh));
    const w=Math.max(1,Math.floor(sw*k)),h=Math.max(1,Math.floor(sh*k)),bytes=4*w*h;
    if(bytes>this.limit)return null;
    while(this.bytes+bytes>this.limit||this.cache.size>=32){
      const oldest=this.cache.keys().next().value;
      if(this.cache.get(oldest).used===frame.frame)return null;
      this.remove(oldest)
    }
    frame.uploads++;
    let data;
    if(image.data){
      const src=image.data;
      if(map.format===RGBAFormat&&(src instanceof Uint8Array||src instanceof Uint8ClampedArray)&&src.length>=4*sw*sh){
        data=new Uint8ClampedArray(bytes);
        if(w===sw&&h===sh)data.set(src.subarray(0,bytes));
        else for(let y=0;y<h;y++)for(let x=0;x<w;x++){
          const i=4*(Math.floor((y+.5)*sh/h)*sw+Math.floor((x+.5)*sw/w)),j=4*(y*w+x);
          data[j]=src[i];data[j+1]=src[i+1];data[j+2]=src[i+2];data[j+3]=src[i+3]
        }
      }
    }else if(!map.isCompressedTexture&&!map.isRenderTargetTexture){
      const canvas=makeCanvas();
      if(canvas)try{
        canvas.width=w;canvas.height=h;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        ctx.drawImage(image,0,0,w,h);data=ctx.getImageData(0,0,w,h).data
      }catch{/* Security policy or unreadable source. Retain the base color. */}
      finally{canvas.width=canvas.height=1}
    }
    const entry={data,w,h,sw,sh,version:map.version,used:frame.frame,release:()=>this.remove(map)};
    this.cache.set(map,entry);map.addEventListener('dispose',entry.release);
    this.bytes+=data?.byteLength||0;frame.uploadBytes+=data?.byteLength||0;
    return data?entry:null
  }
}

// Clip-space xyz,w followed by linear RGB and UV. Extra values hold world
// position for face normals. Only the first nine values cross a clip plane.
const CLIP=9,STRIDE=12,CACHE=512;
function code(v,i){
  const x=v[i],y=v[i+1],z=v[i+2],w=v[i+3];
  return (x< -w?1:0)|(x>w?2:0)|(y< -w?4:0)|(y>w?8:0)|(z< -w?16:0)|(z>w?32:0)
}
function copyVertex(dst,j,src,i){
  for(let k=0;k<CLIP;k++)dst[j+k]=src[i+k]
}
function clipPlane(src,dst,count,axis,sign){
  let j=(count-1)*CLIP,prev=src[j+3]+sign*src[j+axis],n=0;
  for(let i=0;i<count*CLIP;i+=CLIP){
    const dist=src[i+3]+sign*src[i+axis];
    if((prev<0)!==(dist<0)){
      const t=prev/(prev-dist);
      for(let k=0;k<CLIP;k++)dst[n++]=src[j+k]+t*(src[i+k]-src[j+k])
    }
    if(dist>=0){copyVertex(dst,n,src,i);n+=CLIP}
    j=i;prev=dist
  }
  return n/CLIP
}

// Scan half-open spans at pixel centers. NDC depth is affine after dividing by
// w. RGB and UV need a perspective divide independent of the depth comparison.
function raster(r,v,a,b,c){
  const w=r.width,h=r.height,frame=r.info.render,m=r.material;
  if(!(v[a+3]>0&&v[b+3]>0&&v[c+3]>0))return;
  if(v[a+1]*v[b+3]<v[b+1]*v[a+3]){const t=a;a=b;b=t}
  if(v[b+1]*v[c+3]<v[c+1]*v[b+3]){const t=b;b=c;c=t}
  if(v[a+1]*v[b+3]<v[b+1]*v[a+3]){const t=a;a=b;b=t}
  const qa=1/v[a+3],qb=1/v[b+3],qc=1/v[c+3];
  const ax=(1+v[a]*qa)*w*.5,ay=(1-v[a+1]*qa)*h*.5;
  const bx=(1+v[b]*qb)*w*.5,by=(1-v[b+1]*qb)*h*.5;
  const cx=(1+v[c]*qc)*w*.5,cy=(1-v[c+1]*qc)*h*.5;
  const area=(bx-ax)*(cy-ay)-(cx-ax)*(by-ay);
  if(!Number.isFinite(area)||Math.abs(area)<1e-8)return;
  const start=Math.max(0,Math.ceil(ay-.5)),end=Math.min(h,Math.ceil(cy-.5));
  if(start>=end)return;
  if(frame.work+4*(end-start)>r.maxSamples){frame.limit='samples';return}
  frame.work+=4*(end-start);frame.rasterTriangles++;
  if(r.partial){
    r.left=Math.min(r.left,Math.max(0,Math.floor(Math.min(ax,bx,cx))));
    r.right=Math.max(r.right,Math.min(w,Math.ceil(Math.max(ax,bx,cx))));
    r.top=Math.min(r.top,start);r.bottom=Math.max(r.bottom,end)
  }
  const edge=(cx-ax)/(cy-ay),top=by===ay?0:(bx-ax)/(by-ay),bottom=cy===by?0:(cx-bx)/(cy-by);
  const dxB=(cy-ay)/area,dyB=(ax-cx)/area,dxC=(ay-by)/area,dyC=(bx-ax)/area;
  const za=v[a+2]*qa,zb=v[b+2]*qb-za,zc=v[c+2]*qc-za;
  const depth=r.depth,pixels=r.image.data,packed=r.packed,lut=r.encode;
  const map=m.map,decode=m.decode,blend=m.blend,opacity=m.opacity,test=m.alphaTest;
  const constant=v[a+4]===v[b+4]&&v[a+4]===v[c+4]&&
    v[a+5]===v[b+5]&&v[a+5]===v[c+5]&&v[a+6]===v[b+6]&&v[a+6]===v[c+6];
  const flat=constant&&!map&&!blend;
  const copy=constant&&map&&decode===r.srgb&&!blend&&!test&&v[a+4]===1&&v[a+5]===1&&v[a+6]===1;
  const fill=flat?r.pack(encode(lut,v[a+4]),encode(lut,v[a+5]),encode(lut,v[a+6])):0;
  let shaded=0;
  for(let y=start;y<end;y++){
    const py=y+.5,d=py-ay,x=ax+d*edge,x2=py<by?ax+d*top:bx+(py-by)*bottom;
    const left=Math.max(0,Math.ceil(Math.min(x,x2)-.5)),right=Math.min(w,Math.ceil(Math.max(x,x2)-.5));
    if(left>=right)continue;
    if(frame.work+right-left>r.maxSamples){frame.limit='samples';break}
    frame.work+=right-left;frame.samples+=right-left;
    let u=(left+.5-ax)*dxB+d*dyB,t=(left+.5-ax)*dxC+d*dyC;
    const last=y*w+right;
    for(let i=y*w+left;i<last;i++,u+=dxB,t+=dxC){
      // Compare at the precision stored by the depth buffer. A repeated
      // coplanar sample must still pass the default less-or-equal test.
      const z=Math.fround(za+u*zb+t*zc);
      if(m.depthTest&&z>depth[i])continue;
      if(flat){
        packed[i]=fill
      }else{
        const wa=(1-u-t)*qa,wb=u*qb,wc=t*qc,k=1/(wa+wb+wc);
        let alpha=opacity,p=0;
        if(map){
          const s=texel((wa*v[a+7]+wb*v[b+7]+wc*v[c+7])*k,map.w,m.wrapS);
          let row=texel((wa*v[a+8]+wb*v[b+8]+wc*v[c+8])*k,map.h,m.wrapT);
          if(m.flipY)row=map.h-1-row;
          p=4*(row*map.w+s);
          const src=map.data;
          if(copy){
            // An unlit sRGB map on white needs no decode, shading or encode.
            packed[i]=r.pack(src[p],src[p+1],src[p+2]);
            if(m.depthWrite)depth[i]=z;
            shaded++;continue
          }
          alpha*=src[p+3]/255;
          if(alpha<test||blend&&alpha===0)continue;
        }
        let red=(wa*v[a+4]+wb*v[b+4]+wc*v[c+4])*k;
        let green=(wa*v[a+5]+wb*v[b+5]+wc*v[c+5])*k;
        let blue=(wa*v[a+6]+wb*v[b+6]+wc*v[c+6])*k;
        if(map){
          const src=map.data;
          red*=decode[src[p]];green*=decode[src[p+1]];blue*=decode[src[p+2]]
        }
        const rr=encode(lut,red),gg=encode(lut,green),bb=encode(lut,blue);
        if(blend&&alpha<1){
          const n=i*4,other=1-alpha;
          pixels[n]=alpha*rr+other*pixels[n];
          pixels[n+1]=alpha*gg+other*pixels[n+1];
          pixels[n+2]=alpha*bb+other*pixels[n+2]
        }else packed[i]=r.pack(rr,gg,bb)
      }
      if(m.depthWrite)depth[i]=z;
      shaded++
    }
  }
  frame.shaded+=shaded
}

// The signed area is computed before sorting by y. A reflected object flips
// winding, just as Three's WebGL front-face state would do.
function face(r,v,a,b,c){
  const m=r.material;
  if(m.side!==DoubleSide){
    const area=v[a]*(v[b+1]*v[c+3]-v[b+3]*v[c+1])+
      v[a+1]*(v[b+3]*v[c]-v[b]*v[c+3])+v[a+3]*(v[b]*v[c+1]-v[b+1]*v[c]);
    if((area>0)!==m.front)return
  }
  raster(r,v,a,b,c)
}
function triangle(r,a,b,c){
  const v=r.vertices,ta=r.codes[a/STRIDE],tb=r.codes[b/STRIDE],tc=r.codes[c/STRIDE];
  if(ta&tb&tc)return;
  const mask=ta|tb|tc;
  if(r.material.flat)r.flatNormal(a,b,c);
  if(!mask){face(r,v,a,b,c);return}
  const frame=r.info.render;frame.clipped++;
  let src=r.clip[0],dst=r.clip[1],count=3;
  copyVertex(src,0,v,a);copyVertex(src,CLIP,v,b);copyVertex(src,CLIP*2,v,c);
  for(let i=0;i<6;i++)if(mask&(1<<i)){
    count=clipPlane(src,dst,count,i>>1,(i&1)?-1:1);
    if(count<3)return;
    const temp=src;src=dst;dst=temp
  }
  for(let i=1;i<count-1&&!frame.limit;i++)face(r,src,0,i*CLIP,(i+1)*CLIP)
}

function order(a,b){
  return Number(a.blend)-Number(b.blend)||a.mesh.renderOrder-b.mesh.renderOrder||
    (a.blend?b.depth-a.depth:a.depth-b.depth)
}
function packLE(r,g,b){return 0xff000000|(b<<16)|(g<<8)|r}
function packBE(r,g,b){return (r<<24)|(g<<16)|(b<<8)|255}
function lamp(){return {dir:new Vector3(),color:new Color(),ground:new Color(),distance:0,decay:0,kind:''}}

export class CanvasRenderer{
  constructor({canvas=makeCanvas(),maxPixels=384000,maxTriangles=24000,maxNodes=4096,
    maxDraws=1024,maxSamples=maxPixels*16,maxTextureSize=256,maxTextureBytes=2*MiB,
    clearColor=0x202428,partial=false}={}){
    this.maxPixels=integer(maxPixels,4,4194304,'maxPixels');
    this.maxTriangles=integer(maxTriangles,1,1000000,'maxTriangles');
    this.maxNodes=integer(maxNodes,1,65536,'maxNodes');
    this.maxDraws=integer(maxDraws,1,65536,'maxDraws');
    this.maxSamples=integer(maxSamples,1,268435456,'maxSamples');
    this.textures=new Textures(integer(maxTextureSize,1,2048,'maxTextureSize'),
      integer(maxTextureBytes,0,64*MiB,'maxTextureBytes'));
    this.ctx=canvas?.getContext('2d',{alpha:false});
    if(!this.ctx)throw Error('Canvas 2D unavailable. Use a fresh canvas without a WebGL context.');
    this.domElement=canvas;this.isCanvasRenderer=true;this.disposed=false;
    this.partial=partial;this.layer=null;this.fixed=new Set();
    this.invalidate=()=>{
      this.invalid=true;
      if(this.layer)this.layer.ready=this.layer.stable=false
    };
    canvas.addEventListener?.('contextrestored',this.invalidate);
    this.width=this.height=0;this.ratio=1;this.frame=0;this.clearColor=new Color(clearColor);
    this.pixelWidth=canvas.width||300;this.pixelHeight=canvas.height||150;
    this.encode=lookup(4096,Uint8ClampedArray,x=>255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055));
    this.srgb=lookup(256,Float32Array,x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
    this.linear=lookup(256,Float32Array,x=>x);
    this.pack=new Uint8Array(new Uint32Array([1]).buffer)[0]?packLE:packBE;
    // Two spare slots avoid collisions among the three vertices of a face.
    this.vertices=new Float64Array((CACHE+2)*STRIDE);
    this.ids=new Uint32Array(CACHE+2);this.stamps=new Uint32Array(CACHE+2);this.codes=new Uint8Array(CACHE+2);
    this.clip=[new Float64Array(16*CLIP),new Float64Array(16*CLIP)];
    this.scratchBytes=[this.encode,this.srgb,this.linear,this.vertices,this.ids,this.stamps,this.codes,...this.clip]
      .reduce((n,a)=>n+a.byteLength,0);
    this.info={autoReset:true,render:{frame:0},memory:{geometries:0,textures:0},reset:()=>this.reset()};
    this.queue=[];this.pool=[];this.stack=[];this.geometries=new Set();
    this.position=new Vector3();this.normal=new Vector3();this.eye=new Vector3();this.tmp=new Vector3();
    this.normalMatrix=new Matrix3();this.vp=new Matrix4();this.instance=new Matrix4();
    this.frustum=new Frustum();this.sphere=new Sphere();
    this.ambient=new Color();this.lights=[lamp(),lamp(),lamp(),lamp()];this.sun=lamp();
    this.material={base:new Color(),emit:new Color(),uvMatrix:new Matrix3()};
    this.reset()
  }
  reset(){
    Object.assign(this.info.render,{frame:this.frame,calls:0,nodes:0,candidates:0,triangles:0,vertices:0,
      clipped:0,rasterTriangles:0,culled:0,samples:0,shaded:0,work:0,uploads:0,uploadBytes:0,missingMaps:0,
      unsupported:0,limit:null,clearedPixels:0,presentedPixels:0,restoredPixels:0,
      cache:'off',reusedCalls:0,reusedTriangles:0,ms:0})
  }
  getContext(){return this.ctx}
  getPixelRatio(){return this.ratio}
  setPixelRatio(value){
    if(!(Number.isFinite(value)&&value>0))throw RangeError('Invalid pixel ratio');
    if(value===this.ratio)return;
    this.ratio=value;this.setSize(this.pixelWidth,this.pixelHeight,false)
  }
  getSize(target){return target.set(this.pixelWidth,this.pixelHeight)}
  getDrawingBufferSize(target){return target.set(this.width,this.height)}
  setClearColor(value){this.clearColor.set(value);return this}
  setSize(width,height,updateStyle=true){
    if(this.disposed)throw Error('Canvas renderer disposed');
    const ratio=Math.min(this.ratio,4096/Math.max(1,width,height));
    const {width:w,height:h}=fitViewport(width,height,this.maxPixels,ratio);
    this.pixelWidth=width;this.pixelHeight=height;
    const canvas=this.domElement;
    if(updateStyle&&canvas.style){canvas.style.width=width+'px';canvas.style.height=height+'px'}
    if(this.width===w&&this.height===h&&canvas.width===w&&canvas.height===h)return;
    this.width=canvas.width=w;this.height=canvas.height=h;
    if(this.layer)this.layer.pixels=this.layer.depth=null;
    this.invalidate();
    this.image=this.ctx.createImageData(w,h);
    this.packed=new Uint32Array(this.image.data.buffer,this.image.data.byteOffset,w*h);
    this.depth=new Float32Array(w*h)
  }
  report(){
    const bufferBytes=this.disposed?0:this.width*this.height*8;
    const scratchBytes=this.disposed?0:this.scratchBytes,textureBytes=this.textures.bytes;
    const cacheBytes=(this.layer?.pixels?.byteLength||0)*2;
    return {...this.info.render,...this.info.memory,textures:this.textures.cache.size,
      width:this.width,height:this.height,bufferBytes,
      textureBytes,scratchBytes,cacheBytes,bytes:bufferBytes+textureBytes+scratchBytes+cacheBytes}
  }
  // Stage.warmup() may call this even though Canvas has no programs to compile.
  async compileAsync(){}
  addLight(node){
    if(node.isAmbientLight){
      this.ambient.r+=node.color.r*node.intensity;this.ambient.g+=node.color.g*node.intensity;
      this.ambient.b+=node.color.b*node.intensity;this.hasLights=true;return
    }
    const l=this.lights[this.lightCount];
    if(!l||!(node.isHemisphereLight||node.isDirectionalLight||node.isPointLight)){
      this.info.render.unsupported++;return
    }
    this.hasLights=true;this.lightCount++;
    l.dir.setFromMatrixPosition(node.matrixWorld);
    l.color.copy(node.color).multiplyScalar(node.intensity);
    if(node.isHemisphereLight){
      l.kind='sky';l.dir.normalize();l.ground.copy(node.groundColor).multiplyScalar(node.intensity)
    }else if(node.isDirectionalLight){
      l.kind='sun';node.target.updateWorldMatrix(true,false);
      l.dir.sub(this.tmp.setFromMatrixPosition(node.target.matrixWorld)).normalize();
      l.color.multiplyScalar(1/Math.PI)
    }else{
      l.kind='point';l.distance=node.distance;l.decay=node.decay;l.color.multiplyScalar(1/Math.PI)
    }
  }
  submit(mesh,camera,fixed){
    const f=this.info.render,g=mesh.geometry,material=mesh.material;
    if(!g?.attributes.position||mesh.isSkinnedMesh||mesh.isBatchedMesh||mesh.morphTexture||
      (g.morphAttributes.position?.length||0)>32){f.unsupported++;return}
    const groups=Array.isArray(material)?g.groups:null,groupsN=groups?groups.length:1;
    if(!groupsN)return;
    const instances=mesh.isInstancedMesh?Math.min(mesh.count,mesh.instanceMatrix.count):1;
    for(let i=0;i<instances;i++){
      if(f.candidates>=this.maxDraws){this.hitDraws=true;return}
      let matrix=mesh.matrixWorld;
      if(mesh.isInstancedMesh){
        mesh.getMatrixAt(i,this.instance);matrix=this.instance.premultiply(matrix)
      }
      // Only use prepared bounds. Computing them here could scan a huge buffer.
      if(mesh.frustumCulled&&g.boundingSphere&&!mesh.morphTargetInfluences&&
        !this.frustum.intersectsSphere(this.sphere.copy(g.boundingSphere).applyMatrix4(matrix))){
        f.candidates++;f.culled++;continue
      }
      for(let j=0;j<groupsN;j++){
        if(f.candidates>=this.maxDraws){this.hitDraws=true;return}
        f.candidates++;
        const group=groups?.[j],mat=group?material[group.materialIndex]:material;
        if(!mat?.visible)continue;
        if(!mat.color&&!mat.uniforms?.baseColor?.value?.isColor){f.unsupported++;continue}
        const start=Math.max(0,g.drawRange.start,group?.start??0);
        const end=Math.min((g.index||g.attributes.position).count,g.drawRange.start+g.drawRange.count,
          group?group.start+group.count:Infinity);
        if(!(start+2<end))continue;
        const k=this.queue.length,item=this.pool[k]??={matrix:new Matrix4()};
        item.mesh=mesh;item.mat=mat;item.start=start;item.end=end;item.instance=i;item.matrix.copy(matrix);
        item.blend=mat.transparent;
        item.fixed=fixed&&!mat.transparent&&mat.depthTest&&mat.depthWrite;
        if(item.fixed)this.fixedCalls++;
        this.tmp.setFromMatrixPosition(matrix);
        if(g.boundingSphere)this.tmp.copy(g.boundingSphere.center).applyMatrix4(matrix);
        item.depth=-this.tmp.applyMatrix4(camera.matrixWorldInverse).z;this.queue.push(item)
      }
    }
  }
  collect(scene,camera){
    this.stack.push(scene);
    this.hitDraws=this.hitNodes=this.hasLights=false;this.fixedCalls=0;
    this.lightCount=0;this.ambient.setRGB(0,0,0);
    const f=this.info.render;
    while(this.stack.length){
      const o=this.stack.pop();f.nodes++;
      if(!o.visible)continue;
      const fixed=!!this.layer&&(this.layer.roots.has(o)||this.fixed.has(o.parent));
      if(fixed)this.fixed.add(o);
      o.updateWorldMatrix(false,false,true);
      if(o.layers.test(camera.layers)){
        if(o.isLight)this.addLight(o);
        else if(o.isMesh)this.submit(o,camera,fixed);
        else if(o.isLine||o.isPoints||o.isSprite)f.unsupported++
      }
      const n=Math.min(o.children.length,this.maxNodes-f.nodes-this.stack.length);
      if(n<o.children.length)this.hitNodes=true;
      for(let j=n-1;j>=0;j--)this.stack.push(o.children[j])
    }
    this.queue.sort(order)
  }

prepare(item){
    const {mesh,mat,matrix}=item,m=this.material,f=this.info.render,g=mesh.geometry;
    const uniforms=mat.uniforms,salt=!!uniforms?.saltFactors?.value;
    const factors=uniforms?.saltFactors?.value;
    m.opacity=clamp(salt?factors[3]:mat.opacity);
    m.alphaTest=salt?Number(mat.defines?.SALT_CLIP||0):mat.alphaTest;
    if(m.opacity<m.alphaTest||item.blend&&!m.opacity)return false;
    m.blend=item.blend;m.side=mat.side;m.depthTest=mat.depthTest;m.depthWrite=mat.depthWrite&&m.depthTest;
    m.mirrored=matrix.determinant()<0;m.front=(mat.side!==BackSide)!==m.mirrored;
    m.base.copy(mat.color||uniforms.baseColor.value);
    if(mesh.isInstancedMesh&&mesh.instanceColor){
      mesh.getColorAt(item.instance,m.emit);m.base.multiply(m.emit)
    }
    if(salt)m.emit.copy(uniforms.emission.value);
    else if(mat.emissive)m.emit.copy(mat.emissive).multiplyScalar(mat.emissiveIntensity??1);
    else m.emit.setRGB(0,0,0);
    m.salt=salt;m.lit=salt||(!mat.isMeshBasicMaterial&&this.hasLights);
    if(salt){
      this.sun.kind='sun';this.sun.dir.copy(uniforms.saltSun.value).normalize();
      this.sun.color.copy(uniforms.saltEnergy.value).multiplyScalar(1/Math.PI)
    }
    const rough=clamp(salt?factors[0]:mat.roughness??1);
    m.metal=clamp(salt?factors[1]:mat.metalness??0);
    m.shine=(1-rough)*(.22+.78*m.metal);m.power=4+90*(1-rough)**2;
    m.exposure=salt?uniforms.saltExposure.value*factors[2]:1;
    m.mesh=mesh;m.matrix=matrix;m.positions=g.attributes.position;
    m.normals=g.attributes.normal;m.colors=mat.vertexColors&&g.attributes.color;
    m.morph=!!mesh.morphTargetInfluences;
    m.flat=m.lit&&(!m.normals||mat.flatShading||m.morph);
    m.map=null;m.uv=null;
    const map=salt?uniforms.paintMap.value:mat.map;
    if(map){
      m.uv=g.attributes[map.channel?'uv'+map.channel:'uv'];
      if(m.uv)m.map=this.textures.get(map,this.info.render);
      if(!m.map)f.missingMaps++;
      else{
        m.decode=map.colorSpace===SRGBColorSpace?this.srgb:this.linear;
        m.wrapS=map.wrapS;m.wrapT=map.wrapT;m.flipY=map.flipY;
        if(salt){
          const tile=uniforms.saltTile.value,offset=uniforms.saltOffset.value;
          m.uvMatrix.setUvTransform(offset.x,offset.y,tile.x,tile.y,0,0,0)
        }else{
          if(map.matrixAutoUpdate)map.updateMatrix();
          m.uvMatrix.copy(map.matrix)
        }
      }
    }
    if(m.lit&&!m.flat)this.normalMatrix.getNormalMatrix(matrix);
    return true
  }
  shade(i,id,n){
    const m=this.material,v=this.vertices;
    let r=1,g=1,b=1,sr=0,sg=0,sb=0;
    if(m.lit){
      let nx=n.x,ny=n.y,nz=n.z;
      const x=v[i+9],y=v[i+10],z=v[i+11];
      let ex=this.eye.x-x,ey=this.eye.y-y,ez=this.eye.z-z;
      const d=1/Math.sqrt(ex*ex+ey*ey+ez*ez+1e-12);ex*=d;ey*=d;ez*=d;
      if(m.side===BackSide||m.side===DoubleSide&&nx*ex+ny*ey+nz*ez<0){nx=-nx;ny=-ny;nz=-nz}
      r=m.salt ? .28 : this.ambient.r;g=m.salt ? .3 : this.ambient.g;b=m.salt ? .33 : this.ambient.b;
      const count=m.salt?1:this.lightCount;
      for(let j=0;j<count;j++){
        const light=m.salt?this.sun:this.lights[j],c=light.color;
        let lx=light.dir.x,ly=light.dir.y,lz=light.dir.z,weight=1;
        if(light.kind==='sky'){
          const u=(nx*lx+ny*ly+nz*lz+1)*.5,ground=light.ground;
          r+=u*c.r+(1-u)*ground.r;g+=u*c.g+(1-u)*ground.g;b+=u*c.b+(1-u)*ground.b;
          continue
        }
        if(light.kind==='point'){
          lx-=x;ly-=y;lz-=z;
          const len=Math.sqrt(lx*lx+ly*ly+lz*lz+1e-12);
          if(light.distance>0&&len>=light.distance)continue;
          lx/=len;ly/=len;lz/=len;
          weight=1/Math.max(.01,len**light.decay);
          if(light.distance>0)weight*=(1-(len/light.distance)**4)**2
        }
        const diffuse=weight*Math.max(0,nx*lx+ny*ly+nz*lz);
        r+=c.r*diffuse;g+=c.g*diffuse;b+=c.b*diffuse;
        if(m.shine&&diffuse){
          const hx=lx+ex,hy=ly+ey,hz=lz+ez;
          const half=(nx*hx+ny*hy+nz*hz)/Math.sqrt(hx*hx+hy*hy+hz*hz+1e-12);
          const spec=m.shine*weight*Math.max(0,half)**m.power;
          sr+=spec*c.r;sg+=spec*c.g;sb+=spec*c.b
        }
      }
    }
    if(m.colors){r*=m.colors.getX(id);g*=m.colors.getY(id);b*=m.colors.getZ(id)}
    const base=m.base,emit=m.emit,k=m.exposure;
    v[i+4]=(r*base.r+emit.r+sr*(1-m.metal+m.metal*base.r))*k;
    v[i+5]=(g*base.g+emit.g+sg*(1-m.metal+m.metal*base.g))*k;
    v[i+6]=(b*base.b+emit.b+sb*(1-m.metal+m.metal*base.b))*k
  }
  flatNormal(a,b,c){
    const v=this.vertices,x=v[a+9],y=v[a+10],z=v[a+11];
    const n=this.normal.set(v[b+9]-x,v[b+10]-y,v[b+11]-z);
    n.cross(this.tmp.set(v[c+9]-x,v[c+10]-y,v[c+11]-z)).normalize();
    if(this.material.mirrored)n.negate();
    this.shade(a,this.ids[a/STRIDE],n);this.shade(b,this.ids[b/STRIDE],n);this.shade(c,this.ids[c/STRIDE],n)
  }
  vertex(id,a=-1,b=-1){
    const f=this.info.render;
    let slot=id&(CACHE-1);
    if(slot*STRIDE===a||slot*STRIDE===b)slot=b<0?CACHE:CACHE+1;
    const i=slot*STRIDE;
    if(this.ids[slot]===id&&this.stamps[slot]===f.calls)return i;
    this.ids[slot]=id;this.stamps[slot]=f.calls;f.vertices++;
    const v=this.vertices,m=this.material,p=this.position;
    if(m.morph)m.mesh.getVertexPosition(id,p);
    else p.fromBufferAttribute(m.positions,id);
    p.applyMatrix4(m.matrix);
    const x=v[i+9]=p.x,y=v[i+10]=p.y,z=v[i+11]=p.z,e=this.vp.elements;
    v[i]=e[0]*x+e[4]*y+e[8]*z+e[12];
    v[i+1]=e[1]*x+e[5]*y+e[9]*z+e[13];
    v[i+2]=e[2]*x+e[6]*y+e[10]*z+e[14];
    v[i+3]=e[3]*x+e[7]*y+e[11]*z+e[15];
    this.codes[slot]=code(v,i);
    if(!m.flat){
      if(m.lit)this.normal.fromBufferAttribute(m.normals,id).applyNormalMatrix(this.normalMatrix);
      this.shade(i,id,this.normal)
    }
    if(m.map){
      const u=m.uv.getX(id),t=m.uv.getY(id),uv=m.uvMatrix.elements;
      v[i+7]=u*uv[0]+t*uv[3]+uv[6];v[i+8]=u*uv[1]+t*uv[4]+uv[7]
    }
    return i
  }
  draw(item){
    if(!this.prepare(item))return;
    const g=item.mesh.geometry,index=g.index,f=this.info.render;
    f.calls++;this.geometries.add(g);
    for(let i=item.start;i+2<item.end;i+=3){
      if(f.triangles>=this.maxTriangles){f.limit='triangles';return}
      f.triangles++;
      const ia=index?index.getX(i):i,ib=index?index.getX(i+1):i+1,ic=index?index.getX(i+2):i+2;
      if(Math.max(ia,ib,ic)>=g.attributes.position.count||Math.min(ia,ib,ic)<0){f.unsupported++;continue}
      const a=this.vertex(ia),b=this.vertex(ib,a),c=this.vertex(ic,a,b);
      triangle(this,a,b,c);
      if(f.limit)return
    }
  }
  // Static roots are a caller promise. Changes to static geometry, materials
  // or lighting need invalidate(). Camera and viewport changes are automatic.
  cacheStatic(roots,maxBytes=4*MiB){
    if(this.disposed)throw Error('Canvas renderer disposed');
    if(roots!=null&&(!Array.isArray(roots)||roots.length>this.maxNodes||roots.some(n=>!n?.isObject3D)))
      throw TypeError('Expected static Object3D roots');
    this.layer=roots?.length?{roots:new Set(roots),limit:integer(maxBytes,0,64*MiB,'cache bytes'),
      vp:new Matrix4(),ready:false,stable:false}:null;
    this.invalidate();return this
  }
  selectLayer(scene,hex){
    const layer=this.layer,f=this.info.render;
    if(!layer)return;
    const fits=this.width*this.height*8<=layer.limit;
    if(!fits||this.hitNodes||this.hitDraws||!this.fixedCalls){
      if(layer.ready)this.invalidate();
      layer.stable=false;f.cache=fits?'off':'over-budget';return
    }
    if(!layer.stable||layer.scene!==scene.id||layer.hex!==hex||
      layer.count!==this.fixedCalls||!layer.vp.equals(this.vp)){
      // Do not write a second image every frame during continuous camera motion.
      if(layer.ready)this.invalidate();
      layer.scene=scene.id;layer.hex=hex;layer.vp.copy(this.vp);layer.count=this.fixedCalls;
      layer.stable=true;f.cache='waiting';return
    }
    if(!layer.ready){this.invalid=true;f.cache='build';return}
    f.cache='hit';f.reusedTriangles=layer.triangles;f.reusedCalls=layer.calls
  }
  storeLayer(){
    const layer=this.layer,f=this.info.render;
    if(f.limit||f.missingMaps){f.cache='waiting';return}
    layer.pixels??=new Uint32Array(this.packed.length);
    layer.depth??=new Float32Array(this.depth.length);
    layer.pixels.set(this.packed);layer.depth.set(this.depth);
    layer.calls=f.calls;layer.triangles=f.triangles;
    layer.ready=true;f.cache='stored';
    // Future partial presentations cover moving geometry only.
    this.left=this.width;this.top=this.height;this.right=this.bottom=0
  }
  // Clear the previous coverage. Publish its union with this frame so moves
  // and disappearing meshes erase every old pixel, including depth-only spans.
  beginFrame(hex){
    const w=this.width,h=this.height,f=this.info.render;
    const color=this.pack(hex>>>16,(hex>>>8)&255,hex&255);
    this.full=!this.partial||this.invalid||this.lastHex!==hex;
    this.invalid=true;this.lastHex=hex;
    if(f.cache==='hit'){
      const layer=this.layer;
      if(this.full){
        this.depth.set(layer.depth);this.packed.set(layer.pixels);f.restoredPixels=w*h
      }else if(this.right>this.left&&this.bottom>this.top){
        for(let y=this.top;y<this.bottom;y++){
          const end=y*w+this.right;
          for(let i=y*w+this.left;i<end;i++){
            this.depth[i]=layer.depth[i];this.packed[i]=layer.pixels[i]
          }
        }
        f.restoredPixels=(this.right-this.left)*(this.bottom-this.top)
      }
    }else if(this.full){
      this.depth.fill(Infinity);this.packed.fill(color);f.clearedPixels=w*h
    }else if(this.right>this.left&&this.bottom>this.top){
      for(let y=this.top;y<this.bottom;y++){
        const start=y*w+this.left,end=y*w+this.right;
        this.depth.fill(Infinity,start,end);this.packed.fill(color,start,end)
      }
      f.clearedPixels=(this.right-this.left)*(this.bottom-this.top)
    }
    this.prevLeft=this.left;this.prevTop=this.top;this.prevRight=this.right;this.prevBottom=this.bottom;
    this.left=w;this.top=h;this.right=this.bottom=0
  }
  present(){
    const f=this.info.render;
    if(this.full){
      this.ctx.putImageData(this.image,0,0);f.presentedPixels=this.width*this.height
    }else{
      const x=Math.min(this.left,this.prevLeft),y=Math.min(this.top,this.prevTop);
      const w=Math.max(this.right,this.prevRight)-x,h=Math.max(this.bottom,this.prevBottom)-y;
      if(w>0&&h>0){this.ctx.putImageData(this.image,0,0,x,y,w,h);f.presentedPixels=w*h}
    }
    this.invalid=!this.partial
  }
  render(scene,camera){
    if(this.disposed)throw Error('Canvas renderer disposed');
    const start=performance.now();
    if(!this.width||this.width!==this.domElement.width||this.height!==this.domElement.height)
      this.setSize(this.pixelWidth,this.pixelHeight,false);
    this.frame++;this.reset();this.stamps.fill(0);
    const f=this.info.render;
    const background=scene.background?.isColor?scene.background:this.clearColor,hex=background.getHex();
    camera.updateWorldMatrix(true,false,true);
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.vp);
    try{
      this.collect(scene,camera);
      this.selectLayer(scene,hex);this.beginFrame(hex);
      const separate=f.cache==='build'||f.cache==='hit';
      if(f.cache==='build'){
        for(const item of this.queue)if(item.fixed){this.draw(item);if(f.limit)break}
        this.storeLayer()
      }
      if(!f.limit)for(const item of this.queue){
        if(!separate||!item.fixed)this.draw(item);
        if(f.limit)break
      }
      f.limit??=this.hitDraws?'draws':this.hitNodes?'nodes':null;
      this.present();
      if(f.limit&&this.layer)this.invalidate()
    }catch(error){
      this.invalidate();throw error
    }finally{
      this.info.memory.geometries=this.geometries.size;this.info.memory.textures=this.textures.cache.size;
      for(const item of this.queue)item.mesh=item.mat=null;
      this.queue.length=this.stack.length=0;this.geometries.clear();this.fixed.clear();
      const m=this.material;
      m.mesh=m.positions=m.colors=m.normals=m.map=m.uv=null;
      f.ms=performance.now()-start
    }
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.textures.clear();this.pool.length=0;this.layer=null;
    this.domElement.removeEventListener?.('contextrestored',this.invalidate);
    this.image=this.depth=this.packed=this.vertices=this.clip=this.stamps=this.ids=this.codes=null;
    this.encode=this.srgb=this.linear=this.material=null;
    this.info.memory.geometries=this.info.memory.textures=0
  }
}

// Explicit mode 'canvas' never probes WebGL. In auto mode a failed WebGL
// context request leaves the canvas available for the native 2D context.
export function createPortableStage({canvas,mode='auto',fps=0,qualityBias=1,cpu={},adaptive=true,...options}={}){
  if(!canvas)throw TypeError('Expected a canvas');
  let context=null;
  if(mode!=='canvas')try{
    context=canvas.getContext('webgl2',{alpha:options.opaque===false,antialias:!!options.antialias,
      stencil:false,powerPreference:options.powerPreference||'high-performance'})
  }catch{/* Rendering may be disabled by browser policy. */}
  const caps=features(canvas,{context}),profile=chooseProfile(caps,{mode,fps,qualityBias});
  const settings={minScale:profile.minScale,maxScale:profile.maxScale,maxPixels:profile.maxPixels,
    ...options,canvas,fps:profile.fps,adaptive};
  if(profile.name!=='canvas')return {backend:'webgl2',caps,profile,stage:new Stage(settings)};
  const renderer=new CanvasRenderer({maxTextureSize:profile.textureSize,maxTextureBytes:profile.assetBytes/4,
    ...cpu,canvas,maxPixels:settings.maxPixels});
  const stage=new Stage({...settings,renderer,adaptive:false,measure:false,opaqueSort:undefined});
  stage.own(renderer);
  if(adaptive){
    const budget=new CanvasBudget({fps:1000/stage.budget.ms,minScale:stage.budget.min,maxScale:stage.budget.max,scale:stage.budget.scale});
    stage.use(()=>{
      const view=renderer.info.render;
      if(!view.frame)return;
      if(budget.scale!==stage.budget.scale)budget.reset(stage.budget.scale);
      const next=budget.sample(view.ms);
      if(next!==stage.budget.scale)stage.quality(next,false)
    })
  }
  return {backend:'canvas',caps,profile,stage}
}
