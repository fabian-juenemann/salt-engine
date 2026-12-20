import {Texture,RepeatWrapping,SRGBColorSpace,RedFormat,RGFormat,RGBAFormat,UnsignedByteType} from 'three';
import {AssetPool,textureBytes} from './lifetime.js';

export function mipBytes(width,height){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>16384||height>16384)
   throw RangeError('Image dimensions must be integers in 1..16384');
 return textureBytes({isTexture:true,generateMipmaps:true,image:{width,height}})
}
// A custom decoder can share pixels between texture views. The owner is
// the original decode result even if the caller replaces texture.image.
const originals=new WeakMap(),pixelUsers=new WeakMap();
function ownTexture(pixels){
 const map=new Texture(pixels);
 originals.set(map,pixels);
 pixelUsers.set(pixels,(pixelUsers.get(pixels)??0)+1);
 return map
}
function drop(map){
 const pixels=originals.get(map);
 originals.delete(map);
 try{map.dispose()}finally{
   const left=pixelUsers.get(pixels)-1;
   if(left)pixelUsers.set(pixels,left);
   else{
     pixelUsers.delete(pixels);
     if(pixels.close)pixels.close();
     else if(pixels.tagName==='CANVAS')pixels.width=pixels.height=0
   }
 }
}
async function fetchBlob(path,signal){
 signal.throwIfAborted();
 const response=await fetch(path,{signal});
 signal.throwIfAborted();
 if(!response.ok)throw Error('Image fetch '+response.status+' for '+path);
 const blob=await response.blob();
 signal.throwIfAborted();
 return blob
}

// Keep compressed bytes only for explicitly pinned previews. Views of
// different sizes can share a pending request, with independent cancellation.
// The cap applies to retained bytes. An oversized download can still decode.
class PreviewSources{
 owners=new Map();bytes=0;
 constructor(limit){
   this.pool=new AssetPool({bytes:limit,maxIdleBytes:0})
 }
 pin(path){
   let owner=this.owners.get(path);
   if(!owner)this.owners.set(path,owner={refs:0,source:null});
   owner.refs++;
   return ()=>{
     if(!owner)return;
     if(!--owner.refs){
       this.owners.delete(path);
       if(owner.source){
         this.bytes-=owner.source.value.size;
         owner.source.release();owner.source=null
       }
     }
     owner=null
   }
 }
 async load(path,signal){
   const owner=this.owners.get(path);
   if(!owner)return fetchBlob(path,signal);
   signal.throwIfAborted();
   const source=this.pool.acquire(path,s=>fetchBlob(path,s),blob=>blob.size);
   let cancel,released=false;
   try{
     // Another view can still be waiting on this fetch. Give back the
     // cancelled view's decode lane and reservation independently.
     const blob=await new Promise((resolve,reject)=>{
       cancel=()=>{released=true;source.release();reject(signal.reason)};
       signal.addEventListener('abort',cancel,{once:true});
       source.ready.then(resolve,reject)
     });
     signal.throwIfAborted();
     if(!owner.source&&owner.refs&&this.bytes+blob.size<=this.pool.limit){
       this.bytes+=blob.size;
       owner.source=source
     }
     return blob
   }finally{
     signal.removeEventListener('abort',cancel);
     if(!released&&owner.source!==source)source.release()
   }
 }
 dispose(){
   for(const owner of this.owners.values())owner.source=null;
   this.owners.clear();this.bytes=0;
   this.pool.dispose()
 }
}

let probeFactory,flipProbe;
// Some implementations accept the option but ignore it. Share the result
// across all banks and upload queues using this bitmap implementation.
export function probeBitmapFlipY(){
 const factory=globalThis.createImageBitmap;
 if(typeof factory!=='function')return Promise.resolve(false);
 if(factory===probeFactory)return flipProbe;
 probeFactory=factory;
 return flipProbe=(async()=>{
   const makeCanvas=()=>{
     if(typeof OffscreenCanvas==='function')return new OffscreenCanvas(1,2);
     if(typeof document!=='undefined'){const c=document.createElement('canvas');c.width=1;c.height=2;return c}
   };
   let bitmap;
   try{
     const src=makeCanvas(),dst=makeCanvas();
     const s=src?.getContext('2d'),d=dst?.getContext('2d');
     if(!s||!d)return false;
     s.fillStyle='#ff0000';s.fillRect(0,0,1,1);
     s.fillStyle='#0000ff';s.fillRect(0,1,1,1);
     bitmap=await createImageBitmap(src,{imageOrientation:'flipY'});
     d.drawImage(bitmap,0,0);
     const px=d.getImageData(0,0,1,1).data;
     return px[2]>px[0]
   }catch{return false}
   finally{bitmap?.close()}
 })()
}

