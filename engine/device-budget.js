import {chooseProfile} from './capabilities.js';
import {MiB,clamp} from './math.js';

const kinds=['texture','geometry','audio','stream'];
const empty=()=>({texture:0,geometry:0,audio:0,stream:0});
const sum=u=>u.texture+u.geometry+u.audio+u.stream;
const amount=n=>Number.isSafeInteger(n)&&n>=0&&n<=2**40;
const mean=(total,peak,n)=>n>2?(total-peak)/(n-1):n?total/n:null;
const cap=(ram,canvas)=>MiB*(canvas?32:!(ram>0)?128:ram<=.5?48:ram<=1?72:ram<=2?96:ram<=4?144:256);

// A single conservative ledger for machines where all devices may share RAM.
// Device hints seed limits only. No driver queries, polling, frame cap, forced
// eviction or second resolution controller. Stage owns adaptive resolution.
export class DeviceBudget{
  constructor(caps={},{
    width=1280,height=720,targetFps=30,mode='auto',maxBytes,extraBytes=0,bytesPerPixel,passBytes=0,audit,pressure=false
  }={}){
    const profile=this.profile=chooseProfile(caps,{mode});
    const canvas=profile.name==='canvas',threads=caps.threads||2;
    this.maxBytes=maxBytes??cap(caps.memoryGiB,canvas);
    this.bytesPerPixel=bytesPerPixel??(canvas?8:12);
    if(!(Number.isFinite(targetFps)&&targetFps>=10&&targetFps<=240&&this.bytesPerPixel>0&&
        Number.isFinite(this.bytesPerPixel)&&this.bytesPerPixel<=1024&&amount(extraBytes)&&
        amount(this.maxBytes)&&this.maxBytes))throw RangeError('Invalid device budget');
    this.targetMS=1000/targetFps;
    this._extra=extraBytes;this._audit=audit;
    this._save=!!caps.dataSaver;
    this._parallel=!!caps.parallelCompile;
    this._rate=this._refreshMS=this._mapHold=0;
    this._streams=canvas||this._save||threads<4||profile.name==='low'?1:threads<8?2:3;
    this._map=Math.min(caps.maxTexture||profile.textureSize,profile.textureSize*2);
    this._external=empty();this._leased=empty();
    this._pending=this._speculative=this._peak=this._blocked=this._samples=0;
    this._level=this._held=this._trial=0;
    this.active=true;this.disposed=false;
    this.limits={detail:1};
    this._reset();
    this.resize(width,height,passBytes);
    if(pressure===true)this._watchCPU=watchCPU(this)
  }
  get pressure(){return this._pressure??null}
  _reset(){
    this._cpu=this._gpu=this._dt=null;
    this._heat=this._cool=this._guard=0;
    this._clear()
  }
  _clear(){
    this._n=this._nc=this._ng=this._duration=this._cost=this._time=0;
    this._peakCPU=this._peakGPU=this._peakDT=0
  }
  resize(width,height,passBytes=this._pass){
    if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||
        width>1048576||height>1048576||!amount(passBytes))throw RangeError('Invalid render target');
    if(this.disposed||width===this._width&&height===this._height&&passBytes===this._pass)return this;
    this._width=width;this._height=height;this._pass=passBytes;
    const pixels=width*height,l=this.limits;
    this._costPerPixel=this.bytesPerPixel+passBytes/pixels;
    l.targetBytes=Math.ceil(pixels*this.bytesPerPixel)+this._extra+passBytes;
    const room=l.assetBytes=Math.max(0,this.maxBytes-l.targetBytes);
    l.audioBytes=Math.min(this.profile.audioBytes,Math.floor(room*.14));
    l.streamBytes=Math.min(this._streams*8*MiB,Math.floor(room*.18));
    const visible=room-l.audioBytes-l.streamBytes;
    l.geometryBytes=Math.floor(visible*.28);l.textureBytes=visible-l.geometryBytes;
    this._refresh();
    return this
  }
  // Existing pools may report resident plus reserved charges instead of
  // creating duplicate leases. Missing keys retain their previous values.
  usage(charges){
    if(!charges||typeof charges!=='object'||Array.isArray(charges))throw TypeError('Expected byte counts');
    let changed;
    for(const k in charges)if(Object.hasOwn(charges,k)){
      const n=charges[k];
      if(!kinds.includes(k)||!amount(n))throw RangeError('Invalid byte count for '+k);
      if(n!==this._external[k])(changed??={})[k]=n
    }
    if(changed&&!this.disposed){Object.assign(this._external,changed);this._refresh()}
    return this
  }
  _refresh(){
    const l=this.limits,total=sum(this._leased)+sum(this._external),room=l.assetBytes;
    l.freeBytes=Math.max(0,room-total);
    // Keep at least half the plan available to content in auto mode.
    // Fixed modes remain billed at the actual size even if they exceed it.
    const forPixels=Math.min(this.maxBytes*.5,this.maxBytes-total)-this._extra;
    l.maxPixels=Math.max(0,Math.min(this.profile.maxPixels,Math.floor(forPixels/this._costPerPixel)));
    this._peak=Math.max(this._peak,total+l.targetBytes);
    this._tight=!room||total>=room*(this._tight?.77:.9);
    if(this._tight)this._mapHold=2000;
    this._pace()
  }
  _pace(){
    const l=this.limits,live=this.active&&!this.disposed;
    const cpu=this._cpu??0,gpu=this._gpu??0,t=this.targetMS,work=Math.max(cpu,gpu);
    const late=this._dt>t+Math.max(.7,t*.03);
    const busy=work>=t*(late?.72:.90);
    l.bottleneck=this._tight?'memory':busy?
      (Math.min(cpu,gpu)>work*.85?'mixed':gpu>cpu?'gpu':'cpu'):
      late?'cadence':this._dt===null?'unknown':'none';
    const level=Math.max(this._level,this._tight?2:0);
    // Keep margin for input at the observed faster cadence, too.
    const gap=Math.min(t,this._dt??t)-work;
    const slice=Math.min(this._gpu===null?1:2.5,t*.075,(this._refreshMS||t)*.12);
    // A slow unmeasured cadence can be a display limit. Close speculative
    // starts until there is headroom, without diagnosing GPU overload.
    const defer=this._guard||late&&(this._gpu===null||this._cpu===null);
    const background=!defer&&!busy&&!this._tight&&!this._deferCPU;
    l.workMS=live&&l.freeBytes&&!defer?clamp(gap*.22,0,slice/(level+1)):0;
    l.streams=live&&l.freeBytes?Math.max(1,this._streams-(defer?3:level)):0;
    l.preloads=!this._save&&!level&&background&&l.workMS>=.5&&l.streams?
      Math.min(this.profile.preload,Math.max(1,l.streams-1)):0;
    l.compiles=background&&l.workMS>=(this._parallel?.4:.9)?1:0;
    l.uploadBytes=l.streams&&l.workMS>0?Math.min(l.freeBytes,
      Math.floor(l.workMS*(this._rate||MiB)),8*MiB):0;
    // A square RGB material with 3 RGBA8 maps and full mip chains.
    const map=Math.min(this._map,Math.sqrt(l.textureBytes/16));
    l.maxTexture=map<1?0:2**Math.max(0,Math.floor(Math.log2(map))-(level>=2||this._mapHold?1:0));
    this._goal=1-level*.1
  }
  // CPU submission cost only. Tiny maps and quantized zero timings give
  // unreliable rates. Reduce quickly on a stall, reopen gradually.
  submitted(bytes,cpuMS){
    if(!amount(bytes)||!(Number.isFinite(cpuMS)&&cpuMS>=0))throw RangeError('Invalid submission');
    if(!this.active)return;
    if(cpuMS>this.targetMS)this._guard=3;
    else if(!bytes)return;
    if(bytes>=32768&&cpuMS>=.1){
      const rate=clamp(bytes/cpuMS,MiB/8,8*MiB),base=this._rate||MiB;
      this._rate=base+(rate-base)*(rate<base?.8:.15)
    }
    this._pace()
  }
  // A new scene may respond differently to the same amount of work.
  // Rearm probes without changing the resident set or jumping in detail.
  reset(){
    this._held=this._trial=0;
    this._reset();this._pace();
    return this
  }
  setActive(value){
    const active=!!value&&!this.disposed;
    if(active!==this.active){this.active=active;this._reset();this._watchCPU?.();this._pace()}
    return this
  }
  // Submit actual intervals from completed frames. Ignore long gaps and
  // remove one peak per channel before acting on repeated pressure.
  sample(frameMS,cpuMS,gpuMS){
    const l=this.limits;
    if(!this.active)return l;
    if(!(frameMS>0&&Number.isFinite(frameMS))){this._reset();this._pace();return l}
    this._audit?.add(frameMS);this._samples++;
    if(frameMS>1000){this._reset();this._guard=3;this._pace();return l}
    const t=this.targetMS,ms=Math.min(frameMS,t*3);
    // During cuts the new lease and its predecessor overlap briefly. Keep
    // just the new-image recommendation steady through that handoff.
    if(this._mapHold&&!this._tight){
      this._mapHold=Math.max(0,this._mapHold-ms);
      if(!this._mapHold)this._pace()
    }
    if(!Number.isFinite(cpuMS)||cpuMS<0)cpuMS=null;
    if(!Number.isFinite(gpuMS)||gpuMS<=0)gpuMS=null;
    // A single spike pauses background starts without lowering detail.
    if(frameMS>Math.max(90,t*2.5)||cpuMS>t||gpuMS>t||ms>1.5*t&&!(gpuMS>0)){
      const stopped=this._guard;this._guard=3;
      if(!stopped)this._pace()
    }else if(this._guard&&!--this._guard)this._pace();
    this._duration+=ms;this._peakDT=Math.max(this._peakDT,ms);
    if(cpuMS!==null){
      const c=Math.min(cpuMS,t*3);
      this._cost+=c;this._nc++;this._peakCPU=Math.max(this._peakCPU,c)
    }
    if(gpuMS!==null){
      const g=Math.min(gpuMS,t*3);
      this._time+=g;this._ng++;this._peakGPU=Math.max(this._peakGPU,g)
    }
    if(++this._n>=5&&this._duration>=240){
      this._cpu=mean(this._cost,this._peakCPU,this._nc);
      this._gpu=mean(this._time,this._peakGPU,this._ng);
      this._dt=mean(this._duration,this._peakDT,this._n);
      const load=Math.max(this._cpu??0,this._gpu??0)/t;
      const late=this._dt>t+Math.max(.7,t*.03);
      if(this._trial>0)this._trial=Math.max(0,this._trial-this._duration);
      if(load>=(late?.72:.9)){
        this._cool=0;
        if(++this._heat>=(this._ng===1&&this._gpu>this._cpu?3:2)){
          this._heat=0;this._level=Math.min(3,this._level+1);
          // A higher tier can itself cause a missed swap. Hold the last
          // safe one until work drops measurably or the scene changes.
          if(this._trial){
            this._held=this._level;this._trial=0;
            this._baseline=this._probe;this._timed=this._probeTimed
          }
        }
      }else{
        this._heat=0;
        const measured=this._cpu!==null||this._gpu!==null;
        // A timer can disappear mid-scene. A sustained fast cadence gives
        // independent evidence of recovery when the CPU also got cheaper.
        const evidence=!this._timed||this._gpu!==null||this._dt<t*.72;
        const room=this._held!==this._level||load<this._baseline*.82&&evidence;
        if(this._level&&room&&!this._tight&&load<.72&&measured&&
            (!late||this._gpu!==null&&this._cpu!==null)&&Math.abs(this._goal-l.detail)<.04){
          this._cool+=this._duration;
          if(this._cool>=2000){
            if(this._level===this._held)this._held=0;
            this._probe=load;this._probeTimed=this._gpu!==null;
            this._trial=5400;this._level--;this._cool=0
          }
        }else this._cool=0
      }
      this._clear();this._pace()
    }
    const change=this._goal-l.detail;
    if(change)l.detail=Math.abs(change)<.0001?this._goal:
      l.detail+change*Math.min(ms/(change<0?450:1300),.09);
    return l
  }
  frame(stage,buffer){
    if(!this.active||stage.disposed||stage.lost||stage.paused||stage.hidden||stage.outside||stage.holds)
      return this.limits;
    const d=stage.dimensions,s=stage.stats;
    const same=this._stats===s,changed=!same||s.epoch!==this._epoch;
    const refresh=stage.pacer?.refresh;
    this._refreshMS=refresh>=3&&refresh<=100?refresh:0;
    // The browser may have allocated a smaller surface. Read its dimensions
    // only on resize / resync. Keep independent pass attachments fully billed.
    let width=d.x,height=d.y;
    if(buffer){
      if(changed||this._x!==d.x||this._y!==d.y){
        width=buffer.drawingBufferWidth;height=buffer.drawingBufferHeight;
        if(!width||!height){this._x=0;this._guard=3;this._pace();return this.limits}
        this._x=d.x;this._y=d.y
      }else{width=this._width;height=this._height}
    }else this._x=0;
    this.resize(width,height,stage.pass?.bytes??0);
    if(changed){
      this._stats=s;this._epoch=s.epoch;
      this.reset()
    }
    if(same&&s.i===this._i){if(changed)this._j=s.j;return this.limits}
    const fresh=(!same||s.j!==this._j)&&s.j>0;
    // Timer.begin can retire several old queries together. Account for all
    // valid costs in this epoch, including a stall before a cheap last draw.
    if(!changed&&fresh&&s.gpu&&s.j-this._j>1){
      for(let j=Math.max(this._j,s.j-s.capacity);j<s.j-1;j++){
        const ms=s.gpu[j%s.capacity];
        if(!(ms>0&&Number.isFinite(ms)))continue;
        if(ms>this.targetMS&&this._guard!==4){this._guard=4;this._pace()}
        const g=Math.min(ms,this.targetMS*3);
        this._time+=g;this._ng++;this._peakGPU=Math.max(this._peakGPU,g)
      }
    }
    this._j=s.j;this._i=s.i;
    if(!s.i)return this.limits;
    const i=(s.i-1)%s.capacity;
    return this.sample(s.frame[i],s.cpu[i],fresh?s.lastGpu:0)
  }
  // Updating the projection on every fractional change invalidates spatial
  // caches. Quantize only the requested LOD, never the drawing buffer.
  lodHeight(height=this._height){
    if(!(height>0&&Number.isFinite(height)))throw RangeError('Invalid LOD height');
    return Math.max(1,Math.round(height*(Math.round(this.limits.detail*40)/40)))
  }
  canWork(costMS,spentMS=0){
    return this.limits.workMS>0&&Number.isFinite(costMS)&&Number.isFinite(spentMS)&&
      costMS>=0&&spentMS>=0&&costMS+spentMS<=this.limits.workMS
  }
  canLoad(kind,bytes,opts){
    const temp=opts?.tempBytes??0;
    if(!kinds.includes(kind)||!amount(bytes)||!amount(temp))throw RangeError('Invalid load estimate');
    const l=this.limits;
    if(this._pending>=l.streams||bytes+temp>l.freeBytes)return false;
    if(!opts?.preload)return true;
    // Foreground requests may borrow between categories. Leave space for
    // replacement assets and their live predecessors during a transition.
    const k=kind;
    return this._speculative<l.preloads&&l.freeBytes-bytes-temp>=l.assetBytes*.2&&
      this._external[k]+this._leased[k]+bytes<=l[k+'Bytes']&&
      this._external.stream+this._leased.stream+temp+(k==='stream'?bytes:0)<=l.streamBytes
  }
  reserve(kind,bytes,opts){
    if(!this.canLoad(kind,bytes,opts)){this._blocked++;return null}
    const speculative=!!opts?.preload,ledger=this._leased;
    let temp=opts?.tempBytes??0,pending=true,closed=false;
    this._pending++;if(speculative)this._speculative++;
    ledger[kind]+=bytes;ledger.stream+=temp;this._refresh();
    const settle=()=>{
      if(!pending)return;
      pending=false;this._pending--;
      if(speculative)this._speculative--;
      ledger.stream-=temp;temp=0
    };
    return {
      commit:(actual=bytes)=>{
        if(closed||!pending||this.disposed)return false;
        if(!amount(actual))throw RangeError('Invalid measured bytes');
        settle();ledger[kind]+=actual-bytes;bytes=actual;
        this._refresh();
        return this.chargedBytes<=this.maxBytes
      },
      release:()=>{
        if(closed||this.disposed)return;
        closed=true;settle();ledger[kind]-=bytes;this._refresh()
      }
    }
  }
  get chargedBytes(){return this.limits.targetBytes+sum(this._external)+sum(this._leased)}
  report(){
    const chargedBytes=this.chargedBytes;
    return {active:this.active,disposed:this.disposed,profile:this.profile.name,targetMS:this.targetMS,pressure:this.pressure,
      width:this._width,height:this._height,extraBytes:this._extra,passBytes:this._pass,
      maxBytes:this.maxBytes,chargedBytes,overBytes:Math.max(0,chargedBytes-this.maxBytes),
      peakBytes:this._peak,pending:this._pending,preloading:this._speculative,blocked:this._blocked,
      leased:{...this._leased},external:{...this._external},limits:{...this.limits},
      cpuMS:this._cpu,gpuMS:this._gpu,frameMS:this._dt,samples:this._samples,
      submitBytesPerMS:this._rate||null}
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this._watchCPU?.();this._watchCPU=null;this.setActive(false);
    this._stats=this._audit=null;this._pending=this._speculative=this._pass=this._extra=0;
    this._external=empty();this._leased=empty();
    for(const k of Object.keys(this.limits))this.limits[k]=0;
    this.limits.bottleneck='unknown';this.limits.detail=1
  }
}

