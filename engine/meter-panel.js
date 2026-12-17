import {LiveMeter,webglRenderer,inspectGPU,gpuBudget} from './live-meter.js';
import {fitPixels} from './render-size.js';

// Mount explicitly. A closed panel does no polling and owns no network stream.
export function mountMeter({open=false,resolution:initial,remember=false,hotkeys=true,system:optIn=false}={}){
  if(!globalThis.document?.body)throw Error('Mount the panel after the document body is ready');
  if(document.querySelector?.('salt-meter'))throw Error('Meter panel already mounted');
  const host=document.createElement('salt-meter');
  const panel=host.attachShadow({mode:'open'}),$=id=>panel.getElementById(id);
  const icon=(d,id='')=>'<svg aria-hidden="true" viewBox="0 0 24 24" id="'+id+'"><path d="'+d+'"/></svg>';
  const row=(text,id)=>'<div class="row">'+text+'<output id="'+id+'"></output></div>';
  panel.innerHTML=`<style>
  /* Self-contained performance drawer. The render loop never paints the graphs. */
  :host{all:initial;position:fixed;z-index:2147483600;left:max(0px,env(safe-area-inset-left));top:46%;font:500 13px/1.35 "Segoe UI",system-ui,sans-serif;letter-spacing:0;color:#f7f8f2;--ink:#121917;--edge:#ffffff26;--muted:#b3bebc;--mint:#93e5c1;--amber:#fac880;--sky:#a5c9ff;--pad:16px;pointer-events:none;color-scheme:dark;font-variant-numeric:tabular-nums}
  :host([right]){left:auto;right:max(0px,env(safe-area-inset-right))}
  :host([open]){top:max(10px,env(safe-area-inset-top));left:max(10px,env(safe-area-inset-left))}
  :host([open][right]){left:auto;right:max(10px,env(safe-area-inset-right))}
  *{box-sizing:border-box}
  [hidden]{display:none!important}
  button,summary{font:inherit;color:inherit;cursor:pointer;touch-action:manipulation}
  button{border:1px solid var(--edge);background:#ffffff08;min-height:32px;display:inline-flex;align-items:center;justify-content:center;gap:7px;border-radius:7px;padding:5px 10px;white-space:nowrap;font-size:12px;font-weight:600;letter-spacing:.005em}
  button:not(:disabled):hover,summary:hover{color:#fff;background:#ffffff1a}
  button:disabled{opacity:.55;cursor:default}
  button:focus-visible,summary:focus-visible{outline:2px solid var(--sky);outline-offset:1px}
  svg{width:17px;height:17px;stroke:currentColor;fill:none;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
  #entry{pointer-events:auto;background:#121917de;box-shadow:0 2px 6px #0001;border-left:none;border-radius:0 9px 9px 0;padding:9px 9px 9px 7px;min-height:42px}
  #entry span{max-width:0;overflow:hidden;font-size:12px;transition:max-width .15s}
  #entry svg{color:var(--mint)}
  #entry:focus-visible span,#entry:hover span{max-width:100px}
  #entry:not(:hover):not(:focus-visible){gap:0}
  :host([right]) #entry{border-radius:9px 0 0 9px}
  section{width:min(330px,calc(100vw - 20px - env(safe-area-inset-left) - env(safe-area-inset-right)));max-height:calc(100vh - 20px);max-height:calc(100dvh - 20px - env(safe-area-inset-top) - env(safe-area-inset-bottom));display:flex;flex-direction:column;pointer-events:auto;overflow:hidden;background:rgba(16,23,22,.963);border:1px solid #ffffff3b;border-radius:14px;box-shadow:0 10px 38px #09110e3d;scrollbar-color:#55625d transparent;scrollbar-width:thin}
  header,footer,.line,.row,.summary,.vitals,.mini{display:flex;align-items:center;justify-content:space-between}
  header{padding:9px 10px 9px var(--pad);background:#ffffff07;border-bottom:1px solid var(--edge);gap:4px}
  h1{font-family:inherit;line-height:1.1;font-weight:650;font-size:15px;margin:0 auto 0 0;letter-spacing:-.02em}
  header button{background:none;border-color:transparent;width:32px;padding:3px}
  #body{min-height:0;overflow:auto;overscroll-behavior:contain}
  article{padding:12px var(--pad)}
  article+article,footer{border-top:1px solid var(--edge)}
  h2{font-size:11px;text-transform:uppercase;letter-spacing:.11em;font-weight:680;line-height:1.4;margin:0;color:var(--muted)}
  small{font-size:11.5px;color:var(--muted);font-weight:500}
  b,output{font-weight:650;color:#fff;white-space:nowrap}
  .row{margin-top:5px;line-height:1.4;color:#c7cfca;font-size:12px;gap:8px}
  .vitals{gap:7px;margin:6px 0 9px}
  .vitals>div{flex:1}
  .vitals output{display:block;font-size:18px;font-weight:620;letter-spacing:-.03em}
  #cpu{color:var(--amber)}
  #gpu{color:var(--sky)}
  #ram,#fps{color:var(--mint)}
  #fps{font-size:36px;font-weight:600;letter-spacing:-.045em;line-height:1}
  #fps[slow]{color:#ffb193}
  .summary{align-items:flex-end;gap:9px;margin-bottom:8px}
  .summary>div:last-child{text-align:right;font-size:12px}
  #history{display:block;width:100%;height:39px;margin:4px 0 6px;stroke-width:1.75}
  #history *{vector-effect:non-scaling-stroke}
  #goal{stroke:#ffffff42;stroke-dasharray:3 4;stroke-width:1}
  #curve{stroke:var(--mint);stroke-linejoin:round}
  label{display:flex;align-items:baseline;gap:6px}
  #system[offline] .vitals,#system[offline] .row{display:none}
  #system[offline] #os-state{display:block;margin:4px 0}
  #system[offline] .line{display:block}
  small#os-state{max-width:180px}
  #system[offline] #os-state{max-width:none}
  #scene,#samples{margin-top:8px}
  p{font-size:11.5px;line-height:1.48;color:var(--muted);margin:7px 0 0}
  summary{font-size:12px;color:#c7cfca;padding:6px 0 1px}
  #scan,#gpu-details{margin-top:8px;min-height:29px;font-size:11px}
  #gpu-details{display:flex}
  #gpu-data{margin-top:8px;padding:8px;border:1px solid var(--edge);border-radius:8px}
  #gpu-driver{display:block;white-space:normal;overflow-wrap:anywhere;font-size:12px;color:var(--sky)}
  #gpu-data .row{flex-wrap:wrap;gap:2px 6px}
  #gpu-data .row output{margin-left:auto}
  footer{padding:10px var(--pad);gap:5px}
  footer button{flex:1;padding:4px}
  .mini{display:none;align-items:baseline;gap:10px;justify-content:flex-start;font-size:12px;font-weight:550;white-space:nowrap;line-height:1.3}
  .mini b{color:var(--mint);font-size:14px}
  :host([compact]) .mini{display:flex}
  :host([compact]) section{width:fit-content;max-width:calc(100vw - 20px);border-radius:9px}
  :host([compact]) h1,:host([compact]) #body,:host([compact]) #move,:host([compact]) footer,:host([compact]) #lessIcon,#moreIcon{display:none}
  :host([compact]) #moreIcon{display:block}
  :host([compact]) header{padding:4px 5px 4px 12px;border:0}
  @media (max-width:700px){
   :host{top:29%;--pad:13px}
   #entry{padding-right:7px}
   #entry:hover span{max-width:0}
   .mini{gap:7px;font-size:11px}
   .mini b{font-size:12px}
  }
  @media (max-width:345px){#mr{display:none}}
  @media (prefers-reduced-motion:reduce){*{transition:none!important}}
  @media print{:host{display:none!important}}

  .quality{display:flex;align-items:center;gap:8px;margin:0 0 15px}
  .quality div{display:flex;background:#ffffff0b;border-radius:8px;flex:1;padding:2px}
  .quality div button{background:transparent;flex:1;border:0;min-height:31px;color:#c7cfca}
  .quality div button[aria-pressed=true]{color:#10221b;background:#adedd0}
  .quality #cinema{padding:7px;min-width:36px;min-height:35px}
  #cinema[aria-pressed=true]{color:var(--mint);border-color:#93e5c181}
  @media(max-width:359px){.quality div button{font-size:11.5px;padding-inline:5px}}
  </style>
  <button id="entry" aria-controls="panel" aria-label="Open performance panel" aria-keyshortcuts="F2" title="Show performance (F2)">
    `+icon('M2 13h5l3-9 4 16 3-10 2 3h3')+`<span>Performance \u00b7 F2</span>
  </button>
  <section id="panel" aria-label="Performance monitor" hidden>
  <header>
   <h1>Performance</h1>
   <div class="mini"><b id="mf"></b><span id="mc"></span><span id="mg"></span><span id="mr"></span></div>
   <button id="move" title="Switch side" aria-label="Switch side">`+icon('M3 12h18 M8 7l-5 5 5 5 M16 7l5 5-5 5')+`</button>
   <button id="compact" title="Compact view" aria-label="Compact view" aria-pressed="false">`+icon('M5 12h14','lessIcon')+icon('M5 12h14 M12 5v14','moreIcon')+`</button>
   <button id="off" title="Close (F2)" aria-label="Close performance panel">`+icon('M6 6l12 12M18 6L6 18')+`</button>
  </header>
  <div id="body">
   <article>
    <div id="quality" class="quality" hidden>
     <div role="group" aria-label="Resolution">
      <button id="auto" aria-pressed="true" title="Scene resolution adjusted adaptively by performance">Auto</button>
      <button id="hd" aria-pressed="false" title="Fixed pixel budget: 1920 x 1080 at 16:9">Full HD</button>
     </div>
     <button id="cinema" title="Fill screen (Alt + Enter)" aria-label="Fill screen" aria-pressed="false">`+icon('M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5')+`</button>
    </div>
    <div class="summary">
     <label><output id="fps">\u2026</output> FPS</label>
     <div><b id="pixels"></b><br><small id="limit"></small></div>
    </div>
    <svg id="history" viewBox="0 0 296 38" preserveAspectRatio="none" aria-hidden="true">
     <path id="goal"></path><path id="curve"></path>
    </svg>
    <div class="line"><small id="activity"></small><small>Target >= 30 FPS</small></div>
    <div id="samples">
     <div class="line"><h2>Frame times \u00b7 5 s</h2><small>Median / P95 in ms</small></div>
     `+row('Frame interval','dt')+row('CPU \u00b7 draw loop','js')+row('GPU \u00b7 render time','gl')+row('Intervals over 33.3 ms','missed')+row('Input to frame \u00b7 >= 16 ms','input')+`
    </div>
   </article>
   <article id="system" offline>
    <div class="line"><h2>System</h2><small id="os-state">Waiting for data</small></div>
    <div class="vitals">
     <div><small>CPU</small><output id="cpu"></output></div>
     <div><small>GPU</small><output id="gpu"></output></div>
     <div><small>RAM</small><output id="ram"></output></div>
    </div>
    `+row('RAM used / total','ramGB')+row('GPU \u00b7 3D','gpu3d')+row('GPU \u00b7 shared / dedicated','vram')+row('Commit / limit','commit')+`
   </article>
   <article>
    <div class="line"><h2>Resources</h2><small id="backend"></small></div>
    `+row('Scale','scale')+row('Draw calls \u00b7 triangles','calls')+row('Geometries \u00b7 textures \u00b7 shaders','items')+row('JS heap \u00b7 estimate','heap')+`
    <div id="pools"></div>
    <button id="gpu-details" aria-controls="gpu-data" aria-expanded="false" hidden>Show local GPU details</button>
    <div id="gpu-data" hidden>
     <small>WebGL renderer reported by driver</small>
     <output id="gpu-driver" dir="auto"></output>
     `+row('Max texture size','gpu-edge')+row('GPU timer','gpu-timer')+row('GPU P95 / frame budget','gpu-time')+row('Budget share \u00b7 estimate','gpu-share')+`
     <p>Share compares scene GPU time with the per-frame budget. Above 100% exceeds the budget. System load is measured separately.</p>
     <p>Device strings stay in this view and are excluded from JSON exports.</p>
    </div>
    <button id="scan">Estimate scene memory</button>
    <div id="scene" hidden></div>
    <details id="light" hidden>
     <summary>Lighting</summary>
     <div id="light-room">
     `+row('Daylight \u00b7 moon','light-day')+row('Key light \u00b7 sky','light-key')+row('Ground \u00b7 air','light-base')+row('Camera \u00b7 surface gain','light-gain')+row('Auto-exposure cap','light-max')+`
     </div>
     <div id="light-budget" hidden>
      `+row('Light weight','lv-gain')+row('Start \u00b7 target FPS','lv-goal')+row('Current \u00b7 delta','lv-fps')+row('Extra frame time','lv-ms')+row('GPU cost P95','lv-cost')+`
      <p>Comparison against the startup baseline. Camera, scene and background load affect the delta. GPU cost is an estimate.</p>
     </div>
     <div id="light-ray" hidden>
      `+row('Shadow cache','light-cache')+row('Rays \u00b7 memory','light-size')+`
     </div>
     <p>Relative linear luminance in front of the camera. Moon value reflects configured night contribution. Ray count covers building the shadow map.</p>
    </details>
    <details>
     <summary>What is measured?</summary>
     <p>FPS counts completed frames over the last second, starting from the first active frame. Warmup passes and paused frames are excluded for Stage scenes. The dashed line marks 30 FPS. The browser drives the cadence.</p>
     <p>"Idle" means the scene did not request new frames. While active, real delays remain visible in frame intervals. Pauses and idle waits are not counted as slow frames.</p>
     <p>Auto follows the scene configuration. "Adaptive" scales internal resolution under load. The percentage compares drawing buffer and display size per axis.</p>
     <p>Full HD uses 1920 x 1080 pixels at 16:9. Other aspect ratios keep proportions up to 2.07 megapixels. ${remember?'This choice applies to the current tab. ':''}${hotkeys?'Alt + Enter toggles full-window mode.':''}</p>
     <p>Frame times cover the last five seconds. P95 is the 95th percentile interval. CPU covers main-thread draw submission. GPU is the asynchronous timer query duration when supported by the browser.</p>
     <p>"Input to frame" reports the longest browser-observed delay from clicks, taps or key presses (>= 16 ms, rounded to 8 ms) to next frame output within five seconds.</p>
     <p>System telemetry samples all OS processes locally once per second. Do not add shared GPU memory to system RAM.</p>
     <p>JS heap may span multiple pages. Scene memory estimates reachable geometries and textures, excluding render targets, driver overhead and browser buffers.</p>
     <p id="scope"></p>
    </details>
   </article>
  </div>
  <footer><button id="reset">Reset</button><button id="save">Save JSON \u2193</button></footer>
  </section>`;
  const nf=new Intl.NumberFormat('en-US',{maximumFractionDigits:0});
  const num=n=>Number.isFinite(n)?nf.format(n):'\u2013';
  const decimal=(n,d=1,unit='')=>Number.isFinite(n)?n.toFixed(d)+unit:'\u2013';
  const pct=n=>decimal(n,1,'%');
  const gib=n=>n==null?'\u2013':decimal(n/1073741824,2,' GiB');
  const mem=n=>n==null?'\u2013':n>=1073741824?gib(n):n>=1048576?decimal(n/1048576,1,' MiB'):num(n/1024)+' KiB';
  const ratio=(a,b)=>a+' / '+b;
  const stats=m=>m?ratio(decimal(m.p50,2),decimal(m.p95,2)):'\u2013';
  function set(id,text){
    const node=$(id);
    if(node.textContent!==text)node.textContent=text
  }
  const local=optIn===true&&['127.0.0.1','localhost'].includes(location.hostname)&&
    !!performance.getEntriesByType?.('navigation')[0]?.serverTiming?.some(t=>t.name==='saltLocal');
  let small=false,clock=null,stream=null,system=null,stamp=0;
  let meter=null,canvas,offText='Starting measurement...';
  const history=[],bins=[],parents=[];
  const resolutionKey='salt.resolution.v1';
  function preference(){
    try{return sessionStorage.getItem(resolutionKey)==='fhd'?'fhd':'auto'}catch{return 'auto'}
  }
  let stored=remember?preference():'auto',resolution=initial??stored,cinema=false,startedFullscreen=false;
  const control=new LiveMeter({resolution,onChange:sync});
  function applyResolution(mode,save=false){
    if(control.disposed)return;
    control.setResolution(mode);
    if(save&&remember)try{sessionStorage.setItem(resolutionKey,mode);stored=mode}catch{}
  }
  const theaterStyle=document.createElement('style');
  theaterStyle.textContent=`
  html[data-salt-cinema],html[data-salt-cinema] body{overflow:hidden!important;background:#050505!important}
  html[data-salt-cinema] [data-salt-parent]{
    transform:none!important;filter:none!important;perspective:none!important;contain:none!important;
    clip-path:none!important;overflow:visible!important;isolation:auto!important;
    z-index:2147482000!important
  }
  html[data-salt-cinema] canvas[data-salt-screen]{
    display:block!important;position:fixed!important;inset:0!important;
    box-sizing:border-box!important;width:100vw!important;height:100dvh!important;
    max-width:none!important;max-height:none!important;margin:0!important;
    padding:0!important;border:0!important;border-radius:0!important;
    transform:none!important;background:#0b0e0d;z-index:2147483000!important
  }`;
  function leaveCinema(){
    if(!cinema)return;
    cinema=false;
    delete document.documentElement.dataset.saltCinema;
    for(const node of parents)delete node.dataset.saltParent;
    parents.length=0;
    if(canvas)delete canvas.dataset.saltScreen;
    $('cinema').setAttribute('aria-pressed','false');
    if(startedFullscreen&&document.fullscreenElement===document.documentElement)document.exitFullscreen().catch(()=>{});
    startedFullscreen=false;
    theaterStyle.remove();window.dispatchEvent(new Event('resize'))
  }
  async function toggleCinema(){
    if(cinema){leaveCinema();return}
    if(!canvas||!canvas.isConnected||!meter?.source?.setResolution)return;
    cinema=true;
    document.head.append(theaterStyle);
    document.documentElement.dataset.saltCinema='';
    for(let at=canvas.parentElement;at&&at!==document.body;at=at.parentElement)if(!('saltParent' in at.dataset)){
      parents.push(at);at.dataset.saltParent=''
    }
    canvas.dataset.saltScreen='';
    $('cinema').setAttribute('aria-pressed','true');
    window.dispatchEvent(new Event('resize'));
    if(!document.fullscreenElement&&document.fullscreenEnabled){
      startedFullscreen=true;
      try{
        await document.documentElement.requestFullscreen();
        if(!cinema&&document.fullscreenElement===document.documentElement)await document.exitFullscreen()
      }catch{startedFullscreen=false}
    }
  }
  $('auto').onclick=()=>applyResolution('auto',true);
  $('hd').onclick=()=>applyResolution('fhd',true);
  $('cinema').onclick=toggleCinema;
  const live=()=>control.active||(!meter&&control.enabled&&!document.hidden);
  // Keep device strings out of read(), downloads and the periodic sampling path.
  function clearGPU(){
    if($('gpu-data').hidden)return;
    $('gpu-data').hidden=true;
    $('gpu-details').setAttribute('aria-expanded','false');
    set('gpu-details','Show local GPU details');
    for(const id of ['gpu-driver','gpu-edge','gpu-timer','gpu-time','gpu-share'])set(id,'')
  }
  function showBudget(report){
    const {p95,budget,percent}=gpuBudget(report);
    set('gpu-time',ratio(decimal(p95,2),decimal(budget,2))+' ms');
    set('gpu-share',pct(percent))
  }
  $('gpu-details').onclick=event=>{
    if(!event.isTrusted||!live()||small||$('gpu-details').hidden)return;
    if(!$('gpu-data').hidden){clearGPU();return}
    const info=inspectGPU(meter?.source);
    set('gpu-driver',info?info.label??'Hidden by browser':'WebGL unavailable');
    set('gpu-edge',info?.maxTextureSize?num(info.maxTextureSize)+' px':'\u2013');
    set('gpu-timer',info?.timer==null?'\u2013':info.timer?'Available':'Unavailable');
    showBudget(control.measured());
    $('gpu-data').hidden=false;
    $('gpu-details').setAttribute('aria-expanded','true');
    set('gpu-details','Hide GPU details')
  };
  function activity(m){
    if(!m)return 'Waiting for scene';
    const s=meter.source.stage;
    if(s?.paused)return 'Paused';
    if(s?.outside)return 'Offscreen';
    if(s?.holds)return 'Waiting for hold release';
    if(meter.source.loading)return s?.running?'Waiting for first frame':'Loading scene';
    if(s?.running===false&&!m.idle)return 'Stopped';
    if(m.seconds<1)return 'First sample second';
    if(m.idle)return 'Idle \u00b7 no new frames';
    return m.fps===0?'Waiting for frame':''
  }
  const fresh=()=>system&&performance.now()-stamp<3000?system:null;
  const lighting=()=>meter?.source?.stage?.lightControl;
  const lightReport=()=>lighting()?.report?.()??null;
  const scheduler=()=>meter?.source?.stage?.lightScheduler;
  const lightBudget=()=>scheduler()?.report?.()??null;
  function showLight(){
    const view=$('light');
    view.hidden=!lighting()&&!scheduler();
    if(view.hidden||!view.open)return;
    const q=lightBudget();
    $('light-budget').hidden=!q;
    if(q){
      set('lv-gain',!q.active?'Paused':!q.warm?'Warmup':pct(100*q.weight));
      set('lv-goal',decimal(q.baseFps)+' \u00b7 '+decimal(q.targetFps));
      const diff=q.warm&&q.windows?q.displayedFps-q.baseFps:null;
      set('lv-fps',decimal(q.displayedFps)+' \u00b7 '+(diff>0?'+':'')+decimal(diff,1,' FPS'));
      set('lv-ms',q.warm?decimal(q.budgetMS,2,' ms'):'\u2026');
      set('lv-cost',decimal(q.gpuCostP95Ms,2,' ms'))
    }
    const r=lightReport();
    $('light-room').hidden=!r;
    if(!r){$('light-ray').hidden=true;return}
    set('light-day',pct(100*r.day)+' \u00b7 '+(r.moon==null?'\u2013':pct(100*r.moon)));
    set('light-key',decimal(r.key,3)+' \u00b7 '+decimal(r.sky,3));
    set('light-base',decimal(r.ground,3)+' \u00b7 '+decimal(r.air,3));
    set('light-gain',decimal(r.exposure,2,'x')+' \u00b7 '+decimal(r.surfaceGain,2,'x'));
    set('light-max',(r.maxEV==null?'\u2013':decimal(r.maxEV,2,' EV'))+(r.limited?' \u00b7 capped':''));
    $('light-ray').hidden=!r.ray;
    if(r.ray){
      set('light-cache',r.ray.dirty?'Stale':r.ray.cached?'Baked':'Current');
      set('light-size',num(r.ray.rays)+' \u00b7 '+mem(r.ray.bytes))
    }
  }
  function read(){return {...control.read(),cinema,system:fresh(),light:lightReport(),lightBudget:lightBudget()}}
  function path(id,d){
    const node=$(id);
    if(node.getAttribute('d')!==d)node.setAttribute('d',d)
  }
  function graph(v,tick){
    if(tick&&v!=null){history.push(v);if(history.length>60)history.shift()}
    if(small)return;
    const scale=35/Math.max(60,...history);
    path('goal','M0 '+(37-scale*30)+'h296');
    let d='';
    for(let i=0;i<history.length;i++)
      d+=(i?'L':'M')+((60-history.length+i)*5)+' '+(37-history[i]*scale).toFixed(2);
    path('curve',d)
  }
  function refresh(tick=false){
    if(!live()){if(clock!==null)sync();return}
    const m=control.measured(),s=fresh(),ram=s?.ramTotalBytes?100*s.ramUsedBytes/s.ramTotalBytes:null;
    const fps=!m?'\u2013':m.fps==null?'\u2026':num(m.fps),state=activity(m);
    graph(m?.fps,tick);
    if(small){
      set('mf',m?.idle?'Idle':state==='Paused'?'Paused':state?'Waiting':fps+' FPS');set('mc','CPU '+pct(s?.cpuPct));
      set('mg','GPU '+pct(s?.gpuPct));set('mr',s?'RAM '+pct(ram):mem(m?.heapBytes));return
    }
    set('fps',fps);
    $('fps').toggleAttribute('slow',!state&&m.fps!=null&&m.fps<30);
    set('pixels',m?.width&&m.height?m.width+' x '+m.height:'Waiting for scene');
    set('limit',m?.cap==null?'':m.cap===0?'Uncapped FPS':num(m.cap)+' FPS cap');
    set('activity',state||'Last '+decimal(Math.min(30,m.seconds),0)+' s');
    set('dt',stats(m?.frame));set('js',stats(m?.cpu));set('gl',stats(m?.gpu));
    set('input',decimal(control.recentInput()?.ms,0,' ms'));
    set('missed',m?.frame?num(m.slow)+' of '+num(m.frame.samples):'\u2013');
    $('system').toggleAttribute('offline',!s);
    set('os-state',s?'Windows \u00b7 1 Hz':system?'Waiting for fresh samples':offText);
    set('cpu',pct(s?.cpuPct));set('gpu',pct(s?.gpuPct));set('ram',pct(ram));
    set('ramGB',ratio(gib(s?.ramUsedBytes),gib(s?.ramTotalBytes)));set('gpu3d',pct(s?.gpu3DPct));
    set('vram',ratio(mem(s?.gpuSharedBytes),mem(s?.gpuDedicatedBytes)));
    set('commit',ratio(gib(s?.commitBytes),gib(s?.commitLimitBytes)));
    set('backend',m?.backend??'');
    showLight();
    $('gpu-details').hidden=!webglRenderer(meter?.source);
    if(!$('gpu-data').hidden)showBudget(m);
    set('scale',meter?.source.setResolution&&resolution==='fhd'?'Full HD \u00b7 '+(m?.scale?pct(100*m.scale):'fixed'):
      m?.scale!=null?(m.adaptive?'Adaptive \u00b7 ':'Scene \u00b7 ')+pct(100*m.scale):m?.adaptive?'Auto':'\u2013');
    set('calls',num(m?.draws)+' \u00b7 '+num(m?.triangles));
    set('items',[m?.geometries,m?.textures,m?.programs].map(num).join(' \u00b7 '));
    set('scope',m?.drawScope==='frame'?'Draw calls and triangles cover the entire frame.':'Draw calls and triangles cover the last render pass.');
    set('heap',mem(m?.heapBytes));
    const pools=m?.pools||[];
    while(bins.length>pools.length)bins.pop().remove();
    for(let i=0;i<pools.length;i++){
      const p=pools[i];
      if(!bins[i]){
        const root=document.createElement('div');
        root.innerHTML=row('Pool '+(i+1)+' \u00b7 used / limit','pool'+i)+row('Reserved \u00b7 peak','high'+i)+row('Loaded \u00b7 pending \u00b7 evicted','use'+i);
        bins.push(root);$('pools').append(root)
      }
      set('pool'+i,ratio(mem(p.used),mem(p.limit)));set('high'+i,mem(p.reserved)+' \u00b7 '+mem(p.peakCommitted??p.peak));
      set('use'+i,num(p.count)+' \u00b7 '+num(p.pending)+' \u00b7 '+num(p.evictions))
    }
    $('scan').toggleAttribute('hidden',!meter?.source.measureMemory);
    const detail=m?.memory;
    $('scene').toggleAttribute('hidden',!detail);
    if(detail){
      set('geo',mem(detail.geometry));set('maps',mem(detail.images));
      set('total',mem(detail.total)+' \u00b7 '+decimal((performance.now()-detail.measuredAt)/1000,0,' s ago'))
    }
  }
  $('scene').innerHTML=row('Geometry','geo')+row('Images','maps')+row('Sample','total');
  function connect(){
    if(!local||!globalThis.EventSource){offText='System metrics are available in the local Windows lab.';return}
    offText='Querying Windows...';
    const channel=stream=new EventSource('/live/measure');
    channel.onmessage=event=>{
      if(stream!==channel||!live())return;
      try{system=JSON.parse(event.data)}catch{system=null}
      if(!system){offText='System metrics unavailable.';disconnect();return}
      stamp=performance.now()
    };
    channel.onerror=()=>{
      if(channel!==stream)return;
      offText='Connection lost';system=null;
      if(channel.readyState===2)disconnect()
    }
  }
  function disconnect(){
    const old=stream;stream=system=null;
    if(old){old.onmessage=old.onerror=null;old.close()}
  }
  function stopSampling(){
    clearGPU();
    clearInterval(clock);clock=null;disconnect();history.length=0
  }
  function sync(reason){
    if(control.meter!==meter){
      if(cinema)leaveCinema();
      clearGPU();meter=control.meter;canvas=control.canvas
    }
    if(reason==='reset'||reason==='source'||reason==='release'){
      history.length=0;resolution=control.preference;
      $('quality').hidden=!meter?.source.setResolution;
      $('hd').setAttribute('aria-pressed',String(resolution==='fhd'));
      $('auto').setAttribute('aria-pressed',String(resolution==='auto'))
    }
    if(control.active){
      if(clock===null){connect();clock=setInterval(refresh,500,true)}
    }else{
      stopSampling();
      if(control.lost){set('fps','\u2013');set('activity','Restoring graphics context');set('mf','Waiting...')}
    }
    if(live())refresh()
  }
  function toggle(value){
    if(control.disposed||value===control.enabled)return;
    host.toggleAttribute('open',value);
    $('entry').hidden=value;$('panel').hidden=!value;
    if(value)control.open();else control.close()
  }
  $('entry').onclick=()=>toggle(true);$('off').onclick=()=>toggle(false);
  $('reset').onclick=()=>control.reset();
  $('move').onclick=()=>host.toggleAttribute('right');
  $('compact').onclick=()=>{
    host.toggleAttribute('compact',small=!small);
    if(small)clearGPU();
    $('compact').setAttribute('aria-pressed',String(small));
    $('compact').title=small?'All metrics':'Compact view';refresh()
  };
  $('save').onclick=()=>{
    const download=document.createElement('a');
    const data={...read(),fpsLast30s:history.slice(),intervalMS:500};
    download.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'}));
    download.download='salt-metrics.json';download.click();setTimeout(()=>URL.revokeObjectURL(download.href),4000)
  };
  $('scan').onclick=()=>{meter?.inspect();refresh()};
  for(const type of ['pointerdown','pointermove','pointerup','wheel','click','touchstart','touchmove','keydown','keyup'])
    host.addEventListener(type,e=>e.stopPropagation(),{passive:true});
  function keydown(e){
    if((e.altKey&&e.key==='Enter'||cinema&&e.key==='Escape')&&meter?.source?.setResolution){
      e.stopImmediatePropagation();e.preventDefault();if(!e.repeat)toggleCinema();return
    }
    if(e.code==='F2'&&!e.altKey&&!e.ctrlKey&&!e.metaKey||control.enabled&&e.key==='Escape'){
      e.stopImmediatePropagation();e.preventDefault();if(!e.repeat)toggle(!control.enabled)
    }
  }
  function pageshow(event){
    if(event.persisted){
      const mode=preference();
      if(mode!==stored)applyResolution(stored=mode)
    }
  }
  const mount=()=>{
    const full=document.fullscreenElement;
    if(!full&&startedFullscreen)leaveCinema();
    const target=full&&full.tagName!=='CANVAS'?full:document.body;
    if(host.parentNode!==target)target.append(host)
  };
  mount();document.addEventListener('fullscreenchange',mount);
  if(remember)addEventListener('pageshow',pageshow);
  const capture={capture:true};
  if(hotkeys)addEventListener('keydown',keydown,capture);
  else{
    $('entry').removeAttribute?.('aria-keyshortcuts');
    $('entry').title='Show performance';$('off').title='Close';$('cinema').title='Fill screen';
    const label=$('entry').querySelector?.('span');
    if(label)label.textContent='Performance'
  }
  if(open)toggle(true);
  return {
    custom:source=>control.custom(source),read,fit:(w,h)=>fitPixels(w,h),
    setResolution:mode=>applyResolution(mode,true),open:()=>toggle(true),close:()=>toggle(false),
    get preference(){return control.preference},get active(){return control.active},get connected(){return !!stream},
    dispose(){
      if(control.disposed)return;
      document.removeEventListener?.('fullscreenchange',mount);
      if(remember)globalThis.removeEventListener?.('pageshow',pageshow);
      if(hotkeys)globalThis.removeEventListener?.('keydown',keydown,capture);
      control.dispose();host.remove()
    }
  }
}