function hasDOMDecoder(){
 return typeof Image==='function'&&typeof document!=='undefined'
}

// createImageBitmap has no cancellation handle. Free the lane for a new
// destination, but allow only one abandoned native decode beyond the queue
// limit. Further cancellations wait for a result before handing on a lane.
function queuedBitmap(work,signal,abandoned){
 return new Promise((resolve,reject)=>{
   let detached=false;
   const detach=()=>{if(!detached){detached=true;reject(signal.reason)}};
   const abort=()=>{
     abandoned.add(detach);
     if(abandoned.size===1)detach()
   };
   if(signal.aborted)abort();
   else signal.addEventListener('abort',abort,{once:true});
   const current=()=>{
     signal.removeEventListener('abort',abort);
     if(!signal.aborted)return true;
     abandoned.delete(detach);
     if(detached)abandoned.values().next().value?.();
     else detach();
     return false
   };
   Promise.resolve(work).then(bitmap=>{
     if(current())resolve(bitmap);
     else bitmap?.close?.()
   },error=>{if(current())reject(error)})
 })
}

async function decode(blob,width,height,signal,abandoned){
 if(typeof createImageBitmap==='function'){
   try{
     const work=createImageBitmap(blob,bitmapOptions(width,height));
     const bitmap=await (abandoned?queuedBitmap(work,signal,abandoned):work);
     if(bitmap.width===width&&bitmap.height===height)return bitmap;
     bitmap.close()
   }catch(e){if(signal.aborted||!hasDOMDecoder())throw e}
 }
 return decodeCanvas(blob,width,height,signal)
}

async function decodeCanvas(blob,width,height,signal){
 signal.throwIfAborted();
 if(!hasDOMDecoder())throw Error('No compatible image decoder');
 const image=new Image(),url=URL.createObjectURL(blob);
 let cancel,canvas,complete=false;
 try{
   // decode() can outlive a navigation. Release this lane even when the
   // browser leaves an abandoned decode pending.
   await new Promise((resolve,reject)=>{
     cancel=()=>reject(signal.reason);
     signal.addEventListener('abort',cancel,{once:true});
     if(typeof image.decode==='function'){
       image.src=url;image.decode().then(resolve,reject)
     }else{
       image.onload=resolve;image.onerror=()=>reject(Error('Image load failed'));image.src=url
     }
   });
   signal.throwIfAborted();
   canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
   const d=canvas.getContext('2d');
   if(!d)throw Error('Canvas 2D context unavailable');
   d.imageSmoothingQuality='high';
   d.transform(1,0,0,-1,0,height);d.drawImage(image,0,0,width,height);
   complete=true;return canvas
 }finally{
   signal.removeEventListener('abort',cancel);
   image.onload=image.onerror=null;image.removeAttribute?.('src');
   URL.revokeObjectURL(url);
   if(canvas&&!complete)canvas.width=canvas.height=0
 }
}

function bitmapOptions(width,height){
 return {resizeWidth:width,resizeHeight:height,resizeQuality:'high',
   imageOrientation:'flipY',premultiplyAlpha:'none',colorSpaceConversion:'none'}
}

// A cube can repeat a face. Cloned textures can also request the same image
// concurrently. Only retain the temporary bitmap until the last upload ends.
const uploads=new WeakMap();
function borrowBitmap(image,options){
 let views=uploads.get(image);
 if(!views)uploads.set(image,views=new Map());
 const url=image.currentSrc||image.src;
 const key=JSON.stringify([options.imageOrientation,options.premultiplyAlpha,url]);
 let job=views.get(key);
 if(!job){
   // A synchronous error from createImageBitmap must also become a rejection.
   const ready=(async()=>createImageBitmap(image,options))();
   job={ready,refs:0,url,release(){
     if(--job.refs)return;
     views.delete(key);
     // Another face may have rejected before this decode even finished.
     ready.then(bitmap=>bitmap.close(),()=>{})
   }};
   views.set(key,job)
 }
 job.refs++;
 return job
}

