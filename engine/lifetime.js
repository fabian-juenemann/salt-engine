import {MiB} from './math.js';
import {compileForTarget} from './context.js';

function each(value,take){
  if(Array.isArray(value)){for(let i=0;i<value.length;i++)take(value[i])}
  else if(value)take(value)
}
function values(object,take){
  for(const key in object)if(Object.hasOwn(object,key))take(object[key])
}
// Resources may be referenced by several meshes, uniforms and shadow passes.
function visit(root,cb){
  const done=new Set();
  function take(type,o){
    if(!o||done.has(o))return false;
    done.add(o);cb(type,o);return true
  }
  const tex=t=>{if(t?.isTexture)take(3,t)};
  const uniform=u=>each(u?.value,tex);
  const material=m=>{
    if(!take(2,m))return;
    values(m,tex);
    if(m.uniforms)values(m.uniforms,uniform)
  };
  root.traverse(o=>{
    if(o.isScene){
      tex(o.background);tex(o.environment);
      if(o.overrideMaterial)material(o.overrideMaterial)
    }
    if(o.isInstancedMesh){take(4,o);tex(o.morphTexture)}
    if(o.skeleton){take(5,o.skeleton);tex(o.skeleton.boneTexture)}
    take(1,o.geometry);each(o.material,material);
    if(o.customDepthMaterial)material(o.customDepthMaterial);
    if(o.customDistanceMaterial)material(o.customDistanceMaterial)
  })
}
const channels={1021:1,1026:1,1028:1,1029:1,1030:2,1031:2,1022:3,1032:3};
const packed={1017:2,1018:2,1020:4,35902:4,35899:4},component={1011:2,1012:2,1013:4,1014:4,1015:4,1016:2};
// Thin maps, array layers and 3D mips have different size ratios. Explicit
// compressed levels carry their own byte counts.
function imageBytes(i,pixel,volume,generate){
  if(!i)return 0;
  if(Array.isArray(i)){
    let n=0;for(const image of i)n+=imageBytes(image,pixel,volume,generate);return n
  }
  if(i.mipmaps?.length)return imageBytes(i.mipmaps,pixel,volume,false);
  if(i.image)return imageBytes(i.image,pixel,volume,generate);
  let w=i.videoWidth||i.width||1,h=i.videoHeight||i.height||1,d=i.depth||1;
  let n=i.data?.byteLength??(w*h*d*pixel);
  if(generate)while(w>1||h>1||(volume&&d>1)){
    w=Math.max(1,w>>1);h=Math.max(1,h>>1);if(volume)d=Math.max(1,d>>1);
    n+=w*h*d*pixel
  }
  return n
}
export function textureBytes(t){
  if(!t?.isTexture)return 0;
  const pixel=packed[t.type]||(channels[t.format]||4)*(component[t.type]||1);
  if(t.mipmaps?.length){
    const base=t.isCubeTexture?imageBytes(t.image,pixel,false,false):0;
    return base+imageBytes(t.mipmaps,pixel,t.isData3DTexture,false)
  }
  return imageBytes(t.image,pixel,t.isData3DTexture,t.generateMipmaps)
}
// Counts unique attribute views and image sources, not driver allocations or referenced JS heaps.
export function memoryOf(root){
  const arrays=new Map(),textures=new Set();let materials=0,geometry=0,images=0;
  function attr(a){
    const ar=a?.data?.array??a?.array;if(!ar?.buffer)return;
    let ranges=arrays.get(ar.buffer);if(!ranges)arrays.set(ar.buffer,ranges=[]);
    ranges.push([ar.byteOffset,ar.byteOffset+ar.byteLength])
  }
  const morph=l=>l.forEach(attr);
  visit(root,(kind,r)=>{
    if(kind===1){attr(r.index);values(r.attributes,attr);values(r.morphAttributes,morph)}
    else if(kind===4){attr(r.instanceMatrix);attr(r.instanceColor)}
    else if(kind===2)materials++;
    else if(kind===3&&!textures.has(r.source)){textures.add(r.source);images+=textureBytes(r)}
  });
  for(const ranges of arrays.values()){
    let end=0;
    for(const [a,b] of ranges.sort((x,y)=>x[0]-y[0])){geometry+=Math.max(0,b-Math.max(a,end));end=Math.max(b,end)}
  }
  return {geometry,images,total:geometry+images,textures:textures.size,materials}
}
export function disposeTree(root,{maps=true,material=true,geometry=true,detach=true,closeImages=false}={}){
  const closed=closeImages?new Set():null;
  // A listener can throw. Finish independent releases and surface the first failure.
  let failure;
  const close=img=>{
    if(img?.close&&!closed.has(img)){
      closed.add(img);
      try{img.close()}catch(error){failure??={error}}
    }
  };
  visit(root,(kind,r)=>{
    if((kind===1&&!geometry)||(kind===2&&!material)||(kind===3&&!maps))return;
    if(kind===3&&closed)each(r.image,close);
    try{r.dispose?.()}catch(error){failure??={error}}
  });
  if(detach)try{root.removeFromParent()}catch(error){failure??={error}}
  if(failure)throw failure.error
}
const canceled=()=>new DOMException('Released','AbortError');
function sizeOf(bytes,value){
  const n=typeof bytes==='function'?bytes(value):bytes;
  if(!Number.isFinite(n)||n<0||n>Number.MAX_SAFE_INTEGER)throw RangeError('Resource cost must be a non-negative number of bytes');
  return Math.ceil(n)
}
export class BudgetError extends RangeError{}