// Browser pressure is a qualitative hint, independent of the frame estimator.
// Subscribe only when requested. A failed observer leaves the normal plan intact.
function watchCPU(budget){
  let Observer;
  try{
    if(globalThis.isSecureContext===false||typeof AbortController!=='function')return;
    Observer=globalThis.PressureObserver;
    const sources=Observer?.knownSources;
    if(typeof Observer!=='function'||sources&&!sources.includes('cpu'))return
  }catch{return}
  const doc=globalThis.document,win=doc?.defaultView??globalThis;
  const scope=new AbortController(),options={signal:scope.signal};
  let current,gone=false,frozen=false;
  function apply(state,hidden=false){
    const hold=hidden||state==='serious'||state==='critical';
    budget._pressure=state;
    if(hold===!!budget._deferCPU)return;
    budget._deferCPU=hold;
    if(budget.active&&!budget.disposed)budget._pace()
  }
  function stop(hidden){
    const old=current;current=null;
    try{old?.disconnect()}catch{}
    apply(null,hidden)
  }
  function close(){scope.abort();stop(false);budget._watchCPU=null}
  function sync(event){
    if(scope.signal.aborted)return;
    if(budget.disposed){close();return}
    switch(event?.type){
      case 'pagehide':gone=true;break;
      case 'pageshow':gone=frozen=false;break;
      case 'freeze':frozen=true;break;
      case 'resume':frozen=false
    }
    const hidden=gone||frozen||!!doc?.hidden;
    if(hidden||!budget.active){stop(hidden);return}
    if(current)return;
    apply(null);
    try{
      const observer=current=new Observer(records=>{
        // An old subscription can still deliver a queued record after resume.
        if(current!==observer||!budget.active||budget.disposed||doc?.hidden)return;
        for(let i=records?.length-1;i>=0;i--){
          const record=records[i],state=record?.state;
          if(record?.source!==undefined&&record.source!=='cpu')continue;
          if(state==='nominal'||state==='fair'||state==='serious'||state==='critical'){
            apply(state);break
          }
        }
      });
      Promise.resolve(observer.observe('cpu',{sampleInterval:1000})).catch(()=>{
        if(current===observer)close()
      })
    }catch{close()}
  }
  try{
    for(const name of ['visibilitychange','freeze','resume'])doc?.addEventListener(name,sync,options);
    for(const name of ['pagehide','pageshow'])win.addEventListener?.(name,sync,options);
    sync()
  }catch{close()}
  if(!scope.signal.aborted)return sync
}
