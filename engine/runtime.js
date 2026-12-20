import {WebGLRenderer,Scene,PerspectiveCamera,SRGBColorSpace,NoToneMapping,ACESFilmicToneMapping,Vector2} from 'three';
import {clamp} from './math.js';
import {trackForLoss,releaseForLoss,passTarget,compileForTarget} from './context.js';
import {ResolutionBudget} from './budget.js';
import {SpikeLog} from './frame-audit.js';
import {divisorFor} from './pacing30.js';
import {watchDevicePixelRatio} from './viewport.js';

// Opaque render items only. Honor artist-defined groups and layers first, then
// draw near fragments before distant ones to exploit hardware depth rejection.
export function frontToBack(a,b){
  return a.groupOrder-b.groupOrder||a.renderOrder-b.renderOrder||a.z-b.z||
    a.material.id-b.material.id||(a.materialVariant||0)-(b.materialVariant||0)||a.id-b.id
}

const even=v=>Math.max(2,2*Math.round(v/2));
const evenDown=v=>Math.max(2,2*Math.floor(v/2));

// A narrow image can exceed one hardware limit while still meeting the pixel
// budget. Read the limits once per context, never during a scale change.
function rasterBounds(renderer){
  if(renderer.isCanvasRenderer)return null;
  const gl=renderer.getContext?.();
  const read=key=>{
    if(key!==undefined)try{return gl.getParameter(key)}catch{}
  };
  const edge=value=>Number.isFinite(value)&&value>=2?evenDown(value):Infinity;
  const texture=renderer.capabilities?.maxTextureSize??read(gl?.MAX_TEXTURE_SIZE);
  const side=Math.min(edge(texture),edge(read(gl?.MAX_RENDERBUFFER_SIZE)));
  const viewport=read(gl?.MAX_VIEWPORT_DIMS);
  return {x:Math.min(side,edge(viewport?.[0])),y:Math.min(side,edge(viewport?.[1]))}
}
function fitScale(w,h,scale,bounds){
  // An edge that already rounds into range must leave the other axis alone.
  if(!bounds||even(w*scale)<=bounds.x&&even(h*scale)<=bounds.y)return scale;
  return Math.min(scale,bounds.x/w,bounds.y/h)
}

// A link may outlive a graphics context. Clearing the batch callback releases
// the stage even if an old driver promise never settles.
function waitForLink(batch,pending){
  batch.count++;
  const complete=()=>{if(--batch.count===0)batch.resume?.()};
  Promise.resolve(pending).then(complete,complete)
}

// Mean, quantiles and the count of frames over 40 ms for the first m entries.
function distribution(data,m){
  if(!m)return null;
  const a=data.slice(0,m).sort(),q=t=>a[Math.ceil(t*m)-1];let sum=0,late=0;
  for(let i=0;i<m;i++){sum+=a[i];if(a[i]>40)late++}
  return {mean:sum/m,p50:q(.5),p95:q(.95),p99:q(.99),max:a[m-1],samples:m,over40:late}
}

// Timing segments of a frame. A frame starts in 'other'; passes mark themselves.
// prepass, vis and sky are the M2 frame-core buckets. They appear in passMs only once a frame marked
// one of them, so a Stage without the M2 pipeline reports exactly the six legacy keys. ssr and taau
// are the M3 buckets (reflections, temporal upscaler): they appear only once a frame marked one of them.
const PASSES=/* @__PURE__ */Object.freeze(['scene','ao','post','shadows','mirrors','other','prepass','vis','sky','ssr','taau']);
const PASS_INDEX=/* @__PURE__ */Object.freeze({scene:0,ao:1,post:2,shadows:3,mirrors:4,other:5,prepass:6,vis:7,sky:8,ssr:9,taau:10});
const OTHER=5,EXTENDED=6,M3=9,TOTAL=11,SEGMENTS=32,RING=8;
// The Stage inside draw(), so the shadow map wrapper can mark its time.
let ACTIVE=null;
const SHADOW_WRAPS=new WeakMap();
function wrapShadows(renderer){
  const map=renderer.shadowMap;
  if(!map||typeof map.render!=='function'||renderer.isCanvasRenderer)return;
  let entry=SHADOW_WRAPS.get(map);
  if(!entry){
    const inner=map.render;
    const wrapped=function(lights,scene,camera){
      const stage=ACTIVE;
      // Three calls this on every render; mark only when the maps really draw.
      if(stage===null||stage.renderer.shadowMap!==this||!this.enabled||!lights?.length||this.autoUpdate===false&&this.needsUpdate===false)
        return inner.call(this,lights,scene,camera);
      const previous=stage.passMark('shadows');
      try{return inner.call(this,lights,scene,camera)}finally{stage.passMark(previous)}
    };
    SHADOW_WRAPS.set(map,entry={inner,wrapped,users:0});map.render=wrapped
  }
  entry.users++
}
function unwrapShadows(renderer){
  const map=renderer.shadowMap,entry=map&&SHADOW_WRAPS.get(map);
  if(!entry||--entry.users>0)return;
  SHADOW_WRAPS.delete(map);if(map.render===entry.wrapped)map.render=entry.inner
}

