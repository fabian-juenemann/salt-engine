import {ACESFilmicToneMapping,Color,Scene,MathUtils} from 'three';
import {Stage} from '../engine/runtime.js';
import {features,chooseProfile} from '../engine/capabilities.js';
import {DeviceBudget} from '../engine/device-budget.js';
import {LensPass} from '../engine/lens.js';
import {LensGlare} from '../engine/glare.js';
import {ImageBank} from '../engine/image-bank.js';
import {memoryOf} from '../engine/lifetime.js';
import {imagePolicy} from '../engine/image-policy.js';
import {warmDevice} from '../engine/device-transfer.js';
import {SceneStream} from '../engine/scene-stream.js';
import {ChapterClock} from '../engine/scale-track.js';
import {clamp,MiB,damp} from '../engine/math.js';
import {VoyageSound} from './voyage-sound.js';
import {SoftGlow} from '../engine/soft-glow.js';
import {galactic,starMap} from './voyage-sky.js';

export const times=[0,10,27,38,50,64,79,94,110];
export const length=110;
const builders=[
 [0,()=>galactic],
 [27,async()=>(await import('./voyage-solar.js')).solar],
 [50,async()=>(await import('./voyage-earth.js')).globeRide],
 [70.38,async()=>(await import('./voyage-city.js')).stateRide],
 [73.82,async()=>(await import('./voyage-city.js')).cityRide],
 [77.25,async()=>(await import('./voyage-close.js')).closeUp]
];
const sector=t=>{
 for(let i=builders.length-1;i>=0;i--)if(t>=builders[i][0])return i;
 return 0
};
function quiet(reduced){return reduced||matchMedia('(prefers-reduced-motion: reduce)').matches}
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
export async function makeVoyage(canvas,{onChange=()=>{},status=()=>{},start=0,paused=false,lean=false}={}){
 const stage=new Stage({canvas,offscreen:true,measure:true,minFps:34,adaptive:true,maxPixels:2073600});
 const {renderer,camera,dimensions}=stage;
 const caps=features(canvas,{context:renderer.getContext()}),profile=chooseProfile(caps);
 lean=lean||profile.name==='low';
 const reduced=quiet(caps.reduceMotion);
 const clock=new ChapterClock(times,{time:clamp(start,0,length),paused:paused||reduced});
 // Let the browser determine cadence. Expensive work is scoped to the current
 // sector. A future sector may be built while the current one is displayed.
 const lens=stage.pass=new LensPass(renderer,{bloom:.28,threshold:.51,sharpness:.1,blurScale:.5,
   aperture:0,shutter:0,maxBlur:18,taps:lean?6:11,vignette:.096,reducedMotion:reduced});
 const glare=stage.own(new LensGlare({maxLights:1,lean}).attach(lens));
 const glow=stage.own(new SoftGlow({lean}).attach(lens));stage.own(lens);
 const manager=stage.own(new DeviceBudget(caps,{width:dimensions.x,height:dimensions.y,targetFps:32,passBytes:lens.bytes,pressure:true}));
 stage.maxPixels=Math.min(profile.maxPixels,Math.max(420000,manager.limits.maxPixels));
 stage.budget.min=profile.minScale;stage.resize();
 renderer.info.autoReset=false;renderer.toneMapping=ACESFilmicToneMapping;
 // Size for a direct, out-of-order seek (two disjoint sets of mip chains).
 const small=lean||manager.maxBytes<=144*MiB,tiny=manager.maxBytes<=72*MiB;
 const limit=(tiny?29:small?50:136)*MiB;
 const images=new ImageBank({bytes:limit,...imagePolicy(manager,caps)});
 const mainMap=images.acquire('space/galaxy-2k.webp',{srgb:true,wrapX:true,width:tiny?512:small?1024:2048,height:tiny?256:small?512:1024});
 let sky;
 try{
   const [map]=await Promise.all([mainMap.ready,lens.warmup(stage)]);
   sky=starMap(map)
 }catch(e){images.dispose();stage.dispose();throw e}
 let audio,outputTime=clock.time,moving=false,blocked=false,active=true;
 const look={yaw:0,pitch:0,zoom:1,x:0,y:0,k:1};
 let lastError=null,serial=0,wanted=null,previous=-1,preparing=-1,halted=false,retryAt=0;
 const lead=small?5.7:10.4;
 const context={stage,renderer,camera,dimensions,sky,lean,lens,glare,manager,caps,portrait:0,lights:[],reduced};
 const stream=stage.own(new SceneStream(async(id,{own,signal})=>{
   const begin=performance.now(),build=await builders[id][1]();
   signal.throwIfAborted();
   const scene=new Scene();scene.background=new Color(.00061,.00092,.0025);
   async function load(path,srgb=true,width=2048){
     signal.throwIfAborted();
     const globe=path.startsWith('space/'),tiled=path.startsWith('gate/');
     const w=Math.min(width,tiny?640:small?1024:2048,renderer.capabilities.maxTextureSize);
     const lease=own(images.acquire(path,{width:w,height:globe?w/2:w,srgb,wrapX:globe||tiled,wrapY:tiled,signal}));
     const map=await lease.ready;
     signal.throwIfAborted();
     return map
   }
   const ctx={...context,scene,load,signal,own,small,cooperate:async()=>{if(!blocked){await nextFrame();signal.throwIfAborted()}}};
   const part=await build(ctx);if(part.dispose)own(part);signal.throwIfAborted();
   const memory=memoryOf(scene);
   // Compile at the stage target, preserving all currently drawn pixels.
   const warm=await warmDevice(stage,scene,manager,{camera,scene,target:lens.main,signal,maxUploads:1,budgetMs:.75,background:!blocked,shadows:part.shadows,own});
   signal.throwIfAborted();
   const record={id,scene,ctx,part,memory,warm,loadMs:performance.now()-begin};
   return record
 }));
 stage.own(sky);stage.own(mainMapHandle());stage.own(images);
 function mainMapHandle(){return {dispose(){mainMap.release()}}}
 function report(){
   const a=stream.current;
   return {time:outputTime,duration:length,index:clock.index,playing:!clock.paused&&active&&!blocked&&!halted,
     rate:clock.rate,requested:wanted,lean,small,paused:clock.paused,ready:!!a&&!blocked,
     sector:a?.id,loadMs:a?.loadMs,warm:a?.warm,detail:a?.part.report?.(),lastError,
     camera:camera.position.toArray(),fov:camera.fov,stream:stream.report(),loadLeadMs:stream.leadMS(),pool:images.report(),decodes:images.decodeReport(),
     audio:audio?.report()??null,budget:manager.report(),...stage.report()}
 }
 function resume(frames=1){
   stage.continuous=!blocked&&!halted&&!clock.paused&&clock.time<length;
   if(!stage.disposed)stage.request(frames)
 }
 function soundUpdate(){
   audio?.update({time:outputTime,rate:clock.rate,paused:!active||halted||clock.paused||blocked||outputTime>=length})
 }
 async function sound(enable=true){
   if(!enable){audio?.mute(true);return false}
   if(!audio){
     if(stage.disposed)return false;
     audio??=stage.own(new VoyageSound({times,lean,reducedMotion:reduced}))
   }
   soundUpdate();
   const enabled=await audio.enable();soundUpdate();return !!enabled
 }
 function mount(index){
   if(index===stream.key)return;
   if(!stream.activate(index))throw Error('Abschnitt fehlt');
   const a=stream.current;
   stage.scene=a.scene;stage.scene.add(sky.root);
   manager.reset();glare.cut();lens.cut();preparing=-1;
   renderer.shadowMap.enabled=false;renderer.shadowMap.autoUpdate=true;
   lens.aperture=lens.shutter=0;lens.sharpness=.1;
   previous=-1
 }
 async function seek(t){
   if(!Number.isFinite(t))throw RangeError('Ungültige Filmposition');
   t=clamp(t,0,length);
   const ticket=++serial,index=sector(t);
   wanted=t;lastError=null;
   if(stage.lost){blocked=true;return false}
   if(index!==stream.key){
     blocked=true;soundUpdate();stage.continuous=false;
     const timer=setTimeout(()=>{if(ticket===serial&&blocked)status('Abschnitt wird geladen …')},390);
     try{
       if(!stream.prepared||index!==stream.pending)await stream.prepare(index);
       if(stage.disposed||ticket!==serial)return false;
       mount(index)
     }catch(e){
       if(stage.disposed||ticket!==serial)return false;
       lastError=e.message;blocked=false;clock.paused=true;wanted=null;
       status('Abschnitt nicht verfügbar. Zum erneuten Laden das Kapitel wählen.');
       console.error(e);return false
     }finally{clearTimeout(timer)}
   }else if(stream.pending!=null&&(blocked||clock.paused||builders[index+1]?.[0]-t>(lead+.1)*clock.rate)){
     stream.cancel();preparing=-1
   }
   blocked=false;wanted=null;status('');
   clock.seek(t);outputTime=t;lens.cut();glare.cut();
   audio?.seek(t);soundUpdate();resume(2);onChange(clock,true);
   return true
 }
 function cancelFuture(){
   if(stream.pending!=null&&!blocked){stream.cancel();preparing=-1}
 }
 function pause(flag=true){
   if(flag)cancelFuture();
   if(!flag&&clock.time>=length)void seek(0);
   clock.paused=!!flag;soundUpdate();resume();onChange(clock,true)
 }
 function hold(flag=true){
   halted=!!flag;soundUpdate();resume()
 }
 function preload(t){
   const i=stream.key+1,range=builders[i]?.[0]-t;
   if(retryAt>performance.now())return;
   if(!builders[i]||!active||clock.paused||halted||blocked||preparing===i||range>Math.max(3,lead*clock.rate))return;
   // At high pressure the last safe start is governed by measured loading
   // time. Keep extra room for the first 3D location and its shadow pass.
   if(!manager.limits.preloads||caps.dataSaver){
     const floor=caps.dataSaver?450:i===5?3450:i>=3?1900:1300;
     const deadline=stream.leadMS(floor,caps.dataSaver?2500:lead*1000);
     if(range*1000>deadline*clock.rate)return
   }
   preparing=i;
   stream.prepare(i).catch(e=>{
     if(preparing!==i||stream.pending===i)return;
     preparing=-1;
     if(e.name!=='AbortError'){
       retryAt=performance.now()+800;
       console.warn('Vorladen',e.message)
     }
   })
 }
 function run(dt){
   const go=!halted&&!blocked&&active&&!clock.paused;
   const next=go?Math.min(length,clock.next(Math.min(dt,.05))):clock.time;
   if(!blocked&&sector(next)!==stream.key){
     const index=sector(next);
     if(stream.prepared&&stream.pending===index){mount(index);clock.seek(next)}
     else void seek(next)
   }else if(!blocked)clock.seek(next);
   if(!blocked&&clock.time>=length)clock.paused=true;
   const t=outputTime=stage.time=clock.time;
   const a=stream.current,ctx=a.ctx;
   camera.up.set(0,1,0);ctx.portrait=clamp((1.05-camera.aspect)/.58);
   ctx.lights=null;glare.strength=0;sky.set(0);
   a.part.camera(t,ctx);
   const sd=reduced?1:Math.max(.015,dt);
   const approach=(v,k)=>reduced||Math.abs(v-k)<.00015?k:damp(v,k,15,sd);
   look.x=approach(look.x,look.yaw);look.y=approach(look.y,look.pitch);look.k=approach(look.k,look.zoom);
   moving=look.x!==look.yaw||look.y!==look.pitch||look.k!==look.zoom;
   if(look.x)camera.rotateY(look.x);
   if(look.y)camera.rotateX(look.y);
   if(look.k!==1)camera.fov=MathUtils.radToDeg(2*Math.atan(Math.tan(MathUtils.degToRad(camera.fov*.5))/look.k));
   camera.updateProjectionMatrix();camera.updateMatrixWorld();sky.update(camera);
   if(previous<0||Math.abs(previous-t)>.29){lens.cut();glare.cut()}
   previous=t;
   stage.continuous=(!clock.paused&&!halted&&!blocked&&t<length)||moving;
   soundUpdate();onChange(clock,false);preload(t)
 }
 stage.use((_,dt)=>{
   const a=stream.current;
   a.part.before?.(outputTime,a.ctx);
   glare.update(camera,a.ctx.lights||none,dt)
 });
 const none=[],charges={geometry:0,texture:0,audio:0};
 stage.afterDraw=()=>{
   charges.texture=images.pool.used+images.pool.reserved+glow.bytes;charges.geometry=(stream.current?.memory.geometry??0)+(stream.incoming?.memory.geometry??0);
   charges.audio=audio?.bytes??0;
   manager.usage(charges);manager.frame(stage);
   if(stream.current?.part.after)stream.current.part.after(outputTime,stream.current.ctx)
 };
 stage.onActivity=value=>{
   active=value;manager.setActive(active);soundUpdate();
   if(!active)cancelFuture();
   if(value){glare.cut();lens.cut()}
 };
 stage.onContext=lost=>{
   status(lost?'Grafik wird wiederhergestellt …':'');
   if(lost){++serial;stream.cancel();preparing=-1;stream.current?.part.invalidate?.()}
   else{
     glare.cut();lens.cut();
     if(blocked&&wanted!=null)void seek(wanted);else resume(2)
   }
 };
 async function frame(t){
   pause();if(!await seek(t))throw Error(lastError||'Filmposition ersetzt');
   await nextFrame();await nextFrame()
 }
 function setView(yaw=0,pitch=0,zoom=1){
   look.yaw=clamp(yaw,-2.9,2.9);look.pitch=clamp(pitch,-1.34,1.34);look.zoom=clamp(zoom,.68,4.5);
   resume(2)
 }
 try{
   if(!await seek(clock.time))throw Error(lastError||'Abbruch');
   if(!paused&&!reduced)clock.paused=false;
   stage.start(run);
   return {ready:true,stage,clock,images,frame,seek,pause,hold,report,sound,look,setView,
     get audio(){return audio},get busy(){return blocked},get active(){return active},
     get part(){return stream.current?.part},resume,
     dispose(){++serial;stage.dispose()}}
 }catch(e){stage.dispose();throw e}
}