// Keep the HTML images as the durable source for context restoration. Only
// replace them during the synchronous upload, preserving a shared Source.
export async function uploadViaImageBitmap(stage,texture,{allowFlipY=false,cancelled,signal}={}){
 const stopped=()=>stage.disposed||stage.lost||signal?.aborted||cancelled?.();
 if(stopped()||!texture?.isTexture||typeof createImageBitmap!=='function'||
    typeof HTMLImageElement==='undefined'||(texture.flipY&&!allowFlipY))return false;
 const {renderer}=stage;
 const {properties}=renderer,canvas=stage.canvas??renderer.domElement;
 const uploaded=()=>renderer.properties?.get?.(texture)?.__version===texture.version;
 const original=texture.image,array=Array.isArray(original),images=array?Array.from(original):[original];
 if(uploaded()||!images.length||(texture.isCubeTexture&&images.length!==6)||
    !images.every(i=>i instanceof HTMLImageElement&&i.naturalWidth>0))return false;
 const {source,version,flipY,premultiplyAlpha}=texture;
 const sourceVersion=source?.version;
 const options={imageOrientation:flipY?'flipY':'from-image',premultiplyAlpha:premultiplyAlpha?'premultiply':'none',
   colorSpaceConversion:'none'};
 // A slow face must not pin the other five after the target is gone.
 let interrupt,stale=false;
 const interrupted=new Promise(resolve=>{
   interrupt=()=>{stale=true;resolve(null)}
 });
 texture.addEventListener?.('dispose',interrupt);
 canvas?.addEventListener?.('webglcontextlost',interrupt);
 signal?.addEventListener('abort',interrupt,{once:true});
 const jobs=[];
 try{
   let pixels;
   try{
     for(const image of images)jobs.push(borrowBitmap(image,options));
     pixels=await Promise.race([Promise.all(jobs.map(job=>job.ready)),interrupted])
   }catch{return false}
   if(stale||stopped()||renderer!==stage.renderer||renderer.properties!==properties||uploaded()||
      texture.version!==version||source?.version!==sourceVersion||
      texture.source!==source||texture.image!==original||texture.flipY!==flipY||texture.premultiplyAlpha!==premultiplyAlpha||
      (array&&original.length!==images.length)||images.some((im,i)=>
        (array&&im!==original[i])||(im.currentSrc||im.src)!==jobs[i].url))return false;
   const temporary=array?pixels:pixels[0];
   texture.image=temporary;
   try{
     renderer.initTexture(texture);
     return true
   }finally{
     // An onUpdate hook may have assigned a new source during initTexture.
     if(source?.data===temporary)source.data=original;
     else if(texture.image===temporary)texture.image=original
   }
 }finally{
   texture.removeEventListener?.('dispose',interrupt);
   canvas?.removeEventListener?.('webglcontextlost',interrupt);
   signal?.removeEventListener('abort',interrupt);
   for(const job of jobs)job.release()
 }
}

// Standalone classic worker. The Blob is structured-cloned so a worker
// failure can retry the same bytes. Only the decoded bitmap is transferred.
const decoderSource=`
self.onmessage=async({data:{id,blob,options}})=>{
 let bitmap;
 try{
   bitmap=await self.createImageBitmap(blob,options);
   self.postMessage({id,bitmap},[bitmap])
 }catch{
   bitmap?.close();
   self.postMessage({id,failed:true})
 }
}`;

