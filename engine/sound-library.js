import {Mixer} from './audio.js';
import {indexSounds,estimateSound} from './sound-search.js';

const aborted=()=>new DOMException('Sound request canceled','AbortError');
const offline=m=>typeof m.context.startRendering==='function';
const pools=new WeakMap();
let nextKey=0;
function pool(mixer){
  let map=pools.get(mixer);
  if(!map)pools.set(mixer,map=new Map());
  return map
}
// Count each clip once, however many libraries, concurrent decodes or voices
// share it. Idle buffers remain in the mixer's evictable LRU.
function reserved(mixer,except){
  let total=0;
  outer:for(const r of pool(mixer).values()){
    if(r===except||!r.bytes)continue;
    for(const slot of r.slots){
      if(slot.loads.size||slot.leases.size){total+=r.bytes;continue outer}
      for(const v of slot.voices)if(v.active){total+=r.bytes;continue outer}
    }
  }
  return total
}

// Mixer integration point. Share the same pin count as the built-in Voice,
// so eviction also respects PCM borrowed by a separate score scheduler.
function pin(mixer,slot,signal,onRelease){
  let item=mixer.bank?.get?.(slot.rec.key);
  if(!item?.buffer||!Number.isSafeInteger(item.refs)||item.refs<0)throw Error('Mixer could not retain the decoded sound');
  const release=()=>{
    if(!item)return;
    item.refs--;
    slot.leases.delete(release);
    signal?.removeEventListener('abort',release);
    item=signal=slot=mixer=null;
    onRelease?.();onRelease=null
  };
  item.refs++;
  slot.leases.add(release);
  signal?.addEventListener('abort',release,{once:true});
  return {get buffer(){
    if(!item||mixer.closed)throw Error('Sound lease released');
    return item.buffer
  },release}
}

export class SoundLibrary{
  #catalog;
  #slots=new Map();
  #options;
  #base;
  #mixer;
  #enabled=false;
  #closed=false;

