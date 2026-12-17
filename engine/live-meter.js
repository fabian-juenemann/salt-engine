import {RenderMeter} from './render-meter.js';

const clock=()=>performance.now();
function mode(value){
  if(value!=='auto'&&value!=='fhd')throw RangeError('Unknown resolution');
  return value
}

// Whichever owner disposes first releases the same binding.
class Binding extends RenderMeter{
  dispose(){
    if(this.disposed)return;
    const owner=this.owner;this.owner=null;
    try{super.dispose()}finally{owner?._release(this)}
  }
}

// A panel-independent source manager. No interval, RAF, selectors or network.
// Optional observation lives only as long as an enabled, visible binding.
export class LiveMeter{
  constructor({enabled=false,resolution='auto',capacity,clock:now=clock,onChange}={}){
    this._mode=mode(resolution);this._enabled=!!enabled;
    this._options={capacity,clock:now};this._notify=onChange;
    this._meter=null;this._canvas=null;this.disposed=false
  }
  get preference(){return this._mode}
  get enabled(){return this._enabled}
  get active(){return !!this._meter?.enabled}
  get meter(){return this._meter}
  get canvas(){return this._canvas}
  get lost(){return !!this._lost}
  custom(source={}){
    if(this.disposed)throw Error('LiveMeter disposed');
    if(!source||typeof source!=='object')throw TypeError('Expected a render source');
    const meter=new Binding(source,this._options);
    this._meter?.dispose();
    meter.owner=this;this._meter=meter;
    const canvas=this._canvas=source.canvas??source.renderer?.domElement??source.stage?.canvas??null;
    const doc=this._doc=canvas?.ownerDocument??globalThis.document,win=doc?.defaultView??globalThis;
    const off=this._off=[];
    const on=(target,name,fn)=>{
      if(!target?.addEventListener)return;
      target.addEventListener(name,fn);off.push(()=>target.removeEventListener?.(name,fn))
    };
    this._away=this._frozen=false;
    this._lost=!!source.stage?.lost;
    try{
      on(doc,'visibilitychange',()=>this._sync());
      on(doc,'freeze',()=>{this._frozen=true;this._sync()});
      on(doc,'resume',()=>{this._frozen=false;this._sync()});
      on(win,'pagehide',event=>{
        if(!event.persisted){meter.dispose();return}
        this._away=true;this._sync()
      });
      on(win,'pageshow',()=>{this._away=this._frozen=false;this._sync()});
      on(canvas,'webglcontextlost',()=>{this._lost=true;this._sync()});
      on(canvas,'webglcontextrestored',()=>{this._lost=false;this._sync()});
      source.setResolution?.(this._mode);
      this._sync('source');return meter
    }catch(error){meter.dispose();throw error}
  }
  open(){if(!this.disposed&&!this._enabled){this._enabled=true;this._sync('open')}}
  close(){if(this._enabled){this._enabled=false;this._sync('close')}}
  setResolution(value){
    if(this.disposed||mode(value)===this._mode)return;
    const source=this._meter?.source;
    source?.setResolution?.(value);
    this._mode=value;this.reset()
  }
  reset(){
    if(this.disposed)return;
    this._meter?.reset();this._resetInput();this._notify?.('reset')
  }
  _sync(reason='activity'){
    const meter=this._meter,s=meter?.source.stage;
    const away=this._away||this._frozen;
    if(away&&s&&!s.disposed)this._unhold??=s.hold?.();
    else if(this._unhold){this._unhold();this._unhold=null}
    const active=this._enabled&&!away&&!this._lost&&!this._doc?.hidden;
    if(meter&&meter.enabled!==active){
      meter.enable(active);
      if(active)this._observe();else this._stop()
    }
    this._notify?.(reason)
  }
  _resetInput(){
    this._input=null;this._inputAt=this._options.clock();this._inputId=0
  }
  _observe(){
    const canvas=this._canvas,source=this._meter.source,win=this._doc?.defaultView??globalThis;
    this._resetInput();
    if(!canvas)return;
    // Keep discrete Event Timing off the pointermove and render paths.
    try{
      const Observer=win.PerformanceObserver;
      if(Observer?.supportedEntryTypes?.includes('event')){
        this._events=new Observer((batch,owner)=>{
          if(owner!==this._events||!this.active)return;
          for(const e of batch.getEntries()){
            if(e.target!==canvas||!(e.startTime>=this._inputAt)||!Number.isFinite(e.duration)||e.duration<16||
               !/^(pointerdown|pointerup|click|keydown|keyup)$/.test(e.name))continue;
            if(e.interactionId&&this._inputId===e.interactionId&&this._input?.ms>=e.duration)continue;
            this._inputAt=e.startTime;this._inputId=e.interactionId;
            this._input={event:e.name,ms:e.duration,delayMS:e.processingStart-e.startTime,
              handlerMS:e.processingEnd-e.processingStart,thresholdMS:16}
          }
        });
        this._events.observe({type:'event',durationThreshold:16})
      }
    }catch{this._events?.disconnect();this._events=null}
    // Observe custom CSS size. A Stage already tracks logical dimensions.
    if(source.stage||!source.setResolution||canvas.nodeType!==1||!win.ResizeObserver)return;
    try{
      this._sizing=new win.ResizeObserver(([entry],owner)=>{
        if(owner!==this._sizing||entry?.target!==canvas)return;
        const {width,height}=entry.contentRect;this._area=width*height
      });
      this._sizing.observe(canvas)
    }catch{this._sizing?.disconnect();this._sizing=null}
  }
  _stop(){
    this._events?.disconnect();this._events=this._input=null;
    this._sizing?.disconnect();this._sizing=null;this._area=0
  }
  recentInput(){
    return this._input&&this._options.clock()-this._inputAt<5000?{...this._input}:null
  }
  measured(){
    const meter=this._meter;
    if(!meter||meter.disposed)return null;
    const r=meter.read(),s=meter.source.stage;
    if(this._area&&r.width&&r.height)r.scale=Math.sqrt(r.width*r.height/this._area);
    if(meter.source.loading){r.fps=null;r.seconds=0;r.idle=false}
    else if(r.idle&&s&&(s.paused||s.outside||s.holds||s.running&&(s.continuous||s.remaining)))r.idle=false;
    return r
  }
  read(){
    return {version:1,resolution:this._meter?.source.setResolution?this._mode:null,
      observed:new Date().toISOString(),render:this.measured(),input:this.recentInput()}
  }
  _release(meter){
    if(meter!==this._meter)return;
    this._stop();for(const off of this._off)off();this._off=null;
    this._meter=this._canvas=this._doc=null;this._lost=false;
    this._unhold?.();this._unhold=null;
    this._notify?.('release')
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this._enabled=false;
    this._meter?.dispose();this._notify=null
  }
}