class DecodeQueue{
 slots=new Set();waiting=[];active=0;seq=0;completed=0;fallbacks=0;failures=0;
 constructor(workers,parallel,timeoutMs){
   this.count=workers;this.parallel=parallel??(()=>Math.max(1,workers));this.timeout=timeoutMs
 }
 // A permit covers fetch, decoding and any retry. Reducing the limit drains
 // work already underway before the next request can start.
 run(signal,load){
   return new Promise((resolve,reject)=>{
     signal.throwIfAborted();
     const job={load,signal,resolve,reject,cancel:()=>{
       const i=this.waiting.indexOf(job);
       if(i!==-1){this.waiting.splice(i,1);reject(signal.reason)}
     }};
     signal.addEventListener('abort',job.cancel,{once:true});
     clearTimeout(this.idle);
     this.waiting.push(job);this.pump()
   })
 }
 pump(){
   while(this.waiting.length){
     let n=1;
     try{n=Math.max(1,Math.min(3,Math.floor(this.parallel())||1))}catch{}
     if(this.active>=n||!this.waiting.length)return;
     const job=this.waiting.shift();
     job.signal.removeEventListener('abort',job.cancel);
     this.active++;
     job.load().then(job.resolve,job.reject).finally(()=>{
       this.active--;this.pump();
       // One alarm per burst. Keep the queue enabled for later chapters.
       if(!this.active&&!this.waiting.length&&this.url)
         this.idle=setTimeout(()=>this.releaseWorkers(),8000)
     })
   }
 }
 retire(slot){
   if(!this.slots.delete(slot))return;
   slot.worker.terminate();
   slot.finish?.(null)
 }
 releaseWorkers(){
   clearTimeout(this.idle);
   for(const slot of this.slots)this.retire(slot);
   if(this.url){URL.revokeObjectURL(this.url);this.url=null}
 }
 stop(){this.count=0;this.releaseWorkers()}
 dispose(){
   this.stop();
   // A closed bank will never start another native decode.
   if(this.abandoned){
     for(const detach of this.abandoned)detach();
     this.abandoned.clear()
   }
 }
 fail(){
   if(!this.count)return;
   this.failures++;this.stop()
 }
 worker(){
   for(const s of this.slots)if(!s.finish)return s;
   if(this.slots.size>=this.count)return null;
   try{
     if(typeof Worker!=='function')throw Error('Missing Worker');
     this.url??=URL.createObjectURL(new Blob([decoderSource],{type:'text/javascript'}));
     const worker=new Worker(this.url),slot={worker,finish:null,id:0};
     this.slots.add(slot);
     worker.onerror=worker.onmessageerror=e=>{
       e.preventDefault?.();
       if(this.slots.has(slot))this.fail()
     };
     worker.onmessage=({data})=>{
       const pixels=data?.bitmap;
       if(!slot.finish||slot.id!==data?.id){pixels?.close?.();return}
       if(data.failed||!pixels||pixels.width!==slot.width||pixels.height!==slot.height){
         pixels?.close?.();this.fail();return
       }
       this.completed++;slot.finish(pixels)
     };
     return slot
   }catch{this.fail();return null}
 }
 async pixels(blob,width,height,signal,fallback){
   const slot=fallback===decodeCanvas?null:this.worker();
   if(slot){
     const result=await new Promise(resolve=>{
       const abort=()=>this.retire(slot);
       const timer=setTimeout(()=>this.fail(),this.timeout);
       slot.id=++this.seq;slot.width=width;slot.height=height;
       slot.finish=value=>{
         clearTimeout(timer);
         signal.removeEventListener('abort',abort);
         slot.finish=null;resolve(value)
       };
       signal.addEventListener('abort',abort,{once:true});
       try{slot.worker.postMessage({id:slot.id,blob,options:bitmapOptions(width,height)})}
       catch{this.fail()}
     });
     if(result)return result
   }
   signal.throwIfAborted();
   this.fallbacks++;
   if(fallback===decode)return decode(blob,width,height,signal,this.abandoned??=new Set());
   return fallback(blob,width,height,signal)
 }
 report(){
   return {active:this.active,waiting:this.waiting.length,workers:this.slots.size,
     completed:this.completed,fallbacks:this.fallbacks,failures:this.failures}
 }
}

