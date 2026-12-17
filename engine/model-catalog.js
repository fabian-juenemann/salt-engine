import {RGBAFormat,UnsignedByteType} from 'three';
import {AssetPool,BudgetError} from './lifetime.js';
import {getKtx2Loader,parseModel} from './models.js';

const MiB=1024**2;
const validKey=/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/;

// Keep ordinary maps and any source fallback. Suppress only material
// bindings that require a Basis decoder, never touch application extras.
function geometryOnly(loader){
  loader.register(({json})=>({
    name:'SALT_geometry_only',
    beforeRoot(){
      const skip=new Set();
      for(const [index,texture] of (json.textures??[]).entries()){
        if(!texture.extensions?.KHR_texture_basisu)continue;
        if(texture.source===undefined)skip.add(index);
        else delete texture.extensions.KHR_texture_basisu
      }
      const pending=[...json.materials??[]];
      while(pending.length){
        const o=pending.pop();
        for(const [key,value] of Object.entries(o)){
          if(key==='extras'||!value||typeof value!=='object')continue;
          if(key.endsWith('Texture')&&skip.has(value.index))delete o[key];
          else if(!Array.isArray(value))pending.push(value)
        }
      }
    }
  }))
}

// Three keeps uncompressed Basis output in the first mip. Share its buffer
// with samplers that read texture.image.data, without copying or decoding twice.
function canvasPixels(loader){
  loader.register(()=>({
    name:'SALT_canvas_pixels',
    afterRoot({scenes}){
      for(const root of scenes)root.traverse(node=>{
        if(!node.material)return;
        for(const material of Array.isArray(node.material)?node.material:[node.material]){
          const map=material.map,pixels=map?.mipmaps?.[0]?.data;
          if(map?.format===RGBAFormat&&map.type===UnsignedByteType&&pixels&&!map.image.data&&
            pixels.byteLength===map.image.width*map.image.height*4)map.image.data=pixels
        }
      })
    }
  }))
}

