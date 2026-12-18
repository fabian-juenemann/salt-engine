import {Mixer} from './audio.js';
import {synthesize,soundInfo} from './synthesis.js';

const canceled=()=>new DOMException('Audio preparation canceled','AbortError');
function check(signal){
  if(signal?.aborted)throw signal.reason??canceled()
}
const task=()=>new Promise(resolve=>setTimeout(resolve,0));
export function yieldAudioTask(){
  return globalThis.scheduler?.yield?.()??(globalThis.setImmediate?new Promise(r=>globalThis.setImmediate(r)):task())
}

// Work between yields must itself be bounded. A single native allocation
// cannot be preempted. Offline contexts use the exact same generator.
export async function prepareAudio(job,{budgetMs=2,offline=false,signal=undefined,yieldTask=yieldAudioTask}={}){
  if(!job||typeof job.next!=='function'||typeof yieldTask!=='function')throw TypeError('Expected an audio generator and yieldTask');
  if(!Number.isFinite(budgetMs)||budgetMs<=0)throw RangeError('budgetMs must be positive');
  let maxSliceMs=0,yields=0,start=performance.now(),done=false;
  try{
    check(signal);
    for(;;){
      const step=job.next();
      if(typeof step?.done!=='boolean')throw TypeError('Use a synchronous audio generator');
      check(signal);
      const slice=performance.now()-start;
      if(step.done||!offline&&slice>=budgetMs){
        maxSliceMs=Math.max(maxSliceMs,slice);
        if(step.done){done=true;return {value:step.value,maxSliceMs,yields}}
        yields++;await yieldTask();check(signal);start=performance.now()
      }
    }
  }finally{if(!done)job.return?.()}
}

function pcmBytes(pcm){
  const {channels,sampleRate}=pcm??{};
  if(!Array.isArray(channels)||channels.length<1||channels.length>2||!channels[0]?.length||
    !Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>192000)
    throw RangeError('Expected PCM with one or two channels and a valid sample rate');
  for(const x of channels)if(!(x instanceof Float32Array)||x.length!==channels[0].length)
    throw TypeError('Expected equal-length Float32 PCM channels');
  return channels.length*channels[0].byteLength
}
export function pcmBuffer(context,pcm){
  pcmBytes(pcm);
  const {channels,sampleRate}=pcm;
  const buffer=context.createBuffer(channels.length,channels[0].length,sampleRate);
  channels.forEach((v,i)=>buffer.copyToChannel(v,i));return buffer
}

// Register a complete dry bank without evicting any of the caller's assets.
// A custom renderer may build a string, a filtered loop or an existing clip.
export function registerSounds(mixer,recipes,{render=synthesize,defaults=undefined,prefix=''}={}){
  if(mixer.closed)throw Error('Mixer disposed');
  if(!recipes||typeof recipes!=='object'||Array.isArray(recipes)||typeof prefix!=='string'||typeof render!=='function')
    throw TypeError('Expected named sound recipes, a prefix and a renderer');
  const {used,limit}=mixer.report(),entries=Object.entries(recipes);
  let bytes=0,added=0;
  for(const entry of entries){
    const key=entry[0]=prefix+entry[0];
    if(!key||mixer.has(key))throw Error('Missing or occupied sound key '+key);
    if(defaults)entry[1]={...defaults,...entry[1]};
    if(render===synthesize)bytes+=soundInfo(entry[1]).bytes;
    else if(render===pcmBuffer)bytes+=pcmBytes(entry[1]);
    if(bytes>limit-used)
      throw RangeError('Sound bank exceeds available PCM bytes at '+key)
  }
  try{
    bytes=0;
    for(const [key,recipe] of entries){
      const buffer=render(mixer.context,recipe);
      bytes+=buffer?.length*buffer?.numberOfChannels*4;
      if(!Number.isSafeInteger(bytes)||typeof buffer?.getChannelData!=='function')
        throw TypeError('Expected an AudioBuffer for '+key);
      if(bytes>limit-used)throw RangeError('Sound bank exceeds available PCM bytes at '+key);
      mixer.add(key,buffer);added++
    }
    return mixer
  }catch(error){
    while(added)mixer.unload(entries[--added][0]);
    throw error
  }
}