// Track frames independently from GPU execution. Timer queries are read several frames later.
export class FrameStats{
  constructor(capacity=300){
    this.capacity=Math.max(2,capacity|0);
    this.frame=new Float32Array(this.capacity);this.cpu=new Float32Array(this.capacity);
    this.gpu=new Float32Array(this.capacity);this.reset()
  }
  reset(){this.i=this.j=0;this.invalidate()}
  invalidate(){this.epoch=((this.epoch||0)+1)|0;this.gpuStart=this.j;this.lastGpu=0}
  add(dt,cpu){const i=this.i++%this.capacity;this.frame[i]=dt;this.cpu[i]=cpu}
  gpuSample(ms){if(ms>0&&ms<5000){this.lastGpu=ms;this.gpu[this.j++%this.capacity]=ms}}
  read(){
    const dist=(data,n)=>distribution(data,Math.min(n,this.capacity));
    const f=dist(this.frame,this.i);
    return {fps:f&&f.mean>0?1000/f.mean:0,frame:f,cpu:dist(this.cpu,this.i),gpu:dist(this.gpu,this.j)}
  }
}
// GPU time per frame from sequential TIME_ELAPSED queries, one per timing segment.
// WebGL 2 allows one active query, so a mark ends the running query and begins the
// next. Results are read several frames later; their sum is the frame time.
class Timer{
  constructor(gl,stats){
    this.gl=gl;this.stats=stats;
    try{this.ext=gl.getExtension('EXT_disjoint_timer_query_webgl2')}catch{this.ext=null}
    this.frames=[];
    if(this.ext)for(let i=0;i<RING;i++)this.frames.push({queries:new Array(SEGMENTS).fill(null),names:new Uint8Array(SEGMENTS),n:0,epoch:0});
    this.sums=this.ext?new Float64Array(TOTAL):null;this.read=this.count=0;this.active=null;this.sink=null
  }
  begin(){
    const {gl,ext,stats,frames,sums}=this;
    if(!ext||gl.isContextLost()||this.active)return 0;
    let fresh=0,ready=0,limit=this.count;
    // Keep the usual single result or an empty queue cheap. After two
    // ready frames, a ready tail covers all earlier queries of this type.
    while(ready<limit){
      const item=frames[(this.read+ready)%RING];
      if(!gl.getQueryParameter(item.queries[item.n-1],gl.QUERY_RESULT_AVAILABLE))break;
      // WebGL keeps availability fixed during this task. One disjoint
      // check covers all the completed queries. A missing reply can
      // precede the context loss event.
      if(!ready){
        const disjoint=gl.getParameter(ext.GPU_DISJOINT_EXT);
        if(disjoint||disjoint==null){this.dispose();stats.invalidate();break}
      }
      if(++ready===2&&limit>3){
        const tail=frames[(this.read+limit-1)%RING];
        if(gl.getQueryParameter(tail.queries[tail.n-1],gl.QUERY_RESULT_AVAILABLE)){ready=limit;break}
        limit--
      }
    }
    while(ready>0){
      ready--;
      const item=frames[this.read];
      if(item.epoch===stats.epoch){
        sums.fill(0);let total=0;
        for(let k=0;k<item.n;k++){
          const ns=gl.getQueryParameter(item.queries[k],gl.QUERY_RESULT);
          if(ns==null){this.dispose();stats.invalidate();return 0}
          const ms=ns*.000001;
          sums[item.names[k]]+=ms;total+=ms
        }
        if(total>0&&total<5000){
          fresh=total;
          if(this.sink)this.sink(sums,total);else stats.gpuSample(total)
        }
      }
      this.read=(this.read+1)%RING;this.count--
    }
    if(this.count===RING)return fresh;
    const item=frames[(this.read+this.count)%RING];
    item.n=0;item.epoch=stats.epoch;this.active=item;
    this.mark(OTHER);
    // An allocation failure invalidates future timings. A completed sample
    // has already reached its sink and still describes the previous frame.
    if(!item.n)this.active=null;
    return fresh
  }
  // Switch the running query to another segment. Out of slots, the time stays with the current one.
  mark(index){
    const item=this.active,gl=this.gl;
    if(!item||gl.isContextLost())return;
    if(item.n){
      if(item.names[item.n-1]===index||item.n===SEGMENTS)return;
      gl.endQuery(this.ext.TIME_ELAPSED_EXT)
    }
    let q=item.queries[item.n];
    if(!q){
      try{q=gl.createQuery()}catch{q=null}
      if(!q){
        // The previous segment has already ended. A partial set cannot time a
        // frame. Fall back to the CPU until a fresh timer is constructed.
        this.active=null;this.dispose();this.ext=null;this.frames.length=0;
        this.stats.j=0;this.stats.invalidate();
        return
      }
      item.queries[item.n]=q
    }
    item.names[item.n++]=index;
    gl.beginQuery(this.ext.TIME_ELAPSED_EXT,q)
  }
  end(){
    if(!this.active)return;
    if(!this.gl.isContextLost()){this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);this.count++}
    this.active=null
  }
  dispose(){
    this.end();
    for(const item of this.frames){
      for(let k=0;k<SEGMENTS;k++)if(item.queries[k]){this.gl.deleteQuery(item.queries[k]);item.queries[k]=null}
      item.n=0
    }
    this.read=this.count=0
  }
}

export {ResolutionBudget};

// Display rates a measured rate snaps to. A draw that overruns a refresh can delay
// the next animation frame, so readings err slow, never fast: a reading within -7 %
// and +4 % of a rate is that rate (56 to 62 Hz is 60 Hz), the nearest one wins.
// 59.94 needs a reading within 0.015 Hz; every other reading near 60 is 60.
export const PANEL_RATES=Object.freeze([48,50,59.94,60,72,75,85,90,100,120,144,165,240]);
// How common each PANEL_RATES entry is, 0 most common. Breaks a tie between two exact readings.
const PANEL_COMMON=[12,11,1,0,10,5,9,8,7,3,2,4,6];
// 59.94 and 60 Hz differ by 0.1 %: only the 96-tick native mean resolves that, never the idle EMA.
const I5994=PANEL_RATES.indexOf(59.94),I60=PANEL_RATES.indexOf(60);
// Index of the panel rate a reading snaps to, -1 without one. No allocation.
function panelIndex(hz){
  if(!(hz>0&&hz<Infinity))return -1;
  let best=-1,off=Infinity;
  for(let i=0;i<PANEL_RATES.length;i++){
    const r=PANEL_RATES[i],k=hz/r;
    if(k<.93||k>1.04||(r===59.94&&Math.abs(hz-r)>.015))continue;
    const e=k>1?k-1:1-k;
    if(e<off){off=e;best=i}
  }
  return best
}
/** The panel rate a measured display rate in hertz snaps to (PANEL_RATES), or the rate itself. */
export function panelRate(hz){const i=panelIndex(hz);return i<0?hz:PANEL_RATES[i]}

