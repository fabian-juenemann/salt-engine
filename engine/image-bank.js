import {Texture,RepeatWrapping,SRGBColorSpace} from 'three';
import {AssetPool,textureBytes} from './lifetime.js';

export function mipBytes(width,height){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>16384||height>16384)
   throw RangeError('Image dimensions must be integers in 1..16384');
 return textureBytes({isTexture:true,generateMipmaps:true,image:{width,height}})
}
function drop(map){
 try{map.dispose()}finally{
   const i=map.image;
   if(i?.close)i.close();
   else if(i?.tagName==='CANVAS')i.width=i.height=0
 }
}
async function decode(blob,width,height,signal){
 if(typeof createImageBitmap==='function'){
   try{
     const bitmap=await createImageBitmap(blob,bitmapOptions(width,height));
     if(bitmap.width===width&&bitmap.height===height)return bitmap;
     bitmap.close()
   }catch(e){if(typeof Image==='undefined')throw e}
 }
 signal.throwIfAborted();
 const image=new Image(),url=URL.createObjectURL(blob);
 try{
   image.src=url;await image.decode();signal.throwIfAborted();
   const c=document.createElement('canvas');c.width=width;c.height=height;
   const d=c.getContext('2d');d.imageSmoothingQuality='high';
   d.transform(1,0,0,-1,0,height);d.drawImage(image,0,0,width,height);return c
 }finally{URL.revokeObjectURL(url)}
}

function bitmapOptions(width,height){
 return {resizeWidth:width,resizeHeight:height,resizeQuality:'high',
   imageOrientation:'flipY',premultiplyAlpha:'none',colorSpaceConversion:'none'}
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
   const slot=this.worker();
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
 constructor({bytes=64*1024*1024,idleBytes=0,base,decodeImage=decode,workers=0,parallel,timeoutMs=12000}={}){
   if(![0,1,2].includes(workers))throw RangeError('ImageBank workers must be 0, 1 or 2');
   if(parallel!==undefined&&typeof parallel!=='function')throw TypeError('Expected parallel callback');
   if(!Number.isFinite(timeoutMs)||timeoutMs<=0||timeoutMs>2147483647)throw RangeError('Invalid timeoutMs');
   this.base=base;this.decode=decodeImage;
   this.pool=new AssetPool({bytes,maxIdleBytes:idleBytes,strict:true,dispose:drop});
   if(workers||parallel){
     this.queue=new DecodeQueue(workers,parallel,timeoutMs);
     this.hide=e=>{if(!e.persisted)this.dispose()};
     globalThis.addEventListener?.('pagehide',this.hide)
   }
 }
 acquire(file,{width,height=width,srgb=true,wrapX=false,wrapY=false,signal:request}){
   request?.throwIfAborted();
   const estimate=mipBytes(width,height),path=this.base?new URL(file,this.base).href:String(file);
   const id=JSON.stringify([path,width,height,!!srgb,!!wrapX,!!wrapY]);
   const load=async signal=>{
     const response=await fetch(path,{signal});
     if(!response.ok)throw Error('Image fetch '+response.status+' for '+path);
     const blob=await response.blob();signal.throwIfAborted();
     const pixels=await (this.queue?this.queue.pixels(blob,width,height,signal,this.decode):
       this.decode(blob,width,height,signal));
     const texture=new Texture(pixels);
     texture.name=path;texture.flipY=false;
     if(srgb)texture.colorSpace=SRGBColorSpace;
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
   return {get value(){return lease.value},get loaded(){return lease.loaded},ready,release(){clear();lease.release()}}
 }
 report(){return this.pool.report()}
 decodeReport(){return this.queue?.report()??null}
 dispose(){
   if(this.hide)globalThis.removeEventListener?.('pagehide',this.hide);
   try{this.pool.dispose()}finally{this.queue?.stop()}
 }
}
