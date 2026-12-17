import * as T from 'three';
import {LensPass} from '../engine/lens.js';
import {Stage,settled} from '../engine/runtime.js';
import {features,chooseProfile} from '../engine/capabilities.js';
import {Input,CameraRig} from '../engine/input.js';
import {RunoffLayer} from '../engine/runoff-layer.js';
import {RunoffWakes} from '../engine/runoff-wakes.js';
import {WetGround} from '../engine/wet.js';
import {RippleField} from '../engine/ripples.js';
import {Atmosphere} from '../engine/atmosphere.js';
import {Lighting,picture} from '../engine/lighting.js';
import {LocalLights} from '../engine/local-lights.js';
import {SunCache} from '../engine/sun.js';
import {PlanarReflection} from '../engine/planar.js';
import {Rain} from '../engine/rain.js';
import {Mixer} from '../engine/audio.js';
import {Soundscape} from '../engine/soundscape.js';
import {damp,clamp,smooth} from '../engine/math.js';
import {gardenContacts,streamSurface,roofPours,floatLeaves} from './runoff-water.js';
import {riverGrasses} from './runoff-planting.js';
import {gardenSound} from './runoff-sound.js';
import {makeGarden,skyContact,channel,gardenHeight,tick} from './drainage-garden.js';
import {generateTeaHouse,catchDrops} from './tea-house.js';

