import {resourceTextures,textureBytes} from './lifetime.js';
import {compileForTarget,passTarget} from './context.js';
import {MiB} from './math.js';

let _flipYProbe=null;
/**
 * Probe whether createImageBitmap() honours `imageOrientation: 'flipY'` on this browser.
 * Safari < 17 and older engines silently ignore the option, so callers must keep flipY
 * textures on the <img> upload path when this resolves false.
 */
export function probeBitmapFlipY(){
  if(_flipYProbe)return _flipYProbe;
  _flipYProbe=(async()=>{
    if(typeof createImageBitmap!=='function')return false;
    try{
      const makeCanvas=()=>{
        if(typeof OffscreenCanvas==='function')return new OffscreenCanvas(1,2);
        if(typeof document!=='undefined'){const c=document.createElement('canvas');c.width=1;c.height=2;return c}
        return null;
      };
      const src=makeCanvas(),dst=makeCanvas();
      if(!src||!dst)return false;
      const sctx=src.getContext('2d'),dctx=dst.getContext('2d');
      if(!sctx||!dctx)return false;
      sctx.fillStyle='#ff0000';sctx.fillRect(0,0,1,1);
      sctx.fillStyle='#0000ff';sctx.fillRect(0,1,1,1);
      const bmp=await createImageBitmap(src,{imageOrientation:'flipY'});
      try{
        dctx.drawImage(bmp,0,0);
        const px=dctx.getImageData(0,0,1,1).data;
        return px[2]>px[0];
      }finally{bmp.close()}
    }catch{return false}
  })();
  return _flipYProbe;
}

