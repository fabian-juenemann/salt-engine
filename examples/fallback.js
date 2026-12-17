import {Color,PerspectiveCamera,Scene,Vector3} from 'three';
import {StudioCanvasRenderer} from '../engine/canvas-studio.js';
import {workshopSound} from './fallback-sound.js';
import {machine,studio} from './fallback-machine.js';
import {features,chooseProfile,fitViewport} from '../engine/capabilities.js';
import {CanvasBudget} from '../engine/fallback.js';
import {FramePacer,FrameStats} from '../engine/runtime.js';
import {CameraRig,Input} from '../engine/input.js';
import {TAU,clamp,smooth} from '../engine/math.js';

const $=id=>document.getElementById(id);
const query=new URLSearchParams(location.search);
const automatic=query.has('auto');
$('back').hidden=automatic;$('notice').hidden=!automatic;

function start(){
  const canvas=$('view'),caps=features(canvas,{context:null}),profile=chooseProfile(caps);
  const compact=query.get('detail')==='small'||(profile.maxPixels<=153600&&query.get('detail')!=='full');
  const scene=new Scene(),camera=new PerspectiveCamera(31,1,.075,36),model=machine(scene,compact);
  scene.background=new Color(0x17232b);
  const tiny=profile.maxPixels<=153600;
  const ceiling=tiny?profile.maxPixels:!compact&&caps.threads>=6?1240000:614400;
  const travelScale=Math.min(1,Math.sqrt(490000/ceiling));
  // Raising the upper bounds reserves no memory. Allocate the larger colour,
  // depth, backdrop and edge buffers only for an explicit Full HD request.
  const fullPixels=1920*1080;
  const renderer=new StudioCanvasRenderer({canvas,backdrop:studio,floor:model.floor,smoothEdges:true,
    maxPixels:fullPixels,maxTriangles:12000,
    maxTextureBytes:256*1024,partial:true});
  renderer.cacheStatic(model.fixed,fullPixels*8);
  const clean=[];
  function listen(target,name,handler,options){
    target.addEventListener(name,handler,options);
    clean.push(()=>target.removeEventListener(name,handler,options))
  }
  // Wheel zoom works immediately over the viewport, including after a button press.
  listen(canvas,'wheel',e=>{
    if(!e.altKey&&!e.ctrlKey&&!e.metaKey&&document.activeElement!==canvas)canvas.focus({preventScroll:true})
  },{passive:true,capture:true});
  const input=new Input(canvas,{bindings:{},gamepad:false});
  const selectable=[...model.fixed,model.wheel];
  const rig=new CameraRig(camera,{target:new Vector3(0,-.34,0),minDistance:2.8,maxDistance:13,damping:0,sensitivity:.006});
  const stats=new FrameStats(240),pacer=new FramePacer(profile.fps);
  const budget=new CanvasBudget({scale:caps.reduceMotion?1:Math.min(1,Math.sqrt(371000/ceiling)),minScale:.43});
  let fixed=false,autoEco=false,autoScale=budget.scale;
  let spin=!caps.reduceMotion,split=false,light=false,eco=false;
  let sound=null,flow=false,speed=0,choice=720,launch=spin?0:1,air=0;
  let turn=.07,opened=0,side=0,raf=0,resize=true,disposed=false,lastText=-Infinity,firstMs=0;
  let size={width:0,height:0},pixels=ceiling,still=0,cost=0,recoverAfter=7;
  let lost=false,suspended=false;
  const inactive=()=>document.hidden||suspended||lost||disposed;
  const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const active=()=>spin||opened!==Number(split)||side!==Number(light);
  function interrupt(finish=true){
    if(launch===1)return;
    launch=1;
    if(finish&&!split)opened=0;
    frameAssembly();
    renderer.invalidate()
  }
  function throttle(){
    choice=Number($('speed').value);
    $('rpm').textContent=choice.toLocaleString('de-DE')+' U/min';
    $('speed').setAttribute('aria-valuetext',choice+' Umdrehungen pro Minute');
    $('speed').style.setProperty('--pos',(choice-180)/16.2+'%');
    wake()
  }
  function wake(){
    if(!raf&&!inactive())raf=requestAnimationFrame(loop)
  }
  function home(){
    camera.position.set(3.8,1.33,6.44);camera.lookAt(rig.target);rig.sync();
    input.reset();wake()
  }
  function controls(){
    $('split').textContent=split?'Zusammenbauen':'Zerlegen';
    $('slow').textContent=spin?'Zeitlupe 1∶60':'Antrieb pausiert';
    $('hint').textContent=caps.touch?'Tippen öffnet und schließt · Ziehen dreht · Zwei Finger zoomen':
      'Klicken öffnet und schließt · Ziehen zum Drehen · Mausrad zum Zoomen';
    for(const [id,on] of [['spin',spin],['light',light],['eco',eco],['air',flow],['sound',!!sound]])$(id).setAttribute('aria-pressed',String(on));
    lastText=-Infinity;wake()
  }
  function frameAssembly(){
    // Pull back as the parts separate, especially on portrait displays.
    const gap=smooth(0,.96,opened);
    const k=Math.min(1-.038*gap,camera.aspect*(1.015-.287*gap));
    camera.fov=360/Math.PI*Math.atan(Math.tan(15.5*Math.PI/180)/k);
    camera.updateProjectionMatrix()
  }
  function setResolution(mode){
    if(disposed||(mode!=='fhd'&&mode!=='auto')||fixed===(mode==='fhd'))return;
    fixed=mode==='fhd';
    if(fixed){
      autoEco=eco;autoScale=budget.scale;eco=false;budget.reset(1)
    }else{
      eco=autoEco;budget.reset(autoScale)
    }
    $('eco').disabled=fixed;
    $('eco').title=fixed?'Sparmodus ist nur bei automatischer Auflösung verfügbar':'Mit geringerer Auflösung zeichnen';
    stats.reset();pacer.reset();still=cost=0;recoverAfter=7;resize=true;controls()
  }
  const monitor=globalThis.__engineMeter?.custom({
    renderer,scene,canvas,backend:'Canvas 2D',stats,cap:0,
    get adaptive(){return !fixed},setResolution
  });
  function resizeView(){
    const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return false;
    size={width:w,height:h};
    if(fixed){
      const [width,height]=globalThis.__engineMeter?.fit?.(w,h)??(w>=h?[1920,1080]:[1080,1920]);
      pixels=fullPixels;camera.aspect=width/height;
      renderer.setSize(width,height,false)
    }else{
      camera.aspect=w/h;
      pixels=eco?Math.min(153600,Math.floor(profile.maxPixels*.5)):ceiling;
      const v=fitViewport(w,h,pixels,Math.min(1.5,caps.pixelRatio));
      renderer.setSize(Math.floor(v.width*budget.scale),Math.floor(v.height*budget.scale),false)
    }
    frameAssembly();
    resize=false;return true
  }
  const numbers=new Intl.NumberFormat('de-DE',{maximumFractionDigits:1});
  function read(){
    return {firstMs,output:size,scale:budget.scale,maxPixels:pixels,compact,frame:renderer.report(),timing:stats.read(),
      target:pacer.fps,spin,split,light,eco,turn,opened,side,hidden:document.hidden,reduced:!!reduced?.matches,
      resolution:fixed?'fhd':'auto',flow,air,launch,speed,choice,lost,suspended,audio:sound?.report()??null,
      camera:{pitch:rig.pitch,yaw:rig.yaw,distance:rig.distance,aspect:camera.aspect}}
  }
  function show(){
    const {frame:f,timing:t}=read();
    $('rate').textContent=active()?(t.fps?Math.round(t.fps)+' FPS':'·'):'Ruhe';
    if($('data').hidden)return;
    $('data').textContent=[
      compact?'Canvas 2D · CPU · Kompakt':'Canvas 2D · CPU',
      'Bildgrenze     Keine in der Engine',
      'Auflösung      '+(fixed?'Full HD · Fest':eco?'Sparmodus':'Adaptiv'),
      'Ansicht        '+size.width+' × '+size.height,
      'Zeichenpuffer  '+f.width+' × '+f.height,
      'Dreiecke neu   '+numbers.format(f.triangles),
      'Aus Speicher   '+numbers.format(f.reusedTriangles),
      'Zeichenaufrufe '+f.calls,
      'Renderzeit     '+numbers.format(f.ms)+' ms',
      'Bildzeit p95   '+(t.frame?numbers.format(t.frame.p95)+' ms':'offen'),
      'Längstes Bild  '+(t.frame?numbers.format(t.frame.max)+' ms':'offen'),
      'Puffer¹        '+numbers.format(f.bytes/1048576)+' MiB',
      '¹ Bild, Tiefe, Textur, Cache, Hilfsdaten',
      f.limit?'Grenze erreicht · '+({nodes:'Objekte',draws:'Aufrufe',triangles:'Dreiecke',samples:'Pixel'})[f.limit]:''
    ].filter(Boolean).join('\n')
  }
  function advance(value,target,dt){
    if(reduced?.matches)return Number(target);
    return value+clamp(Number(target)-value,-dt*1.55,dt*1.55)
  }
  function adapt(cpu){
    const old=budget.scale;
    budget.sample(cpu);
    // Camera motion and a locked view have very different costs. Estimate
    // the affordable detail from complete cached frames only.
    if(!eco&&!tiny&&renderer.info.render.cache==='hit'&&old<.96&&cpu<budget.ms*.45){
      still++;cost+=cpu;
      if(still===recoverAfter){
        const gain=Math.sqrt(budget.ms*.43/(cost/still));
        if(gain>1.18)budget.reset(old*gain>.92?1:old*gain);
        still=cost=0;recoverAfter=31
      }
    }else still=cost=0;
    if(budget.scale!==old)resize=true
  }
  function loop(now){
    raf=0;if(inactive())return;
    const ms=pacer.tick(now);if(ms<0){wake();return}
    const begin=performance.now(),dt=Math.min(.09,ms/1000);
    if(resize&&!resizeView()){pacer.reset();return}
    monitor?.begin();
    input.frame();
    if(input.pointer.tap){
      const hit=input.pick(camera,selectable);
      if(hit&&hit.object!==model.floor)toggleAssembly()
    }
    rig.update(input,dt);
    const pitch=clamp(rig.pitch,-1.23,-.04);
    if(pitch!==rig.pitch){rig.pitch=pitch;rig.update(input.frame(),0)}
    const lastOpen=opened,lastSide=side,lastLaunch=launch;
    if(launch<1){
      launch=clamp(launch+dt/.96);
      opened=.82*(1-smooth(0,.95,launch))
    }else opened=advance(opened,split,dt);
    side=advance(side,light,dt);
    if(opened!==lastOpen)frameAssembly();
    if(spin){
      speed+=clamp(choice-speed,-dt*1850,dt*1170);
      // The speed label describes the motor. Show the blades at 1/60 speed.
      turn=(turn+speed*dt*TAU/3600)%TAU
    }else speed=0;
    air=spin?advance(air,flow,dt):0;
    if(opened!==lastOpen||side!==lastSide||launch!==lastLaunch)renderer.invalidate();
    model.pose(turn,smooth(0,1,opened),smooth(0,1,side),1-smooth(.17,1,launch),air,camera);
    renderer.render(scene,camera);
    if(sound){
      sound.update(camera,speed,opened);
      if(lastOpen!==opened&&(opened===0||opened===1))sound.lock(split)
    }
    monitor?.end();
    if(!firstMs){firstMs=performance.now();$('state').hidden=true}
    if(ms>0){
      const cpu=performance.now()-begin;stats.add(ms,cpu);
      if(!fixed)adapt(cpu)
    }
    const running=active();
    // A sleeping view has no more samples from which to recover detail.
    if(!fixed&&!running&&budget.scale<budget.max){budget.reset();resize=true}
    if(now-lastText>450||!running){lastText=now;show()}
    if(running||resize)wake();
    else pacer.reset()
  }
  // A fresh uncached draw measures the cost of camera movement. On small
  // devices use that sample on the next input, without a per-frame poll.
  function moving(){
    if(fixed||resize||eco)return;
    if(!tiny){
      if((spin||split||light)&&budget.scale>travelScale*1.12){
        budget.reset(travelScale);resize=true
      }
      return
    }
    if(!spin||budget.scale<=.7)return;
    const frame=renderer.info.render;
    if(frame.cache==='waiting'&&frame.ms>budget.ms*.75){
      budget.reset(.7);resize=true
    }
  }
  function zoom(k){rig.distance*=k;moving();wake()}
  $('in').onclick=()=>zoom(.83);$('out').onclick=()=>zoom(1/.83);
  $('home').onclick=home;
  $('spin').onclick=()=>{interrupt();spin=!spin;stats.reset();controls()};
  function toggleAssembly(){
    interrupt(false);split=!split;moving();controls()
  }
  $('split').onclick=toggleAssembly;
  $('air').onclick=()=>{flow=!flow;controls()};
  $('speed').oninput=throttle;
  $('sound').hidden=!caps.audio;
  if(caps.touch&&navigator.vibrate){
    $('sound').title='Ton und kurze Vibrationen';
    $('sound').setAttribute('aria-label',$('sound').title)
  }
  $('sound').onclick=async event=>{
    if(sound){sound.dispose();sound=null;controls();return}
    if(inactive())return;
    let current;
    try{
      current=workshopSound(event,model.wheel,caps.touch&&!reduced?.matches);
      sound=current;controls();
      if(!await current.ready)throw Error('Audio unavailable');
      if(sound===current&&!inactive())current.lock()
    }catch{
      if(disposed||current&&sound!==current)return;
      sound?.dispose();sound=null;
      $('sound').disabled=true;$('sound').title='Ton auf diesem Gerät nicht verfügbar';controls()
    }
  };
  $('light').onclick=()=>{light=!light;moving();controls()};
  $('eco').onclick=()=>{
    if(fixed)return;
    eco=!eco;pacer.reset();stats.reset();budget.reset();resize=true;controls()
  };
  $('fps').onclick=()=>{
    $('data').hidden=!$('data').hidden;$('fps').setAttribute('aria-expanded',String(!$('data').hidden));show()
  };
  $('full').hidden=!document.fullscreenEnabled;
  listen(document,'fullscreenchange',()=>{
    const label=document.fullscreenElement?'Vollbild beenden':'Vollbild';
    $('full').title=label;$('full').setAttribute('aria-label',label)
  });
  $('full').onclick=async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await document.documentElement.requestFullscreen()
    }catch{$('full').hidden=true}
  };
  const resized=()=>{resize=true;wake()};
  const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(resized);
  observer?.observe(canvas);
  listen(window,'resize',resized);
  for(const name of ['pointerdown','pointermove','pointerup','wheel'])listen(canvas,name,e=>{
    if(name==='wheel'||name==='pointermove'&&(e.buttons||e.pointerType==='touch'))moving();
    if(name!=='pointermove'||e.buttons||e.pointerType==='touch')wake()
  },{passive:true});
  listen(canvas,'keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||e.isComposing)return;
    switch(e.key){
      case 'ArrowLeft':rig.yaw+=.13;break;
      case 'ArrowRight':rig.yaw-=.13;break;
      case 'ArrowUp':rig.pitch-=.1;break;
      case 'ArrowDown':rig.pitch+=.1;break;
      case '+':case '=':zoom(.9);break;
      case '-':zoom(1/.9);break;
      case ' ':if(!e.repeat)$('spin').click();break;
      case 'Enter':if(!e.repeat)$('split').click();break;
      case 'Home':home();break;
      default:return
    }
    if(e.key.startsWith('Arrow'))moving();
    e.preventDefault();wake()
  });
  const visibility=()=>{
    if(raf)cancelAnimationFrame(raf);raf=0;pacer.reset();stats.reset();
    sound?.hide(inactive());
    if(!inactive())wake()
  };
  listen(document,'visibilitychange',visibility);
  // Canvas 2D restores by default. Allow that default action and wake an
  // otherwise sleeping, manually paused exhibit after storage is restored.
  listen(canvas,'contextlost',()=>{
    lost=true;visibility();
    $('state').textContent='Die Zeichenfläche wird wiederhergestellt …';$('state').hidden=false
  });
  listen(canvas,'contextrestored',()=>{
    lost=false;resize=true;renderer.invalidate();$('state').hidden=true;visibility()
  });
  const motion=()=>{if(reduced.matches){interrupt();spin=false}controls()};
  if(reduced?.addEventListener)listen(reduced,'change',motion);
  listen(window,'pageshow',e=>{if(e.persisted){suspended=false;renderer.invalidate();visibility()}});
  listen(window,'pagehide',e=>{
    if(e.persisted){suspended=true;visibility();return}
    disposed=true;cancelAnimationFrame(raf);observer?.disconnect();
    for(const release of clean)release();
    for(const id of ['in','out','home','spin','split','air','sound','light','eco','fps','full'])$(id).onclick=null;
    $('speed').oninput=null;
    sound?.dispose();monitor?.dispose();input.dispose();renderer.dispose();model.dispose()
  });
  if(query.has('check'))globalThis.saltFallback={read,renderer,scene,camera,model,setResolution,reset:()=>stats.reset(),
    sample:()=>({...read(),intervals:Array.from(stats.frame.subarray(0,stats.i))})};
  throttle();controls();home()
}
try{start()}catch(error){
  $('state').textContent='Der Rotorprüfstand braucht Canvas 2D. Bitte die Grafikeinstellungen des Browsers prüfen.';
  for(const b of document.querySelectorAll('button'))b.disabled=true;
  console.error(error)
}