// Quantize absolute deadlines to the closest available swap. Integer ratios
// near 59.94 Hz lock to that display to avoid a periodic one-swap catch-up.
export class FramePacer{
  constructor(fps=0){this.fps=fps;this.locked=false;this._divisor=false;this.reset()}
  /** photoreal30: whole refreshes per frame. Turning it off forgets the divisor. */
  get divisor(){return this._divisor}
  set divisor(on){this._divisor=!!on;if(!on)this._div=0}
  /**
   * The refresh period in ms the pacer uses, snapped to a panel rate. Two readings of one display:
   * the mean of every delta (native, else refresh) and the mean after skipped ticks only (idleMs).
   * A browser that delays the tick after a long draw and then returns to its vsync grid shortens the
   * second; one that keeps the delay lengthens the first. The reading that lands closer to a panel
   * rate wins. After each 96-tick window the winner is held: it stays while either reading still
   * points to it, and another rate takes over only after two windows in a row. Without any match
   * the first reading is used as measured.
   */
  get period(){
    if(this._held>=0)return 1000/PANEL_RATES[this._held];
    const a=this.native||this.refresh,i=this._pick(a);
    return i<0?a:1000/PANEL_RATES[i]
  }
  // Index of the panel rate the readings point to, -1 without one. No allocation.
  _pick(a){
    const i=panelIndex(1000/a),j=this._idle(a);
    if(j<0||j===i)return i;
    if(i<0)return j;
    if(i===I5994&&j===I60)return i;
    const ei=Math.abs(PANEL_RATES[i]*a/1000-1),ej=Math.abs(PANEL_RATES[j]*this.idleMs/1000-1);
    // Both readings exactly on a panel rate: timestamps alone cannot tell them apart (60 Hz with a
    // kept delay of 0.4 refresh reads like 50 Hz with 0.17 on the grid). The more common rate wins.
    if(ei<.006&&ej<.006)return PANEL_COMMON[j]<PANEL_COMMON[i]?j:i;
    return ej<ei?j:i
  }
  // Panel rate of the idle reading, -1 when it is off or out of range. Its EMA noise (a few 0.01 ms)
  // spans the 0.1 % between 59.94 and 60 Hz, so it reads both as 60; a native 59.94 still wins.
  _idle(a){
    const b=this.idleMs;
    if(!(b>a*.45&&b<a*1.25))return -1;
    const j=panelIndex(1000/b);
    return j===I5994?I60:j
  }
  // After each native window: keep the held rate while either reading still points to it, so a
  // delay that makes one reading land on another rate (0.17 refresh: 72 Hz) never flips it.
  _settle(){
    const a=this.native,held=this._held;
    if(held>=0&&(panelIndex(1000/a)===held||this._idle(a)===held)){this._votes=0;return}
    const c=this._pick(a);
    if(c===held){this._votes=0;return}
    if(c!==this._cand){this._cand=c;this._votes=1;return}
    if(++this._votes>=2){this._held=c;this._votes=0}
  }
  // Milliseconds between frames, 0 at the display rate. A locked pacer uses a
  // whole number of refreshes on fast displays, below 14.5 ms only, where a
  // missed refresh is short. Targets over 40 fps keep the 1.5.1 floor: 60 of
  // 120 Hz, 72 of 144 Hz, 75 of 75 Hz, never under the target. A cinema target
  // (30 fps) never runs faster than itself (A-M20): ceil(hz / (fps + 0.5))
  // refreshes, 28.8 fps at 144 Hz, 25 at 75 Hz. divisor (photoreal30) always
  // uses ceil(hz / 30.5) refreshes: 30.0 fps at 60 and 120 Hz, 28.8 at 144 Hz.
  get interval(){
    const p=this.fps>0?1000/this.fps:0;
    if(!p||(!this.locked&&!this._divisor))return p;
    const v=this.period;
    if(p&&this._divisor)return v*(this._div=divisorFor(1000/v,this._div));
    if(!(p&&this.locked&&v<14.5))return p;
    return v*Math.max(1,p<25?Math.floor(p/.9/v):Math.ceil(1000/(v*(this.fps+.5))))
  }
  resync(){
    this.next=this.last=this.prev=NaN;this.switches=this.window=this.span=this._lastD=0;
    this._div=this._count=0;this._drew=false
  }
  reset(){this.resync();this.refresh=1000/60;this.samples=this.native=this.postDrawMs=this.idleMs=this._votes=0;this._held=-1;this._cand=-2}
  tick(now){
    const d=now-this.prev,after=this._drew;this.prev=now;
    if(d>=3.3&&d<=36){
      // Mean delta after a drawn and after a skipped tick. They differ when the browser
      // moves its frame clock after a long draw; idleMs is the second reading of period.
      // The first delta seeds each mean.
      // A missed refresh (two refreshes in one delta) stays out of both.
      if(d>this.refresh*.4&&d<this.refresh*1.6){
        if(after)this.postDrawMs=this.postDrawMs?this.postDrawMs+(d-this.postDrawMs)*.09:d;
        else this.idleMs=this.idleMs?this.idleMs+(d-this.idleMs)*.09:d
      }
      // The gates read the mean of this and the last delta: a tick delayed after a draw and the
      // tick back on the vsync grid average to one refresh, so neither falls out and the refresh
      // cannot drift toward the delayed ticks. A missed refresh still reads 1.5 and stays out.
      const m=this._lastD>0?.5*(d+this._lastD):d;this._lastD=d;
      if(this.samples<5){
        this.refresh+=(m-this.refresh)/++this.samples;
      }else if(m>=this.refresh*.64&&m<=this.refresh*1.36){
        this.refresh+=(m-this.refresh)*.09;this.switches=0
      }else if(d>=this.refresh*.64&&d<=this.refresh*1.36){
        // The delta itself is one refresh: no display switch, only a long neighbour.
        this.switches=0
      }else if(this._divisor&&after&&d>this.refresh){
        // photoreal30: a long draw delays the next tick (25-33 ms at 60 Hz). That is no slower
        // display; the skipped ticks around it still count a real switch.
      }else if(++this.switches>=10){
        // Another display: every reading starts over.
        this.refresh=d;this.samples=1;this.switches=this.native=this.postDrawMs=this.idleMs=this._votes=0;
        this.window=this.span=0;this._held=-1;this._cand=-2
      }
      // A pair around a missed refresh is left out of the window; the window goes on.
      if(m>this.refresh*.5&&m<this.refresh*1.5){
        this.span+=d;
        if(++this.window>=96){this.native=this.span/this.window;this.window=this.span=0;this._settle()}
      }
    }else this._lastD=0
    const p=this.interval,v=p?this.period:0;
    if(p&&this._divisor){
      // photoreal30 counts whole refreshes: each tick adds its delta in refreshes,
      // rounded, so jitter never adds or loses one. The frame draws on the divisor-th
      // refresh. The first tick and a pause of more than 100 ms start over.
      if(d>=0&&d<=100&&Number.isFinite(this.last)){
        const k=d/v;
        this._count+=k<.5?0:k<1.5?1:Math.round(k);
        if(this._count<this._div)return this._skip()
      }
      this._count=0
    }else if(p&&now+.5*v<this.next)return this._skip();
    const dt=Number.isFinite(this.last)?Math.max(0,now-this.last):0;
    this._drew=true;
    if(!p){this.last=this.next=now;return dt}
    const lock=Math.abs(Math.round(p/v)*v-p)<p*.004;
    this.last=now;
    this.next=(lock||this._divisor||!Number.isFinite(this.next)||now-this.next>=Math.max(p*.55,v*.85)?now:this.next)+p;
    return dt
  }
  _skip(){this._drew=false;return -1}
}

