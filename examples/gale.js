import * as T from 'three';
import {Stage,settled} from '../engine/runtime.js';
import {features,chooseProfile} from '../engine/capabilities.js';
import {LensPass} from '../engine/lens.js';
import {photographicOutput,sharpenLens} from '../engine/photographic.js';
import {Lighting} from '../engine/lighting.js';
import {StormLight} from '../engine/storm-light.js';
import {StormFront} from '../engine/storm-front.js';
import {maritimeSkyGLSL} from '../engine/maritime-sky.js';
import {stormSky} from '../engine/storm-sky.js';
import {SkyBolt} from '../engine/sky-bolt.js';
import {Rain} from '../engine/rain.js';
import {SeaFront} from '../engine/sea-front.js';
import {StormSea} from '../engine/storm-sea.js';
import {Swell} from '../engine/swell.js';
import {Vortex} from '../engine/vortex.js';
import {VortexDebris} from '../engine/vortex-debris.js';
import {FoamCrown} from '../engine/foam-crown.js';
import {Supercell} from '../engine/supercell.js';
import {vaporNoise} from '../engine/vapor-noise.js';
import {Funnel} from '../engine/funnel.js';
import {SeaMotion} from '../engine/sea-motion.js';
import {SeaTrail} from '../engine/sea-trail.js';
import {BowSpray} from '../engine/bow-spray.js';
import {controls} from './gale-controls.js';
import {makeTug} from './gale-tug.js';

