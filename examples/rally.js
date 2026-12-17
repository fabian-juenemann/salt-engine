import * as T from 'three';
import {features} from '../engine/capabilities.js';
import {DeviceBudget} from '../engine/device-budget.js';
import {memoryOf} from '../engine/lifetime.js';
import {Stage} from '../engine/runtime.js';
import {Lighting} from '../engine/lighting.js';
import {CloudSky} from '../engine/clouds.js';
import {Rain} from '../engine/rain.js';
import {SunCache} from '../engine/sun.js';
import {Vehicle} from '../engine/vehicle.js';
import {VehicleContacts} from '../engine/vehicle-contacts.js';
import {DriverInput,touchAvailable} from '../engine/driver-input.js';
import {VehicleSound} from '../engine/vehicle-sound.js';
import {SoundLibrary} from '../engine/sound-library.js';
import {clamp,smooth,lerp,damp} from '../engine/math.js';
import {readKit} from '../engine/kit-runtime.js';
import {DriveCar,DriveCockpit} from './drive-car.js';
import {RallyTrail} from './rally-trail.js';
import {RallyLand} from './rally-land.js';
import {plan} from './rally-plan.js';
import {routeAt} from './rally-land-plan.js';
import {assist} from './rally-assist.js';
import {Course} from './rally-course.js';