export class Stage{
  constructor({canvas,scene,camera,renderer,fps=0,minFps=30,scale=1,minScale=.62,maxScale=1,maxPixels=2073600,adaptive=true,antialias=false,measure=false,linear=false,look,depth=true,opaque=true,opaqueSort,width,height,powerPreference='high-performance',autoResize=true,autoHide=true,continuous=true,offscreen=false,checkShaders}={}){
    this.ownsRenderer=!renderer;
    this.renderer=renderer||new WebGLRenderer({canvas,antialias,alpha:!opaque,depth:depth!==false,powerPreference,stencil:false,preserveDrawingBuffer:false});
    this.canvas=this.renderer.domElement;this.scene=scene||new Scene();
    this.camera=camera||new PerspectiveCamera(38,1,.08,300);
    // Reading the link status stalls every new program. Turn it on with ?qa in
    // the address or checkShaders:true. A renderer from outside keeps its setting.
    if(this.renderer.debug&&(this.ownsRenderer||checkShaders!==undefined))
      this.renderer.debug.checkShaderErrors=checkShaders??/[?&]qa(?:[=&]|$)/.test(globalThis.location?.search??'');
    this.renderer.outputColorSpace=SRGBColorSpace;
    this.renderer.toneMapping=linear?NoToneMapping:look==='none'?NoToneMapping:ACESFilmicToneMapping;
    this.renderer.setPixelRatio(1);
    if(this.renderer.isCanvasRenderer)adaptive=measure=false;
    else if(opaqueSort!==undefined)this.renderer.setOpaqueSort(opaqueSort);
    /** Opaque sort of the main pass, null for Three's default. A prepass restores it after its own front-to-back draw. */
    this.opaqueSort=opaqueSort??null;
    this.pacer=new FramePacer(fps);this.stats=new FrameStats();
    this.budget=new ResolutionBudget({target:fps>0?Math.min(fps,minFps):minFps,minScale,maxScale,scale});this.adaptive=adaptive;
    this.spikes=new SpikeLog();this.clock=null;this.modes=null;
    // dimensions is the size of the rendered scene, output the size of the canvas.
    // They differ only with scaling 'internal' and a pass that can enlarge.
    this.scaling='canvas';this.output=new Vector2();this._inner=false;
    this._rasterBounds=rasterBounds(this.renderer);
    this.maxPixels=maxPixels;this.maxDpr=2;this.dpr=1;this.dimensions=new Vector2();this.time=0;this.frame=0;this.paused=false;
    // Subrect resolution (photoreal30): pass targets stay at ceiling, dimensions moves inside it.
    this.ceiling=new Vector2();this._subrect=null;this.governor=null;this._warmSet=null;
    this._cut=0;this._frameCut=false;this._lateSet=null;this._primed=null;
    this.tasks=new Set();this.handles=new Set();this.lost=false;this.running=false;this._active=false;
    this.holds=0;this.disposed=false;this.continuous=continuous;this.remaining=0;this.requests=0;this.raf=null;this.drawing=false;
    this.measure=measure;this.doc=this.canvas.ownerDocument;this.hidden=!!(autoHide&&this.doc?.hidden);
    // In automated WebDriver/Playwright browsers, prevent native OS pointer lock (Win32 ClipCursor) from trapping the host desktop cursor.
    const win=this.doc?.defaultView;
    if(win?.navigator?.webdriver&&!win.__saltVirtualPointerLock){
      win.__saltVirtualPointerLock=true;
      let lockedEl=null;
      try{
        Object.defineProperty(win.Document.prototype,'pointerLockElement',{configurable:true,get:()=>lockedEl});
        win.Element.prototype.requestPointerLock=function(){lockedEl=this;this.ownerDocument?.dispatchEvent(new Event('pointerlockchange'));return Promise.resolve()};
        win.Document.prototype.exitPointerLock=function(){if(!lockedEl)return;lockedEl=null;this.dispatchEvent(new Event('pointerlockchange'))};
      }catch{}
    }
    this.outside=false;this._nextScale=0;
    this._visibility=()=>{
      this.hidden=this.doc.hidden;this._sync();this.onVisibility?.(!this.hidden&&!this.outside)
    };
    if(autoHide)this.doc?.addEventListener('visibilitychange',this._visibility);
    if(offscreen&&typeof IntersectionObserver!=='undefined'&&this.canvas.nodeType===1){
      this.clip=new IntersectionObserver(entries=>{
        const out=!entries[entries.length-1].isIntersecting;
        if(out===this.outside||this.disposed)return;
        this.outside=out;this._sync();this.onVisibility?.(!this.hidden&&!this.outside)
      });
      this.clip.observe(this.canvas)
    }
    // Telemetry of 1.5.1: budget listeners, frame errors, pass times and the unlocked probe.
    this._budget=new Set();this._errors={count:0,first:null};this._probe=null;this._reveals=new Set();this._revealed=new WeakSet();
    this._inDraw=false;this._seg=OTHER;this._segAt=0;this._cpuSeg=new Float64Array(TOTAL);
    this._passAvg=new Float64Array(TOTAL+1);this._passN=0;this._passSource=null;this._passExt=false;this._passM3=false;
    this._onGpu=(sums,total)=>this._gpuFrame(sums,total);
    if(!this.renderer.isCanvasRenderer)wrapShadows(this.renderer);
    this._syncTimer();
    if(this.ownsRenderer)trackForLoss(this.renderer,this.handles);
    this._lost=e=>{
      e.preventDefault();this.lost=true;this.timer=null;this._sync();
      for(const entry of this._reveals)entry.restart();
      try{releaseForLoss(this.scene,this.handles,this.pass)}finally{this.onContext?.(true)}
    };
    this._restored=()=>{
      this.lost=false;if(this.ownsRenderer)trackForLoss(this.renderer,this.handles);
      this.stats.reset();this.spikes.cut();this.frame=0;this.budget.clear(true);
      this._resetPasses();
      if(this._probe)this._restartSamples(this._probe);
      this._rasterBounds=rasterBounds(this.renderer);
      this._syncTimer();
      this.dimensions.set(0,0);this.output.set(0,0);this.resize(this.width,this.height);this._sync();this.onContext?.(false)
    };
    this.canvas.addEventListener('webglcontextlost',this._lost);this.canvas.addEventListener('webglcontextrestored',this._restored);
    this.resize(width,height);
    if(autoResize&&this.canvas.nodeType===1&&typeof ResizeObserver!=='undefined'){
      let first=!!(width&&height);
      this.observer=new ResizeObserver(([entry])=>{const {width:w,height:h}=entry.contentRect;if(first){first=false;return}if(w>0&&h>0)this.resize(w,h)});this.observer.observe(this.canvas);
    }
    this._unwatchDpr=autoResize&&win?watchDevicePixelRatio(win,()=>{if(!this.disposed)this.resize(this.width,this.height)}):null;
    this._loop=now=>{
      this.raf=null;
      if(!this._ready())return;
      if(this.inactive){
        const p=this.pacer,delta=now-p.last;
        if(delta>Math.max(2.2*p.period,p.fps>0?1550/p.fps:0))p.resync();
        this.inactive=false
      }
      const ms=this.pacer.tick(now);
      let failure=null;
      if(ms>=0){
        if(this.remaining)this.remaining--;
        this.drawing=true;
        try{this.draw(Math.min(ms/1000,.12),ms)}catch(error){failure=error}finally{this.drawing=false}
      }
      if(!this.continuous&&!this.remaining&&!this._probe)this.inactive=true;
      else this._wake();
      // A throwing frame callback reaches the page, but the frame loop keeps running.
      if(failure)throw failure
    };
  }
  resize(w=this.canvas.clientWidth||globalThis.innerWidth||this.canvas.width,h=this.canvas.clientHeight||globalThis.innerHeight||this.canvas.height,redraw=true){
    w=Math.max(w,1);h=Math.max(h,1);
    const changed=w!==this.width||h!==this.height;
    if(changed&&this._nextScale){this._nextScale=0;this.budget.clear()}
    this.width=w;this.height=h;if(this.lost)return this;
    const limit=Math.min(1,Math.sqrt(this.maxPixels/(w*h)));
    if(this._subrect&&this.pass?.subrect===true)return this._resizeSubrect(w,h,limit,changed,redraw);
    const f=fitScale(w,h,this.budget.scale*limit,this._rasterBounds);
    const width=even(w*f),height=even(h*f);
    this._inner=this._enlarges();
    const k=this._inner?Math.max(f,fitScale(w,h,this.budget.max*limit,this._rasterBounds)):f;
    const outX=even(w*k),outY=even(h*k);
    if(this.camera.isPerspectiveCamera&&this.camera.aspect!==w/h){this.camera.aspect=w/h;this.camera.updateProjectionMatrix()}
    const canvas=this.output.x!==outX||this.output.y!==outY,image=this.dimensions.x!==width||this.dimensions.y!==height;
    if(canvas||image){
      this.stats.invalidate();this.dimensions.set(width,height);
      if(canvas){this.output.set(outX,outY);this.renderer.setSize(outX,outY,false)}
      if(image){this.pass?.resize?.(width,height);this.onResize?.(width,height)}
      if(redraw)this.request()
    }else if(changed)this.request()
    return this
  }
  // Canvas at the window size (within maxPixels), pass targets at the ceiling (max scale, at most
  // maxPixels of the subrect), dimensions at the budget scale inside the ceiling. A new scale only
  // changes dimensions: the pass moves its viewports, nothing is allocated or compiled.
  _resizeSubrect(w,h,limit,changed,redraw){
    const dpr=Math.max(1,Math.min(this.maxDpr||2,Number(this.canvas?.ownerDocument?.defaultView?.devicePixelRatio??globalThis.devicePixelRatio)||1));
    this.dpr=dpr;
    const pw=w*dpr,ph=h*dpr,plim=fitScale(pw,ph,Math.min(1,Math.sqrt(this.maxPixels/(pw*ph))),this._rasterBounds);
    const s=this._subrect,outX=even(pw*plim),outY=even(ph*plim);
    let cx=even(outX*s.max),cy=even(outY*s.max);
    if(cx*cy>s.maxPixels){const k=Math.sqrt(s.maxPixels/(cx*cy));cx=evenDown(cx*k);cy=evenDown(cy*k)}
    const k=clamp(this.budget.scale,s.min,s.max)/s.max,x=Math.min(cx,even(cx*k)),y=Math.min(cy,even(cy*k));
    this._inner=this._enlarges();
    if(this.camera.isPerspectiveCamera&&this.camera.aspect!==w/h){this.camera.aspect=w/h;this.camera.updateProjectionMatrix()}
    const canvas=this.output.x!==outX||this.output.y!==outY,ceil=this.ceiling.x!==cx||this.ceiling.y!==cy,
      image=this.dimensions.x!==x||this.dimensions.y!==y;
    if(canvas||ceil||image){
      // Timer readings still in flight belong to the old size (as in resize()).
      this.stats.invalidate();
      this.dimensions.set(x,y);
      if(canvas){this.output.set(outX,outY);this.renderer.setSize(outX,outY,false)}
      // onResize reports the allocated size. A scale step inside it is not a resize. A new ceiling
      // reallocates the pass now, not on the next frame.
      if(ceil){this.ceiling.set(cx,cy);this.pass?.resize?.(cx,cy);this.onResize?.(cx,cy)}
      if(redraw)this.request()
    }else if(changed)this.request()
    return this
  }
  /**
   * Subrect resolution (photoreal30). options { min = 0.67, max = 0.85, scale, maxPixels = 1.5e6 }:
   * the pass (a LensPass) allocates its targets once at max scale, at most maxPixels, and
   * renders the budget scale into their lower left corner. null turns it off and resizes as before.
   */
  setSubrect(options=null){
    if(options===null||options===false){
      if(this._subrect===null)return this;
      this._subrect=null;this.ceiling.set(0,0);
      if(this.pass?.subrect===true)this.pass.setSubrect(false);
      this.dimensions.set(0,0);
      return this.resize(this.width,this.height)
    }
    const o=options===true?{}:options;
    if(!o||typeof o!=='object'||Array.isArray(o))throw TypeError('setSubrect expects options, true or null');
    const min=o.min??.67,max=o.max??.85,maxPixels=o.maxPixels??1.5e6;
    if(!(min>0&&min<=max&&max<=1))throw RangeError('Bad subrect scale range');
    if(!(Number.isFinite(maxPixels)&&maxPixels>=4))throw RangeError('Bad subrect pixel budget');
    if(o.scale!==undefined&&!Number.isFinite(o.scale))throw RangeError('Bad subrect scale');
    if(typeof this.pass?.setSubrect!=='function')throw Error('Salt Stage: subrect resolution needs a pass with setSubrect (LensPass)');
    this.pass.setSubrect(true);
    this._subrect={min,max,maxPixels};
    const b=this.budget;b.min=min;b.max=max;b.scale=clamp(o.scale??b.scale,min,max);
    this.ceiling.set(0,0);
    return this.resize(this.width,this.height)
  }
  /** Subrect settings { min, max, maxPixels } or null. */
  get subrect(){return this._subrect?{...this._subrect}:null}
  /**
   * Announce a planned camera cut. For frames (default the governor's cutFrames, else 8) the
   * governor neither steps nor counts drops, the render mode takes no load sample and the
   * spike log records no interval.
   */
  announceCut(frames){
    const n=Math.max(1,(frames??this.governor?.cutFrames??8)|0);
    this._cut=Math.max(this._cut,n);this.governor?.announceCut(n);return this
  }
  /** True during the frames of an announced cut. */
  get inCut(){return this._cut>0}
  /** True when the last drawn frame was a frame of an announced cut, so its stats entry is no load. */
  get lastFrameCut(){return this._frameCut===true}
  _enlarges(){return this.scaling==='internal'&&this.pass?.enlarges===true}
  _syncTimer(){
    if(!this.lost&&(this.measure||this.adaptive)){
      this.timer??=new Timer(this.renderer.getContext(),this.stats);
      this.timer.sink=this._onGpu
    }else if(this.timer){this.timer.dispose();this.timer=null}
  }
  quality(scale,auto=false){
    this._nextScale=0;this.adaptive=!!(auto&&!this.renderer.isCanvasRenderer);this._syncTimer();
    this.budget.scale=clamp(scale,this.budget.min,this.budget.max);this.budget.clear(true);
    // A governor keeps its own scale. Start it from the one asked for here.
    this.governor?.reset(this.budget.scale);
    return this.resize(this.width,this.height)
  }
  use(task){this.tasks.add(task);return ()=>this.tasks.delete(task)}
  own(item){
    if(this.disposed)this._disposeHandle(item);
    else this.handles.add(item);
    return item
  }
  // Async loads can complete after teardown. Keep the same once-only ownership
  // semantics for late or re-entrant arrivals without retaining the resources.
  _disposeHandle(item){
    if(this._releasedHandles?.has(item))return;
    const dispose=item?.dispose;
    if(typeof dispose!=='function')return;
    (this._releasedHandles??=new WeakSet()).add(item);
    dispose.call(item)
  }
  _ready(){return this.running&&!this.holds&&!this.paused&&!this.lost&&!this.hidden&&!this.outside}
  _wake(){
    if(this.raf===null&&!this.drawing&&this._ready()&&(this.continuous||this.remaining||this._probe))
      this.raf=requestAnimationFrame(this._loop)
  }
  _activity(){
    const active=this._ready();
    if(active!==this._active){this._active=active;this.onActivity?.(active)}
  }
  _sync(){
    if(this.raf!==null){cancelAnimationFrame(this.raf);this.raf=null}
    this._nextScale=0;this.pacer.resync();this.budget.clear();this.stats.invalidate();this.spikes.cut();this.request();this._activity()
  }
  hold(){
    let held=true;
    if(++this.holds===1)this._sync();
    return ()=>{if(held){held=false;if(--this.holds===0&&!this.disposed)this._sync()}}
  }
  request(frames=1){
    this.requests++;this.remaining=Math.max(this.remaining,frames|0);this._wake();return this
  }
  start(step){
    if(this.disposed)throw Error('Stage disposed');
    if(step)this.step=step;
    if(!this.running){this.running=true;this.pacer.resync();this.request();this._activity()}
    return this
  }
  pause(flag=true){if(flag!==this.paused){this.paused=flag;this._sync()}return this}
  stop(){this.running=false;this.remaining=0;this._sync()}
  endGpu(){this.timer?.end()}
  // Switch the timing segment. Returns the previous one so a caller can restore it.
  passMark(name){
    if(!this._inDraw)return 'other';
    const index=PASS_INDEX[name];
    if(index===undefined)throw RangeError(`Unknown pass "${name}". Use ${PASSES.join(', ')}`);
    const previous=this._seg;
    if(index>=EXTENDED){if(index>=M3)this._passM3=true;else this._passExt=true}
    if(index===previous)return name;
    const now=performance.now();
    this._cpuSeg[previous]+=now-this._segAt;this._segAt=now;this._seg=index;
    this.timer?.mark(index);
    return PASSES[previous]
  }
  get frameErrors(){return this._errors}
  get probing(){return this._probe!==null}
  // Programs reveal() compiled on purpose, so QA does not count them as late compiles.
  get revealedPrograms(){return this._revealed}
  _frameError(error,source){
    const errors=this._errors;errors.count++;
    if(errors.first)return;
    errors.first={message:String(error?.message??error),stack:String(error?.stack??'').split('\n').slice(0,8).join('\n'),source,frame:this.frame,time:this.time};
    // Step and task errors propagate. Listener errors stop here, so they are logged once.
    if(source==='budget')console.error('[salt] An onBudget listener threw. stage.report().frameErrors counts further errors.',error)
  }
  onBudget(listener){
    if(typeof listener!=='function')throw TypeError('onBudget expects a function');
    this._budget.add(listener);
    return ()=>this._budget.delete(listener)
  }
  _emitBudget(event){
    for(const listener of this._budget){try{listener(event)}catch(error){this._frameError(error,'budget')}}
  }
  // Pass times: GPU queries when available, otherwise the script time between marks.
  _resetPasses(){
    this._passN=0;this._passSource=null;this._passAvg.fill(0);this._passExt=this._passM3=false
  }
  // A probe reports one clock and one context. Retain its original deadline.
  _restartSamples(probe){
    probe.n=probe.drawn=probe.intervals=0;probe.source=null;probe.sums.fill(0)
  }
  _feedPasses(sums,total,source){
    if(source!==this._passSource){this._passSource=source;this._passN=0}
    const avg=this._passAvg,a=1/Math.min(++this._passN,30);
    for(let k=0;k<TOTAL;k++)avg[k]+=(sums[k]-avg[k])*a;
    avg[TOTAL]+=(total-avg[TOTAL])*a
  }
  _gpuFrame(sums,total){
    const probe=this._probe;
    if(probe){
      if(probe.source==='cpu')this._restartSamples(probe);
      if(probe.n<probe.frames){probe.gpu[probe.n++]=total;for(let k=0;k<TOTAL;k++)probe.sums[k]+=sums[k];probe.source='gpu'}
      return
    }
    this.stats.gpuSample(total);this._feedPasses(sums,total,'gpu')
  }
  _cpuFrame(){
    const sums=this._cpuSeg;let total=0;
    for(let k=0;k<TOTAL;k++)total+=sums[k];
    const probe=this._probe;
    if(probe){
      if(probe.source==='gpu')this._restartSamples(probe);
      if(probe.n<probe.frames){probe.n++;for(let k=0;k<TOTAL;k++)probe.sums[k]+=sums[k];probe.source='cpu'}
      return
    }
    this._feedPasses(sums,total,'cpu')
  }
  _passTimes(avg,n){
    if(!n)return null;
    const r=k=>Math.round(avg[k]*100)/100;
    const t={scene:r(0),ao:r(1),post:r(2),shadows:r(3),mirrors:r(4),other:r(5)};
    if(this._passExt){t.prepass=r(6);t.vis=r(7);t.sky=r(8)}
    if(this._passM3){t.ssr=r(9);t.taau=r(10)}
    t.total=r(TOTAL);
    return t
  }
  // Lift the frame limit for some frames and measure them. Times at a steady 30 can
  // be inflated because the graphics processor clocks down between frames.
  measureUnlocked(frames=20){
    if(this._probe)return this._probe.promise;
    if(this.disposed)return Promise.reject(Error('Stage disposed'));
    frames=Math.min(600,Math.max(1,Math.round(Number(frames)||20)));
    const pacer=this.pacer,probe={
      frames,n:0,drawn:0,intervals:0,gpu:new Float32Array(frames),frame:new Float32Array(frames+16),
      sums:new Float64Array(TOTAL),source:null,start:performance.now(),
      fps:pacer.fps,locked:pacer.locked,lockedFps:pacer.interval>0?Math.round(1e4/pacer.interval)/10:0,
      resolve:null,timeout:null,promise:null
    };
    probe.promise=new Promise(resolve=>{probe.resolve=resolve});
    this._probe=probe;
    pacer.fps=0;pacer.locked=false;pacer.resync();this.stats.invalidate();
    probe.timeout=setTimeout(()=>{if(this._probe===probe)this._finishProbe()},Math.max(3000,frames*250));
    // Keep drawing while the probe is live. The allowance for delayed GPU
    // results is an upper bound and must not extend an application's requests.
    this._wake();
    return probe.promise
  }
  _finishProbe(){
    const probe=this._probe;if(!probe)return;
    this._probe=null;clearTimeout(probe.timeout);
    const pacer=this.pacer;
    pacer.fps=probe.fps;pacer.locked=probe.locked;pacer.resync();
    this.stats.invalidate();this.budget.clear();
    if(!this.continuous&&!this.remaining&&this.raf!==null){
      cancelAnimationFrame(this.raf);this.raf=null;this.inactive=true
    }
    let sum=0;for(let i=0;i<probe.intervals;i++)sum+=probe.frame[i];
    const frameMs=probe.intervals?sum/probe.intervals:0,n=probe.n,avg=new Float64Array(TOTAL+1);
    for(let k=0;k<TOTAL;k++){avg[k]=n?probe.sums[k]/n:0;avg[TOTAL]+=avg[k]}
    const vsync=pacer.period;
    probe.resolve({
      frames:n,fps:frameMs>0?Math.round(1e4/frameMs)/10:0,frameMs:Math.round(frameMs*100)/100,
      gpu:probe.source==='gpu'?distribution(probe.gpu,n):null,
      passMs:this._passTimes(avg,n),passSource:n?probe.source:null,
      lockedFps:probe.lockedFps,refreshHz:Math.round(1e4/vsync)/10,ms:Math.round(performance.now()-probe.start)
    })
  }
  // Hide an object, compile its materials a few programs per frame, then show it.
  reveal(object,{perFrame=1}={}){
    if(!object?.isObject3D)return Promise.reject(TypeError('reveal() expects an Object3D'));
    if(!(perFrame>=1))return Promise.reject(RangeError('perFrame must be 1 or more'));
    if(this.disposed)return Promise.reject(Error('Stage disposed'));
    const start=performance.now(),visible=object.visible,queue=[],seen=new Set();
    object.traverse(item=>{
      if(!(item.isMesh||item.isPoints||item.isLine||item.isSprite)||!item.material)return;
      let fresh=false;
      for(const material of Array.isArray(item.material)?item.material:[item.material])
        if(material&&!seen.has(material)){seen.add(material);fresh=true}
      if(fresh)queue.push(item)
    });
    object.visible=false;
    // compile() walks the root it gets; this root holds one object at a time.
    const root={item:null,traverse(fn){fn(this.item)},traverseVisible(){}};
    // photoreal30: the prepass hooks invariant gl_Position into the main material first and links its
    // own variants too, so a revealed object never links a program on its first frame. The prepass is
    // read live per frame, so a pass or prepass attached while the reveal runs applies from the next object.
    const programs=()=>this.renderer.info?.programs?.length??0;
    return new Promise(resolve=>{
      let frames=0,compiled=0,next=0,waiting=null,off=null;
      const resume=()=>{waiting=null;this.request()};
      const detach=()=>{if(waiting)waiting.resume=null;waiting=null};
      const entry={
        restart:()=>{detach();next=compiled=0},
        finish:()=>{
          if(!this._reveals.delete(entry))return;
          detach();off?.();object.visible=visible;
          resolve({compiled,frames,ms:Math.round(performance.now()-start)})
        }
      };
      this._reveals.add(entry);
      if(!queue.length){entry.finish();return}
      off=this.use(()=>{
        frames++;
        if(waiting)return;
        let made=0,looked=0;
        while(next<queue.length&&made<perFrame&&looked<256){
          root.item=queue[next++];looked++;
          const before=programs(),target=passTarget(this)??null;
          const pre=this.pass?.prepass??null;
          let pending;
          try{
            pre?.materials(root);
            pending=compileForTarget(this.renderer,root,this.camera,this.scene,target);
            if(pre)pending=Promise.all([pending,pre.compile(root,this.camera,target,this.scene,{main:false})])
          }catch(error){entry.finish();throw error}
          const added=programs()-before;
          if(added>0){
            made++;compiled+=added;
            const list=this.renderer.info.programs;
            for(let i=list.length-added;i<list.length;i++)this._revealed.add(list[i]);
            waitForLink(waiting??={count:0,resume},pending)
          }
        }
        // A parked stage only needs another frame after all new programs
        // settle, or when the scan limit leaves more cached materials.
        if(waiting)return;
        if(next>=queue.length)entry.finish();else this.request()
      });
      this.request()
    })
  }
  async warmup(target=passTarget(this)){
    this.scene.updateMatrixWorld();this.camera.updateMatrixWorld();
    await compileForTarget(this.renderer,this.scene,this.camera,undefined,target)
  }
  /** Take the programs linked so far as warm. Later programs, except those reveal() links, count as late. */
  markWarm(){
    const list=this.renderer.info?.programs??[];
    this._warmSet=new Set(list);this._lateSet=new Set();
    return this._warmSet.size
  }
  // Latch programs linked after markWarm(). Every frame scans the whole list: Three releases a
  // program by moving the last one into its slot, so count and newest entry can stay the same
  // while a late program arrived. Set lookups only, no allocation.
  _latchLate(){
    const warm=this._warmSet,list=this.renderer.info?.programs;
    if(!warm||!list)return;
    for(let i=0,n=list.length;i<n;i++){const p=list[i];if(!warm.has(p)&&!this._revealed.has(p))this._lateSet.add(p)}
  }
  /** Programs linked after markWarm() outside reveal(), latched. null before markWarm(). Gate 1 wants 0. */
  get programsAfterReveal(){
    if(!this._warmSet)return null;
    this._latchLate();
    let n=0;
    for(const p of this._lateSet)if(!this._revealed.has(p))n++;
    return n
  }
  /** Names of the programs counted by programsAfterReveal, for the Gate 1 log. */
  get latePrograms(){
    if(!this._warmSet)return [];
    this._latchLate();
    const names=[];
    for(const p of this._lateSet)if(!this._revealed.has(p))names.push(String(p.name||'program'));
    return names
  }
  /**
   * Warm manifest: link every program a frame needs before the scene shows. Steps in order:
   * hooks (prepass invariants on the scene materials), scene, prepass variants, lens passes with
   * the depth pyramid (with photo its photo variant), shadow depth programs, then options.steps
   * ({ name, run }), for example mirrors. compileAsync waits on KHR_parallel_shader_compile and
   * links synchronously without it. onProgress({ step, done, total, programs }) runs after every
   * step. Ends with markWarm(). A rig's warmup() also renders the environment map and extra roots.
   */
  async warmManifest({onProgress=null,steps=[],shadows=true,photo=false,signal}={}){
    if(onProgress!==null&&typeof onProgress!=='function')throw TypeError('warmManifest onProgress must be a function');
    if(!Array.isArray(steps)||steps.some(s=>typeof s?.name!=='string'||typeof s.run!=='function'))
      throw TypeError('warmManifest steps must be { name, run } objects');
    const r=this.renderer,pass=this.pass,pre=pass?.prepass??null,target=passTarget(this),start=performance.now();
    // Every program links once: the scene step links the (invariant) main programs, the prepass
    // step only its variants, the lens step only the fullscreen passes.
    const list=[
      ['hooks',()=>{this.scene.updateMatrixWorld();this.camera.updateMatrixWorld();pre?.materials(this.scene)}],
      ['scene',()=>this.warmup(target)],
      ['prepass',()=>pre?.compile(this.scene,this.camera,target,null,{main:false})],
      // With photo the lens also compiles its photo variant (final pass and overlays for a linear target).
      ['lens',()=>pre?pass.warmup?.(this,{offscreen:!!photo,prepass:false}):photo?pass?.warmup?.(this,{offscreen:true}):pass?.warmup?.(this)],
      ['shadows',async()=>{
        if(!shadows||!r.shadowMap?.enabled)return;
        const {primeShadows}=await import('./prime-shadows.js');
        const primed=await primeShadows(r,this.scene,{camera:this.camera,scene:this.scene,signal});
        // A repeated manifest replaces the shadow priming of the last one instead of piling it up.
        const old=this._primed;
        if(old){this.handles.delete(old);old.dispose?.()}
        this._primed=this.own(primed)
      }],
      ...steps.map(s=>[s.name,s.run])
    ];
    const done=[];
    for(const [name,run] of list){
      signal?.throwIfAborted?.();
      const at=performance.now();
      await run();
      done.push({name,ms:Math.round((performance.now()-at)*100)/100});
      onProgress?.({step:name,done:done.length,total:list.length,programs:r.info?.programs?.length??0})
    }
    const programs=this.markWarm();
    return {programs,steps:done,ms:Math.round((performance.now()-start)*100)/100}
  }
  _deferScale(old){
    // Changing canvas size after rendering clears the unpresented image.
    // Keep reports and the timer epoch on this frame until the next draw.
    this._nextScale=this.budget.scale;this.budget.scale=old;this.request()
  }
  draw(dt=0,actualMs=dt*1000){
    if(this.lost||this.disposed)return;
    const mark=performance.now();
    if(this._nextScale){
      const scale=this._nextScale;this._nextScale=0;
      if(this.adaptive){this.budget.scale=scale;this.resize(this.width,this.height,false)}
      else this.budget.clear()
    }
    // The pass can change between frames, and with it the way to scale.
    if(this._inner!==this._enlarges())this.resize(this.width,this.height,false);
    if(this._cut>0)this.spikes.cut();
    if(actualMs>0)this.spikes.interval(actualMs,this.pacer.interval||this.pacer.period,this.stats.lastGpu);
    this.time+=dt;this.frame++;this.clock?.advance(dt);
    if(this.step){try{this.step(dt,this.time,this)}catch(error){this._frameError(error,'step');throw error}}
    if(this.tasks.size||this.pass)this.camera.updateMatrixWorld();
    if((this.pass||this.tasks.size)&&this.renderer.info.autoReset!==false)this.renderer.info.autoReset=false;
    if(this.renderer.info.autoReset===false)this.renderer.info.reset();
    const fresh=this.timer?.begin()||0,governor=this.governor;
    governor?.beginFrame();
    const outer=ACTIVE;ACTIVE=this;
    this._inDraw=true;this._seg=OTHER;this._cpuSeg.fill(0);this._segAt=performance.now();
    try{
      for(const task of this.tasks){try{task(this,dt)}catch(error){this._frameError(error,'task');throw error}}
      if(this.pass)this.pass.render(this);
      else{
        this.passMark('scene');this.renderer.render(this.scene,this.camera);
        // Eco mode parks the lens. Its overlays still draw after the scene, where the lens draws them.
        const parked=this.modes?.lens;
        if(parked&&typeof parked.renderOverlays==='function')parked.renderOverlays(this)
      }
    }finally{
      this._cpuSeg[this._seg]+=performance.now()-this._segAt;
      this._inDraw=false;ACTIVE=outer;this.timer?.end();governor?.endFrame()
    }
    if(!this.timer?.ext)this._cpuFrame();
    const cpu=performance.now()-mark;
    this.spikes.work(this.frame,this.time,cpu,this.renderer.info);
    if(this._warmSet)this._latchLate();
    // The cut state of this frame, also when a task announced the cut during the draw.
    this._frameCut=this._cut>0;if(this._cut>0)this._cut--;
    const probe=this._probe;
    let fed=false;
    if(probe){
      // Probe frames stay out of the statistics, the resolution budget and the render mode.
      const first=probe.drawn++===0;
      if(actualMs>0&&!first&&probe.intervals<probe.frame.length)probe.frame[probe.intervals++]=actualMs;
      if(probe.n>=probe.frames||probe.drawn>=probe.frames+16)this._finishProbe()
    }else if(actualMs>0){
      this.stats.add(actualMs,cpu);
      if(governor&&(!this.drawing||this._ready())){
        // photoreal30: the GPU-p90 governor owns the scale. Inside a subrect a step costs a viewport.
        // Readings go through governor.input: doubles passed as arguments would be boxed every frame.
        const hz=1000/this.pacer.period,input=governor.input;
        if(hz!==governor.hz)governor.setRefresh(hz);
        input[0]=fresh;input[1]=actualMs;input[2]=cpu;governor.feed();fed=true;
        const old=this.budget.scale,next=governor.scale;
        if(next!==old){
          this.budget.scale=next;
          if(this._subrect&&this.pass?.subrect===true)this.resize(this.width,this.height,false);
          else this._deferScale(old)
        }
      }else if(this.adaptive&&(!this.drawing||this._ready())){
        const old=this.budget.scale;
        this.budget.sample(actualMs,fresh,cpu,this.pacer.period);
        if(this.budget.scale!==old)this._deferScale(old)
      }
    }
    // A drawn frame without a reading still counts down the governor's cut, in step with the Stage.
    if(governor&&!fed)governor.skip();
    this.afterDraw?.(this);
  }
  // reset:true starts a new measurement after this report, for example after
  // loading, so that one early spike does not stay the worst frame.
  report({reset=false}={}){
    const r=this.renderer.info,c=this.renderer.isCanvasRenderer,pace=this.pacer.interval;
    const report={...this.stats.read(),width:c?this.renderer.width:this.dimensions.x,height:c?this.renderer.height:this.dimensions.y,scale:this.budget.scale,draws:r.render.calls,triangles:r.render.triangles,geometries:r.memory.geometries,textures:r.memory.textures,programs:r.programs?.length,
      outputWidth:c?this.renderer.width:this.output.x,outputHeight:c?this.renderer.height:this.output.y,
      mode:this.modes?.name??'default',targetFps:pace>0?Math.round(1e4/pace)/10:0,spikes:this.spikes.read(),spikeCount:this.spikes.count};
    const modes=this.modes,pacer=this.pacer,vsync=pacer.period,errors=this._errors;
    report.requestedMode=modes?.requested??modes?.name??'default';
    report.modeFps=modes&&modes.name!=='default'?modes.fps:pacer.fps||0;
    report.modeReason=modes?.reason??null;
    report.measuredRefreshHz=Math.round(1e4/vsync)/10;report.vsyncMs=Math.round(vsync*100)/100;
    // Raw animation-frame deltas: the measured rate before the panel snap, and the mean delta
    // after a drawn and after a skipped tick (they differ when long draws move the frame clock).
    const raw=pacer.native||pacer.refresh,r2=v=>Math.round(v*100)/100;
    report.pacing={periodMs:r2(vsync),rawHz:Math.round(1e4/raw)/10,postDrawMs:r2(pacer.postDrawMs),idleMs:r2(pacer.idleMs)};
    report.downshifts=modes?.downshifts?[...modes.downshifts]:[];
    report.frameErrors={count:errors.count,first:errors.first&&{...errors.first}};
    report.passMs=this._passTimes(this._passAvg,this._passN);report.passSource=this._passN?this._passSource:null;
    // Frame core of photoreal30. null where it is off.
    const g=this.governor,pre=this.pass?.prepass;
    report.subrect=this._subrect&&this.pass?.subrect===true?{ceilingWidth:this.ceiling.x,ceilingHeight:this.ceiling.y,
      viewScale:Math.round(1e4*this.dimensions.x/Math.max(1,this.ceiling.x))/1e4,min:this._subrect.min,max:this._subrect.max}:null;
    report.governor=g?{scale:g.scale,p90:g.p90,clock:g.clock,hz:g.hz,divisor:g.divisor,fps:g.fps,inCut:g.inCut,...g.stats}:null;
    report.prepass=pre?.report?.()??null;
    report.programsAfterReveal=this.programsAfterReveal;
    report.photorealReasons=this.modes?.photorealReasons??null;
    if(reset){this.stats.reset();this.spikes.reset();this._resetPasses()}
    return report
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    // A user callback can throw. Finish releasing every independent resource
    // before propagating the original error, including a non-Error value.
    let failed=false,first;
    const attempt=(release,item)=>{
      try{release(item)}catch(error){if(!failed){failed=true;first=error}}
    };
    if(this.clip)attempt(()=>this.clip.disconnect());
    if(this._probe)attempt(()=>this._finishProbe());
    for(const entry of this._reveals)attempt(entry.finish);
    this._budget.clear();
    if(!this.renderer.isCanvasRenderer)attempt(()=>unwrapShadows(this.renderer));
    attempt(()=>this.stop());
    if(this.doc)attempt(()=>this.doc.removeEventListener('visibilitychange',this._visibility));
    if(this.observer)attempt(()=>this.observer.disconnect());
    if(this._unwatchDpr)attempt(this._unwatchDpr);
    this._unwatchDpr=null;
    if(this.timer)attempt(()=>this.timer.dispose());
    this.timer=null;
    attempt(()=>this.canvas.removeEventListener('webglcontextlost',this._lost));
    attempt(()=>this.canvas.removeEventListener('webglcontextrestored',this._restored));
    this.tasks.clear();
    const releaseHandle=item=>this._disposeHandle(item);
    for(const item of this.handles)attempt(releaseHandle,item);
    this.handles.clear();
    if(this.ownsRenderer)attempt(()=>this.renderer.dispose());
    if(failed)throw first
  }
}