// Request local diagnostics explicitly. The Three renderer already owns
// the context. Never ask a canvas for one, or fall back to another adapter.
function optional(read){
  try{return read()??null}catch{return null}
}
export function webglRenderer(source){
  const renderer=source?.renderer??source?.stage?.renderer;
  return renderer?.isWebGLRenderer&&!renderer.isCanvasRenderer&&
    !source.stage?.disposed&&!source.stage?.lost?renderer:null
}
export function inspectGPU(source){
  const gl=optional(()=>webglRenderer(source)?.getContext());
  if(!gl||optional(()=>gl.isContextLost())!==false)return null;
  const info=optional(()=>gl.getExtension('WEBGL_debug_renderer_info'));
  const label=info&&optional(()=>gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
  const size=optional(()=>gl.getParameter(gl.MAX_TEXTURE_SIZE));
  // Detect timer support without starting a query or consuming a disjoint flag.
  const timer=optional(()=>!!gl.getExtension('EXT_disjoint_timer_query_webgl2'));
  return {
    label:typeof label==='string'&&label.trim()?label.trim():null,
    maxTextureSize:Number.isSafeInteger(size)&&size>0?size:null,
    timer
  }
}

// Use the panel's 30 FPS reference for custom loops without a Stage budget.
// The ratio can exceed 100% and is unrelated to OS GPU utilization.
export function gpuBudget(report){
  const target=report?.targetMS,gpu=report?.gpu;
  const budget=Number.isFinite(target)&&target>0?target:1000/30;
  const p95=gpu?.samples>0&&Number.isFinite(gpu.p95)&&gpu.p95>0?gpu.p95:null;
  return {budget,p95,percent:p95===null?null:100*p95/budget}
}
