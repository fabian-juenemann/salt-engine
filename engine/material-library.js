import {MeshStandardMaterial,Texture,RepeatWrapping,SRGBColorSpace,NoColorSpace} from 'three';
import {AssetPool,BudgetError} from './lifetime.js';
import {MiB} from './math.js';
const order=['color','normal','arm'];
function cacheKey(entry,size){
  const native=Math.max(...order.map(k=>Math.max(entry.maps[k].width,entry.maps[k].height)));
  return entry.id+'@'+Math.min(size,native)
}
// GPU storage estimate for RGBA8 and the complete rectangular mip chain.
export function materialSize(entry,limit=1024){
  if(!Number.isSafeInteger(limit)||limit<1)throw RangeError('Bad material size limit');
  let bytes=0;
  const maps={};
  for(const key of order){
    const src=entry?.maps?.[key];
    if(!src||!Number.isInteger(src.width)||!Number.isInteger(src.height)||!(src.width>0&&src.height>0&&src.width<=16384&&src.height<=16384))throw Error('Missing or invalid map '+key);
    const scale=Math.min(1,limit/Math.max(src.width,src.height));
    let w=Math.max(1,Math.round(src.width*scale)),h=Math.max(1,Math.round(src.height*scale));
    maps[key]={width:w,height:h};
    for(;;){
      bytes+=w*h*4;if(w===1&&h===1)break;
      w=Math.max(1,w>>1);h=Math.max(1,h>>1)
    }
  }
  return {bytes,maps}
}
async function pixels(blob,{width,height},signal){
  signal.throwIfAborted();
  if(typeof createImageBitmap==='function'){
    try{
      const data=await createImageBitmap(blob,{imageOrientation:'flipY',premultiplyAlpha:'none',colorSpaceConversion:'none',
        resizeWidth:width,resizeHeight:height,resizeQuality:'high'});
      if(data.width===width&&data.height===height)return data;
      data.close()
    }catch(error){if(typeof Image==='undefined')throw error}
  }
  signal.throwIfAborted();
  const image=new Image(),url=URL.createObjectURL(blob);
  try{
    image.src=url;await image.decode();signal.throwIfAborted();
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d');ctx.translate(0,height);ctx.scale(1,-1);ctx.imageSmoothingQuality='high';
    ctx.drawImage(image,0,0,width,height);return canvas
  }finally{URL.revokeObjectURL(url)}
}
function releaseImage(image){
  if(image.close)image.close();
  else if(image.tagName==='CANVAS')image.width=image.height=0
}
const armCode=`
  vec3 layerData=texture2D(ormMap,uv0).rgb;
  ao*=mix(1.,layerData.r,ormStrength.x*ormBlend);
  rough=mix(rough,layerData.g*ormStrength.y,ormBlend);
  metal=mix(metal,layerData.b*ormStrength.z,ormBlend);
`;
export class MaterialLibrary{
  static async open(url,{signal,...options}={}){
    const r=await fetch(url,{signal});
    if(!r.ok)throw Error('Cannot open material library '+r.status);
    return new MaterialLibrary(await r.json(),r.url,options)
  }
  constructor(catalog,url,{bytes=96*MiB,idleBytes=bytes,strict=true,anisotropy=8,parallel=3}={}){
    if(catalog?.version!==1||!Array.isArray(catalog.entries))throw TypeError('Expected material catalog v1');
    if(!Number.isInteger(parallel)||parallel<1||parallel>32)throw RangeError('Bad map concurrency');
    if(!Number.isFinite(anisotropy)||anisotropy<1)throw RangeError('Bad anisotropy');
    this.base=new URL('.',url);this.entries=new Map();this.anisotropy=anisotropy;
    this.parallel=parallel;this.busy=this.peakBusy=0;this.waiting=new Set();this.slots=new Set();
    for(const entry of catalog.entries){
      if(typeof entry?.id!=='string'||!entry.id.trim()||this.entries.has(entry.id))throw Error('Invalid material ID');
      materialSize(entry);for(const k of order)this.url(entry.maps[k].file);
      if(entry.preview!==undefined)this.url(entry.preview);
      this.entries.set(entry.id,entry)
    }
    this.pool=new AssetPool({bytes,strict,maxIdleBytes:idleBytes});this.idleLimit=this.pool.maxIdleBytes
  }
  url(file){
    if(typeof file!=='string'||!/^[-\w]+\.(?:png|webp|jpe?g|avif)$/i.test(file))throw Error('Expected local map file');
    return new URL(file,this.base).href
  }
  // Keep the permit until the decoder actually returns. Ignoring a stale bitmap
  // does not cancel native decoding, even if the network request was aborted.
  async _job(signal,task){
    signal.throwIfAborted();
    if(this.busy<this.parallel)this.peakBusy=Math.max(this.peakBusy,++this.busy);
    else await new Promise((resolve,reject)=>{
      const resume=()=>{signal.removeEventListener('abort',cancel);resolve()};
      const cancel=()=>{this.waiting.delete(resume);reject(signal.reason)};
      this.waiting.add(resume);
      signal.addEventListener('abort',cancel,{once:true})
    });
    try{signal.throwIfAborted();return await task()}
    finally{
      const next=this.waiting.values().next().value;
      if(next){this.waiting.delete(next);next()}
      else this.busy--
    }
  }
  acquire(id,size=1024){
    const entry=this.entries.get(id);
    if(!entry)throw RangeError('Unknown material '+id);
    const cost=materialSize(entry,size);
    try{
      return this.pool.acquire(cacheKey(entry,size),async parent=>{
      const group=new AbortController(),signal=group.signal,maps={};
      const cancel=()=>group.abort(parent.reason);
      parent.addEventListener('abort',cancel,{once:true});
      const dispose=()=>{
        for(const t of Object.values(maps)){t.dispose();releaseImage(t.image)}
      };
      // Discard completed siblings immediately. A native decoder may still be
      // running, so its job permit and the shared reservation remain charged.
      signal.addEventListener('abort',dispose,{once:true});
      const load=key=>this._job(signal,async()=>{
        try{
          const file=entry.maps[key],r=await fetch(this.url(file.file),{signal,redirect:'error'});
          if(!r.ok)throw Error('Missing '+key+' map for '+id+' ('+r.status+')');
          const image=await pixels(await r.blob(),cost.maps[key],signal);
          if(signal.aborted){releaseImage(image);throw signal.reason}
          const t=maps[key]=new Texture(image);
          t.name=id+' '+key;t.flipY=false;t.anisotropy=this.anisotropy;t.wrapS=t.wrapT=RepeatWrapping;
          t.colorSpace=key==='color'?SRGBColorSpace:NoColorSpace;t.needsUpdate=true
        }catch(error){group.abort(error);throw error}
      });
      await Promise.allSettled(order.map(load));
      parent.removeEventListener('abort',cancel);
      signal.removeEventListener('abort',dispose);
      signal.throwIfAborted();
      // Active maps keep their sources for context restoration until eviction.
      return {
        maps,entry,bytes:cost.bytes,dispose,
        options({arm=1,occlusion=1,roughness=1,metalness=1,uniforms={},fragmentHeader='',coat='',...extras}={}){
          return {...extras,map:maps.color,normalMap:maps.normal,
            fragmentHeader:'uniform sampler2D ormMap; uniform vec3 ormStrength; uniform float ormBlend;\n'+fragmentHeader,
            coat:armCode+coat,uniforms:{...uniforms,ormMap:{value:maps.arm},ormBlend:{value:arm},
              ormStrength:{value:new Float32Array([occlusion,roughness,metalness])}}}
        },
        surface(light,options){return light.surface(this.options(options))}
      }
      },cost.bytes)
    }catch(error){
      if(error instanceof BudgetError){
        const fmt=b=>(b/MiB).toFixed(1)+' MiB';
        throw new BudgetError(
          `MaterialLibrary budget exceeded while acquiring '${id}' at ${size}px ` +
          `(needs ${fmt(cost.bytes)}, only ${fmt(this.pool.reclaimable)} of ${fmt(this.pool.limit)} free). ` +
          `Rule of thumb: ~16.8 MiB per 1024px set, ~4.2 MiB per 512px set. Increase options.bytes or lower resolution.`
        );
      }
      throw error;
    }
  }
  // A slot owns one stable ShaderMaterial. Rebinding three samplers avoids
  // re-compilation and updates every mesh sharing the slot in one turn.
  slot(light,{renderer,settleMs=0,...options}={}){
    if(this.pool.closed)throw Error('Library is closed');
    const library=this,draining=new Set();
    let active=null,pending=null,material=null,closed=false,revision=0;
    const slot={
      get active(){return active?.lease.value??null},
      get material(){return material},
      get size(){return active?.size??0},
      get loading(){return !!pending},
      cancel(){
        if(!pending)return;
        const request=pending;pending=null;
        if(request.resume){clearTimeout(request.timer);request.resume()}
        request.retry?.();
        if(request.lease){
          const {ready,loaded}=request.lease;
          if(!loaded&&!draining.has(ready)){
            // One callback per draining load. Repeated Promise.race calls would
            // leave a reaction per superseded request on the slowest decoder.
            const settled=()=>{draining.delete(ready);pending?.retry?.()};
            draining.add(ready);ready.then(settled,settled)
          }
          request.lease.release()
        }
      },
      async select(id,size=1024,delay=settleMs){
        if(closed)throw Error('Material slot is closed');
        if(!Number.isFinite(delay)||delay<0||delay>60000)throw RangeError('Bad selection delay');
        if(pending&&pending.id===id&&pending.size===size){
          const shared=pending;
          // A synchronous eviction listener can run before load() returns.
          if(!shared.ready)await Promise.resolve();
          return shared.ready
        }
        const serial=++revision;
        slot.cancel();
        // An abort listener may have started a newer selection during release.
        if(closed||serial!==revision)return null;
        if(active&&active.id===id&&active.size===size)return active.lease.value;
        const request=pending={id,size};
        const load=async()=>{
          // A short, optional pause on a cache miss skips work while scrubbing.
          // The first visible sample and cached returns are always immediate.
          const entry=library.entries.get(id);
          if(active&&delay&&entry&&!library.pool.has(cacheKey(entry,size))){
            await new Promise(resolve=>{
              request.resume=resolve;request.timer=setTimeout(resolve,delay)
            });
            request.resume=null;request.timer=null;
            if(pending!==request)return null
          }
          // A canceled native decode still occupies its reservation. Retry only
          // while one of our own canceled loads can return capacity.
          for(;;){
            try{request.lease=library.acquire(id,size);break}
            catch(error){
              if(pending!==request)return null;
              if(!(error instanceof BudgetError)||!draining.size)throw error;
              await new Promise(resolve=>{request.retry=resolve});
              request.retry=null;
              if(pending!==request)return null
            }
          }
          // Acquire may evict a texture whose dispose listener canceled us
          // before the new lease was assigned to the request.
          if(pending!==request){request.lease.release();return null}
          const value=await request.lease.ready;
          if(pending!==request)return null;
          if(renderer)for(const key of order){
            renderer.initTexture(value.maps[key]);
            if(pending!==request)return null
          }
          if(!material)material=value.surface(light,options);
          else{
            const u=material.uniforms;
            u.paintMap.value=value.maps.color;u.saltNormal.value=value.maps.normal;u.ormMap.value=value.maps.arm
          }
          const old=active;active=request;pending=null;
          old?.lease.release();
          return value
        };
        return request.ready=load().catch(error=>{
          if(pending!==request)return null;
          slot.cancel();throw error
        })
      },
      dispose(){
        if(closed)return;
        closed=true;slot.cancel();material?.dispose();material=null;
        active?.lease.release();active=null;library.slots.delete(slot)
      }
    };
    this.slots.add(slot);return slot
  }
  async createMaterial(id,size=1024,{repeat=null,roughness=1,metalness=1,aoMapIntensity=1,...rest}={}){
    const lease=this.acquire(id,size);
    const sample=await lease.ready;
    const prep=tex=>{
      if(!repeat)return tex;
      const c=tex.clone();
      c.wrapS=c.wrapT=RepeatWrapping;
      c.repeat.set(Array.isArray(repeat)?repeat[0]:repeat,Array.isArray(repeat)?(repeat[1]??repeat[0]):repeat);
      c.needsUpdate=true;
      return c;
    };
    const color=prep(sample.maps.color),normal=prep(sample.maps.normal),arm=prep(sample.maps.arm);
    const mat=new MeshStandardMaterial({map:color,normalMap:normal,aoMap:arm,roughnessMap:arm,metalnessMap:arm,aoMapIntensity,roughness,metalness,...rest});
    const origDispose=mat.dispose.bind(mat);
    mat.dispose=()=>{
      if(repeat){color.dispose();normal.dispose();arm.dispose()}
      lease.release();
      origDispose();
    };
    return mat;
  }
  report(){
    const pool=this.pool;
    return {...pool.report(),pinned:pool.used-pool.idleBytes,idleBytes:pool.idleBytes,idleLimit:this.idleLimit,
      parallel:this.parallel,busy:this.busy,peakBusy:this.peakBusy,queued:this.waiting.size}
  }
  dispose(){for(const slot of this.slots)slot.dispose();this.pool.dispose()}
}