// One admission budget across all producers. Work runs before drawing on the
// Stage clock. Only the currently pending texture objects are shared.
export class UploadQueue{
  constructor(stage,{maxUploads=3,maxBytes=16*MiB,budgetMs=2,feedback=true}={}){
    if(stage.disposed||typeof stage.renderer.initTexture!=='function')
      throw TypeError('Expected a live WebGL Stage');
    if(!Number.isSafeInteger(maxUploads)||maxUploads<1||!Number.isSafeInteger(maxBytes)||maxBytes<1||
      !Number.isFinite(budgetMs)||budgetMs<0)throw RangeError('Invalid upload budget');
    this.stage=stage;this.limit=maxUploads;this.bytes=maxBytes;this.ms=budgetMs;
    this.feedback=feedback;this.window=0;this._latest=new WeakMap();
    this.jobs=new Map();this.compiles=new Set();this.maps=new Map();this.staged=new Map();this.disposed=false;
    this._run=()=>this._pump();
    this._lost=()=>this._cancelAll(Error('Graphics context lost'));
    stage.canvas.addEventListener('webglcontextlost',this._lost)
  }
  get pending(){return this.jobs.size}
  upload(textures,{signal}={}){
    return this._add({textures,signal})
  }
  prepare(root,{camera,scene,signal,target}={}){
    return this._add({root,camera,scene,signal,target})
  }
  /**
   * Decode HTMLImageElement source(s) off-thread via createImageBitmap, upload once with
   * renderer.initTexture(), restore the original <img> reference(s) for WebGL context-restore,
   * and close every bitmap. Returns true if the bitmap upload ran, false if skipped/fallback.
   */
  async uploadDecoded(texture,{signal}={}){
    if(this.disposed||this.stage.disposed||this.stage.lost||!texture?.isTexture||typeof createImageBitmap!=='function')return false;
    signal?.throwIfAborted();
    if(texture.flipY&&!(await probeBitmapFlipY()))return false;
    signal?.throwIfAborted();
    const isArr=Array.isArray(texture.image);
    const src=isArr?texture.image.slice():[texture.image];
    if(!src.length||!src.every(im=>typeof HTMLImageElement!=='undefined'&&im instanceof HTMLImageElement&&im.naturalWidth>0))return false;
    const renderer=this.stage.renderer;
    const props=renderer.properties?.get?.(texture);
    if(props&&props.__version===texture.version)return false;
    let bmps;
    try{
      const opts={imageOrientation:texture.flipY?'flipY':'from-image',premultiplyAlpha:texture.premultiplyAlpha?'premultiply':'none',colorSpaceConversion:'none'};
      bmps=await Promise.all(src.map(im=>createImageBitmap(im,opts)));
    }catch{return false}
    const swapped=isArr?!Array.isArray(texture.image)||texture.image.length!==src.length||texture.image.some((im,i)=>im!==src[i]):texture.image!==src[0];
    if(this.disposed||this.stage.disposed||this.stage.lost||signal?.aborted||swapped||(props&&props.__version===texture.version)){
      for(const b of bmps)b.close();
      return false;
    }
    const prev=texture.image;
    try{
      texture.image=isArr?bmps:bmps[0];
      renderer.initTexture(texture);
      return true;
    }finally{
      texture.image=prev;
      for(const b of bmps)b.close();
    }
  }
  _add(job){
    return new Promise((resolve,reject)=>{
      if(this.disposed||this.stage.disposed)throw Error('Upload queue disposed');
      if(this.stage.lost)throw Error('Graphics context lost');
      const {signal}=job;
      signal?.throwIfAborted();
      if('textures' in job&&!job.textures?.[Symbol.iterator])throw TypeError('Expected an iterable of textures');
      if('root' in job&&!job.root?.traverse)throw TypeError('Expected a scene object');
      job.resolve=resolve;job.reject=reject;job.cancel=()=>this._finish(job,signal.reason);
      // Keep detached roots visible to Stage context cleanup only while pending.
      this.jobs.set(job,job.root);signal?.addEventListener('abort',job.cancel,{once:true});
      if(job.camera)this.compiles.add(job);else this._collect(job);
      this._schedule()
    })
  }
  _collect(job){
    try{
      const maps=job.root?resourceTextures(this.stage.renderer,job.root):new Set(job.textures);
      if(!this.jobs.has(job))return;
      job.items=[];
      for(const texture of maps){
        if(!texture?.isTexture||texture.isRenderTargetTexture||texture.isDepthTexture||texture.isFramebufferTexture)
          throw TypeError('Expected ordinary source textures');
        // A sibling may have submitted this version while waiting for other
        // maps. Disposal replaces Three's property record, even at the same version.
        const previous=this._latest.get(texture);
        if(previous&&previous.version===texture.version&&
           previous.record===this.stage.renderer.properties?.get?.(texture))continue;
        let item=this.maps.get(texture);
        if(!item)this.maps.set(texture,item={texture,jobs:new Set()});
        item.jobs.add(job);job.items.push(item)
      }
      job.remaining=job.items.length;
      if(!job.remaining)this._finish(job)
    }catch(error){this._finish(job,error)}
  }
  _finish(job,error){
    if(!this.jobs.delete(job))return;
    job.signal?.removeEventListener('abort',job.cancel);
    this.compiles.delete(job);
    if(job.items)for(const item of job.items){
      item.jobs.delete(job);
      if(!item.jobs.size){
        if(!this.staged.delete(item))this.maps.delete(item.texture);
        if(this._latest.get(item.texture)===item)this._latest.delete(item.texture)
      }
    }
    if(arguments.length>1)job.reject(error);else job.resolve();
    this._schedule()
  }
  async _compile(job){
    this.compiles.delete(job);this.active=job;
    try{
      const target=job.target===undefined?passTarget(this.stage):job.target;
      await compileForTarget(this.stage.renderer,job.root,job.camera,job.scene,target);
      if(this.jobs.has(job))this._collect(job)
    }catch(error){this._finish(job,error)}
    finally{
      if(this.active===job){this.active=null;this._schedule()}
    }
  }
  _schedule(){
    if(this.busy)return;
    if(this.maps.size||(!this.active&&this.compiles.size)){
      this.off??=this.stage.use(this._run);
      if(!this.stage.remaining)this.stage.request()
    }else if(this.off){this.off();this.off=null;this.window=0}
  }
  // Use existing Stage samples. A single upload can briefly lift GPU time.
  // Count each query once, and react immediately if it exceeds the interval.
  _allowance(){
    if(!this.feedback||this.limit===1)return this.limit;
    const {stats,pacer}=this.stage;
    const i=stats.i?(stats.i-1)%stats.capacity:0,v=Math.max(pacer.refresh,pacer.fps>0?1000/pacer.fps:0);
    if(!this.window||this.epoch!==stats.epoch){
      const gpu=stats.lastGpu;
      this.epoch=stats.epoch;this.cool=0;this.sample=stats.j;this.high=gpu>v*.75;
      const light=this.stage.continuous&&v>=14&&stats.i>=3&&gpu>0&&gpu<v*.25&&
        stats.frame[i]<v*1.1&&stats.cpu[i]<v*.25;
      return this.window=light?Math.min(3,this.limit):1
    }
    // Several delayed queries can arrive together. A fast final result
    // must not erase a preceding spike. Reduce at most once per draw.
    let slow=false;
    for(let j=Math.max(this.sample,stats.j-stats.capacity);j<stats.j;j++){
      const gpu=stats.gpu[j%stats.capacity],high=gpu>v*.75;
      if(high&&(this.high||gpu>v))slow=true;
      this.high=high
    }
    this.sample=stats.j;
    if(slow||stats.i&&(stats.frame[i]>v*1.35||stats.cpu[i]>v*.7)){
      this.cool=3;this.window=Math.max(1,Math.floor(this.window/2))
    }else if(this.cool)this.cool--;
    else if(this.window<this.limit)this.window++;
    return this.window
  }
  _pump(){
    this.busy=true;
    try{
      const start=performance.now();
      // When both queues stay full, alternate the first slot to avoid starvation.
      const compile=!this.active&&this.compiles.size&&(!this.maps.size||!this.compiledLast);
      if(compile)this._compile(this.compiles.values().next().value);
      this.compiledLast=!!compile;
      const limit=this.maps.size?this._allowance():0;
      let n=0,bytes=0,misses=0;
      for(const [texture,item] of this.maps){
        if(n>=limit||(n||compile)&&performance.now()-start>=this.ms)break;
        try{
          // Read current dimensions. Limit lookahead to three misses and
          // never skip the first map, even if it alone exceeds the budget.
          const size=textureBytes(texture);
          if(!item.jobs.size)continue;
          if(n&&bytes+size>this.bytes){if(++misses>3)break;continue}
          // Keep detached textures visible to context loss cleanup.
          this.maps.delete(texture);this.staged.set(item,texture);n++;bytes+=size;
          item.version=texture.version;
          const renderer=this.stage.renderer;
          renderer.initTexture(texture);
          if(!item.jobs.size)continue;
          item.record=renderer.properties?.get?.(texture);this._latest.set(texture,item)
        }catch(error){for(const job of item.jobs)this._finish(job,error);continue}
        for(const job of item.jobs)if(!--job.remaining)this._finish(job)
      }
    }finally{this.busy=false;this._schedule()}
  }
  _cancelAll(error){
    this.active=null;this.maps.clear();this.compiles.clear();
    for(const job of this.jobs.keys())this._finish(job,error)
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.stage.canvas.removeEventListener('webglcontextlost',this._lost);
    this._cancelAll(new DOMException('Upload queue disposed','AbortError'))
  }
}