// A pending entry is charged until its loader settles, including loaders ignoring
// AbortSignal. No other request may spend those bytes while the old job is alive.
export class AssetPool{
  constructor({bytes=48*MiB,dispose=x=>x?.dispose?.(),strict=false,maxIdleBytes=bytes}={}){
    this.limit=sizeOf(bytes);this.maxIdleBytes=Math.min(this.limit,sizeOf(maxIdleBytes));
    this.strict=strict;this.used=0;this.reserved=0;this.pending=0;
    this.items=new Map();this.idle=new Map();this.idleBytes=0;this.drop=dispose;this.closed=false;
    this.hits=this.misses=this.evictions=this.peak=this.peakCommitted=0
  }
  get available(){return Math.max(0,this.limit-this.used-this.reserved)}
  get reclaimable(){return Math.max(0,this.limit-this.used-this.reserved+this.idleBytes)}
  has(key){return !!this.items.get(key)?.loaded}
  peek(key){return this.items.get(key)?.value}
  // A loaded value can become smaller, for example a picture that turns into blocks.
  shrink(key,bytes){
    const it=this.items.get(key),less=it?.loaded?it.bytes-sizeOf(bytes):0;
    if(!(less>0))return false;
    it.bytes-=less;this.used-=less;
    if(this.idle.has(key))this.idleBytes-=less;
    return true
  }
  makeRoom(n){
    if(this.used+this.reserved+n-this.idleBytes>this.limit)return false;
    this.trim(this.limit-this.reserved-n);
    return this.used+this.reserved+n<=this.limit
  }
  _reserve(it,n,key){
    const delta=n-it.claim;
    if(this.strict&&delta>0){
      const room=this.makeRoom(delta);
      // Disposing an idle entry can synchronously close the pool or acquire
      // this same key. Resolve the new owner before committing a fresh claim.
      if(!it.started&&(this.closed||this.items.has(key)))return false;
      if(!room){
        const fmt=b=>(b/MiB).toFixed(1)+' MiB';
        const label=key!==undefined?` while acquiring '${key}'`:'';
        throw new BudgetError(`Resource budget exceeded${label} (needs ${fmt(delta)}, only ${fmt(this.reclaimable)} of ${fmt(this.limit)} free). Increase options.bytes or lower resolution.`)
      }
    }
    this.reserved+=delta;it.claim=n;
    this.peakCommitted=Math.max(this.peakCommitted,this.used+this.reserved);
    return true
  }
  _end(it){
    if(!it.pending)return;
    this.reserved-=it.claim;it.claim=0;it.pending=false;this.pending--
  }
  _pin(key,it){if(this.idle.delete(key))this.idleBytes-=it.bytes}
  _forget(key,it){
    if(this.items.get(key)!==it)return;
    this.items.delete(key);this._pin(key,it);
    if(it.loaded){
      this.used-=it.bytes;const value=it.value;it.loaded=false;it.value=undefined;this.drop(value)
    }else{
      if(!it.started)this._end(it);
      it.abort.abort()
    }
  }
  async _load(key,it,load,bytes,prepare){
    const signal=it.abort.signal;
    let value,owned=false;
    try{
      if(signal.aborted)throw canceled();
      it.started=true;value=await load(signal);owned=true;
      if(signal.aborted)throw canceled();
      const n=sizeOf(bytes??(this.strict?(value?.byteLength??it.claim):0),value);
      if(signal.aborted)throw canceled();
      this._reserve(it,n);
      if(prepare){
        // Eviction above can synchronously trigger a release in user code.
        if(signal.aborted)throw canceled();
        await prepare(value,signal)
      }
      if(signal.aborted)throw canceled();
      this._end(it);it.bytes=n;it.loaded=true;it.value=value;this.used+=n;owned=false;
      this.peak=Math.max(this.used,this.peak);this.trim();
      if(!it.loaded)throw canceled();
      return value
    }catch(error){
      this._end(it);this._forget(key,it);
      if(owned)this.drop(value);
      throw error
    }
  }
  acquire(key,load,bytes,estimate,prepare){
    if(this.closed)throw Error('Pool is closed');
    let it=this.items.get(key);
    if(!it){
      if(typeof load!=='function')throw TypeError('Expected a resource loader');
      const known=typeof bytes==='number';
      if(!known&&bytes!=null&&typeof bytes!=='function')throw TypeError('Expected a size or a sizing function');
      let claim=Math.max(known?sizeOf(bytes):0,sizeOf(estimate??0));
      // Without a bound, serialize discovery in the remaining reclaimable budget.
      // An explicit numeric zero means that the payload is genuinely free.
      if(this.strict&&!known&&!claim){
        claim=this.reclaimable;
        if(!claim)throw new BudgetError('No room to measure an unknown resource')
      }
      it={refs:0,bytes:0,claim:0,abort:new AbortController(),loaded:false,pending:true,started:false};
      if(!this._reserve(it,claim,key))return this.acquire(key,load,bytes,estimate,prepare);
      this.pending++;this.misses++;
      this.items.set(key,it);
      it.promise=Promise.resolve().then(()=>this._load(key,it,load,bytes,prepare));
      it.promise.catch(()=>{}); // Released leases need not await cancellation.
    }else{this._pin(key,it);this.hits++}
    it.refs++;let released=false;
    return {get value(){return it.value},get loaded(){return it.loaded},ready:it.promise,
      release:()=>{
        if(released)return;released=true;it.refs--;
        if(!it.refs&&this.items.get(key)===it){
          if(!it.loaded)this._forget(key,it);
          else{this.idle.set(key,it);this.idleBytes+=it.bytes;this.trim()}
        }
      }}
  }
  trim(target=this.limit){
    if(this.used<=target&&this.idleBytes<=this.maxIdleBytes&&(this.maxIdleBytes||!this.idle.size))return;
    let failure;
    for(const [k,it] of this.idle){
      if(this.used<=target&&this.idleBytes<=this.maxIdleBytes&&this.maxIdleBytes)break;
      try{this._forget(k,it)}catch(error){failure??={error}}
      this.evictions++
    }
    if(failure)throw failure.error
  }
  report(){
    return {limit:this.limit,used:this.used,reserved:this.reserved,peak:this.peak,count:this.items.size,
      idle:this.idle.size,idleBytes:this.idleBytes,protectedBytes:this.used-this.idleBytes,pending:this.pending,
      peakCommitted:this.peakCommitted,hits:this.hits,misses:this.misses,evictions:this.evictions}
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;let failure;
    for(const [k,it] of this.items)try{this._forget(k,it)}catch(error){failure??={error}}
    if(failure)throw failure.error
  }
}