function cleanup(attempt,reason){
  if(!attempt||attempt.disposed)return;
  attempt.disposed=true;attempt.controller.abort(reason);
  for(let i=attempt.resources.length-1;i>=0;i--){
    try{attempt.resources[i].dispose()}catch(error){console.warn(error)}
  }
  attempt.resources.length=0;
  attempt.mixer?.dispose();
  const c=attempt.owned;
  if(c&&c.state!=='closed')c.close().catch(()=>{});
  attempt.mixer=attempt.owned=attempt.value=null
}
function outputSwitch(c){
  try{return c.setSinkId('').then(()=>true,()=>false)}
  catch{return Promise.resolve(false)}
}

// A start owns its mixer. Only an internally-created context may be closed.
// The optional silent route overlaps opening the default output with synthesis.
export class AudioStartup{
  #options;#session;#closed=false;
  /** @param {import('./audio.js').MixerOptions & {asyncOutput?:boolean,asyncSampleRate?:number,budgetMs?:number}} options */
  constructor({asyncOutput=false,asyncSampleRate,budgetMs=2,...options}={}){
    if(asyncSampleRate!==undefined&&(!Number.isInteger(asyncSampleRate)||asyncSampleRate<8000||asyncSampleRate>96000))
      throw RangeError('asyncSampleRate must be 8000 to 96000 Hz');
    if(!Number.isFinite(budgetMs)||budgetMs<=0)throw RangeError('budgetMs must be positive');
    this.#options={asyncOutput,asyncSampleRate,budgetMs,options}
  }
  get closed(){return this.#closed}
  get ready(){return !!this.#session?.ready&&!this.mixer?.closed}
  get running(){
    const m=this.mixer;
    return this.ready&&!m.paused&&(m.offline||m.context.state==='running')
  }
  get mixer(){return this.#session?.attempt?.mixer??null}
  get silentContext(){return this.#session?.attempt?.owned??null}
  get asyncOutput(){return !!this.silentContext&&this.ready}
  get value(){return this.#session?.attempt?.value}
  get maxSliceMs(){return this.#session?.maxSliceMs??0}
  start(prepare,{signal=undefined,unlock=undefined}={}){
    if(this.#closed)return Promise.reject(Error('AudioStartup disposed'));
    if(this.mixer?.closed)this.reset();
    if(this.#session)return this.#session.promise;
    if(signal?.aborted)return Promise.reject(signal.reason??canceled());
    if(signal!=null&&(typeof signal.aborted!=='boolean'||typeof signal.addEventListener!=='function'||
      typeof signal.removeEventListener!=='function'))
      return Promise.reject(TypeError('Expected an AbortSignal'));
    const session={ready:false,maxSliceMs:0};
    this.#session=session;
    const abort=()=>{if(this.#session===session)this.reset(signal.reason)};
    session.detach=()=>signal?.removeEventListener('abort',abort);
    let resolve,reject;
    session.promise=new Promise((yes,no)=>{resolve=yes;reject=no});
    session.reject=reject;
    signal?.addEventListener('abort',abort,{once:true});
    // Install the shared promise first. Unlock can re-enter start from a
    // synchronous callback, and must still run within the original gesture.
    this.#open(session,prepare,unlock).then(value=>{
      if(this.#session!==session)return;
      session.detach();session.ready=true;resolve(value)
    },error=>{
      if(this.#session!==session)return;
      session.detach();this.#session=null;cleanup(session.attempt);reject(error)
    });
    return session.promise
  }
  async #open(session,prepare,unlock){
    const {options,asyncOutput,asyncSampleRate,budgetMs}=this.#options;
    const C=globalThis.AudioContext;
    let silent=asyncOutput&&!options.context&&!options.output&&globalThis.isSecureContext&&C?.prototype&&'setSinkId' in C.prototype&&typeof C.prototype.setSinkId==='function';
    for(;;){
      const controller=new AbortController(),signal=controller.signal;
      const attempt=session.attempt={controller,resources:[],mixer:null,owned:null,value:undefined};
      const scope={signal,own(item){
        if(typeof item?.dispose!=='function')throw TypeError('Expected a disposable audio resource');
        if(signal.aborted){item.dispose();check(signal)}
        attempt.resources.push(item);return item
      }};
      if(silent){
        /** @type {AudioContextOptions & {sinkId:{type:'none'}}} */
        const config={latencyHint:'interactive',sinkId:{type:'none'}};
        if(asyncSampleRate)config.sampleRate=asyncSampleRate;
        try{attempt.owned=new C(config)}catch{/* Standard device below. */}
      }
      const m=attempt.mixer=new Mixer({...options,context:attempt.owned??options.context});
      const offline='startRendering' in m.context&&typeof m.context.startRendering==='function';
      const ok=await (unlock?unlock(m,scope):m.unlock());
      check(signal);
      if(!ok||m.closed)throw Error('Audio unlock failed');
      const output=attempt.owned&&outputSwitch(attempt.owned);
      const job=prepare?.(m,scope);
      if(job?.next){
        const result=await prepareAudio(job,{budgetMs,offline,signal});
        session.maxSliceMs=Math.max(session.maxSliceMs,result.maxSliceMs);
        attempt.value=result.value
      }else attempt.value=await job;
      check(signal);
      if(output){
        const ready=await output;
        check(signal);
        if(!ready||attempt.owned?.sinkId?.type==='none'){
          cleanup(attempt);silent=false;
          if(this.#session!==session)throw canceled();
          continue
        }
        // A sink change can resolve before the audio clock resumes. Use a
        // new macrotask here, not a boosted scheduler.yield continuation.
        if(!offline){
          await task();check(signal);
          if(m.context.state!=='running'&&!await m.unlock())throw Error('Audio output unavailable')
        }
      }
      check(signal);
      if(m.closed)throw Error('Mixer disposed during audio preparation');
      return attempt.value
    }
  }
  cancel(){
    if(!this.#session||this.#session.ready)return false;
    this.reset();return true
  }
  reset(reason){
    const session=this.#session;
    if(!session)return;
    this.#session=null;session.detach();cleanup(session.attempt,reason);
    if(!session.ready)session.reject(reason??canceled())
  }
  dispose(){this.#closed=true;this.reset();this.#options=null}
}

/**
 * Convert measured per-clip BS.1770 LUFS (and optional true-peak dBTP) records into a
 * trim map in dB directly consumable by `Mixer.setVoiceTrims()`. Each clip is clamped to
 * `[maxCutDb, maxBoostDb]` and further capped so `truePeakDb + trimDb <= truePeakCeilingDb`.
 */
export function buildTrimMap(levels,{targetLufs=-17.5,maxBoostDb=8,maxCutDb=-12,truePeakCeilingDb=-1}={}){
  if(!levels||typeof levels!=='object')throw TypeError('Expected a clip level map or object');
  if(![targetLufs,maxBoostDb,maxCutDb,truePeakCeilingDb].every(Number.isFinite))throw RangeError('Invalid trim-map target');
  const out={};
  const entries=levels instanceof Map?levels.entries():Object.entries(levels);
  for(const [rawKey,info] of entries){
    const lufs=typeof info==='number'?info:info?.lufs;
    if(!Number.isFinite(lufs))continue;
    let trim=targetLufs-lufs;
    const tp=typeof info==='object'&&info!==null?info.truePeakDb:undefined;
    if(Number.isFinite(tp))trim=Math.min(trim,truePeakCeilingDb-tp);
    trim=Math.max(maxCutDb,Math.min(maxBoostDb,trim));
    out[String(rawKey)]=Math.round(trim*100)/100;
  }
  return out;
}