const $=id=>document.getElementById(id);
const {abs,sin,cos,max,min,hypot}=Math;
const capture=!!window.__saltCapture;
const clockText=t=>Math.floor(t/60)+':'+(t%60).toFixed(2).padStart(5,'0');
const two=i=>String(i).padStart(2,'0');
const labels={asphalt:'Asphalt',dirt:'Erde',gravel:'Schotter',grass:'Gras',mud:'Schlamm',sand:'Sand',snow:'Schnee',leaves:'Laub',ice:'Eis'};
const views=['chase','cockpit','bonnet','orbit'],titles=['Verfolger','Cockpit','Motorhaube','Rundblick'];
const weather=['Trocken','Regen','Abend','Schauer'];
function setText(node,value){if(node.textContent!==value)node.textContent=value}
function mapRoute(world){
 const start=world.path[0][1],end=world.path.at(-1)[1];
 let lo=0,hi=0;
 for(const [x] of world.path){lo=min(lo,x);hi=max(hi,x)}
 const X=x=>42+(x-(lo+hi)/2)*min(.48,72/max(1,hi-lo));
 const Y=z=>183-174*clamp((z-start)/(end-start));
 const route={};let d='';
 for(let i=0;i<=220;i++){
   const z=lerp(start,end,i/220);
   d+=(i?'L':'M')+X(routeAt(world,z,route).x).toFixed(2)+' '+Y(z).toFixed(2)
 }
 for(const id of ['routeEdge','route','driven'])$(id).setAttribute('d',d);
 const indicator=$('locator'),length=$('route').getTotalLength();
 $('driven').setAttribute('stroke-dasharray',length+' '+length);
 return p=>{
   indicator.setAttribute('cx',String(clamp(X(p.x),2,82)));
   indicator.setAttribute('cy',String(Y(p.z)));
   $('driven').setAttribute('stroke-dashoffset',String(length*(1-clamp((p.z-start)/(end-start)))))
 }
}
async function boot(){
 const profile=await readKit('rally',plan),{world,environment:e,vehicle,controls,sounds}=profile;
 const {counts}=plan(profile),canvas=$('view');
 const mobile=matchMedia('(pointer:coarse)').matches;
 const lean=!!(navigator.deviceMemory&&navigator.deviceMemory<=4||navigator.hardwareConcurrency<=4||mobile);
 const stage=new Stage({canvas,measure:true,camera:new T.PerspectiveCamera(54,1,.065,1370),
   scale:1,minScale:.48,antialias:!lean,offscreen:true,adaptive:!capture,
   fps:0,minFps:36,maxPixels:2073600,continuous:!capture});
 const {camera,renderer,scene}=stage;
 const gl=renderer.getContext(),caps=features(canvas,{context:gl});
 const budget=stage.own(new DeviceBudget(caps,{width:stage.dimensions.x,height:stage.dimensions.y,targetFps:36,pressure:true}));
 renderer.info.autoReset=false;
 renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=.90;
 const abort=new AbortController(),signal=abort.signal;
 const listen=(node,type,handler)=>node.addEventListener(type,handler,{signal});
 const shadow=stage.own(new SunCache({size:lean?768:1024,span:36,depth:108,bias:.00062,interval:lean?.061:.027}));
 const lighting=stage.own(new Lighting({shadow,reflection:.94,haze:.00222}));
 const sky=stage.own(new CloudSky(lighting,{size:lean?128:256,seed:world.seed,shadows:false,stars:false,detail:!lean}));
 scene.add(sky.mesh);
 let drizzle=null;
 const touch=touchAvailable(canvas);
 document.body.toggleAttribute('data-drive-touch',touch);
 const driving=stage.own(new DriverInput(canvas,{touch:touch?$('touch'):false,onChange:()=>stage.request()}));
 const contacts=new VehicleContacts({onHit:impact,cellSize:9});
 const [land,library]=await Promise.all([
   RallyLand.create({budget,caps,world,lighting,sky,scene,lean,contacts,signal}).then(v=>stage.own(v)),
   SoundLibrary.open('../sounds/catalog.json',{bytes:4*1048576,maxVoices:10,signal}).then(v=>stage.own(v))
 ]);
 const ground=land.ground,finishZ=world.path.at(-1)[1],gates=land.gates;
 const course=stage.own(new Course({scene,profile,lighting,sky,contacts,ground}));
 const car=stage.own(new DriveCar({scene,lighting,sky,ground,lean}));
 car.uniforms.driveFinish.value.set(vehicle.paint);
 const cabin=stage.own(new DriveCockpit({car,lean,lighting,mirrors:!lean}));
 const trail=stage.own(new RallyTrail({scene,lean,ground}));
 shadow.cast(course.mesh);
 const solver=new Vehicle({...vehicle,ground,afterStep:(car,h,time)=>{
   contacts.resolve(car,h,time);checkGate(car.state);
   if((car.clock.ticks&3)===0)land.update(car.state,time)
 }});
 let paused=capture,guided=controls.assist,manual=false,cam=views.indexOf(controls.camera);
 let mode=0,wet=world.wetness,rain=e.rain,night=0,clock=0,elapsed=0,gate=0,finish=-1,penalty=0;
 let warningUntil=-1,shake=0,audio=null,sound=false,drag=null,orbit=0,spin=0,tilt=0,rendered=-1;
 let yaw=0,followY=0,lastHUD=-1,seekMode=false,lastZ=0,lastSky=NaN,active=true;
 const pose={},pedals={},auto={},map=mapRoute(world),route={},test={},focus=new T.Vector3(),anchor=new T.Vector3();
 const u=lighting.uniforms,zenith=new T.Color(e.sky);
 const setButton=(id,text)=>setText($(id).querySelector('span'),text);
 const dark=new T.Color().setRGB(.074,.119,.19),skyBlue=new T.Color().setRGB(.37,.45,.51);
 const accent=new T.Color().setRGB(.79,.86,1),evening=new T.Color().setRGB(1.05,.442,.219);
 const hue=new T.Color().setRGB(4.79,4.15,3.54),gold=new T.Color().setRGB(3.76,1.71,.76);
 function illuminate(dt){
   const ratio=1-Math.exp(-dt*1.72),hour=mode===2?18.68:mode===3?18.52:e.hour;
   const darken=1-smooth(.011,.394,cos((hour-12)*Math.PI/13.7));
   night=lerp(night,darken,ratio);
   const target=mode===1?.93:mode===3?.69:mode===0?e.rain:0;
   rain=lerp(rain,target,ratio);if(abs(rain-target)<.003)rain=target;
   wet=lerp(wet,max(world.wetness,target),1-Math.exp(-dt*(target>wet?.97:.27)));
   if(abs(wet-max(world.wetness,target))<.001)wet=max(world.wetness,target);
   if(lastSky!==night+rain*2+wet*4||dt===0){
     const day=1-night;
     u.saltDay.value=max(.07,day);u.saltRain.value=rain;u.saltWet.value=wet;
     u.saltCloud.value=lerp(e.cloud,.973,rain);u.saltHaze.value=.00153+rain*.00473;
     u.saltZenith.value.copy(zenith).lerp(skyBlue,.61*rain).lerp(dark,night);
     u.saltHorizon.value.copy(accent).lerp(evening,night).multiplyScalar(1-.48*rain);
     u.saltAir.value.copy(u.saltHorizon.value).multiplyScalar(.658);
     u.saltGround.value.setRGB(.129,.123,.082).multiplyScalar(.5+day*.5);
     u.saltSun.value.set(-.58,.12+day*.56,.75).normalize();
     u.saltEnergy.value.copy(hue).lerp(gold,night).multiplyScalar(1-rain*.771);
     ground.wetness=wet;lastSky=night+rain*2+wet*4
   }
   lighting.setTime(clock);
   sky.offset.set(-clock*.0037*e.wind,-clock*.00114,.34-clock*.004*e.wind,.067);
   if(rain>.001&&!drizzle){
     drizzle=stage.own(new Rain({count:lean?1150:2600,min:[-15,-14],max:[15,20],
       height:14,period:1.04,halfLength:.143,tilt:[.125,-.072],seed:world.seed,bottom:0}));
     scene.add(drizzle.mesh)
   }
   if(drizzle){
     const size=drizzle.rect;
     size.x=camera.position.x-15;size.y=camera.position.z-14;
     drizzle.uniforms.rainInfo.value.x=pose.y-.737;
     drizzle.update(dt,rain,null,stage.dimensions.y);
     drizzle.mesh.visible=rain>.001
   }
 }
 function info(text,seconds=1.5){
   setText($('notice'),text);warningUntil=clock+seconds;$('notice').hidden=false
 }
 function play(key,volume,pitch=1){
   if(sound&&!seekMode&&!capture)library.play(sounds[key].slice(6),{volume,pitch}).catch(()=>{})
 }
 function impact(hit){
   const strength=hit.severity;
   car.impact(hit.point,hit.inward,strength);course.hit(hit);trail.hit(hit);
   shake=max(shake,clamp(strength*1.18));
   play(hit.broken?'fence':'metal',.1+.65*strength,.83+strength*.22);
   if(hit.broken)info('Holzsperre durchbrochen');
   else if(hit.speed>4)info('Aufprall · R zum Bergen',1.8)
 }
 function checkGate(p){
   if(gate>=gates.length||finish>=0)return;
   const [x,z]=gates[gate];
   if(p.z>=z&&lastZ<z){
     if(abs(p.x-x)<world.width*.5+.64){
       gate++;play('signal',.24,1.16);
       if(gate===gates.length){
         finish=elapsed+penalty;
         $('finish').hidden=false;setText($('result'),clockText(finish))
       }
     }else info('Tor verpasst · R zum Wiederholen',4)
   }
   lastZ=p.z
 }
 function begin(){
   manual=true;
   document.body.classList.add('running')
 }
 function gui(force=false){
   if(!force&&clock-lastHUD<1/24)return;
   lastHUD=clock;
   setText($('speed'),String(Math.round(hypot(pose.vx,pose.vz)*3.6)));
   setText($('gear'),pose.gear<0?'R':String(pose.gear));
   $('rpm').style.transform='scaleX('+clamp(pose.rpm/solver.redline).toFixed(3)+')';
   $('rpm').style.background=pose.rpm>5800?'#ff8c56':'var(--acid)';
   const material=pose.wheels[0].material;
   setText($('surface'),(labels[material]??material)+(wet>.55?' · nass':''));
   setText($('timer'),clockText(finish>=0?finish:elapsed+penalty));
   setText($('gate'),'Tor '+two(min(gate+1,gates.length))+' / '+gates.length);
   setText($('left'),(max(0,(finishZ-pose.z)/(finishZ-world.path[0][1]))*counts.metres*.001).toFixed(2).replace('.',',')+' km');
   if(clock>warningUntil&&!paused)$('notice').hidden=true;
   map(pose)
 }
 function viewpoint(dt,snap=false){
   const look=pose.yaw+(pose.gear<0?0:clamp(pose.lateral/max(9,abs(pose.speed)),-.5,.5)*.49);
   const angle=Math.atan2(sin(look-yaw),cos(look-yaw));
   yaw+=snap?angle:angle*(1-Math.exp(-dt*6.66));
   followY=snap?pose.y:damp(followY,pose.y,11,dt);
   if(!drag){orbit=damp(orbit,0,3.55,dt);tilt=damp(tilt,0,4.1,dt)}
   const interior=cam===1,front=cam===2;
   car.update(pose,{interior,night,wet,time:clock});
   cabin.update(pose,{camera,interior,night,rain,dt,time:clock,yaw:orbit,pitch:tilt});
   if(!interior){
     const moving=smooth(2,34,abs(pose.speed));
     const intro=manual||guided||capture?0:.46+.14*cos(clock*.39);
     const turn=(front?pose.yaw:yaw)+orbit+(cam===3?clock*.235+1.14:intro);
     const distance=front?-.32:cam===3?7.25:6.42+.69*moving;
     const x=pose.x-distance*sin(turn),z=pose.z-distance*cos(turn);
     const y=front?pose.y+.879:followY+(cam===3?1.13:2.33+.51*moving-1.6*intro)+tilt*7;
     const floor=ground.sample(x,z,test).height+.38;
     camera.position.set(x,max(y,floor),z);
     const ahead=front?10:cam===3?.2:2.31;
     focus.set(pose.x+ahead*sin(turn),front?pose.y+.59-Math.sin(pose.pitch)*6:followY+.137-moving*.016,pose.z+ahead*cos(turn));
     if(!front){
       const rise=ground.sample(focus.x,focus.z,test).height-(pose.y-solver.cg);
       focus.y+=clamp(rise,-.56,.56)*.74
     }
     camera.up.set(0,1,0);camera.lookAt(focus);
     camera.rotateZ(-.038*pose.roll+clamp(pose.cornering*.0018,-.028,.028));
     camera.near=.066;camera.fov=(front?70:cam===3?43:48.6+7.5*moving)+max(0,1-camera.aspect)*23;
     camera.updateProjectionMatrix()
   }
   if(shake>.002){
     camera.rotateZ(shake*.040*sin(clock*61.16));
     camera.position.y+=shake*.092*cos(clock*72.3);shake*=Math.exp(-dt*7.7)
   }
   camera.updateMatrixWorld()
 }
 function animate(dt,manualInput=true,snap=false){
   if(paused&&!seekMode)dt=0;
   clock+=dt;
   if(manualInput&&!capture){
     driving.sample(pedals);
     if(!paused&&(pedals.throttle||pedals.brake||pedals.handbrake||pedals.steer||pedals.reverse)){
       if(guided)setAuto(false);if(!manual)begin()
     }
   }
   if(dt>0){
     if((manual||guided)&&finish<0)elapsed+=dt;
     const command=guided?assist(solver.state,world,auto):pedals;
     solver.advance(dt,command);
     course.step(dt)
   }
   solver.sample(pose);
   if(pose.y< -6||Math.abs(pose.x)>680||pose.z< -82||pose.z>finishZ+111)reset(false);
   land.update(pose,clock);
   trail.update(pose,dt,clock);
   viewpoint(dt,snap);
   illuminate(dt);
   if(active&&!paused&&sound){audio?.update(pose,{interior:cam===1});library.update(camera)}
   gui(snap);
   if(!capture)stage.continuous=!paused
 }
 function reset(full){
   if(full){
     clock=elapsed=penalty=gate=0;finish=-1;lastHUD=-1;
     course.reset();ground.reset();car.resetDamage();$('finish').hidden=true;
     manual=false;document.body.classList.toggle('running',guided);
     rain=e.rain;wet=world.wetness;mode=0;night=0;lastSky=NaN;ground.wetness=wet;
     setButton('weather',weather[0])
   }else if(manual||guided)penalty+=2;
   shake=spin=orbit=tilt=0;trail.reset();driving.reset();
   pedals.throttle=pedals.handbrake=pedals.steer=pedals.brake=0;pedals.reverse=false;
   const z=gate===0?world.path[0][1]-10:gates[min(gate-1,gates.length-1)][1]+2.6;
   routeAt(world,z,route);
   solver.reset({x:route.x,z,yaw:route.yaw});lastZ=z;
   solver.sample(pose,1);yaw=pose.yaw;followY=pose.y;
   shadow.invalidate();warningUntil=-1;
   if(!full)info('Wieder auf der Strecke'+(penalty>0?' · +2 s':''),1.2)
 }

 function setAuto(enabled){
   guided=enabled;$('auto').setAttribute('aria-pressed',String(enabled));
   if(enabled)begin()
 }
 function view(next){
   cam=next;orbit=tilt=0;setButton('camera',titles[cam]);stage.request(2)
 }
 function pause(value){
   paused=value;driving.pause(paused);
   $('pauseIcon').setAttribute('d',paused?'M8 5l10 7-10 7Z':'M9 6v12m6-12v12');
   $('pause').setAttribute('aria-label',paused?'Weiter':'Pause');
   if(paused){info('Pause · P zum Weiterfahren',0);audio?.pause(true)}
   else{$('notice').hidden=true;if(sound)audio?.pause(false)}
   stage.continuous=!paused;stage.request(2)
 }
 async function toggleAudio(){
   try{
     if(!sound){
       if(!await library.unlock())throw Error('Ton konnte nicht starten');
       if(!audio)audio=stage.own(new VehicleSound(library.mixer.context,{destination:library.mixer.bus('drive'),volume:.65}));
       sound=true;audio.pause(paused||!active);
       for(const key of Object.values(sounds))void library.load(key.slice(6)).catch(()=>{})
     }else{sound=false;audio?.pause(true)}
     $('audio').setAttribute('aria-pressed',String(sound));setButton('audio',sound?'Ton an':'Ton aus')
   }catch(error){info('Klang ist nicht verfügbar');console.warn(error.message)}
 }
 function weatherNext(){
   mode=(mode+1)%weather.length;setButton('weather',weather[mode]);
   if(paused)illuminate(30);
   stage.request()
 }
 const actions={
   auto:()=>{if(finish>=0)reset(true);if(paused)pause(false);setAuto(!guided)},
   camera:()=>view((cam+1)%views.length),
   weather:weatherNext,audio:toggleAudio,pause:()=>pause(!paused),
   again:()=>{reset(finish>=0);if(paused)pause(false)},
   restart:()=>{reset(true);if(paused)pause(false)}
 };
 for(const [id,handler] of Object.entries(actions))listen($(id),'click',()=>{
   handler();canvas.focus({preventScroll:true});stage.request(2)
 });
 listen(window,'keydown',e=>{
   if(e.altKey||e.ctrlKey||e.metaKey||e.repeat)return;
   const name=({KeyC:'camera',KeyB:'weather',KeyR:e.shiftKey?'restart':'again',KeyP:'pause',KeyM:'audio',KeyG:'auto'})[e.code];
   if(name){e.preventDefault();actions[name]();canvas.focus({preventScroll:true});stage.request(2)}
 });
 listen(canvas,'pointerdown',e=>{
   if(!e.isPrimary)return;
   drag={id:e.pointerId,x:e.clientX,y:e.clientY,a:orbit,b:tilt};canvas.setPointerCapture(e.pointerId)
 });
 listen(canvas,'pointermove',e=>{
   if(e.pointerId!==drag?.id)return;
   orbit=drag.a+(e.clientX-drag.x)*.006;
   tilt=clamp(drag.b+(e.clientY-drag.y)*.002,-.25,.78);stage.request()
 });
 listen(canvas,'lostpointercapture',()=>{drag=null});
 stage.onActivity=v=>{active=v;budget.setActive(v);if(audio)audio.pause(!active||!sound||paused)};
 stage.onContext=lost=>{if(!lost){land.tracks.mask.invalidate();shadow.invalidate();stage.request(2)}};
 stage.use(()=>{
   land.tracks.mask.flush(renderer);
   anchor.set(pose.x+sin(pose.yaw)*4,pose.y,pose.z+cos(pose.yaw)*4);
   shadow.update(renderer,scene,u.saltSun.value,anchor,clock);
   if(cam===1)cabin.capture(stage)
 });
 function report(){
   const p=pose;
   return {name:profile.name,kit:'rally',time:clock,paused,guided,manual,stageTime:elapsed+penalty,
     checkpoint:gate,gates:gates.length,finish,mode,weather:weather[mode],rain,wet,camera:views[cam],
     vehicle:{x:p.x,y:p.y,z:p.z,yaw:p.yaw,speed:p.speed,rpm:p.rpm,gear:p.gear,steering:p.steer,
       surface:p.wheels[0].material,slip:p.wheels.map(w=>w.slip),grounded:p.wheels.map(w=>w.grounded)},
     contacts:course.hits,broken:course.broken,moving:course.moving.length,
     resources:budget.report(),world:land.report(),trail:trail.report(),car:car.report(),sound,audio:audio?.report()??null,...stage.report()}
 }
 function seek(at){
   if(!Number.isFinite(at)||at<0||at>180)throw Error('Rally replay supports 0..180 s.');
   seekMode=true;try{
     setAuto(true);reset(true);
     const steps=Math.floor(at*60);
     for(let i=0;i<steps;i++)animate(1/60,false);
     animate(at-steps/60,false,at===0);
     return clock
   }finally{seekMode=false}
 }
 function hit(x,y){
   const ray=new T.Raycaster();
   ray.setFromCamera(new T.Vector2(x*2-1,1-y*2),camera);
   const p=ray.intersectObjects([car.group,course.mesh,land.root],true).find(row=>row.object.visible);
   if(!p)return {id:'sky',path:'/environment/sky'};
   let node=p.object;
   while(node&&node!==car.group&&node!==course.mesh&&node!==land.root)node=node.parent;
   return {id:node===car.group?'vehicle':node===course.mesh?'course':'ground',
     path:node===car.group?'/vehicle/paint':node===course.mesh?'/barriers':'/world/materials',point:p.point.toArray()}
 }
 function dispose(){if(stage.disposed)return;abort.abort();stage.dispose()}
 const api={stage,report,seek,hit,frame:()=>{animate(0,false);stage.draw(0)},dispose,
   camera:view,pause,reset,setAuto,car:solver,contacts,
   weather:weatherNext,begin:()=>{driving.reset();canvas.focus({preventScroll:true});begin()}};
 setText($('name'),profile.name);
 setText($('subtitle'),counts.metres.toLocaleString('de-DE')+' m  /  Erde, Schotter, Asphalt');
 document.title=profile.name+' · Rallye';
 if(capture)document.body.classList.add('clean');
 setAuto(guided);reset(true);view(cam);
 animate(0,false,true);illuminate(12);shadow.invalidate();
 const resident=memoryOf(scene);
 budget.usage({texture:Math.max(resident.images,land.report().textureBytes),geometry:resident.geometry});
 stage.afterDraw=s=>budget.frame(s,gl);
 await stage.warmup();stage.draw(0);
 $('loading').hidden=true;
 if(!capture){
   canvas.focus({preventScroll:true});
   stage.start(dt=>animate(min(.1,dt)))
 }
 listen(window,'pagehide',e=>{if(!e.persisted)dispose()});
 return api
}
const ready=boot().then(api=>{window.rally=api;return true});
window.saltKit={ready,async seek(t){await ready;return rally.seek(t)},
 async frame(){await ready;return rally.frame()},async report(){await ready;return rally.report()},
 async hit(x,y){await ready;return rally.hit(x,y)}};
ready.catch(e=>{
 $('status').textContent='Start fehlgeschlagen · '+e.message;
 window.failure=e.message;console.error(e)
});