/*!
 * Adapted from https://github.com/Kevin-Liu-01/Claude-of-Tanks/blob/87a56ad799107d7dfd6e1bd369638502dc5ff187/src/engine/textureUploadStaging.ts
 * MIT License
 * Copyright (c) 2026 Kevin B. Liu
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
// Include maps injected by a compiled onBeforeCompile callback. Framebuffer
// attachments belong to their render targets and cannot be staged separately.
export function resourceTextures(renderer,root){
  const textures=new Set();
  const add=t=>{
    if(t?.isTexture&&!t.isRenderTargetTexture&&!t.isDepthTexture&&!t.isFramebufferTexture)textures.add(t)
  };
  const uniform=u=>each(u?.value,add);
  visit(root,(kind,r)=>{
    if(kind===3)add(r);
    else if(kind===2&&renderer.properties?.has?.(r)){
      const u=renderer.properties.get(r).uniforms;
      if(u)values(u,uniform)
    }
  });
  return textures
}
// Hidden tabs can suspend frame callbacks indefinitely. Stop waiting on abort
// so the caller can release a reservation even before the next visible frame.
function uploadFrame(signal){
  return new Promise((resolve,reject)=>{
    const handle=requestAnimationFrame(()=>{
      signal?.removeEventListener('abort',stop);resolve()
    });
    function stop(){cancelAnimationFrame(handle);reject(signal.reason)}
    signal?.addEventListener('abort',stop,{once:true})
  })
}
// Compile the actual material variants, then stage distinct image uploads.
// Keep renderer-owned attachments out of the upload path.
export async function warmResources(renderer,root,{camera,scene,signal,target,maxUploads=2,budgetMs=2,yieldFrame}={}){
  if(!(maxUploads>=1&&budgetMs>=0))throw RangeError('Expected positive upload count and non-negative slice');
  signal?.throwIfAborted();
  const start=performance.now();
  if(camera)await compileForTarget(renderer,root,camera,scene,target);
  signal?.throwIfAborted();
  const textures=resourceTextures(renderer,root);
  let count=0,yields=0,maxMs=0,slice=performance.now();
  for(const texture of textures){
    if(count&&(count>=maxUploads||performance.now()-slice>=budgetMs)){
      signal?.throwIfAborted();
      await (yieldFrame?yieldFrame():uploadFrame(signal));yields++;count=0;slice=performance.now()
    }
    signal?.throwIfAborted();
    const before=performance.now();renderer.initTexture(texture);
    maxMs=Math.max(maxMs,performance.now()-before);count++
  }
  signal?.throwIfAborted();
  return {textures:textures.size,yields,maxMs,totalMs:performance.now()-start}
}
