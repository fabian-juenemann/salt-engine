import {Raycaster,Vector2,Vector3} from 'three';
import {Stage,settled} from '../engine/runtime.js';
import {readKit} from '../engine/kit-runtime.js';
import {features} from '../engine/capabilities.js';
import {DeviceBudget} from '../engine/device-budget.js';
import {memoryOf,warmResources} from '../engine/lifetime.js';
import {Lighting} from '../engine/lighting.js';
import {SunCache} from '../engine/sun.js';
import {photographicOutput,sharpenLens} from '../engine/photographic.js';
import {TravelLens} from '../engine/travel-lens.js';
import {LensGlare} from '../engine/glare.js';
import {SoftGlow} from '../engine/soft-glow.js';
import {plan} from './flight-plan.js';
import {createCloudLayer} from '../engine/cloud-layer.js';
import {createOpenWater} from '../engine/open-water.js';
import {createFlightLand} from './flight-land.js';
import {createFlightField} from './flight-field.js';
import {createFlightWake} from './flight-wake.js';
import {createFlightAudio} from './flight-audio.js';
import {createAircraftModel} from './aircraft-model.js';
import {FlightPilot,strip,paved} from './flight-pilot.js';
import {FlightCamera} from './flight-camera.js';
import {createFlightPanel,heading} from './flight-panel.js';
import {bindFlightControls} from './flight-controls.js';

const $=id=>document.getElementById(id);
const progress=text=>{$('progress').textContent=text};
const capture=globalThis.__saltCapture===true;
const cancel=new AbortController(),signal=cancel.signal;
let stage;
function shutdown(){
  cancel.abort();stage?.dispose()
}
addEventListener('pagehide',e=>{if(!e.persisted)shutdown()},{signal});