// Non-blocking boundary after prewarming offscreen targets. Hidden pages can stop
// receiving animation frames. Wake on timeout, abort or context loss as soon as the
// event loop permits. Abort and loss reject, while an expired wait returns false.
export async function settled(renderer,{signal,timeout=4000}={}){
  const gl=renderer.getContext();
  const reason=()=>signal.reason===undefined?new DOMException('Aborted','AbortError'):signal.reason;
  if(signal?.aborted)throw reason();
  if(!gl.fenceSync)return false;
  if(gl.isContextLost())throw Error('Graphics context lost');
  const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
  if(!fence)return false;
  const canvas=gl.canvas??renderer.domElement;
  const animation=typeof requestAnimationFrame==='function'&&typeof cancelAnimationFrame==='function';
  let wake,frame=null,timer=null,lost=false,expired=false;
  const resume=()=>wake?.();
  const onLoss=()=>{lost=true;resume()};
  const onTimeout=()=>{expired=true;resume()};
  try{
    gl.flush();
    const start=performance.now();
    signal?.addEventListener('abort',resume);
    canvas?.addEventListener?.('webglcontextlost',onLoss);
    for(;;){
      if(signal?.aborted)throw reason();
      if(lost||gl.isContextLost())throw Error('Graphics context lost');
      if(expired||!(performance.now()-start<timeout))return false;
      const status=gl.clientWaitSync(fence,0,0);
      if(status===gl.ALREADY_SIGNALED||status===gl.CONDITION_SATISFIED)return true;
      if(status===gl.WAIT_FAILED)return false;
      if(timer===null&&Number.isFinite(timeout))timer=setTimeout(onTimeout,timeout);
      await new Promise(resolve=>{
        wake=resolve;
        const tick=()=>{frame=null;resolve()};
        frame=animation?requestAnimationFrame(tick):setTimeout(tick,16)
      })
    }
  }finally{
    if(timer!==null)clearTimeout(timer);
    if(frame!==null){if(animation)cancelAnimationFrame(frame);else clearTimeout(frame)}
    signal?.removeEventListener('abort',resume);
    canvas?.removeEventListener?.('webglcontextlost',onLoss);
    gl.deleteSync(fence)
  }
}