const $=id=>document.getElementById(id);
const query=new URLSearchParams(location.search);
async function run(){
  const canvas=$('view');
  let stage;
  const scale=matchMedia('(pointer:coarse)').matches?Math.min(devicePixelRatio,1.6):1;
  try{
    stage=new Stage({canvas,measure:true,maxPixels:2073600,maxScale:scale,minFps:44,
      scale:Math.min(scale,Math.sqrt(1500000/(innerWidth*innerHeight))),adaptive:true})
  }catch(e){if(!canvas.getContext('webgl2')){location.replace('../fallback/?auto=1');return}throw e}
  const {scene,camera,renderer}=stage;
  const caps=features(canvas,{context:renderer.getContext()});
  const profile=chooseProfile(caps),lean=profile.name==='low'||query.has('leicht');
  const reduced=caps.reduceMotion||query.has('ruhig');
  if(lean){stage.maxPixels=Math.min(1050000,profile.maxPixels);stage.resize()}
  renderer.toneMapping=T.NeutralToneMapping;renderer.info.autoReset=false;
  const key=new StormLight({power:6.8,elevation:.42});
  const light=stage.own(new Lighting({lamp:key,direction:[-.52,.206,-.86],
    energy:[2.23,1.83,1.57],haze:.005}));
  const u=light.uniforms;
  const sky=stage.own(light.sky({clouds:true,stars:false}));scene.add(sky);
  const clouds=stage.own(stormSky(sky.material,{shader:query.has('klar')?undefined:maritimeSkyGLSL,bearing:-1.35,cloudAltitude:49,ambientGlow:.1}));
  const front=new StormFront({seed:35,bearing:.26,rate:7.3,radius:588,wind:17,gust:19,flashScale:.74,
    strikeBearing:-1.677,strikeSpread:.545,pulseSeconds:.128,initial:'thunderstorm',reducedMotion:reduced});
  const bolt=stage.own(new SkyBolt({seed:52,width:.65,segments:lean?360:648}));
  const rain=stage.own(new Rain({count:reduced?2180:lean?4450:9600,min:[-9,-11],max:[9,7],
    bottom:-.5,height:13.6,period:.86,halfLength:.112}));
  const vortex=new Vortex({x:14,z:-83,radius:3.74,topRadius:16,height:34,speed:41,spin:1,leanX:-7,leanZ:1,seed:53});
  const shared={noise:light.noise,seed:84};
  const cell=stage.own(new Supercell(vortex,shared));
  const vapor=lean||query.has('kurz')?null:stage.own(vaporNoise());
  const funnel=stage.own(new Funnel(vortex,{...shared,vapor,segments:lean?36:60,rings:lean?41:64}));
  const debris=stage.own(new VortexDebris(vortex,{count:lean?430:1200,seed:41}));
  const crown=stage.own(new FoamCrown(vortex,shared));
  const hull={length:21.9,beam:8.1};
  const motion=new SeaMotion({...hull,heave:.26,pitch:.42,roll:.61});
  const trail=new SeaTrail(hull);
  const spray=stage.own(new BowSpray({...hull,count:lean?410:960,seed:17}));
  const swell=new Swell({height:0});
  const sea=stage.own(new StormSea(light,{vortex,swell,lean,trail,seed:258}));
  const ocean=new SeaFront({vortex,sea,swell,wet:1,sun:u.saltSun.value,effects:[cell,funnel,crown,debris]});
  const boat=stage.own(await makeTug(stage,light,{positionLights:true}));
  boat.root.scale.setScalar(.68);
  scene.add(boat.root,sea.mesh,cell.mesh,funnel.mesh,crown.mesh,debris.mesh,spray.mesh,bolt.mesh,rain.mesh);
  const post=!lean&&caps.colorFloat&&!query.has('roh');
  if(post)stage.pass=stage.own(sharpenLens(new LensPass(renderer,{
    output:photographicOutput({toe:.21,shoulder:.76,exposure:1.04,kelvin:6580}),
    hdr:true,packed:true,bloom:.169,threshold:1.2,vignette:.189,scale:.273,
    sharpness:.14,contrast:1.065,blurScale:.5,blurPrefilter:true,reducedMotion:reduced
  })));
  const ui=controls({stage,front,ocean,vortex,boat,lean,reduced});
  const state=ui.state,water={},source={x:0,z:0,height:141};
  const frame={windX:0,windZ:0,flash:0,intensity:1};
  const view=new T.Vector3(),eye=new T.Vector3(),look=new T.Vector3();
  const wake={x:0,y:0,z:0,yaw:0,windX:0,windZ:0,intensity:1,speed:0,slam:0,port:0,starboard:0};
  let started=false;
  function fit(){
    const portrait=Math.min(1,Math.max(0,(1.36-camera.aspect)*1.21));
    camera.fov=49+portrait*22;camera.near=.11;camera.far=1040;
    camera.updateProjectionMatrix()
  }
  stage.onResize=fit;fit();
  function track(dt,t){
    const portrait=Math.min(1,Math.max(0,(1.36-camera.aspect)*1.21));
    const a=started?1-Math.exp(-dt*2.15):1;
    const bob=reduced?0:.121*Math.sin(t*.605)+.086*Math.sin(t*1.12);
    if(state.camera==='sky'){
      eye.set(20+Math.sin(.061*t)*6,28+5*portrait,8);
      look.set(-5,3,-47)
    }else if(state.camera==='water'){
      eye.set(-5.4,1.03+bob*.54,-6.5);look.set(2,7,-53)
    }else{
      eye.set(.56*Math.sin(t*.19),3.39+bob,6+portrait*15);look.set(-1.6-portrait*7.6,9,-64)
    }
    camera.position.lerp(eye,a);view.lerp(look,a);
    const p=camera.position;
    p.y=Math.max(p.y,sea.sample(p.x,p.z,water).y+.51);
    camera.lookAt(view);camera.updateMatrixWorld();started=true
  }
  function advance(dt,t){
    const f=front.step(dt),flash=f.flash,cloud=f.cloud;
    key.update(f);light.setTime(t);
    u.saltWind.value.set(f.windX,0,f.windZ);
    u.saltCloud.value=cloud*.6;u.saltRain.value=f.rain;u.saltWet.value=.49+.47*f.rain;
    u.saltHaze.value=.0023+.0029*cloud;
    u.saltEnergy.value.setRGB(3.43,2.52,1.68).multiplyScalar(1-.695*cloud);
    u.saltZenith.value.setRGB(.154,.269,.427).multiplyScalar(1-.68*cloud+flash);
    u.saltHorizon.value.setRGB(.81,.758,.721).multiplyScalar(1-.56*cloud+.925*flash);
    u.saltAir.value.setRGB(.49,.608,.71).multiplyScalar(1-.54*cloud+.97*flash);
    u.saltGround.value.setRGB(.115,.152,.206).multiplyScalar(1-.6*cloud+.47*flash);
    clouds.update(f,cloud*.92);
    const k=1-Math.exp(-dt*3.1),target=state.weather==='spout'?1:0;
    state.spin+=(target-state.spin)*(1-Math.exp(-dt*1.68));
    if(Math.abs(target-state.spin)<.0008)state.spin=target;
    vortex.x+=(state.x-vortex.x+Math.sin(t*.22)*3.1)*k;
    vortex.z+=(state.z-vortex.z+Math.sin(t*.142)*2.1)*k;
    vortex.speed=17+24*front.windScale;
    frame.intensity=state.spin;frame.windX=f.windX;frame.windZ=f.windZ;frame.flash=flash;
    ocean.set(frame).step(dt);
    const yaw=.935+.124*Math.sin(t*.13),speed=3.12+Math.sin(t*.21)*.72;
    const x=-13.6+Math.sin(t*.091)*3.82,z=-26+Math.sin(t*.103)*1.63;
    const s=motion.step(dt,sea,x,z,yaw,speed);
    boat.root.position.set(s.x,s.y,s.z);boat.root.rotation.set(s.pitch,s.yaw,s.roll,'YXZ');
    state.roll=s.roll;state.slam=s.slam;
    wake.x=x;wake.y=s.y;wake.z=z;wake.yaw=yaw;wake.speed=speed;wake.slam=s.slam;
    wake.port=s.port;wake.starboard=s.starboard;
    wake.windX=f.windX;wake.windZ=f.windZ;wake.intensity=.76+.24*cloud;
    trail.update(t,wake);spray.update(t,wake);
    track(dt,t);
    rain.mesh.position.copy(camera.position);rain.mesh.position.y-=3.9;
    rain.tilt.set(-f.windX*.026,-f.windZ*.026);rain.update(dt,f.rain,null,stage.dimensions.y);
    source.x=camera.position.x;source.z=camera.position.z;
    bolt.update(f,source);
    ui.update(f,t)
  }
  const api={stage,front,light,boat,vortex,swell,sea,ocean,cell,crown,funnel,debris,spray,trail,ui,bolt,
    mode:ui.mode,camera:ui.camera,launch:ui.launch,report:ui.report};
  stage.onContext=()=>ui.visibility();
  addEventListener('pagehide',e=>{if(!e.persisted)stage.dispose()});
  const preset=query.get('wetter');
  ui.mode(['calm','squall','spout'].includes(preset)?preset:'spout',0);
  advance(0,0);
  for(const item of [rain,bolt,spray,funnel,debris,crown,cell])item.mesh.visible=true;
  await stage.warmup();advance(0,0);
  stage.draw(0);await settled(renderer);stage.stats.reset();
  if(query.has('test'))window.gale=api;
  $('start').hidden=true;document.body.dataset.ready='true';stage.start(advance)
}
run().catch(e=>{console.error(e);$('start').textContent='Der Sturm konnte nicht geladen werden. '+e.message});
