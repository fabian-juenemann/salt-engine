import {LightTrack} from '../engine/studio-light.js';
import * as T from 'three';
import {slabs} from './light-studio.js';
import {Stage,settled} from '../engine/runtime.js';
import {compileForTarget} from '../engine/context.js';
import {Input,CameraRig} from '../engine/input.js';
import {Mixer} from '../engine/audio.js';
import {synthesize} from '../engine/synthesis.js';
import {Soundscape} from '../engine/soundscape.js';
import {TimeDomains} from '../engine/time.js';
import {Lighting,picture} from '../engine/lighting.js';
import {CaptureProxy,ProbeQueue} from '../engine/capture-cache.js';
import {StudioProbe} from './studio-reflections.js';
import {SunCache} from '../engine/sun.js';
import {fetchField,ProbeTrack} from '../engine/probes.js';
import {PanelLight,contactField} from '../engine/fixtures.js';
import {features,chooseProfile} from '../engine/capabilities.js';
import {smooth} from '../engine/math.js';
import {studioGlass} from './studio-glass.js';
import {PlanarReflection} from '../engine/planar.js';
import {RippleField} from '../engine/ripples.js';
import {Rain} from '../engine/rain.js';
import {WetGround} from '../engine/wet.js';
import {SmoothCaustics,WaterWaves} from '../engine/caustics.js';
import {LensPass} from '../engine/lens.js';
import {Atmosphere} from '../engine/atmosphere.js';
import {observatory,roseWindow,slabFinishes,studioFloor,sphereFinish} from './lab-observatory.js';

