import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {readKit} from '../engine/kit-runtime.js';
import {Stage} from '../engine/runtime.js';
import {CanvasBudget} from '../engine/fallback.js';
import {FULL_HD,fitPixels} from '../engine/render-size.js';
import {SceneBackdrop,stripEnvironment} from '../engine/scene-backdrop.js';
import {plan} from './world-plan.js';
import {content,music} from './world-content.js';
import {timeline} from './world-time.js';

const $=id=>document.getElementById(id);
const canvas=$('scene'),capturing=!!window.__saltCapture;
const readable=v=>v.toArray().map(n=>Number(n.toFixed(4)));
function message(text){$('message').textContent=text}
function display(s){
  document.title=s.name;
  document.querySelector('h1').textContent=s.name;$('eyebrow').textContent=s.environment?.title??'';
  const actions=$('actions'),buttons=new Map();
  for(const ev of s.events??[])if(ev.on==='tap'){
    const button=document.createElement('button');
    button.type='button';button.textContent=ev.title??ev.target;button.title=button.textContent+' ('+(buttons.size+1)+')';
    buttons.set(ev.target,button);actions.append(button)
  }
  return {message,buttons,mark(done){
    for(const [id,b] of buttons)b.setAttribute('aria-pressed',String(done.has(id)))
  }}
}