  static async open(url,{signal,...options}={}){
    const r=await fetch(url,{signal,redirect:'error'});
    if(!r.ok){
      await r.body?.cancel();
      throw Error('Sound catalog HTTP '+r.status+' at '+url)
    }
    const data=await r.json();
    if(signal?.aborted)throw aborted();
    return new SoundLibrary(data,r.url||new URL(url,globalThis.document?.baseURI),options)
  }
  constructor(data,url,{mixer,...options}={}){
    if(data?.version!==1||!Array.isArray(data.entries))throw TypeError('Expected a v1 sound catalog');
    if(mixer!==undefined&&(!mixer?.context||typeof mixer.load!=='function'||typeof mixer.report!=='function'))
      throw TypeError('Expected a Mixer');
    if(mixer&&Object.keys(options).length)throw TypeError('Configure budgets on the shared Mixer');
    this.#base=new URL('.',url);
    if(!['http:','https:','file:'].includes(this.#base.protocol))throw TypeError('Expected an HTTP(S) or file catalog URL');
    this.#catalog=indexSounds(data.entries);
    this.#mixer=mixer??null;
    this.#options=mixer?null:{parallel:2,...options}
  }
  get entries(){return this.#catalog.entries}
  get mixer(){return this.#mixer}
  get ready(){
    const m=this.#mixer;
    return this.#enabled&&!this.#closed&&!m.closed&&!m.paused&&(offline(m)||m.context.state==='running')
  }
  get(id){return this.#catalog.get(id)}
  url(id){return new URL(this.get(id).file,this.#base).href}
  estimate(id,rate=this.#mixer?.context.sampleRate){return estimateSound(this.get(id),rate)}
  playbackMode(id){
    if(this.#closed||this.#mixer?.closed)throw Error('SoundLibrary disposed');
    const row=this.get(id),m=this.#mixer,rec=m&&pool(m).get('buffer:'+this.url(row.id));
    if(rec&&m.has(rec.key))return 'buffer';
    const bytes=m?m.report().limit-reserved(m,rec):this.#options.bytes??24*1024**2;
    const fileBytes=m?.bank?.fileBytes??this.#options?.fileBytes??8*1024**2;
    const rate=m?.context.sampleRate??this.#options?.context?.sampleRate??this.#options?.output?.context?.sampleRate;
    return row.bytes>fileBytes||(rec?.bytes??estimateSound(row,rate))>bytes?'stream':'buffer'
  }
  search(query,filters){return this.#catalog.search(query,{rate:this.#mixer?.context.sampleRate,...filters})}

  async unlock(){
    if(this.#closed)throw Error('SoundLibrary disposed');
    if(this.#mixer?.closed)throw Error('Shared Mixer disposed');
    const source=this.#mixer??this.#options;
    const context=source.context??source.output?.context;
    if(globalThis.navigator?.userActivation?.isActive===false&&typeof context?.startRendering!=='function')return this.ready;
    const m=this.#mixer??=new Mixer(this.#options);
    const active=await m.unlock();
    return this.#enabled=active&&!this.#closed&&!m.closed
  }
  #slot(row,mode){
    const local=mode+':'+row.id;
    let slot=this.#slots.get(local);
    if(!slot){
      const m=this.#mixer,map=pool(m),url=this.url(row.id),path=mode+':'+url;
      let rec=map.get(path);
      if(!rec){
        let key;
        do{key='sound:'+(++nextKey)+':'+row.id}while(m.has(key));
        rec={key,path,url,slots:new Set(),bytes:mode==='stream'?0:this.estimate(row.id)};
        map.set(path,rec)
      }
      slot={local,rec,kept:false,leases:new Set(),loads:new Set(),voices:new Set()};
      this.#slots.set(local,slot);rec.slots.add(slot)
    }
    return slot
  }
  load(id,{signal}={}){return this.#use(id,{signal},'preload')}
  acquire(id,{signal,transient=false}={}){
    if(typeof transient!=='boolean')return Promise.reject(TypeError('Expected boolean transient'));
    return this.#use(id,{signal},transient?'transient':'acquire')
  }
  play(id,options){return this.#use(id,options)}
  loop(id,options){return this.play(id,{group:'world',...options,loop:true})}
  async at(id,position,options){
    if(!position)throw TypeError('Expected a world position');
    return this.play(id,{group:'world',...options,position})
  }
  async #use(id,{signal,mode='buffer',onEnded,...options}={},action){
    const row=this.get(id);
    if(this.#closed)throw Error('SoundLibrary disposed');
    if(this.#mixer?.closed)throw Error('Shared Mixer disposed');
    if(signal?.aborted)throw aborted();
    if(signal!=null&&(typeof signal.aborted!=='boolean'||typeof signal.addEventListener!=='function'||
      typeof signal.removeEventListener!=='function'))throw TypeError('Expected an AbortSignal');
    if(!this.ready)throw new DOMException('Call await sounds.unlock() in a user gesture first','NotAllowedError');
    if(mode==='auto')mode=this.playbackMode(id);
    if(mode!=='buffer'&&mode!=='stream')throw TypeError('Sound mode must be auto, buffer or stream');
    if(onEnded!==undefined&&typeof onEnded!=='function')throw TypeError('Expected onEnded callback');
    const p=options.position;
    if(p!==undefined&&!(p?.matrixWorld&&typeof p.updateWorldMatrix==='function')&&
      ![p?.x??p?.[0],p?.y??p?.[1],p?.z??p?.[2]].every(Number.isFinite))
      throw TypeError('Expected a finite world position');
    const m=this.#mixer,slot=this.#slot(row,mode),r=slot.rec;
    try{
      if(!m.has(r.key)){
        if(mode==='stream')m.stream(r.key,r.url);
        else{
          if(row.bytes>m.bank?.fileBytes)throw RangeError(row.id+' exceeds fileBytes. Select mode "stream" or shorten the source');
          const available=m.report().limit-reserved(m,r);
          if(r.bytes>available)throw RangeError(row.id+' needs approximately '+r.bytes+' PCM bytes, '+available+' available. Stop another voice or select mode "stream"');
          const ctl=new AbortController(),cancel=()=>ctl.abort();
          signal?.addEventListener('abort',cancel,{once:true});slot.loads.add(ctl);
          try{
            const buf=await m.load(r.key,r.url,{signal:ctl.signal});
            if(ctl.signal.aborted)throw aborted();
            r.bytes=buf.length*buf.numberOfChannels*4
          }finally{
            signal?.removeEventListener('abort',cancel);slot.loads.delete(ctl)
          }
        }
      }
      if(!this.ready||signal?.aborted)throw aborted();
      if(action){
        if(action==='transient')return pin(m,slot,signal,()=>this.#dropIdle(slot));
        const result=action==='acquire'?pin(m,slot,signal):row;
        slot.kept=true;
        return result
      }
      const stop=()=>voice.stop();
      const voice=m.play(r.key,{...options,onEnded:(v,reason)=>{
        slot.voices.delete(v);
        signal?.removeEventListener('abort',stop);
        onEnded?.(v,reason)
      }});
      if(!voice)throw RangeError('Cannot start '+row.id+'. Check offset, priority, voice and stream limits');
      if(signal?.aborted||!this.ready||!r.slots.has(slot)){
        voice.stop();throw aborted()
      }
      slot.voices.add(voice);slot.kept=true;
      signal?.addEventListener('abort',stop,{once:true});
      return voice
    }finally{
      this.#dropIdle(slot)
    }
  }
  #dropIdle(slot){
    if(!slot.kept&&!slot.loads.size&&!slot.leases.size&&slot.rec.slots.has(slot))this.#free(slot)
  }
  update(camera,scale){if(this.ready)this.#mixer.update(camera,scale);return this}
  #free(slot){
    const r=slot.rec,m=this.#mixer;
    this.#slots.delete(slot.local);r.slots.delete(slot);
    for(const ctl of slot.loads)ctl.abort();
    for(const v of slot.voices)v.stop();
    for(const release of slot.leases)release();
    if(!r.slots.size){
      pool(m).delete(r.path);
      if(!m.closed)m.unload(r.key)
    }
  }
  release(id){
    const key=this.get(id).id;
    for(const local of ['buffer:'+key,'stream:'+key]){
      const slot=this.#slots.get(local);
      if(slot)this.#free(slot)
    }
    return this
  }
  report(){
    const m=this.#mixer;
    let ownVoices=0,leases=0;
    for(const slot of this.#slots.values()){
      for(const v of slot.voices)if(v.active)ownVoices++;
      leases+=slot.leases.size
    }
    return {...(m?.report()??{voices:0,streams:0,speaking:0,probes:0,used:0,limit:this.#options.bytes??24*1024**2,
      evictions:0,assets:0,loading:0,pending:0}),ready:this.ready,sounds:this.#catalog.size,ownVoices,leases,reserved:m?reserved(m):0}
  }
  dispose(){
    if(this.#closed)return;
    this.#closed=true;
    if(this.#options)this.#mixer?.dispose();
    for(const slot of this.#slots.values())this.#free(slot)
  }
}