const $=q=>document.getElementById(q),canvas=$('view'),fixed=n=>n.toFixed(1).replace('.',',');
const press=(o,a)=>o.setAttribute('aria-pressed',String(!!a));
function select(name,fn){
  const btn=Array.from($(name).children);
  const set=i=>{fn(i);for(let j=0;j<btn.length;j++)press(btn[j],i===j)};
  btn.forEach((b,i)=>b.onclick=()=>set(i));
  set(0);return set
}
async function run(){
  let stage;
  const pixelScale=matchMedia('(pointer:coarse)').matches?Math.min(devicePixelRatio,1.6):1;
  // Start close to a 900p buffer. Avoid reallocating the full post chain
  // on slower GPUs during the opening second. The budget can still rise to 1x.
  const maxPixels=2304000;
  const startScale=Math.min(pixelScale,Math.sqrt(1440000/Math.min(maxPixels,innerWidth*innerHeight)));
  try{stage=new Stage({canvas,measure:true,maxPixels,antialias:false,adaptive:true,minFps:43,
     maxScale:pixelScale,scale:startScale})}
  catch(e){if(!canvas.getContext('webgl2')){location.replace('../fallback/?auto=1');return}throw e}
  const {scene,renderer,camera}=stage;
  const caps=features(canvas,{context:renderer.getContext()}),profile=chooseProfile(caps);
  const lean=profile.name==='low'||location.search.includes('leicht=1');
  if(lean){stage.maxPixels=Math.min(860000,profile.maxPixels);stage.resize()}
  renderer.toneMapping=T.NeutralToneMapping;renderer.info.autoReset=false;
  const textures=async name=>{
    const url='../materials/'+name+'-',p=kind=>picture(url+kind+'.jpg',{color:kind==='color',renderer,anisotropy:lean?1:4});
    const [map,normalMap]=await Promise.all([p('color'),p('normal')]);return {map:stage.own(map),normalMap:stage.own(normalMap)}
  };
  const maps=Promise.all(['mossy_rock','weathered_brown_planks'].map(textures));
  const garden=makeGarden(),{field}=garden;
  const sun=stage.own(new SunCache({size:lean?1024:2048,span:10.35,depth:37,bias:.00031,interval:Infinity}));
  const lamps=new LocalLights(2);
  const light=stage.own(new Lighting({shadow:sun,lamp:lamps,direction:[.31,.76,-.81],energy:[1.58,1.76,1.57],haze:.044}));
  const u=light.uniforms;
  u.saltWet.value=.97;u.saltZenith.value.setRGB(.204,.341,.435);u.saltHorizon.value.setRGB(.45,.658,.7);
  u.saltAir.value.setRGB(.154,.242,.257);u.saltGround.value.setRGB(.055,.108,.086);
  u.saltWind.value.set(.82,0,-.17);u.saltCloud.value=.923;
  const sky=stage.own(light.sky({stars:false}));scene.add(sky);
  const [rock,cedar]=await maps;
  const integrated=!lean&&caps.colorFloat&&!location.search.includes('roh=1');
  const atmosphere=integrated?stage.own(new Atmosphere({lighting:light,smoke:0,flame:0,steps:1,
    size:12,density:.025,shafts:.72,range:15,lightSteps:23,forward:.55,haze:[.079,.157,.16]})):null;
  const lens=integrated?stage.pass=stage.own(new LensPass(renderer,{bloom:.265,threshold:.82,
     contrast:1.105,saturation:1.0,warmth:.015,vignette:.232,exposure:1.16,packed:true,
     atmosphere,scale:.304,blurScale:.5,blurPrefilter:true,taps:9,maxBlur:14,sharpness:.14,
     temporal:{history:.72,jitter:.77,compact:true},
     reducedMotion:caps.reduceMotion})):null;
  const reflection=stage.own(new PlanarReflection({point:[0,.157,0],width:lean?436:882,height:lean?278:512,
    distortion:1.16,blur:.147,power:1.56,hdr:caps.colorFloat&&!lean}));
  const waves=stage.own(new RippleField({size:lean?112:184,span:5,center:[0,1.95],speed:.85,hz:48,
    range:.265,heightRange:.037,damping:4.7,displacement:true}));
  const wet=stage.own(new WetGround({size:256,span:11.4,soak:1.7,fill:.48,drain:.34,dry:.28,
    exposure:(x,z)=>x<.08&&z<-.18?.05:1})).set(.93,.73);
  const contacts=stage.own(gardenContacts());
  const pressLeaf={value:new T.Vector3()};
  const house=stage.own(generateTeaHouse(light,{rock,cedar},lean,{wet,reflection,contacts,pressLeaf}));
  lamps.set(0,house.point,0xffa04e,4.55,2.31,.32).set(1,[-1.524,1.89,-.4],0xff9940,7.44,3.8,.74);
  const water=stage.own(new RunoffLayer(field,light,streamSurface(rock,contacts,waves,reflection)));
  const bed=(x,z)=>water.heightAt(x,z,false);
  function surfaceAt(x,z){
    if(garden.dam&&Math.abs(z-1.6)<.08&&Math.abs(x-channel(1.6))<.612)return .467;
    return contacts.top(x,z,skyContact(x,z,bed))
  }
  const rain=stage.own(new Rain({count:caps.reduceMotion?4920:lean?7216:14640,min:[-5.7,-4.2],max:[5.7,4.2],bottom:-.2,height:6,period:.723,
    tilt:[0,0],lights:lamps,field:water.texture,depthScale:water.maxDepth,ground:surfaceAt,
    onTerrain:(x,z,y)=>y===bed(x,z),halfLength:.081,soilSplash:.732,color:0xd7e9f2}));
  const wakes=new RunoffWakes(rain,water,waves,{amplitude:lean?.00175:.00112});
  const drops=stage.own(catchDrops(light,garden,pressLeaf));
  const pours=stage.own(roofPours(light,water,garden));
  const leaves=stage.own(floatLeaves(light,house.maple,water,garden,waves));
  const grass=stage.own(riverGrasses(light,lean));
  scene.add(house.root,house.gate,water.mesh,rain.mesh,drops.mesh,pours.root,leaves.mesh,grass.group);
  sun.cast(house.root).cast(house.gate);reflection.exclude(water.mesh,rain.mesh,drops.mesh,pours.root,leaves.mesh);
  const focus=new T.Vector3(-.2,.73,0);
  camera.near=.038;camera.far=79;
  const input=stage.own(new Input(canvas,{label:'Garten drehen und zoomen, Boden antippen für 28 Liter Wasser'}));
  const rig=new CameraRig(camera,{minDistance:.24,maxDistance:10,collide:(_,p)=>{
    p.y=Math.max(.33,gardenHeight(clamp(p.x,-5.5,5.5),clamp(p.z,-4.1,4.1))+.16,p.y)
  }});
  const angles=[
    [[.888,1.386,4.118],[-.244,.978,.247],55],
    [[1.929,1.255,1.189],[1.581,.843,.414],39],
    [[.739,4.03,4.344],[-.131,.326,1.36],48],
    [[.496,.793,1.074],[-.31,.605,-.042],53]
  ];
  let shot=0,stir=4;
  function fit(){
    camera.fov=angles[shot][2]+clamp(1.21-camera.aspect)*21;
    camera.updateProjectionMatrix();reflection.invalidate()
  }
  stage.onResize=fit;
  function hint(){
    $('suggestion').textContent=['Für 28 Liter auf den Boden tippen','Das Blatt antippen, um Tropfen zu lösen',
      garden.dam?'Wehr öffnen und die Welle verfolgen':'Wehr schließen und den Pegel beobachten',
      garden.mode===2?'Trocknen stoppt den Zufluss':'Wolkenbruch für den stärksten Dachabfluss'][shot]
  }
  const view=select('cameras',i=>{
    const [at,target]=angles[i];shot=i;lens?.cut();
    camera.position.set(...at);rig.target.set(...target);camera.lookAt(rig.target);rig.sync();fit();
    hint();
    if(lens){lens.aperture=[.62,5.1,.28,3.98][i];lens.focusAt(camera,rig.target)}
  });
  const weather=select('conditions',i=>{garden.setMode(i);hint()});
  let mixer,audio,sounds,since=0,display=0,shown=false,gateHeight=0,gateTarget=0;
  const ambient={listener:camera,rain:0,shelter:0,wind:0,water:0};
  const add=(x,z)=>{
    garden.pour(x,z);water.update(garden.cover);
    waves.impact(x,z,.246,-.027);leaves.add(x,z);grass.disturb(x,z,.69,.97);
    if(!caps.reduceMotion)pours.splash(x,z);
    if(audio?.running)audio.splash({position:[x,gardenHeight(x,z),z],strength:.84});
    resume()
  };
  const slideGate=height=>{
    gateHeight=height;
    const lift=smooth(0,1,height);
    house.gate.position.y=.158-.377*(1-lift);
    house.gate.visible=height>0;
    garden.barrier(!!gateTarget,lift);
    water.syncGround();reflection.invalidate();
    if(height===gateTarget){rain.tilt.set(0,0);rain.bind(surfaceAt);sun.invalidate()}
  };
  const setDam=(flag,immediate=false)=>{
    const changed=garden.dam!==flag;
    gateTarget=flag?1:0;
    if(caps.reduceMotion||immediate)slideGate(gateTarget);
    else if(changed)garden.barrier(flag,smooth(0,1,gateHeight));
    if(changed){
      waves.impact(channel(1.6),flag?1.49:1.71,.211,flag?.009:-.026);
      if(!flag&&!caps.reduceMotion&&garden.lip>.068)pours.splash(channel(1.6),1.78);
      sounds?.gate(flag)
    }
    press($('weir'),flag);$('weir').textContent=flag?'Wehr öffnen':'Wehr schließen';hint()
  };
  setDam(false,true);
  $('weir').onclick=()=>{setDam(!garden.dam);resume()};
  $('add').onclick=()=>add(channel(.836),.836);
  $('reset').onclick=()=>{view(0);weather(0);setDam(false,true);garden.prime();water.update(garden.cover);
    wet.set(.93,.73);waves.reset();leaves.reset();resume()};
  $('meter').onclick=()=>{$('values').hidden=!$('values').hidden;press($('meter'),!$('values').hidden);numbers()};
  $('sound').onclick=async()=>{
    if(!audio){
      mixer=stage.own(new Mixer({volume:.72,maxVoices:16}));
      audio=stage.own(new Soundscape(mixer,{id:'regenhaus',seed:22,material:'stone'}));
      sounds=gardenSound(mixer,audio,garden)
    }
    if(audio.running)audio.stop();
    else{resume();audio.prepare();await audio.start()}
    press($('sound'),audio.running)
  };
  function visible(){
    const a=stage.paused||stage.hidden||stage.outside||stage.lost;
    mixer?.pause(a);input.pause(a)
  }
  function resume(paused=false){
    stage.pause(paused);visible();
    const label=paused?'Weiter':'Pause',btn=$('pause');
    btn.title=label;btn.setAttribute('aria-label',label);
    btn.querySelector('path').setAttribute('d',paused?'M3 1l11 7-11 7z':'M3 2h3v12H3zm7 0h3v12h-3z')
  }
  $('pause').onclick=()=>resume(!stage.paused);
  const keys=e=>{
    if(e.repeat||e.ctrlKey||e.altKey||e.metaKey)return;
    if(e.code==='Escape'||e.code==='KeyP'){resume(!stage.paused);e.preventDefault();return}
    if(stage.paused)return;
    if(/^Digit[1-4]$/.test(e.code))view(Number(e.code.at(-1))-1);
    if(e.code==='KeyG')$('weir').click()
  };
  canvas.addEventListener('keydown',keys);
  stage.own({dispose:()=>canvas.removeEventListener('keydown',keys)});
  stage.onVisibility=visible;
  stage.onContext=lost=>{visible();if(!lost){sun.invalidate();reflection.invalidate();lens?.cut()}};
  function numbers(){
    $('rainfall').textContent=fixed(garden.roofFlow*1000);
    $('level').textContent=fixed(garden.lip*100)+' cm am Wehr';
    if($('values').hidden)return;
    const b=field.balance();
    for(const [id,val] of [['total',b.rainfall],['extra',b.added],['roof',b.reserve],['land',b.stored],['drained',b.drained],['air',b.evaporated],['soil',b.infiltrated]])
      $(id).textContent=fixed(val*1000);
    const r=stage.report();
    $('data').textContent=Math.round(r.fps)+' FPS · '+r.width+' × '+r.height+' · '+(r.gpu?fixed(r.gpu.p50)+' ms GPU':'WebGL')
  }
  stage.use(()=>{
    sun.update(renderer,scene,u.saltSun.value,focus);
    reflection.capture(renderer,scene,camera,Math.round(u.saltWet.value*5))
  });
  const center=new T.Vector2();
  function animate(dt,time){
    input.frame();rig.update(input,dt);
    if(input.pointer.tap||input.pressed('select')){
      const hit=input.pick(camera,[water.mesh,house.blade],input.pointer.tap??center);
      if(hit?.object===house.blade){
        pressLeaf.value.set(hit.point.x,hit.point.z,0);stir=0;
        add(1.57,.762)
      }else if(hit)add(hit.point.x,hit.point.z);
      else if(!input.pointer.tap)add(channel(.836),.836)
    }
    stir+=dt;
    pressLeaf.value.z=caps.reduceMotion||stir>1.8?0:.126*Math.sin(stir*17.6)*Math.exp(-3.13*stir);
    since+=dt;
    if(since>=tick){
      while(since>=tick){
        if(gateHeight!==gateTarget)slideGate(clamp(gateHeight+(gateTarget?1:-1)*tick*2.7));
        garden.advance();since-=tick
      }
      water.update(garden.mode===1?garden.cover:garden.rain)
    }
    wet.update(dt,garden.rain);
    u.saltWet.value=wet.film;
    u.saltRain.value=garden.rain;
    const gust=caps.reduceMotion?0:.53+.28*Math.sin(time*.978)+.19*Math.sin(time*1.77);
    u.saltWind.value.x=caps.reduceMotion?.112:.22+(.43+.55*gust)*garden.rain;
    // Pivot the streaks around the contacts baked at zero tilt. The same
    // roof and soil locations continue to define the last point of every drop.
    rain.tilt.set(-gust*(.024+.067*garden.rain),gust*.014);
    rain.tint.setRGB(.86,1.05,1.13).multiplyScalar((integrated?1.38:.97)*(.8+.41*garden.rain));
    u.saltCloud.value=damp(u.saltCloud.value,garden.mode===3?.08:.72+.25*garden.rain,1.83,dt);
    const opening=garden.mode===0&&!caps.reduceMotion?smooth(1.29,4.9,time)*smooth(12.,7.4,time):0;
    const dry=clamp(smooth(.82,.09,u.saltCloud.value)+.31*opening);
    u.saltEnergy.value.setRGB(1.23+5.88*dry,1.49+4.41*dry,1.51+1.83*dry);
    u.saltHorizon.value.setRGB(.42+.61*dry,.658+.37*dry,.73+.147*dry);
    u.saltZenith.value.setRGB(.209+.19*dry,.347+.21*dry,.434+.37*dry);
    u.saltHaze.value=(integrated?.026:.048)-.015*dry;
    if(atmosphere){
      atmosphere.fog.x=.021+.012*garden.rain;
      atmosphere.fog.y=.43+.931*dry;
      atmosphere.seek(time);
      lens.focusAt(camera,rig.target)
    }
    light.setTime(time);wakes.update(dt,garden.rain>0?1:0,stage.dimensions.y);
    camera.updateWorldMatrix(true,false);grass.update(camera,stage.dimensions.y,{time});
    pours.update(dt,waves);leaves.update(dt);waves.update(dt);drops.update(dt);
    if(audio?.running){
      const p=camera.position,q=garden.front.sample(p.x,p.z);
      ambient.rain=q.skyRain;ambient.shelter=q.skyRain>0?1-q.rain/q.skyRain:q.shelter;
      ambient.wind=q.wind;ambient.water=clamp(.05+.71*garden.surface+.41*garden.rain);
      audio.update(dt,ambient);sounds.update(dt)
    }
    display+=dt;
    if(display>.294){display=0;numbers()}
  }
  addEventListener('pagehide',e=>{if(!e.persisted)stage.dispose()});
  stage.afterDraw=()=>{
    if(!shown){shown=true;$('start').hidden=true;numbers();document.body.dataset.ready='true'}
  };
  water.update(garden.rain);animate(.1,0);
  await stage.warmup();
  stage.draw(0);await settled(renderer);stage.stats.reset();
  if(location.search.includes('test=1'))window.gardenTest={stage,garden,water,house,reflection,sun,rain,drops,rig,view,weather,setDam,
    waves,wakes,wet,pours,leaves,get audio(){return audio}};
  stage.start(animate)
}
run().catch(e=>{console.error(e);$('start').textContent='Der Garten konnte nicht geladen werden. Bitte lade die Seite erneut.'})
