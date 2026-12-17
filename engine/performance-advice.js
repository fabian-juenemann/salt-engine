import {frameAudit} from './frame-audit.js';

// Treat absent counters as unknown. Do not mix OS-wide load with a tab or
// add heap, tracked assets and GPU residency on shared-memory machines.
const maybe=v=>v!=null;
const number=(v,key)=>{
 if(!maybe(v))return null;
 if(!Number.isFinite(v)||v<0||v>Number.MAX_SAFE_INTEGER)
   throw RangeError(key+' must be a nonnegative finite number or null');
 return v
};
const field=(obj,key)=>number(obj?.[key],key);
const round=v=>v==null?null:Math.round(v*100)/100;
function dist(obj,key){
 const d=obj?.[key];
 if(d==null)return null;
 if(typeof d!=='object'||Array.isArray(d))throw TypeError(key+' must be a timing distribution');
 const n=field(d,'samples'),p50=field(d,'p50'),p95=field(d,'p95'),max=field(d,'max');
 if(n!=null&&!Number.isSafeInteger(n)||maybe(p50)&&maybe(p95)&&p50>p95||
   maybe(max)&&(max<p50||max<p95))throw RangeError('Inconsistent '+key+' samples or percentiles');
 if(n===0||!(maybe(p50)||maybe(p95)||maybe(max)))return null;
 return {samples:n,p50,p95,max}
}
const MiB=1048576;
const mb=v=>round(v/MiB)+' MiB';
const ms=v=>round(v)+' ms';
function bytePlan(s,b){
 const used=field(b,'chargedBytes'),limit=field(b,'maxBytes');
 const sizes={};
 for(const k of ['texture','geometry','audio','stream']){
   const a=field(b?.external,k),l=field(b?.leased,k);
   if(maybe(a)||maybe(l))sizes[k]=(a??0)+(l??0)
 }
 if(maybe(b?.limits?.targetBytes))sizes.targets=field(b.limits,'targetBytes');
 const m=s.memory;
 const counted=field(m,'total');
 if(!Object.keys(sizes).length&&m){
   if(maybe(m.images))sizes.texture=field(m,'images');
   if(maybe(m.geometry))sizes.geometry=field(m,'geometry')
 }
 return {chargedBytes:used,limitBytes:limit,peakBytes:field(b,'peakBytes'),sceneTreeBytes:counted,
   breakdown:sizes,heapBytes:field(s,'heapBytes')}
}

