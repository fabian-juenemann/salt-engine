import * as T from 'three';
import {Stage,settled} from '../engine/runtime.js';
import {features,chooseProfile} from '../engine/capabilities.js';
import {LensPass} from '../engine/lens.js';
import {photographicOutput,sharpenLens} from '../engine/photographic.js';
import {Lighting,picture} from '../engine/lighting.js';
import {LocalLights} from '../engine/local-lights.js';
import {SunCache} from '../engine/sun.js';
import {StormLight} from '../engine/storm-light.js';
import {StormFront} from '../engine/storm-front.js';
import {stormSky} from '../engine/storm-sky.js';
import {SkyBolt} from '../engine/sky-bolt.js';
import {Rain} from '../engine/rain.js';
import {Blizzard} from '../engine/blizzard.js';
import {Spindrift} from '../engine/spindrift.js';
import {SnowCover} from '../engine/snow-cover.js';
import {SnowClock} from '../engine/snow-clock.js';
import {SnowDrift} from '../engine/snow-drift.js';
import {winterBed,woodland,loadProps,outskirts} from './winter-land.js';
import {controls} from './winter-controls.js';

const $=id=>document.getElementById(id);
const query=new URLSearchParams(location.search);
async function run(){
  const canvas=$('view'),maxPixels=2073600;
  let stage;
  const scale=matchMedia('(pointer:coarse)').matches?Math.min(devicePixelRatio,1.6):1;
  try{
    stage=new Stage({canvas,measure:true,maxPixels,maxScale:scale,minFps:44,
      scale:Math.min(scale,Math.sqrt(1500000/(innerWidth*innerHeight))),adaptive:true})
  }catch(e){if(!canvas.getContext('webgl2')){location.replace('../fallback/?auto=1');return}throw e}
  const {scene,camera,renderer}=stage;
  const caps=features(canvas,{context:renderer.getContext()});
  const profile=chooseProfile(caps),lean=profile.name==='low'||query.has('leicht');
  const reduced=caps.reduceMotion||query.has('ruhig');
  if(lean){stage.maxPixels=Math.min(1050000,profile.maxPixels);stage.resize()}
  renderer.toneMapping=T.NeutralToneMapping;renderer.info.autoReset=false;
  const [props,environment,normalMap]=await Promise.all([
    loadProps(renderer),
    picture(lean?'ridge-small.webp':'ridge.webp',{renderer,anisotropy:1}),
    lean?null:picture('../materials/acg_snow006-normal.jpg',{renderer,color:false,anisotropy:4})
  ]);
  stage.own(props);stage.own(environment);if(normalMap)stage.own(normalMap);
  const lamps=new LocalLights(1),key=new StormLight({lamp:lamps,power:6.5,elevation:.32});
  const sun=stage.own(new SunCache({size:lean?768:1536,span:12,depth:38,bias:.00028,interval:Infinity}));
  const light=stage.own(new Lighting({shadow:sun,lamp:key,direction:[-.45,.26,-.86],
    energy:[2.21,1.83,1.42],haze:.025,environment}));
  const u=light.uniforms;
  u.saltWind.value.set(-4.3,0,-.8);u.saltEnvTurn.value=.41;
  const sky=stage.own(light.sky({clouds:true,stars:false}));scene.add(sky);
  const clouds=stage.own(stormSky(sky.material,{bearing:-1.38,cloudAltitude:75,ambientGlow:.1}));
  const front=new StormFront({seed:35,bearing:.14,rate:10,radius:241,wind:16,gust:19,flashScale:.57,
    strikeBearing:-1.592,strikeSpread:.436,pulseSeconds:.128,
    initial:'flurry',reducedMotion:reduced});
  const wind=new T.Vector3(),bed=winterBed(lean);
  const cover=stage.own(new SnowCover(bed,light,{skirt:.18,surface:{
    normalMap,normalScale:.34,tile:[.42,.42],wet:false,roughness:.72,
    coat:`base*=1.+powder*.135*(noiseAt(P.xz*.17)-.5);`
  }}));
  scene.add(cover.mesh);
  const drift=new SnowDrift(bed,{fixedDt:.25,maxSubsteps:1,rate:.000024,threshold:7});
  const climate=new SnowClock(bed,{drift,period:.25,maxCatchup:.5});
  const rates={windX:0,windZ:0,snowfall:0};
  outskirts(stage,light,bed,normalMap);
  const wood=woodland(stage,props,light,sun,wind,bed,lean);
  const bolt=stage.own(new SkyBolt({seed:13,width:.355,segments:lean?384:635}));
  const flakes=stage.own(new Blizzard({count:reduced?3200:lean?8200:17280,radius:13,seed:170}));
  const streaks=stage.own(new Spindrift({count:lean?50:108,radius:9,seed:901}));
  const rain=stage.own(new Rain({count:reduced?2840:lean?6400:14880,min:[-8,-10],max:[8,5],
    bottom:-.1,height:7.8,period:.83,lights:lamps,halfLength:.099,ground:(x,z)=>bed.height(x,z)}));
  scene.add(flakes.mesh,streaks.mesh,rain.mesh,bolt.mesh);
  const post=!lean&&caps.colorFloat&&!query.has('roh');
  if(post)stage.pass=stage.own(sharpenLens(new LensPass(renderer,{
    output:photographicOutput({toe:.21,shoulder:.77,exposure:1.04,kelvin:6580}),
    hdr:true,packed:true,bloom:.205,threshold:1.18,vignette:.232,scale:.273,
    sharpness:.138,contrast:1.06,blurScale:.5,blurPrefilter:true,reducedMotion:reduced
  })));
  const focus=new T.Vector3(0,.15,-1);
  stage.use(()=>sun.update(renderer,scene,u.saltSun.value,focus));
  function fit(){
    const portrait=Math.min(1,Math.max(0,(1.37-camera.aspect)*1.17));
    camera.fov=52+portrait*21;camera.near=.04;camera.far=512;
    camera.position.set(.03-.49*portrait,1.31+portrait*.18,4.14+portrait*.34);
    camera.lookAt(-.29*portrait,.51,-1.62);camera.updateProjectionMatrix();camera.updateMatrixWorld()
  }
  stage.onResize=fit;fit();
  const ui=controls({stage,front,bed,climate,cover,props,lean,reduced});
  const gust={windX:0,windZ:0,pixels:1080,ground:.018,intensity:0};
  const source={height:86,x:0,z:0};
  const sim={vertices:0,changes:0};
  function advance(dt,t){
    const f=front.step(dt),heavy=f.mist,flash=f.flash,veil=1-.86*heavy,dusk=1-f.thunder*.62;
    key.update(f);
    light.setTime(t);wind.set(f.windX,0,f.windZ).multiplyScalar(reduced?.26:1);
    u.saltCloud.value=f.cloud*.57;u.saltRain.value=f.rain;u.saltWet.value=f.rain*.67;
    u.saltHaze.value=.023+.181*heavy*heavy-.048*f.thunder;
    u.saltEnvPower.value=(1.46-.99*heavy)*dusk+flash*.72;
    u.saltEnergy.value.setRGB(2.42*veil,1.876*veil,1.19*veil).multiplyScalar(1-.93*f.cloud);
    u.saltZenith.value.setRGB(.22,.325,.493).multiplyScalar((.52+.48*veil)*dusk+1.12*flash);
    u.saltHorizon.value.setRGB(.54,.629,.754).multiplyScalar((.48+.52*veil)*dusk+flash*.96);
    u.saltAir.value.setRGB(.41,.516,.614).multiplyScalar((.61+.39*veil)*dusk+flash*.82);
    u.saltGround.value.setRGB(.179,.221,.275).multiplyScalar((.62+.38*veil)*dusk+flash*.5);
    clouds.update(f,Math.max(f.thunder,heavy*heavy));
    const flicker=1+(reduced?0:.025*Math.sin(t*8.46)+.01*Math.sin(t*17.99));
    lamps.set(0,wood.point,0xff983d,(2.3+heavy*1.28)*flicker,3.8,.136);
    gust.windX=wind.x;gust.windZ=wind.z;
    gust.intensity=(.53+heavy*.66)*flicker;
    wood.halo.update(t,gust);
    gust.windX=wind.x*.71;gust.windZ=wind.z*.71;gust.pixels=stage.dimensions.y;
    gust.intensity=f.snow;gust.ground=.016;
    flakes.update(t,gust);
    gust.intensity=f.snow*heavy;gust.ground=.24;
    streaks.update(t,gust);
    rain.tilt.set(-wind.x*.029,-wind.z*.029);rain.update(dt,f.rain,null,gust.pixels);
    source.x=camera.position.x;source.z=camera.position.z;
    bolt.update(f,source);
    rates.windX=f.snow>.54?f.windX:0;rates.windZ=f.snow>.54?f.windZ:0;
    rates.snowfall=f.snow>.54?f.snow*.000011:0;
    climate.step(dt,rates);
    sim.vertices=cover.sync();if(sim.vertices)sim.changes++;
    ui.update(f,t)
  }
  const api={stage,front,sky,key,bed,cover,props,wood,bolt,flakes,streaks,rain,sim,
    mode:ui.mode,tool:ui.tool,reset:ui.reset,report:ui.report};
  stage.onContext=lost=>{ui.visibility();if(!lost)sun.invalidate()};
  addEventListener('pagehide',e=>{if(!e.persisted)stage.dispose()});
  // Compile invisible precipitation and flash paths before the first interaction.
  const climates={klar:'calm',flocken:'flurry',schneesturm:'blizzard',gewitter:'thunderstorm'};
  const start=query.get('wetter');
  if(Object.hasOwn(climates,start))ui.mode(climates[start],0);
  advance(0,0);
  for(const item of [rain,bolt,streaks,flakes])item.mesh.visible=true;
  await stage.warmup();advance(0,0);
  stage.draw(0);await settled(renderer);stage.stats.reset();
  if(query.has('test'))window.winter=api;
  $('start').hidden=true;document.body.dataset.ready='true';stage.start(advance)
}
run().catch(e=>{console.error(e);$('start').textContent='Der Nordhang konnte nicht geladen werden. '+e.message});