async function boot(){
  const profile=await readKit('flight',plan,{signal});
  document.title=profile.name+' · '+profile.world.field.region+' · Salt Labor';
  $('title').textContent=profile.name;
  if(capture)document.body.classList.add('clean');
  const start=performance.now();
  const canvas=$('scene');
  stage=new Stage({canvas,measure:true,fps:0,adaptive:true,minFps:36,maxPixels:1920*1080,
    minScale:.48,scale:1,linear:false,offscreen:true,continuous:!capture});
  const {renderer}=stage,gl=renderer.getContext();
  renderer.info.autoReset=false;
  const caps=features(canvas,{context:gl});
  const budget=stage.own(new DeviceBudget(caps,{width:stage.dimensions.x,height:stage.dimensions.y,targetFps:36,pressure:true}));
  const lean=budget.profile.name==='low'||!caps.colorFloat;
  if(lean)stage.quality(.82,true);
  const sun=stage.own(new SunCache({size:lean?256:512,span:16,depth:155,bias:.00017,strength:.86,interval:0}));
  const light=stage.own(new Lighting({shadow:sun,haze:0}));
  const weather=stage.own(createCloudLayer(stage.scene,light,{...profile.environment,lean}));
  const lens=new TravelLens(renderer,{maxSpeed:125,output:photographicOutput({toe:.36,shoulder:.79,exposure:1.13}),
    atmosphere:weather,scale:lean?.24:Math.min(.48,Math.max(.278,208/stage.dimensions.y)),hdr:true,packed:true,
    bloom:profile.environment.bloom*.59,threshold:1.14,sharpness:lean?.14:.24,contrast:1.074,saturation:.985,
    vignette:.13,reducedMotion:caps.reduceMotion,taps:4,
    temporal:!capture&&!lean&&budget.maxBytes>=192*1048576?{history:.81,jitter:.58,compact:true}:false,
    autoExposure:lean?false:{key:.185,minEV:-.52,maxEV:.26,speedDown:2.4,speedUp:1.6}
  });
  sharpenLens(lens);lens.sharpness=lean?.36:.65;
  const glare=stage.own(new LensGlare({maxLights:1,lean}).attach(lens));
  const glow=stage.own(new SoftGlow({lean}).attach(lens));
  stage.pass=stage.own(lens);lens.resize(stage.dimensions.x,stage.dimensions.y);

  let warning='';
  function onAudioError(error){
    if(signal.aborted)return;
    warning='Ein Ton konnte nicht geladen werden.';
    console.warn(warning,error.message)
  }
  progress('Küsten und Höhenprofil');
  const [catalog,audio]=await Promise.all([
    fetch('../materials/catalog.json',{signal}).then(r=>{
      if(!r.ok)throw Error('Materialkatalog fehlt');return r.json()
    }),
    createFlightAudio(profile.sounds,signal,onAudioError).then(a=>stage.own(a))
  ]);
  const [land,field]=await Promise.all([
    createFlightLand(stage,{budget,caps,light,weather,land:profile.world.land,lean,catalog,signal,mediaRoot:'./media/flight-land/'}).then(v=>stage.own(v)),
    createFlightField(stage,{light,weather,scene:profile,catalog,signal,lean}).then(v=>stage.own(v))
  ]);
  const sea=stage.own(createOpenWater(stage.scene,weather,{...profile.environment.water,depth:land.depth,lean}));
  const wake=stage.own(createFlightWake(stage,weather,lean));
  progress('Instrumente und Flugzeug');
  light.filter=weather.subjectFilter;
  const model=stage.own(createAircraftModel({
    light,lean,livery:profile.vehicle.livery,terrainHeight:land.heightAt,
    waypoints:profile.world.route,runway:{...strip,width:profile.world.field.width}
  }));
  light.filter=null;
  stage.scene.add(model.root);
  model.root.traverse(obj=>{
    if(obj.isMesh&&obj.castShadow&&!obj.material.transparent)obj.layers.enable(sun.layer)
  });
  const camera=new FlightCamera(stage,model,profile.controls,land.heightAt,caps.reduceMotion);
  let userPaused=capture,resting=false,saved=false,seeking=false,clock=0,active=false,impactAt=0;
  const pilot=new FlightPilot(profile,land.heightAt,e=>{
    if(seeking)return;
    if(pilot.failure)impactAt=clock;
    wake.contact(e);camera.strike(e.speed);audio.contact(e);
    if(!pilot.failure&&e.type!=='collision'){
      const label=e.type==='hard-landing'?'Harte Landung':'Aufgesetzt';
      panel.toast(label+' · '+Math.round(e.speed*196.85)+' ft/min',3.3)
    }
  });
  const panel=createFlightPanel({profile,stage,pilot,camera,weather,audio,action,signal});
  const controls=bindFlightControls({stage,camera,keys:profile.controls.keys,action,modal:()=>panel.modal,signal});
  const frozen=()=>userPaused||panel.modal||resting||saved||seeking;
  function sync(){
    const running=!frozen();
    stage.continuous=running;
    budget.setActive(active&&running);
    audio.setActive(active&&running);
    if(!running)controls.clear();
    panel.pause(userPaused&&!capture);
    stage.request()
  }
  function cut(){lens.cut();glare.cut();sun.invalidate();camera.snap=true}
  function reset(i){
    controls.clear();wake.clear();pilot.reset(i);panel.reset();camera.reset();cut();
    clock=0;resting=false;userPaused=false;
    panel.menu(false);sync()
  }
  function action(name,value){
    if(signal.aborted)return;
    switch(name){
      case 'view':
        camera.setView(value||panel.cycleView());cut();audio.click();break;
      case 'start':reset(value);break;
      case 'preset':reset((pilot.index+1)%profile.world.presets.length);break;
      case 'restart':reset(pilot.index);break;
      case 'pilot':pilot.setAuto();audio.click();break;
      case 'assist':pilot.assist=!pilot.assist;audio.click();break;
      case 'light':
        weather.setLight((weather.index+1)%profile.environment.lights.length,frozen());
        sun.invalidate();audio.click();break;
      case 'flaps':pilot.cycleFlaps();audio.flaps();break;
      case 'pause':userPaused=!userPaused;sync();break;
      case 'sound':
        audio.toggle().then(enabled=>{
          if(signal.aborted)return;
          if(!enabled&&warning)panel.toast(warning);panel.refresh();stage.request()
        });break;
      case 'metrics':
        if(globalThis.__engineMeter)globalThis.__engineMeter.open();
        else panel.toast(stage.dimensions.x+' × '+stage.dimensions.y+' · '+Math.round(stage.report().fps)+' FPS');
        break;
      case 'full':
        (document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen())
          .catch(()=>panel.toast('Vollbild ist nicht verfügbar'));
        break;
      case 'choose':case 'help':panel.menu(name);sync();break;
      case 'close':panel.menu(false);sync();break;
      case 'escape':document.body.classList.remove('clean');break;
      case 'hide':panel.menu(false);document.body.classList.toggle('clean');sync();break;
      default:return
    }
    panel.refresh();stage.request()
  }
  stage.onActivity=on=>{active=on;budget.setActive(on&&!frozen());audio.setActive(on&&!frozen());if(!on)controls.clear()};
  stage.onContext=lost=>{
    $('loading').hidden=!lost;
    if(lost){
      // SoftGlow owns an internal chain outside the scene graph. Drop
      // its targets while their WebGL generation is still lost.
      glare.detach();glow.detach();
      progress('Grafikverbindung wird wiederhergestellt')
    }else{
      glow.attach(lens);glare.attach(lens);cut();stage.request()
    }
  };
  addEventListener('pagehide',e=>{if(e.persisted){saved=true;sync()}},{signal});
  addEventListener('pageshow',e=>{if(e.persisted){saved=false;cut();sync()}},{signal});
  function step(elapsed){
    const paused=frozen(),dt=paused?0:Math.min(.1,elapsed);
    clock+=dt;
    const p=dt>0?pilot.advance(dt,controls.sample(dt)):pilot.state;
    p.damage=pilot.damage;
    model.update(p,dt);
    if(pilot.failure==='sea')model.root.position.y-=1.38*Math.min(1,(p.time-pilot.crashTime)*.32);
    camera.update(p,dt);
    weather.update(clock,dt,stage.camera,p);lens.exposure=weather.exposure*.91;
    land.update(dt,clock);sea.update(clock);field.update(clock);wake.update(dt,p,pilot.damage,pilot.failure==='sea');
    audio.update(p,stage.camera,camera.mode==='cockpit',pilot.damage,dt);
    panel.draw(dt,p,paused);
    if(!resting&&pilot.failure&&clock-impactAt>8){resting=true;sync()}
  }
  stage.step=step;
  stage.use((s,dt)=>{
    sun.update(renderer,s.scene,light.uniforms.saltSun.value,model.root.position,clock);
    glare.update(s.camera,weather.sources,dt)
  });
  let account=0;
  stage.afterDraw=s=>{
    budget.frame(s,gl);
    if(++account%90===0)budget.usage({audio:audio.report().bytes})
  };

  progress('Licht und Wolken');
  step(0);
  const memory=memoryOf(stage.scene);
  budget.usage({texture:memory.images,geometry:memory.geometry,audio:0});
  await warmResources(renderer,stage.scene,{camera:stage.camera,scene:stage.scene,target:lens.main,
    maxUploads:lean?2:4,budgetMs:2.1,signal});
  await lens.warmup(stage);
  signal.throwIfAborted();
  stage.draw(0);
  await settled(renderer,{signal,timeout:8500});
  signal.throwIfAborted();
  const startupMS=performance.now()-start;
  $('loading').hidden=true;
  stage.stats.reset();sync();
  if(!capture)stage.start();
  stage.request(2);

  function report(){
    const p=pilot.state,frame=stage.report(),counts=land.report();
    return {
      kit:'flight',name:profile.name,time:clock,phase:pilot.failure||profile.world.presets[pilot.index].mode,
      preset:profile.world.presets[pilot.index].name,light:profile.environment.lights[weather.index].name,
      camera:camera.mode,paused:frozen(),autopilot:pilot.auto||false,assist:pilot.assist,waypoints:pilot.completed,
      aircraft:{id:profile.vehicle.livery.registration,x:p.x,y:p.y,z:p.z,agl:p.agl,airspeed:p.airspeed,
        heading:heading(p),roll:p.roll,pitch:p.pitch,grounded:p.grounded,rpm:p.rpm,
        throttle:p.throttle,flaps:p.flaps,damage:p.damage||0,verticalSpeed:p.vy},
      contact:pilot.last??null,counts:{...counts,planeTriangles:model.stats.triangles},
      visible:['aircraft',...camera.mode==='cockpit'?['instruments']:[],weather.active?'clouds':'sky','terrain','water'],
      lean,frame,resources:budget.report(),memory,passBytes:lens.bytes+glow.bytes,audio:audio.report(),
      startupMS,warnings:warning?[warning]:[]
    }
  }
  // Deterministic MCP previews run the same controls and 120 Hz physics.
  // Replaying cannot silently teleport across an impact or a terrain ridge.
  function seek(at){
    if(!Number.isFinite(at)||at<0||at>720)throw RangeError('Expected preview seconds in [0,720]');
    seeking=true;userPaused=true;resting=false;
    try{
      controls.clear();wake.clear();pilot.reset(profile.world.start);camera.setView(profile.controls.camera.view);
      weather.setLight(profile.environment.startLight,true);clock=0;panel.reset();
      const whole=Math.floor(at*60);
      for(let i=0;i<whole;i++){
        pilot.advance(1/60);
        if(pilot.failure&&pilot.state.time-pilot.crashTime>8)break
      }
      const tail=at-whole/60;
      if(tail>1e-8&&!pilot.failure)pilot.advance(tail);
      clock=pilot.failure?Math.min(at,pilot.state.time):at;
      cut()
    }finally{seeking=false;sync()}
    return {time:clock}
  }
  function hit(x,y){
    if(![x,y].every(v=>Number.isFinite(v)&&v>=0&&v<=1))throw RangeError('Expected normalized coordinates');
    const raycaster=new Raycaster(),point=new Vector3();
    raycaster.setFromCamera(new Vector2(2*x-1,1-2*y),stage.camera);
    const round=n=>Math.round(n*100)/100;
    const paths={aircraft:'/vehicle/livery',water:'/environment/water',field:'/world/field',terrain:'/world/land'};
    const result=(kind,id,label,p)=>({kind,id,label,path:paths[kind],world:[round(p.x),round(p.y),round(p.z)]});
    const mesh=raycaster.intersectObject(model.root,true).find(({object})=>{
      if(object.material.transparent)return false;
      for(let o=object;o;o=o.parent)if(!o.visible)return false;
      return true
    });
    if(mesh)return result('aircraft',profile.vehicle.livery.registration,mesh.object.name||profile.name,mesh.point);
    const ray=raycaster.ray;
    for(let d=.1,prev=0;d<stage.camera.far;prev=d,d=Math.max(d+1,d*1.019)){
      ray.at(d,point);
      if(point.y>Math.max(0,land.heightAt(point.x,point.z)))continue;
      let hi=d,lo=prev;
      for(let i=0;i<11;i++){
        const mid=(lo+hi)*.5;
        ray.at(mid,point);
        if(point.y>Math.max(0,land.heightAt(point.x,point.z)))lo=mid;else hi=mid
      }
      ray.at(hi,point);
      const h=land.heightAt(point.x,point.z);
      if(h<=0)return result('water','sea',profile.world.field.region,point);
      if(paved(point.x,point.z,profile.world.field.width))return result('field','runway',profile.world.field.name,point);
      return result('terrain','land',profile.world.field.region,point)
    }
    return {kind:'sky',id:'sky',path:'/environment/lights/'+weather.index,label:profile.environment.lights[weather.index].name}
  }
  return {
    report,seek,hit,
    frame(){stage.draw(0);return {time:clock}},
    start:i=>action('start',i),view:mode=>action('view',mode),
    pause:()=>action('pause'),pilot:()=>action('pilot'),light:()=>action('light'),
    resetMetrics(){stage.stats.reset()},dispose:shutdown
  }
}

const ready=boot().then(api=>{globalThis.flight=api;return true});
globalThis.saltKit={
  ready,
  async seek(at){await ready;return globalThis.flight.seek(at)},
  async frame(){await ready;return globalThis.flight.frame()},
  async report(){await ready;return globalThis.flight.report()},
  async hit(x,y){await ready;return globalThis.flight.hit(x,y)}
};
ready.catch(error=>{
  if(signal.aborted)return;
  console.error(error);
  $('loading').hidden=false;
  progress('Der Flug konnte nicht starten. WebGL 2 und die lokalen Szenendaten werden benötigt.');
  $('loading').querySelector('a').hidden=false;
  shutdown()
});