const $=q=>document.querySelector(q),canvas=$('#view'),status=$('#state'),tools=$('#tools');
const message=s=>{status.hidden=!s;status.textContent=s};
const buttons=(...items)=>{
 tools.replaceChildren();
 for(const [name,fn,initial] of items){
   const b=document.createElement('button');b.textContent=name;tools.append(b);
   if(initial==='go'){b.className='go';b.onclick=fn}
   else if(initial===undefined)b.onclick=fn;
   else{b.setAttribute('aria-pressed',String(initial));b.onclick=e=>{const v=b.getAttribute('aria-pressed')!=='true';b.setAttribute('aria-pressed',String(v));fn(v,b,e)}}
 }
};
const xyz=(x,y,z)=>new T.Vector3(x,y,z);
function add(g,geometry,mat,x=0,y=0,z=0){
 const obj=new T.Mesh(geometry,mat);obj.position.set(x,y,z);g.add(obj);return obj
}
async function lab(){
 let stage;
 try{stage=new Stage({canvas,measure:true,offscreen:true,antialias:false,minFps:31,maxPixels:2304000})}
 catch(e){if(!canvas.getContext('webgl2')){location.replace('./fallback/?auto=1');return}throw e}
 const {renderer,camera,scene}=stage,caps=features(canvas,{context:renderer.getContext()}),profile=chooseProfile(caps);
 if(profile.name==='low'){stage.maxPixels=profile.maxPixels;stage.budget.min=profile.minScale;stage.resize()}
 else if(caps.touch&&globalThis.devicePixelRatio>1&&Math.min(canvas.clientWidth,canvas.clientHeight)<620){
   // Spend the existing pixel budget on finer lettering, with room for
   // adaptive downscaling. The absolute pixel ceiling also holds on rotation.
   const ratio=Math.min(1.65,globalThis.devicePixelRatio);
   stage.budget.max=ratio;stage.maxPixels=profile.maxPixels/(ratio*ratio);stage.quality(ratio,true)
 }
 renderer.info.autoReset=false;renderer.toneMapping=T.ACESFilmicToneMapping;
 const controls=new AbortController();
 const listen=(target,type,fn,opts)=>target.addEventListener(type,fn,{...opts,signal:controls.signal});
 stage.own({dispose(){controls.abort();tools.replaceChildren()}});
 const views=['#lichtstudio','#bruchtest','#optik'];
 let booting=true,pendingRoom=Math.max(0,views.indexOf(location.hash));
 listen(window,'hashchange',()=>{
   const index=views.indexOf(location.hash);
   if(index<0)return;
   if(booting){pendingRoom=index;return}
   switchTo(index)
 });
 tools.inert=true;
 for(const b of document.querySelectorAll('[data-scene]'))listen(b,'click',()=>{
   const index=+b.dataset.scene;
   if(booting){pendingRoom=index;return}
   switchTo(index)
 });
 const input=stage.own(new Input(canvas,{label:'Kamera drehen und zoomen. Mit Eingabe oder Leertaste auslösen.'}));
 input.bind('activate',['Space','Enter','NumpadEnter','PadButton0']);
 // The stationary modes can sleep after input damping and room fades settle.
 // While a controller is connected its axes still need polling.
 let pad=false;
 function wake(){if(!stage.continuous)stage.request(2)}
 function controllers(){
   try{pad=!!navigator.getGamepads?.().some(Boolean)}catch{pad=false}
   wake()
 }
 controllers();
 for(const event of ['gamepadconnected','gamepaddisconnected'])listen(window,event,controllers);
 for(const event of ['pointerdown','pointerup','pointercancel','wheel','keydown','keyup','blur'])listen(canvas,event,wake,{passive:true});
 listen(document,'click',wake,{passive:true});
 const rig=new CameraRig(camera,{minDistance:.34,maxDistance:25,collide:(_,p)=>{if(current!==2)p.y=Math.max(.12,p.y)}});
 const [environment,rock,...fields]=await Promise.all([picture('./horizon.webp'),picture('./limestone.webp'),...['night','west','studio','noon','east'].map(k=>fetchField('./'+k+'.bin'))]);
 stage.own(environment);stage.own(rock);
 const probes=new ProbeTrack(fields).sample(2);for(const field of fields)stage.own(field);
 const shadow=stage.own(new SunCache({size:profile.shadowSize,span:12,depth:30,bias:.00023,interval:Infinity,penumbra:profile.name==='low'?0:.05,maxRadius:8}));
 const stops=Array.from({length:5},(_,i)=>[-3.9+i*1.35,.55,.3,.55]);stops.push([-.45,.84,2.05,.62],[-.45,.14,2.05,.14]);
 const contacts=stage.own(contactField(stops));
 const softboxPower=1.95;
 const lamp=new PanelLight({position:[1.35,2.86,3.2],target:[-.55,.72,1.3],width:1.75,height:.74,color:0xfff0da,power:0,blockers:stops.slice(0,5)});
 const light=stage.own(new Lighting({direction:[-.2,.48,.86],energy:[4.25,3.8,3.45],environment,probes,shadow,lamp}));
 const u=light.uniforms,sky=stage.own(light.sky()),pivot=xyz(-1,1,0);scene.add(sky);
 u.saltAbyss.value.setRGB(.009,.109,.168);
 const rooms=[new T.Group(),new T.Group(),new T.Group()];scene.add(...rooms);
 const [studio,works,materials]=rooms;
 const local=[],balls=[];
 let mirror=true,moving=false,sunClock=0,soft=shadow.contact,showLamp=false;
 const lean=profile.name==='low',calm=caps.reduceMotion;
 const rose=light.filter=roseWindow(stage,light,lean);
 const pool=stage.own(new SmoothCaustics(light,{enabled:false,level:3.26,depth:3.26,
   waves:new WaterWaves({amplitude:.056,wavelength:1.26,speed:calm?0:.78}),bounds:[-8,-5,7,10],
   size:lean?160:320,grid:lean?56:110,layers:lean?1:2,strength:1.31}));
 const air=stage.own(new Atmosphere({lighting:light,shadow,density:.025,shafts:.72,forward:.22,range:19,
   haze:[.049,.101,.139],flame:0,smoke:0,steps:6,lightSteps:lean?6:12,size:24}));
 const lens=stage.pass=stage.own(new LensPass(renderer,{atmosphere:air,hdr:caps.colorFloat,scale:lean?.25:1/3,
   aperture:lean?0:1.75,blurScale:.5,taps:8,maxBlur:5,bloom:.073,threshold:1.14,sharpness:lean?.16:.33,reducedMotion:calm,
   exposure:.866,contrast:1.067,saturation:.974,vignette:.18,shutter:.094}));
 let prism=false,rotation=0,charge=0,dustTime=0,acoustics=null;
 function pulse(){
   charge=1;wake();
   if(acoustics?.running){
     acoustics.step({material:'glass',position:bulb,strength:.77});
     acoustics.emit('celesta',{position:bulb,volume:.69,pitch:deep?.67:prism?1:.84})
   }
 }
 function soundButton(){
   return ['Klang',async(v,b)=>{
     b.disabled=true;
     try{
       if(v){
         if(!acoustics){
           acoustics=new Soundscape(new Mixer({bytes:2**21,volume:.51,maxVoices:10,maxStreams:0}));
           stage.own({dispose(){acoustics.dispose();acoustics.mixer.dispose()}});
           const mixer=acoustics.mixer;
           mixer.add('celesta',synthesize(mixer.context,{kind:'cue',voice:'bell',notes:[62,69,76],
             bpm:132,beats:.375,sampleRate:14000}))
         }
         if(!await acoustics.start())throw Error('Kein Audiokontext');
         updateSoundFocus();
         if(current===0)pulse();else acoustics.step({material:'metal'})
       }else acoustics?.stop()
     }catch{$('#help').textContent='Audio ist hier nicht verfügbar.'}
     finally{b.setAttribute('aria-pressed',String(!!acoustics?.running));b.disabled=false}
   },!!acoustics?.running]
 }
 const groundView=stage.own(new PlanarReflection({width:lean?320:640,height:lean?180:360,hdr:caps.colorFloat&&!lean,distortion:1.75,blur:.24}));
 const waves=stage.own(new RippleField({size:lean?112:224,span:10,center:[-1,3],speed:.78,damping:7.8,range:.22}));
 function shelter(x,z){
   const X=x-.095*5,Z=z+.035*5;
   return smooth(-.29,.34,Math.max(-4.7-X,X-2.3,-4.25-Z,Z-1.75))
 }
 const basin=stage.own(new WetGround({size:lean?256:512,span:18,center:[0,0],exposure:shelter,waves}));
 const rain=stage.own(new Rain({count:lean?3456:9600,min:[-8,-4],max:[8,9],height:7,period:1.08,
   ground:(x,z,dx,dz)=>{
     const X=x+dx*5,Z=z+dz*5;
     if(X>=-4.7&&X<=2.3&&Z>=-4.25&&Z<=1.75)return 5;
     const bx=x+.45+dx*.84,bz=z-2.05+dz*.84,d=.82**2-bx*bx-bz*bz;
     return d>0?.84+Math.sqrt(d):0
   }}));
 studio.add(rain.mesh);groundView.exclude(rain.mesh);
 let storm=false,downpour=0,weatherChanged=false,reflectionEpoch=0;
 const wetEye=xyz(.97,.64,6.81),wetTarget=xyz(-.78,.37,1.55),baseEye=xyz(-2.55,1.69,5.28),dryEye=baseEye.clone(),dryTarget=xyz(-1.15,.79,1.61);
 let glide=-1;
 function showWater(){
   if(camera.aspect>=1.15&&!spin&&camera.position.distanceToSquared(dryEye)<.0001)glide=caps.reduceMotion?1:0
 }
 function setRain(flag){
   storm=flag;wake();
   if(flag){showWater();wet=false;deep=false;u.saltDeep.value=0;u.saltHaze.value=.005;weatherChanged=true}
   updateWeatherUI()
 }
 function updateWeatherUI(){
   for(const b of tools.children){
     if(b.textContent==='Regen')b.setAttribute('aria-pressed',String(storm));
     if(b.textContent==='Nässe')b.setAttribute('aria-pressed',String(wet||basin.film>.01));
     if(b.textContent==='Unter Wasser')b.setAttribute('aria-pressed',String(deep))
   }
 }
 const directions=[[-.1,.12,.98],[-1,.3,.38],[-.2,.48,.86],[-.2,1,.49],[.95,.28,.59]];
 const power=[[.02,.04,.08],[5.3,2.39,1.06],[4.25,3.8,3.45],[5.5,5.34,4.9],[5.13,2.16,.94]];
 const skyColors=[[.019,.034,.079],[.22,.28,.52],[.37,.58,.95],[.34,.6,1],[.24,.22,.35]];
 const horizonColors=[[.13,.14,.21],[1.17,.77,.56],[.94,1.03,1.12],[1.08,1.11,1.14],[1.18,.74,.56]];
 const groundColors=[[.032,.04,.063],[.37,.28,.23],[.51,.43,.36],[.6,.56,.46],[.32,.19,.15]];
 const daylight=new LightTrack(light,{directions,energy:power,zenith:skyColors,horizon:horizonColors,
   ground:groundColors,day:at=>at*.73});
 function sunAt(at){
   if(!stage.drawing)wake();
   daylight.sample(at);
   if(current===0){
     u.saltZenith.value.multiplyScalar(.47);u.saltGround.value.multiplyScalar(.26);
     u.saltHorizon.value.multiplyScalar(.36);u.saltAir.value.multiplyScalar(.31);
     u.saltEnergy.value.multiplyScalar(prism?1.26:.86)
   }
 }
 function capture(center,size=128){
   const p=stage.own(new StudioProbe({position:center,min:[-7,0,-4.05],max:[2.2,4.8,6.8],size:profile.name==='low'?64:size,hdr:caps.colorFloat,liveSky:true,exclude:[sky,rain.mesh]}));
   local.push(p);return p
 }
 let current=0,spin=false,wet=false,deep=false,gi=true,slow=false,lunar=false,tape,zones,wall,sim,plate,plain,rich;
 let impacts,overloaded=false,fx,optics;
 const strengths=Array.from({length:12},(_,i)=>10+i),loadPoints=[11,12,13,18,19,20];
 const timer=new TimeDomains();
 function slab(size,pos,color,index){
   const g=stage.own(new T.BoxGeometry(...size,...size.map(x=>Math.ceil(x*2))));
   const base={color:slabFinishes[index]??color,roughness:.68,reflection:.41,soft:index?'pcf':true,map:rock,tile:[Math.max(size[0],size[2])/4,(size[1]>.5?size[1]:size[2])/4]};
   const finish=pos[1]<0?basin.surface({...contacts.options,...base,reflection:.91,
     paint:contacts.options.paint+studioFloor,reflector:groundView}):base;
   const o=add(studio,g,light.surface(pool.surface(finish)),...pos);
   o.renderOrder=size[0]<1&&size[2]<1?-1:0;
   shadow.cast(o);return o
 }
 const floor=slab(...slabs[0],0);groundView.exclude(floor);
 for(let i=1;i<slabs.length;i++)slab(...slabs[i],i);
 const geom=stage.own(new T.SphereGeometry(.55,64,40));
 // At 32 x 20 segments the chord error of a 55 cm sphere is below
 // 4.4 mm, under half a sun texel. Keep the primary view at 64 x 40.
 const bounce=stage.own(new T.SphereGeometry(.55,32,20));
 for(let i=0;i<5;i++){
  const c=[0x132937,0x1a7076,0xe9aa5d,0x203644,0xffffff][i];
  const center=[-3.9+i*1.35,.55,.3],reflector=[0,2,4].includes(i)?capture(center,i===4?256:128):null;
  const ball=add(studio,geom,light.surface(pool.surface({color:c,roughness:[.24,.23,.22,.29,.094][i],metalness:[.32,.08,.94,0,1][i],...sphereFinish(i),reflector})),...center);
  ball.renderOrder=-2;balls.push(ball);reflector?.exclude(ball);shadow.cast(ball)
 }
 const glassProbe=capture([-.45,.84,2.05],128);
 const bulb=add(studio,stage.own(new T.SphereGeometry(.82,64,36)),light.glass({opacity:.066,reflector:glassProbe}),-.45,.84,2.05);
 bulb.renderOrder=-5;
 const orrery=observatory(stage,light,studio,glassProbe,shadow,lean),knot=orrery.objects[0];
 glassProbe.exclude(bulb,...orrery.objects);
 for(const p of local)p.exclude(orrery.dust.mesh);
 groundView.exclude(orrery.dust.mesh);
 const motion=()=>showLamp&&!calm;
 const tint=new T.Color();
 function identifySupports(load){
   if(load===overloaded)return;
   overloaded=load;
   const mesh=wall.mesh,attr=mesh.instanceColor;
   for(const i of strengths)mesh.setColorAt(i,tint.set(load?(loadPoints.includes(i)?0xe65121:0x242922):0xd33e20));
   attr.clearUpdateRanges();attr.addUpdateRange(strengths[0]*3,3*strengths.length);attr.needsUpdate=true
 }
 function rebuild(load=false){
   impacts.reset();tape.clear();wall.reset();shadow.invalidate();
   identifySupports(load);
   $('#help').textContent=load?'Sechs Stützen tragen die Zusatzlast':'Zwölf rote Stützen lösen oder sechs davon zusätzlich belasten'
 }
 function fall(load=false){
   rebuild(load);tape.record();fx.impulses.camera=camera.position.z>6;
   wall.edit(load?{loads:loadPoints.map(i=>[i,4]),velocity:[.03,0,.7]}:
     {remove:strengths,velocity:[.04,.02,1.12]});
   shadow.invalidate()
 }
 function field(on){
   zones.clear();lunar=on;
   if(on)zones.add({center:[0,1.8,0],radius:3.3,feather:.65,gravity:[0,-1.62,0]});
   if(tape.count)fall(overloaded)
 }
 function playback(rate){
   if(tape.count<2)return;
   if(rate)tape.play(rate);else tape.resume();
   shadow.invalidate()
 }
 let framed=true,aspect=0;
 function stopOrbit(){
   if(!spin)return;
   spin=false;
   for(const b of tools.children)if(b.textContent==='Orbit')b.setAttribute('aria-pressed','false')
 }
 function home(focus=true){
   glide=-1;stopOrbit();wake();lens.cut();framed=true;aspect=camera.aspect;
   if(current===2){optics.home();camera.lookAt(rig.target);if(focus)canvas.focus({preventScroll:true});return}
   const [x,y,z,px,py,pz]=current===0?[-1.53,1.48,2+3.45*Math.max(1,.95/camera.aspect),-.51,.84,2]:[1.37,2.3,10.22*Math.max(1,Math.min(1.86,(camera.aspect<1?1.09:1.75)/camera.aspect)),0,1.59,0];
   camera.position.set(x,y,z);rig.target.set(px,py,pz);
   if(current===0&&camera.aspect>=1.15){
     const puddle=wet||storm||basin.water>.18;
     dryEye.subVectors(baseEye,dryTarget).setLength(Math.max(0,2.5*(1.43/camera.aspect-1))).add(baseEye);
     camera.position.copy(puddle?wetEye:dryEye);rig.target.copy(puddle?wetTarget:dryTarget)
   }
   camera.lookAt(rig.target);rig.sync();if(focus)canvas.focus({preventScroll:true})
 }
 stage.onResize=()=>{
   if(framed&&!spin&&aspect&&Math.abs(camera.aspect/aspect-1)>.05)home(false)
 };
 const prepared=[];
 let selection=0,plateLoad;
 async function switchTo(i){
   const key=++selection;
   if(i===1&&!wall){
     message('Mosaik wird vorbereitet …');
     try{
       const {buildWall}=await import('./lab-firebird.js');
       if(key!==selection||stage.disposed)return;
       ({sim,wall,tape,impacts,zones,fx}=buildWall(stage,light,works,shadow,groundView,lean,rock,calm))
     }catch(error){
       console.error(error);
       if(key===selection)message('Mosaik konnte nicht geladen werden.');
       return
     }
   }
   if(i===2&&!plate){
     message('Material wird geladen …');
     plateLoad??=import('./lab-optics.js').then(({buildLens})=>buildLens(stage,light,materials,lean,calm,rig));
     try{
       const result=await plateLoad;
       if(!result||stage.disposed)return;
       ({plate,rich,plain,optics}=result)
     }catch(error){
       console.error(error);plateLoad=null;
       if(key===selection)message('Material konnte nicht geladen werden.');
       return
     }
     if(key!==selection||stage.disposed)return
   }
   if(i&&caps.parallelCompile&&!stage.lost){
     if(!prepared[i])message(i===1?'Mosaik wird vorbereitet …':'Optik wird vorbereitet …');
     prepared[i]??=compileForTarget(renderer,rooms[i],camera,scene,lens.main);
     try{await prepared[i]}catch{prepared[i]=null}
     if(key!==selection||stage.disposed)return
   }
   current=i;
   if(!booting&&location.hash!=='#szenen'&&location.hash!==views[i]){
     try{history.replaceState(history.state,'',views[i])}catch{}
   }
   if(i!==0)for(const r of local)r.release();
   updateSoundFocus();
   rooms.forEach((g,j)=>g.visible=j===i);
   for(const b of document.querySelectorAll('[data-scene]'))b.setAttribute('aria-pressed',String(+b.dataset.scene===i));
   $('#name').textContent=['Lichtstudio','512 Bausteine','Gebürstetes Metall'][i];
   $('#help').textContent=['Glaskugel antippen · ziehen und zoomen','Mosaik antippen für den Einsturz','Gravur antippen · Licht mit der Maus führen'][i];
   sunAt(2);lamp.power=i===0&&showLamp?softboxPower:0;
   u.saltSun.value.set(...(i===0?[-.2,.48,.86]:i===1?[-.39,.68,-.72]:[.32,.22,.93])).normalize();
   if(i)u.saltEnergy.value.setRGB(...(i===2?[2.74,2.52,2.41]:[4.25,3.8,3.45]));
   u.saltEnvPower.value=i===2?1.44:i===1?.49:.56;
   if(i===1){
     u.saltEnergy.value.setRGB(6.46,3.8,1.82);u.saltAir.value.setRGB(.048,.101,.132);
     u.saltHorizon.value.setRGB(.21,.26,.38);u.saltGround.value.setRGB(.12,.128,.16);
     u.saltZenith.value.setRGB(.29,.55,.72)
   }
   if(i===2){
     u.saltSun.value.set(-.42,.71,.83).normalize();u.saltEnergy.value.setRGB(1.48,1.61,1.77);
     u.saltZenith.value.setRGB(.238,.355,.49);u.saltHorizon.value.setRGB(.087,.131,.147);
     u.saltGround.value.setRGB(.167,.102,.049);u.saltAir.value.setRGB(.016,.017,.031)
   }
   rose.strength=+(i===0&&prism);
   if(i===1)air.fog.set(.028,.55,.46,24);else air.fog.set(i===0?.025:0,.72,.22,19);
   lens.aperture=lean?0:i===0?1.75:i===1?1.35:0;
   lens.grade.set(i===2?1.025:1.067,.974,0,i===2?.27:.18);
   lens.bloom=i===0?.073:.156;lens.exposure=i===0?.866:i===1?.89:1.037;lens.cut();
   u.saltDeep.value=i===0&&deep?1:0;u.saltHaze.value=u.saltDeep.value?.086:.005;
   u.saltWet.value=i===0?basin.film:0;u.saltCloud.value=u.saltRain.value=0;groundView.enable(i===0&&mirror&&!deep&&basin.film>.001);
   sky.visible=i===0;scene.background=i?new T.Color(i===1?0x132331:0x101416):null;
   shadow.span=i===1?18:12;const c=shadow.camera;c.left=c.bottom=-shadow.span/2;c.right=c.top=shadow.span/2;c.updateProjectionMatrix();shadow.invalidate();
   if(i===0)buttons(['Sonnenlauf',v=>{moving=v;sunClock=0;if(!v)sunAt(2)},moving],['Softbox',v=>{showLamp=v;lamp.power=v?softboxPower:0},showLamp],['Weiche Schatten',v=>{soft=v;shadow.penumbra=v?.05:0;shadow.invalidate()},soft],['Spiegelung',v=>{mirror=v;for(const p of local)p.enable(v)},mirror],['Indirektes Licht',v=>{gi=v;for(const m of light.materials)m.uniforms.saltBounce.value=+v},gi],['Regen',setRain,storm],['Nässe',v=>{
     if(v)showWater();wet=v;storm=false;downpour=0;basin.set(+v);weatherChanged=true;updateWeatherUI()
   },wet||basin.film>.01],['Unter Wasser',v=>{
     u.saltDeep.value=+(deep=v);u.saltHaze.value=v?.086:.005;
     if(v){storm=false;rain.mesh.visible=false;for(const r of local)r.release()}
     else for(const r of local)r.invalidate();
     weatherChanged=true;updateWeatherUI()
   },deep],['Orbit',v=>spin=v,spin],['Prisma',v=>{prism=v;rose.strength=+v;sunAt(probes.index);pulse()},prism],soundButton());
   if(i===0&&!shadow.contact)tools.children[2].hidden=true;
   if(i===1){
     buttons(['Einsturz',()=>fall(),'go'],['Überlast',()=>fall(true)],
       ['Zeitlupe',v=>{slow=v;timer.world.to(v?.12:1,.14);timer.sound.to(v?.47:1,.14)},slow],['Mondschwerkraft',field,lunar],
       ['Rückwärts',()=>playback(-1)],['Vorwärts',()=>playback(1)],['Live',()=>playback(0)],['Neu aufbauen',()=>rebuild()],
       ['Ton',async(v,b)=>{
         b.disabled=true;
         try{if(v)await impacts.start();else impacts.stop()}
         finally{b.setAttribute('aria-pressed',String(impacts.running));b.disabled=false}
       },impacts.running],
       ['Vibration',(v,b,e)=>b.setAttribute('aria-pressed',String(impacts.vibration(v,e))),impacts.vibrating]);
     tools.lastElementChild.hidden=!navigator.vibrate&&!navigator.getGamepads;
   }
   if(i===2)buttons(['4K-Struktur',v=>{plate.material=v?rich:plain;$('#help').textContent=v?'Grundfarbe und Korn · 1,67 MiB':'Zwei Karten mit 620 × 620 Pixeln · 3,91 MiB'},plate.material===rich],['Nahaufnahme',()=>detail()],['Orbit',v=>spin=v,spin],
     ['Blende',()=>aperture()],['Fokusring',()=>wheel()],soundButton());
   stage.resize();home();stage.stats.reset();stage.budget.clear(true);message('')
 }
 function detail(point){
   stopOrbit();framed=false;wake();optics.macro(point);acoustics?.step({material:'glass',strength:.52})
 }
 function aperture(){
   stopOrbit();framed=false;wake();optics.stop();acoustics?.step({material:'metal',strength:.74});
   $('#help').textContent=optics.open?'Blende geöffnet · erneut drücken zum Schließen':'Abgeblendet · erneut drücken zum Öffnen'
 }
 function wheel(){
   wake();optics.detent();acoustics?.step({material:'metal',strength:.6})
 }
 function updateSoundFocus(){
   const idle=stage.holds>0||stage.paused||stage.hidden||stage.outside||stage.lost||!stage.running;
   impacts?.pause(current!==1||idle);
   acoustics?.mixer.pause(current===1||idle)
 }
 stage.onActivity=updateSoundFocus;
 listen(tools,'click',()=>groundView.invalidate());
 listen($('#home'),'click',home);
 listen($('#fps'),'click',()=>{$('#data').hidden=!$('#data').hidden;$('#fps').setAttribute('aria-expanded',String(!$('#data').hidden))});
 listen($('#full'),'click',()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen?.());
 function captureCourt(){
   shadow.update(renderer,scene,u.saltSun.value,pivot,stage.time);
   groundView.enable(true).capture(renderer,scene,camera,wall.mesh.instanceMatrix.version)
 }
 stage.use(()=>{
   if(current===1)fx.secondary(captureCourt);
   else{
     if(!current){
       shadow.update(renderer,scene,u.saltSun.value,pivot,stage.time);
       if(pool.enabled!==deep)pool.enabled=deep;
       if(deep)pool.update(renderer,stage.time)
     }
     if(!current&&mirror&&!deep)captureRoom();
     else groundView.enable(false)
   }
   if(weatherChanged)solid?.invalidate();
   weatherChanged=false
 });
 // Camera changes reuse the room. Sun and rain schedule at most one
 // complete cube per frame, with priority for chrome on an equal change.
 const queue=new ProbeQueue([local[2],local[1],local[3],local[0]]);
 const secondaryView=new CaptureProxy();
 for(const ball of balls)secondaryView.add(ball,{geometry:bounce});
 let lostRoom=false;
 function captureRoom(warm=false){
   const phase=probes.index,now=stage.time,animated=moving||downpour>0&&downpour<1;
   // Track a dry floor and a completely wet one separately from the drying steps.
   const film=basin.film,state=(prism?32:0)+(gi?16:0)+(soft?8:0)+(film?1+Math.floor(4*film):0);
   const {next,blending}=queue.update(now,{phase,rain:downpour,revision:state,animated});
   if(!warm)groundView.enable(basin.film>.001);
   if(!next&&!blending&&!groundView.enabled)return;
   // The solid refraction buffer and the insert belong to the primary
   // eye. A thin shell lets the knot show through in secondary cameras.
   secondaryView.run(renderRoom,warm)
 }
 function renderRoom(warm){
   const {next,blending}=queue;
   if(next){
     const power=lamp.power,flags=groundView.uniforms.planarFlags.value,planar=flags.x;
     lamp.power=0;flags.x=0;
     // Restore every missing cube before presenting the first frame.
     try{queue.capture(renderer,scene,warm||lostRoom);lostRoom=false}
     finally{lamp.power=power;flags.x=planar}
   }
   if(!warm&&(blending||next))solid?.invalidate();
   if(!warm&&groundView.enabled){
     if(motion()||charge||moving||downpour||weatherChanged||blending||next)reflectionEpoch++;
     groundView.capture(renderer,scene,camera,reflectionEpoch)
   }
 }
 const ray=new T.Raycaster(),wetPlane=new T.Plane(xyz(0,1,0),0),strike=xyz(0,0,0),cursor=new T.Vector2();
 function tapWater(x,y){
   if(current!==0||basin.film<=.01||deep)return false;
   ray.setFromCamera(cursor.set(x,y),camera);if(!ray.ray.intersectPlane(wetPlane,strike))return false;
   wake();return waves.impact(strike.x,strike.z,.18,-.045)
 }
 let touchX=0,touchY=0,tap=null;
 listen(canvas,'pointerdown',e=>{
   tap=e.isPrimary&&e.button===0?e.pointerId:null;touchX=e.clientX;touchY=e.clientY
 });
 listen(canvas,'pointercancel',()=>{tap=null});
 listen(canvas,'pointermove',e=>{
   if(tap===e.pointerId&&Math.hypot(e.clientX-touchX,e.clientY-touchY)>5)tap=null;
   if(e.buttons||current===2)wake();
   if(current!==2||e.buttons)return;
   const r=canvas.getBoundingClientRect();optics.target.set((e.clientX-r.left)*2/r.width-1,1-(e.clientY-r.top)*2/r.height)
 },{passive:true});
 listen(canvas,'pointerleave',()=>{if(current===2){optics.target.set(0,0);wake()}});
 listen(canvas,'pointerup',e=>{
   if(tap!==e.pointerId)return;
   tap=null;
   if(Math.hypot(e.clientX-touchX,e.clientY-touchY)>5)return;
   const r=canvas.getBoundingClientRect(),x=(e.clientX-r.left)*2/r.width-1,y=1-(e.clientY-r.top)*2/r.height;
   ray.setFromCamera(cursor.set(x,y),camera);
   if(!current&&ray.intersectObject(bulb,false).length){pulse();return}
   if(tapWater(x,y)){acoustics?.splash({position:strike.clone()});return}
   if(current===1&&ray.intersectObject(wall.mesh,false).length)fall();
   if(current===2){
     const hit=ray.intersectObject(plate,false)[0];
     if(optics.mode==='iris'||ray.intersectObject(optics.front,false).length)aperture();
     else if(hit)detail(hit.point);
     else if(ray.intersectObject(optics.grip,false).length)wheel();
     else home()
   }
 });
 const stormTint=new T.Color(.28,.4,.55);
 let last=0;
 stage.onContext=lost=>{prepared.length=0;lostRoom=true;pool.invalidate();shadow.invalidate();groundView.invalidate();queue.reset();message(lost?'Grafik wird wiederhergestellt …':'')};
 switchTo(0);message('Reflexionen werden berechnet …');
 // Compile the hidden weather program and prime the allocated target before input.
 const solid=lean?null:studioGlass(stage,light,bulb,glassProbe,{
   hdr:caps.colorFloat,contents:orrery.objects,exclude:[rain.mesh,orrery.dust.mesh],ior:1.27,absorption:[.48,.23,.15],contentSize:640,
   active:()=>current===0&&mirror&&!deep,changing:()=>motion()||charge||moving||downpour||(!wet&&basin.film>.001)});
 if(solid)secondaryView.add(bulb,{material:solid.original});

 listen(tools,'click',()=>solid?.invalidate());
 rain.mesh.visible=true;
 await Promise.all([stage.warmup(),lens.warmup(stage)]);
 shadow.update(renderer,scene,u.saltSun.value,pivot,0);
 captureRoom(true);
 groundView.enable(true).capture(renderer,scene,camera,0);
 groundView.enable(false);
 solid?.capture(renderer,scene,camera);
 lens.render(stage);
 rain.mesh.visible=false;
 await settled(renderer);
 message('');tools.inert=false;booting=false;
 stage.start((dt,t)=>{
   input.frame();
   const steering=input.delta.x||input.delta.y||input.delta.wheel||input.delta.pinch||
     input.axis('left','right')||input.axis('back','forward')||input.axis('lookLeft','lookRight')||
     input.axis('lookDown','lookUp')||input.axis('zoomIn','zoomOut');
   if(steering){stopOrbit();framed=false}
   if(input.pressed('activate')){
     if(!current)pulse();else if(current===1)fall();else aperture()
   }
   if(spin&&current!==1)rig.yaw+=dt*.21;
   if(current===0){
     if(steering||spin)glide=-1;
     if(glide>=0){
       glide=Math.min(1,glide+dt*.45);const k=smooth(0,1,glide);
       camera.position.lerpVectors(dryEye,wetEye,k);rig.target.lerpVectors(dryTarget,wetTarget,k);rig.sync();
       if(glide>=1)glide=-1
     }
     if(moving)sunClock+=dt;
     const before=downpour;
     downpour=deep?0:storm?Math.min(1,downpour+dt*1.14):Math.max(0,downpour-dt*.72);
     if(moving||before||downpour||weatherChanged){
       sunAt(moving?2+2*Math.sin(sunClock*.25):2);
       u.saltEnergy.value.multiplyScalar(1-.73*downpour);
       u.saltAir.value.lerp(stormTint,downpour*.82);
       u.saltHaze.value=deep?.086:.005+.012*downpour;
       u.saltRain.value=downpour;u.saltCloud.value=downpour*.96;
       u.saltEnvPower.value=.56-.29*downpour;
       u.saltHorizon.value.lerp(stormTint,.66*downpour);
       u.saltZenith.value.lerp(stormTint,.66*downpour)
     }
     rain.update(dt,downpour,waves,stage.dimensions.y);waves.update(dt);
     if(!wet)basin.update(dt,downpour);else basin.set(1);
     u.saltWet.value=basin.film;
     if(motion()||charge){
       rotation+=dt*((motion()?.34:0)+(calm?0:4*charge));orrery.rotate(rotation);
       charge=charge<.002?0:charge*Math.exp(-dt*2.9);orrery.drive.value=charge
     }
     if(motion())dustTime+=dt;
     orrery.dust.seek(dustTime,stage.dimensions.y);
     if(deep)air.fog.set(.037,1.28,.26,16);
     else air.fog.set(.025+.012*downpour,.72,.22,19);
     if(motion()){lamp.position.set(.03+1.85*Math.cos(t*.56),2.7+.42*Math.sin(t*.51),3.12+.32*Math.sin(t*.56));lamp.aim()}
   }
   if(current===2)optics.update(dt,lens,steering);
   rig.update(input,dt);light.setTime(t);
   if(current===2)optics.roll();
   if(acoustics?.running&&current!==1)acoustics.update(dt,{listener:camera,rain:current?0:downpour,
     water:current?0:basin.water*.18,underwater:current?0:+deep,wind:current?0:.057+.35*downpour});
   if(current===0)lens.focus=Math.max(.31,camera.position.distanceTo(rig.target)-.94);
   if(current===1){
     timer.advance(dt);
     if(tape.advance(timer.world.delta))shadow.invalidate();
     if(steering)fx.impulses.camera=false;
     fx.show(tape.count?tape.time:-1,lunar);
     lens.focus=Math.max(.31,camera.position.distanceTo(rig.target));
     impacts.update(camera,timer.sound.scale);
     const replay=tape.count>=2;
     for(let i=4;i<=6;i++){
       const off=i===6?!tape.replaying:!replay;
       if(tools.children[i].disabled!==off)tools.children[i].disabled=off
     }
     if(replay&&stage.frame%4===0)$('#help').textContent=(tape.replaying?(tape.rate<0?'Rücklauf':tape.rate?'Wiedergabe':'Standbild'):'Simulation')+' · '+tape.time.toFixed(2).replace('.',',')+' s · '+Math.ceil(tape.bytes/1024)+' KiB'
   }
   // Fixed resolution and the open diagnostics panel are deliberate
   // measurement modes. Report their real throughput even on a still shot.
   stage.continuous=!!(!stage.adaptive||!$('#data').hidden||stage.frame<16||rig.moving||spin||steering||input.active||pad||
     (current===0?(motion()||charge||moving||storm||downpour||glide>=0||(!wet&&basin.film>0)||
       waves.awake||deep&&!calm||mirror&&!deep&&local.some(p=>p.dirty||p.previous)):
      current===1?(tape.replaying?tape.rate:sim.active.size||!tape.count&&!calm):
      optics.moving));
   if(t-last>.55||!stage.continuous){
     last=t;const s=stage.report();
     if(!current){
       updateWeatherUI();
       $('#help').textContent=(downpour||basin.film)?('Nass '+Math.round(basin.film*100)+' % · Wasser '+Math.round(basin.water*100)+' % · tippen'):'Glaskugel antippen · ziehen und zoomen'
     }
     $('#rate').textContent=stage.continuous?(s.fps?s.fps.toFixed(1):'…')+' FPS':'Bereit';
     if(!$('#data').hidden)$('#data').textContent=[
       'WebGL 2   '+s.width+' × '+s.height,
       'GPU       '+(s.gpu?s.gpu.p50.toFixed(2)+' ms':'k. A.'),
       'CPU       '+(s.cpu?.p50.toFixed(2)??'…')+' ms',
       'Zeichenaufrufe  '+s.draws,
       'Dreiecke  '+s.triangles.toLocaleString('de-DE'),
       'Texturen  '+s.textures,
       ...(current===1?['Aktive Körper   '+sim.active.size]:[])
     ].join('\n')
   }
 });
 if(pendingRoom)switchTo(pendingRoom);
 window.lab={stage,input,rig,switchTo,lens,air,pool,orrery,rose,light,shadow,lamp,rain,waves,basin,groundView,setRain,tapWater,sunAt,probes,local,balls,bulb,solid,knot,get acoustics(){return acoustics},get impacts(){return impacts},get overloaded(){return overloaded},get optics(){return optics},get fx(){return fx},get tape(){return tape},get wall(){return wall},get sim(){return sim}};
}
lab().catch(e=>{message('Laden fehlgeschlagen. WebGL 2 prüfen.');console.error(e)});