// Geometry and GPU texture decoders are shared across this catalog. Assets
// are charged while in use. Releasing the last lease permits eviction.
export class ModelCatalog {
  static async open(url,{signal,...options}={}){
    const r=await fetch(url,{signal,redirect:'error'});
    if(!r.ok)throw Error('Model catalog HTTP '+r.status);
    const data=await r.json();signal?.throwIfAborted();
    return new ModelCatalog(data,r.url,options)
  }
  #ktx2;
  get ktx2(){return this.#ktx2}
  constructor(data,url,{renderer,bytes=160*MiB,idleBytes=8*MiB,decoderURL,workers=1,ktx2='gpu',uploadQueue=null,anisotropy=null}={}){
    if(!['gpu','rgba','geometry'].includes(ktx2))throw RangeError('Choose gpu, rgba or geometry for ktx2');
    this.#ktx2=ktx2;
    if(data?.version!==1||!Array.isArray(data.entries))throw TypeError('Expected a v1 model catalog');
    if(!Number.isInteger(workers)||workers<1||workers>4)throw RangeError('Bad decoder worker count');
    this.base=new URL('.',url);
    this.entries=new Map();
    for(const entry of data.entries){
      const k=entry?.key;
      if(typeof k!=='string'||!validKey.test(k)||this.entries.has(k)||entry.file!==k+'.glb'||
        entry.preview!=='thumbs/'+k+'.webp'||!Number.isSafeInteger(entry.memory)||entry.memory<1)
        throw TypeError('Invalid model entry');
      this.entries.set(k,Object.freeze({...entry}))
    }
    this.renderer=renderer;this.workers=workers;this.uploadQueue=uploadQueue;this.anisotropy=anisotropy;
    this.decoderURL=new URL(decoderURL??'basis/',this.base).href;
    if(decoderURL!==undefined){
      const segs=new URL(this.decoderURL).pathname.split('/').filter(Boolean);
      const doubled=segs.some((s,i)=>i>0&&s===segs[i-1]);
      if(doubled){
        console.warn(
          `ModelCatalog: decoderURL "${decoderURL}" resolved relative to catalog "${this.base.href}" -> "${this.decoderURL}" (path segment repeated). ` +
          `Omit decoderURL when basis/ sits next to catalog.json.`
        );
      }
    }
    this.pool=new AssetPool({bytes,maxIdleBytes:idleBytes,strict:true});
    this._ktx=null;this._pending=0
  }
  get(key){
    const row=this.entries.get(key);
    if(!row)throw RangeError('Unknown model '+key);
    return row
  }
  url(key,preview=false){
    const row=this.get(key);
    return new URL(preview?row.preview:row.file,this.base).href
  }
  async _codecs(row,signal){
    const ready={};
    if(row.meshopt){
      const {MeshoptDecoder}=await import('three/addons/libs/meshopt_decoder.module.js');
      await MeshoptDecoder.ready;ready.meshopt=MeshoptDecoder
    }
    if(row.ktx&&this.ktx2==='geometry')ready.configure=geometryOnly;
    else if(row.ktx){
      const rgba=this.ktx2==='rgba';
      if(!this.renderer&&!rgba)throw Error('KTX2 textures require a WebGL renderer');
      if(rgba)ready.configure=canvasPixels;
      if(!this._ktx){
        if(!rgba){
          this._ktxShared=true;
          this._ktx=await getKtx2Loader(this.renderer,this.decoderURL,this.workers);
          signal.throwIfAborted();
        }else{
          const {KTX2Loader}=await import('three/addons/loaders/KTX2Loader.js');
          signal.throwIfAborted();
          this._ktx??=new KTX2Loader().setTranscoderPath(this.decoderURL)
            .setWorkerLimit(this.workers).detectSupport({extensions:{has:()=>false}});
        }
      }
      ready.ktx2=this._ktx
    }
    signal.throwIfAborted();
    return ready
  }
  acquire(key){
    const row=this.get(key);
    try{
      return this.pool.acquire(key,async signal=>{
        this._pending++;
        try{
          const options=await this._codecs(row,signal);
          // Fetch can be cancelled. A decoder which has already started can
          // finish later. Keep its pool reservation and worker alive until the
          // parse actually settles. AssetPool releases any late model for us.
          const modelUrl=this.url(key);
          const response=await fetch(modelUrl,{signal,redirect:'error'});
          if(!response.ok){
            await response.body?.cancel();
            throw Error('Model request failed (HTTP '+response.status+') for '+modelUrl);
          }
          const data=await response.arrayBuffer();
          signal.throwIfAborted();
          try{
            return await parseModel(data,{...options,basePath:this.base.href,renderer:this.renderer,uploadQueue:this.uploadQueue,anisotropy:this.anisotropy});
          }catch(err){
            if(row.ktx&&this.ktx2!=='geometry'){
              const detail=` (KTX2 decoderURL resolved to ${this.decoderURL} -- ensure basis_transcoder.js and basis_transcoder.wasm exist there; omit decoderURL when basis/ is next to catalog.json)`;
              throw Error((err?.message||String(err))+detail,{cause:err});
            }
            throw err;
          }
        }finally{
          this._pending--;
          if(this.pool.closed)this._close();
        }
      },model=>model.memory.total,row.memory);
    }catch(error){
      if(error instanceof BudgetError){
        const fmt=b=>(b/MiB).toFixed(1)+' MiB';
        throw new BudgetError(
          `ModelCatalog budget exceeded while acquiring '${key}' ` +
          `(needs ${fmt(row.memory)}, only ${fmt(this.pool.reclaimable)} of ${fmt(this.pool.limit)} free). ` +
          `Increase ModelCatalog options.bytes or release unused model leases.`
        );
      }
      throw error;
    }
  }
  report(){return this.pool.report()}
  trim(bytes=0){this.pool.trim(bytes)}
  _close(){
    if(!this._pending){if(!this._ktxShared)this._ktx?.dispose();this._ktx=null;this.renderer=null}
  }
  dispose(){this.pool.dispose();this._close()}
}