// A diagnosis is a ranked list of falsifiable hypotheses. Priorities are
// conservative heuristics for interactive games, not hardware detection.
export function diagnosePerformance(input,options={}){
 if(!input||typeof input!=='object'||Array.isArray(input))throw TypeError('Expected a metrics object');
 const target=number(options.minFps??30,'minFps');
 if(!(target>=1&&target<=1000))throw RangeError('minFps must be in 1..1000');
 const cost=1000/target;
 const src=input.report&&typeof input.report==='object'?input.report:input;
 const s=input.meter??src.render??src.stage??src;
 if(!s||typeof s!=='object'||Array.isArray(s))throw TypeError('Expected a render report');
 if(maybe(input.phase)&&!['idle','startup','active'].includes(input.phase))throw TypeError('Expected phase idle, startup or active');
 const b=input.budget??src.budget??s.budget??(maybe(s.chargedBytes)?s:null);
 const timings=input.intervals;
 if(timings!==undefined&&(!Array.isArray(timings)&&!ArrayBuffer.isView(timings)||
   !Number.isSafeInteger(timings.length)||timings.length>65536))throw RangeError('Expected up to 65536 frame intervals');
 if(timings)for(let i=0;i<timings.length;i++)
   if(!Number.isFinite(timings[i])||timings[i]<0||timings[i]>3600000)throw RangeError('Invalid intervals['+i+'] in milliseconds');
 const a=timings?frameAudit(timings,{minFps:target}):input.audit??src.audit??(Object.hasOwn(s,'minFps1s')?s:null);
 const f=dist(s,'frame'),gpu=dist(s,'gpu'),cpu=dist(s,'cpu');
 const sampleCount=field(a,'samples')??f?.samples??0;
 if(!Number.isInteger(sampleCount))throw RangeError('Expected an integer frame count');
 const duration=field(a,'duration')??(f?.samples&&maybe(s.frame.mean)?f.samples*field(s.frame,'mean'):null);
 const minimum=field(a,'minFps1s'),max=field(a,'max')??f?.max??null;
 const p95=field(a,'p95')??f?.p95??null,median=field(a,'p50')??f?.p50??null;
 const fps=field(a,'fps')??field(s,'fps'),warm=field(input,'readyMS')??field(input,'readyMs')??field(input.initial,'openMs');
 const cap=field(input,'cap')??field(s,'cap');
 const idle=input.phase?input.phase==='idle':!timings&&!a&&(s.idle===true||s.active===false||s.paused===true);
 const short=sampleCount<2||duration!=null&&duration<999.99999;
 const gpuCost=gpu?.p95??gpu?.p50??null,cpuCost=cpu?.p95??cpu?.p50??null;
 const mem=bytePlan(s,b);
 const findings=[];
 function add(kind,priority,evidence,tryNext,check,modules){
   findings.push({kind,priority,evidence,tryNext,check,modules:modules.split(' ')})
 }
 if(input.phase==='startup'||warm>5000)
   add('startup',2,maybe(warm)?'Ready after '+ms(warm):'Startup samples include preparation.',
     'Record network, decode, shader compile, first pass and playable times. Load the first visible set first. Exercise expensive targets before input.',
     'Repeat cold with an empty browser cache and log first interaction separately from sustained FPS.','lifetime upload-queue render-meter');
 if(maybe(cap)&&cap>0)
   add('ceiling',cap<target?3:1,'Active cap '+round(cap)+' FPS.',
     'Use Stage({fps:0}) for an uncapped test. Set minFps to the feedback goal.',
     'Check stage.pacer.fps and compare the same view at the actual refresh rate.','runtime frame-audit');
 if(idle)
   add('idle',1,'This report includes an inactive, waiting or paused view.',
     'Pause the test clock while hidden. Request a frame after input and begin a fresh active sample.',
     'No work at rest, one response to an invalidation, continuous motion while playing.','browser-link render-meter');
 else if(short||input.phase==='startup')
   add('sample',2,'Only '+sampleCount+' intervals'+(duration!=null?' covering '+ms(duration):' with no sustained window')+'.',
     'Record a continuous path after startup. A one-second FPS counter can include loading time.',
     'Keep at least ten seconds of unclamped active frame intervals and rerun after warmup.','frame-audit render-meter');
 else{
   if(maybe(minimum)&&minimum<target)
     add('floor',3,'Worst rolling second '+minimum+' FPS, target '+target+'.',
       'Locate the slowest second and replay its camera, asset and sound events.',
       'Compare rolling minimum and longest frame, preserving output resolution and scene.','frame-audit replay');
   const slow=maybe(p95)&&p95>cost+.67||maybe(minimum)&&minimum<target;
   if(gpuCost>cost*.78)
     add('gpu',slow?3:2,'GPU '+(gpu.p95!=null?'p95 ':'median ')+ms(gpuCost)+' vs '+ms(cost)+' budget.',
       'Render the same shot with fewer internal pixels. If GPU cost follows area, test lower resolution for reflections and volumes before reducing the hero image.',
       'Use asynchronous GPU timing on equal viewpoints. Flat cost suggests vertices, shadows or fixed work. Compare edges at native output.','preflight render-size reflections atmosphere');
   if(cpuCost>cost*.65)
     add('cpu',slow?3:2,'CPU '+(cpu.p95!=null?'p95 ':'median ')+ms(cpuCost)+' per measured draw.',
       'Profile update, traversal and submission separately. Batch static neighbors and vary distant animation frequency.',
       'Compare CPU p95, draw count, visibility and input latency at the same internal size.','batches animation-lod visibility');
   if(slow&&!(cpuCost>cost*.65||gpuCost>cost*.78))
     add('cadence',2,'Frame intervals miss the goal with no sustained cause established in available timers.',
       'Trace browser long tasks, refresh cadence, data upload and presentation gaps. Include work outside Stage.',
       'Correlate timestamps. CPU and GPU can overlap, adding the two is misleading.','runtime render-meter device-budget');
   if(max>Math.max(cost*1.35,(median??0)*2)&&!(p95>cost+.67))
     add('hitch',2,'Longest interval '+ms(max)+(p95!=null?', p95 '+ms(p95):'')+'.',
       'Separate first use from repeats. Precompile the same lights, defines, render target and camera, then render a real offscreen pass once. Spread uploads over frames.',
       'Cross the transition cold and warm. Compare stalls, new programs, peak bytes and time to first control.','lifetime upload-queue scene-stream lighting');
   if(!gpu&&s.backend!=='Canvas 2D')
     add('gpu-unknown',1,'No usable GPU timing distribution.',
       'Keep GPU cost unknown. Use disjoint-safe timer queries if available and a matched lower pixel-count trial.',
       'Distinguish a missing timer from a zero GPU cost and keep driver changes out of the comparison.','render-meter device-budget');
 }
 const {chargedBytes:used,limitBytes:limit,peakBytes:peak,breakdown}=mem;
 if(maybe(limit)&&((maybe(used)&&used>=limit*.86)||(maybe(peak)&&peak>limit))){
   const top=Object.entries(breakdown).sort((a,b)=>b[1]-a[1])[0];
   const over=Math.max(used??0,peak??0)>limit;
   add('budget',over?3:2,'Tracked '+(used!=null?mb(used):'unknown')+' of '+mb(limit)+
      (peak!=null?', peak '+mb(peak):'')+(top?', largest known category '+top[0]+' '+mb(top[1]):'')+'.',
      ({texture:'Share maps, stream mips and request only the visible density. Count all channels and transient decodes.',
        geometry:'Share vertex buffers and use stable screen-size LOD with a transition band.',
        audio:'Stream long beds and release unused PCM. Reserve decoded bytes before starting a load.',
        targets:'Reduce reflection and post-pass pixel counts. Release unused attachments before enabling another view.',
        stream:'Bound concurrent decodes and cancel superseded requests before reserving another.'})[top?.[0]]??
        'Limit concurrent loads and release unreferenced leases before new reservations.',
      'Repeat the same route twice. Check simultaneous reservations and the return to a stable resident floor.',
      ({audio:'sound-library audio',geometry:'mesh-lod batches',targets:'views render-size',stream:'scene-stream upload-queue'})[top?.[0]]??'device-budget image-bank texture-pack')
 }
 const pools=s.pools??(src.pool?[src.pool]:[]);
 if(!Array.isArray(pools)||pools.length>1024)throw RangeError('Expected up to 1024 pool reports');
 let fullest=-1,pressure=0;
 pools.forEach((pool,i)=>{
   const free=field(pool,'limit'),live=field(pool,'used'),held=field(pool,'reserved')??0;
   if(free&&maybe(live)&&(live+held)/free>pressure){pressure=(live+held)/free;fullest=i}
 });
 if(pressure>=.90)add('pool',pressure>1?3:1,'Pool '+fullest+' is '+round(pressure*100)+'% committed, including pending claims.',
   'Check pinned and idle bytes separately. Release stale leases, preserve the current view and delay optional work.',
   'Repeated scrubs should stop raising peak committed bytes. Inspect misses and evictions.','lifetime scene-stream image-bank');
 const counts={};
 for(const k of ['width','height','scale','draws','triangles','programs','textures','geometries'])counts[k]=field(s,k);
 const before=field(input,'programsBefore'),across=before!=null&&counts.programs!=null?counts.programs-before:0;
 if(across>0)add('programs',1,across+' additional live shader programs between samples.',
   'Track program counts on a repeated route. Share defines, keep numeric variations in uniforms, dispose retired variants.',
   'Growth can be intentional warmup. Verify a plateau after the second identical pass and check first-use stalls.','lighting lifetime');
 if(mem.chargedBytes==null&&mem.sceneTreeBytes==null&&!pools.length)
   add('memory-unknown',1,'No tracked scene or asset byte totals.',
     'Capture memoryOf(scene) once outside the timed interval. Include render targets and audio in the same budget with no double counting.',
     'Record baseline, peak and released totals after disposal. OS and JS heap readings cannot replace this breakdown.','lifetime device-budget');
 const valid=!idle&&!short&&input.phase!=='startup';
 const rolling=valid&&maybe(minimum)?minimum>=target:null;
 const intervalsMet=valid&&maybe(max)?max<=cost:null;
 return {targetFps:target,targetMs:round(cost),sampleScope:'Application frame intervals and submitted work. Physical display, power and total VRAM are unobserved.',
   observed:{intervals:sampleCount,durationMs:round(duration),fps:round(fps),minFps1s:minimum,
     rollingFloorMet:rolling,allIntervalsWithinBudget:intervalsMet,medianMs:round(median),p95Ms:round(p95),
     maxMs:round(max),cpu,gpu,readyMs:round(warm),cap,...counts},
   estimates:mem,findings:findings.sort((a,b)=>b.priority-a.priority)}
}