async function start(){
  const s=await readKit('world',plan),e=s.environment??{},summary=plan(s),ui=display(s);
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(s.camera?.fov??45,1,.035,2400);
  let context;
  try{
    context=canvas.getContext('webgl2',{alpha:false,antialias:true,preserveDrawingBuffer:capturing,powerPreference:'low-power'})
  }catch{/* Some embedded browsers disable WebGL. */}
  const gpu=!!context,maxPixels=gpu?FULL_HD:capturing?440000:225000;
  function size(){
    const w=canvas.clientWidth||innerWidth,h=canvas.clientHeight||innerHeight;
    const dpr=capturing?1:Math.min(devicePixelRatio,1.5);
    const f=Math.max(w,h)*dpr>4096||w*h*dpr*dpr>maxPixels?Math.min(dpr,fitPixels(w,h,maxPixels)[0]/w):dpr;
    return {width:w*f,height:h*f}
  }
  const cpu=gpu?undefined:new (await import('../engine/canvas-backdrop.js')).BackdropCanvasRenderer({
    canvas,environment:e,clearColor:e.sky??'#0c1a33',maxPixels,maxTriangles:145000,maxDraws:1800,maxSamples:4500000
  });
  const stage=new Stage({canvas,scene,camera,renderer:cpu,antialias:true,powerPreference:'low-power',
    fps:0,minFps:30,minScale:.56,maxPixels,autoResize:false,adaptive:gpu&&!capturing,...size()});
  const {renderer}=stage;
  if(gpu){
    renderer.shadowMap.enabled=summary.shadows>0;renderer.shadowMap.type=T.PCFShadowMap;
    renderer.toneMappingExposure=(e.exposure??1.1)*.86;renderer.info.autoReset=false;
    scene.environment=stage.own(stripEnvironment());scene.environmentIntensity=.58
  }else{
    stage.own(cpu);
    if(!capturing){
      const budget=new CanvasBudget({fps:30,minScale:.56});
      stage.use(()=>{
        const view=cpu.info.render;
        if(!view.frame)return;
        const next=budget.sample(view.ms);
        if(next!==stage.budget.scale)stage.quality(next,false)
      })
    }
  }
  const nodes={};
  const results=await Promise.allSettled([content(s,scene,renderer,summary,nodes),music(s,nodes,camera)]);
  for(const item of results)if(item.status==='fulfilled')stage.own(item.value);
  const error=results.find(item=>item.status==='rejected');
  if(error){stage.dispose();throw error.reason}
  const objects=results[0].value,audio=results[1].value;
  const controls=stage.own(new OrbitControls(camera,canvas));
  controls.enableDamping=false;controls.minDistance=.12;controls.maxDistance=800;
  controls.maxPolarAngle=e.water?Math.PI*.499:Math.PI;
  const fx=gpu?stage.own(new SceneBackdrop(scene,e)):cpu.effects;
  const clock=timeline(s,objects,camera,controls,fx,audio,ui);
  let now=0,mutedByUser=false,down,release;
  const listeners=new AbortController(),on=(n,k,fn)=>n.addEventListener(k,fn,{signal:listeners.signal});
  const interactive=()=>stage.running&&!stage.disposed&&!stage.lost&&!stage.paused&&!stage.hidden&&!stage.outside&&!stage.holds;
  stage.step=dt=>{
    dt=Math.min(.09,dt);stage.time=now+=dt;clock.update(now,dt);
    if(cpu)cpu.time=now
  };
  if(gpu)stage.use(()=>fx.pass(renderer,camera,now,clock.animated));
  stage.onActivity=active=>{
    controls.enabled=active;
    if(!active){down=null;clock.activeKeys.clear()}
    audio.pause(!active)
  };
  let unavailable=stage.lost;
  stage.onContext=lost=>{
    if(unavailable===lost)return;
    unavailable=lost;
    if(lost||!gpu)return;
    renderer.resetState();renderer.shadowMap.needsUpdate=true;
    scene.environment.needsUpdate=true;fx.invalidate();
    if((stage.paused||capturing)&&!document.hidden)stage.draw()
  };
  const ray=new T.Raycaster(),ndc=new T.Vector2(),world=new T.Vector3(),roots=Object.values(objects.nodes).filter(n=>n.parent===scene);
  const tapIds=new Set(clock.taps.map(ev=>ev.target));
  function hit(x,y){
    ndc.set(x*2-1,1-y*2);ray.setFromCamera(ndc,camera);
    for(const h of ray.intersectObjects(roots,true)){
      let n=h.object,key,action,visible=true;
      while(n){
        visible&&=n.visible;key??=n.userData.worldId;
        if(tapIds.has(n.userData.worldId))action??=n.userData.worldId;
        n=n.parent
      }
      if(!visible||!key)continue;
      key=action??key;
      return {id:key,node:'objects/'+key,path:'/objects/'+key,part:h.object.name.slice(0,128),instance:h.instanceId??null,
        point:readable(h.point),distance:+h.distance.toFixed(4),interactive:tapIds.has(key)}
    }
    return null
  }
  function report(){
    const frustum=new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const visible=[];
    for(const [key,n] of Object.entries(objects.nodes)){
      let seen=false,hidden=false;
      n.traverseAncestors(parent=>{hidden||=!parent.visible});if(hidden)continue;
      n.traverseVisible(o=>{if(!seen&&o.isMesh&&frustum.intersectsObject(o))seen=true});
      if(!seen)continue;
      const p=n.getWorldPosition(world),at=readable(p);
      p.project(camera);
      // A visible mesh can straddle the camera plane. Its origin then has
      // no finite screen coordinate, but the rest of the report is valid.
      const screen=Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.z<=1?
        [+((p.x+1)*.5).toFixed(4),+((1-p.y)*.5).toFixed(4)]:null;
      visible.push({id:key,at,screen,interactive:tapIds.has(key)})
    }
    const r=renderer.info.render;
    return {kit:'world',name:s.name,time:+now.toFixed(4),backend:gpu?'webgl2':'canvas',size:[canvas.width,canvas.height],
      camera:{at:readable(camera.position),look:readable(controls.target),fov:+camera.fov.toFixed(2)},
      visible:visible.slice(0,20),visibleCount:visible.length,activated:clock.done(),message:$('message').textContent,
      untexturedModels:objects.untexturedModels.slice(0,8),untexturedCount:objects.untexturedModels.length,
      calls:r.calls,triangles:r.triangles,points:r.points??0,audio:audio.report()}
  }
  function reset(t=0){
    now=stage.time=t;clock.reset(t);stage.draw()
  }
  function audioButton(enabled){
    $('audio').setAttribute('aria-pressed',String(enabled));
    $('audio').setAttribute('aria-label',enabled?'Ton ausschalten':'Ton einschalten')
  }
  function toggleAudio(enabled){
    if(!interactive())return;
    audioButton(enabled);
    audio.set(enabled).catch(err=>{
      if(stage.disposed||audio.enabled)return;
      audioButton(false);console.warn('Ton',err.message);
      if(!mutedByUser)message('Ton konnte nicht starten.')
    })
  }
  function activate(key){
    if(!interactive())return;
    if(!mutedByUser&&!audio.enabled&&!capturing)toggleAudio(true);
    clock.activate(key)
  }
  for(const [key,b] of ui.buttons)b.onclick=()=>activate(key);
  $('reset').onclick=()=>{if(interactive())reset()};
  $('audio').onclick=()=>{if(interactive()){mutedByUser=audio.enabled;toggleAudio(!audio.enabled)}};
  $('clean').onclick=()=>document.body.classList.toggle('hidden');
  const probe=ev=>{
    const rect=canvas.getBoundingClientRect();
    return hit((ev.clientX-rect.left)/rect.width,(ev.clientY-rect.top)/rect.height)
  };
  on(canvas,'pointerdown',ev=>{down=interactive()&&ev.isPrimary?[ev.clientX,ev.clientY]:null});
  on(canvas,'pointercancel',()=>{down=null});
  on(canvas,'pointerup',ev=>{
    if(down&&interactive()&&Math.hypot(ev.clientX-down[0],ev.clientY-down[1])<7){
      const selected=probe(ev);if(selected?.interactive)activate(selected.id)
    }
    down=null
  });
  let hover=0;
  on(canvas,'pointermove',ev=>{
    if(!down&&interactive()&&ev.timeStamp-hover>65){
      hover=ev.timeStamp;canvas.classList.toggle('over',!!probe(ev)?.interactive)
    }
  });
  on(window,'keydown',ev=>{
    if(!interactive()||ev.repeat||ev.ctrlKey||ev.altKey||ev.metaKey)return;
    if(/^Key[WASDQE]$/.test(ev.code)){clock.release();clock.activeKeys.add(ev.code)}
    if(ev.code==='KeyR')reset();
    if(ev.code==='KeyM')$('audio').click();
    if(ev.code==='KeyH')$('clean').click();
    if(/^Digit[1-9]$/.test(ev.code)){const tap=clock.taps[Number(ev.code.slice(-1))-1];if(tap)activate(tap.target)}
  });
  on(window,'keyup',ev=>clock.activeKeys.delete(ev.code));
  on(window,'blur',()=>clock.activeKeys.clear());
  on(window,'resize',()=>{
    const {width,height}=size();stage.resize(width,height);
    if((stage.paused||capturing)&&!document.hidden)stage.draw()
  });
  on(window,'pagehide',ev=>{
    if(ev.persisted){release??=stage.hold();return}
    listeners.abort();stage.dispose()
  });
  on(window,'pageshow',()=>{
    if(release){fx.invalidate?.();release();release=null}
  });
  reset();
  $('loading').hidden=true;
  if(!capturing)stage.start();
  function trigger(key,after=0){
    if(stage.disposed||stage.lost)return {ok:false,error:'Graphics unavailable'};
    if(!Number.isFinite(after)||after<0||after>10)return {ok:false,error:'after must be 0 to 10 seconds'};
    const event=clock.taps.find(e=>e.target===key)??clock.taps.find(e=>e.id===key);
    if(!event)return {ok:false,error:'Expected a tap target or tap event ID'};
    if(!clock.activate(event.target))return {ok:false,error:'Pending action limit reached'};
    const time=now;
    stage.pause();clock.update(now,0);
    if(after>0){stage.time=now+=after;clock.update(now,after)}
    return {ok:true,target:event.target,event:event.id,time,after}
  }
  return {seek(t){stage.pause();now=stage.time=t;clock.reset(t)},trigger,frame:()=>stage.draw(),report,hit}
}
const ready=start().catch(err=>{
  console.error(err);
  $('loading').className='fail';$('loading').querySelector('span').textContent=err.message;
  throw err
});
window.saltKit={ready,seek:async t=>(await ready).seek(t),frame:async()=>(await ready).frame(),
  trigger:async(id,after)=>(await ready).trigger(id,after),
  report:async()=>(await ready).report(),hit:async(x,y)=>(await ready).hit(x,y)};