// A lease pins its image even between context loss and restoration.
// A second user of the same view shares both the bitmap and GPU texture.
export class ImageBank{
 constructor({bytes=64*1024*1024,idleBytes=0,sourceBytes=2*1024*1024,base,decodeImage=decode,workers=0,parallel,timeoutMs=12000}={}){
   if(![0,1,2].includes(workers))throw RangeError('ImageBank workers must be 0, 1 or 2');
   if(parallel!==undefined&&typeof parallel!=='function')throw TypeError('Expected parallel callback');
   if(!Number.isFinite(timeoutMs)||timeoutMs<=0||timeoutMs>2147483647)throw RangeError('Invalid timeoutMs');
   if(!Number.isSafeInteger(sourceBytes)||sourceBytes<0)throw RangeError('Invalid sourceBytes');
   this.sourceLimit=sourceBytes;
   this.base=base;this.decode=decodeImage;
   this.pool=new AssetPool({bytes,maxIdleBytes:idleBytes,strict:true,dispose:drop});
   if(workers||parallel){
     this.queue=new DecodeQueue(workers,parallel,timeoutMs);
     this.hide=e=>{if(!e.persisted)this.dispose()};
     globalThis.addEventListener?.('pagehide',this.hide)
   }
 }
 get retainedSourceBytes(){return this.sources?.bytes??0}
 acquire(file,{width,height=width,srgb=true,wrapX=false,wrapY=false,redOnly=false,rgOnly=false,retainSource=false,signal:request}){
   request?.throwIfAborted();
   // Select linear channels at upload. Keep the original decode for context
   // restoration without a CPU conversion or a second image buffer.
   const channels=srgb?4:redOnly===true?1:rgOnly===true?2:4;
   const estimate=mipBytes(width,height)*channels/4,path=this.base?new URL(file,this.base).href:String(file);
   const id=JSON.stringify([path,width,height,!!srgb,!!wrapX,!!wrapY,channels]);
   const load=async signal=>{
     const blob=await (this.sources?this.sources.load(path,signal):fetchBlob(path,signal));
     signal.throwIfAborted();
     // Probe once where the DOM can provide a correctly flipped fallback.
     // A custom decoder or a worker without a DOM keeps its native path.
     const decoder=this.decode===decode&&hasDOMDecoder()&&!(await probeBitmapFlipY())?decodeCanvas:this.decode;
     signal.throwIfAborted();
     const pixels=await (this.queue?this.queue.pixels(blob,width,height,signal,decoder):
       decoder(blob,width,height,signal));
     const texture=ownTexture(pixels);
     texture.name=path;texture.flipY=false;
     if(srgb)texture.colorSpace=SRGBColorSpace;
     if(channels<4&&!texture.isCompressedTexture&&texture.type===UnsignedByteType&&texture.format===RGBAFormat){
       texture.format=channels===1?RedFormat:RGFormat;
       if((width*channels)%4)texture.unpackAlignment=1
     }
     if(wrapX)texture.wrapS=RepeatWrapping;
     if(wrapY)texture.wrapT=RepeatWrapping;
     texture.needsUpdate=true;
     if(pixels.width!==width||pixels.height!==height){
       drop(texture);throw RangeError('Decoded image dimensions differ for '+path)
     }
     return texture
   };
   const lease=this.pool.acquire(id,this.queue?signal=>this.queue.run(signal,()=>load(signal)):load,
     textureBytes,estimate);
   if(retainSource&&this.sourceLimit){
     this.sources??=new PreviewSources(this.sourceLimit);
     const unpin=this.sources.pin(path),release=lease.release;
     lease.ready.catch(unpin);
     lease.releaseSource=unpin;
     lease.release=()=>{unpin();release()}
   }
   // Cancel this request during loading. Other leases may still need the same
   // bitmap. Once ready, the owner controls lifetime through release().
   if(!request)return lease;
   let cancel;
   const clear=()=>request.removeEventListener('abort',cancel);
   const ready=new Promise((resolve,reject)=>{
     cancel=()=>{lease.release();reject(request.reason)};
     if(request.aborted){cancel();return}
     request.addEventListener('abort',cancel,{once:true});
     lease.ready.then(value=>{clear();resolve(value)},error=>{clear();reject(error)})
   });
   ready.catch(()=>{});
   return {get value(){return lease.value},get loaded(){return lease.loaded},ready,
     releaseSource:lease.releaseSource,release(){clear();lease.release()}}
 }
 report(){return this.pool.report()}
 decodeReport(){return this.queue?.report()??null}
 dispose(){
   if(this.hide)globalThis.removeEventListener?.('pagehide',this.hide);
   try{this.pool.dispose()}finally{this.sources?.dispose();this.queue?.dispose()}
 }
}
