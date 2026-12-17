import * as T from 'three';
import {features,chooseProfile} from '../engine/capabilities.js';
import {Lighting,picture} from '../engine/lighting.js';
import {SunCache} from '../engine/sun.js';
import {ReflectionProbe} from '../engine/reflections.js';
import {LocalLights} from '../engine/local-lights.js';
import {SunWindow} from '../engine/glass.js';
import {Atmosphere} from '../engine/atmosphere.js';
import {Underwater,WaterViewCache} from '../engine/underwater.js';
import {DiveBreath,trackWaterline,waterlineLayers,waterlineDroplets} from '../engine/dive-effects.js';
import {suspended,surfaceRings} from './pool-silt.js';
import {fetchField} from '../engine/probes.js';
import {createLightmap} from '../engine/lightmap.js';
import {WaterSurface} from '../engine/water.js';
import {WaterWaves,SmoothCaustics} from '../engine/caustics.js';
import {RippleField} from '../engine/ripples.js';
import {Waterline} from '../engine/waterline.js';
import {LensPass} from '../engine/lens.js';
import {HDROutput} from '../engine/hdr.js';
import {Droplets} from '../engine/droplets.js';
import {BubbleWake} from '../engine/bubbles.js';
import {ParticleCloud} from '../engine/particles.js';
import {bathHall} from './bath.js';
import {pool,room,radius,roseY,sunEnergy,sunlight} from './bath-layout.js';
import {roseGlass} from './bath-glass.js';

async function hallMaps(stage,lean){
  async function load(name){
    async function read(role){
      return stage.own(await picture('../materials/'+name+'-'+role+'.jpg',{color:role==='color',renderer:stage.renderer,anisotropy:lean?1:4}))
    }
    const [map,normalMap]=await Promise.all([read('color'),read('normal')]);return {map,normalMap}
  }
  const [field,atlas,stone,cedar]=await Promise.all([fetchField('bath.bin'),
    fetch('bath.lm.bin').then(r=>{if(!r.ok)throw Error('Lichtkarte fehlt');return r.arrayBuffer()}),load('concrete_floor_worn_001'),load('weathered_brown_planks')]);
  return {field:stage.own(field),lm:stage.own(createLightmap(atlas)),stone,cedar}
}
export async function makePool(stage){
  const {scene,renderer:r,camera:c,canvas}=stage,query=new URLSearchParams(location.search);
  const caps=features(canvas,{context:r.getContext()}),profile=chooseProfile(caps);
  const lean=query.has('leicht')||profile.name==='low';
  const maps=hallMaps(stage,lean);
  stage.maxPixels=lean?Math.min(profile.maxPixels,924000):2304000;
  c.fov=61;c.near=.078;c.far=79;
  stage.resize();c.updateProjectionMatrix();c.layers.enable(2);
  r.info.autoReset=false;r.toneMapping=T.ACESFilmicToneMapping;
  const hdr=caps.colorFloat&&!lean;
  const anchor=new T.Vector3(0,2.4,-1.5),below=new T.Vector3(0,-1.1,0);
  const shadow=stage.own(new SunCache({size:lean?1024:1792,span:21.1,depth:54,
    bias:.00021,interval:Infinity}));
  const wetShadow=lean?null:stage.own(new SunCache({size:896,span:16.5,depth:38,bias:.00031,interval:Infinity,layer:12}));
  const lamps=new LocalLights(2,{spot:true});
  const windowMap=stage.own(roseGlass(lean)),absorption=[.315,.12,.074];
  const ripples=stage.own(new RippleField({size:lean?112:192,span:16,
    displacement:true,range:.55,heightRange:.076,hz:60,speed:1.55,damping:.972}));
  const waves=new WaterWaves({wind:[.62,-.3],ripples,amplitude:.0185,wavelength:.81,speed:.77});
  const line=new Waterline({waves,bounds:pool});
  const output=stage.own(new HDROutput(r,{canvas:document.getElementById('hdr'),enabled:hdr}));
  const drops=stage.own(new Droplets({seed:72,low:lean,strength:.8}));
  const {field,lm,stone,cedar}=await maps;
  const light=stage.own(new Lighting({shadow,lamp:lamps,direction:sunlight,energy:sunEnergy,probes:field,
    reflection:.88,probeOcclusion:.65,haze:.002}));
  const u=light.uniforms;
  light.filter=new SunWindow(light,{origin:[-radius,roseY-radius,-11.75],u:[radius*2,0,0],v:[0,radius*2,0],
    map:windowMap,lod:lean?2.45:3.37,strength:.984});
  const probe=stage.own(new ReflectionProbe({position:[0,1.53,.1],size:lean?64:160,hdr,power:1.13,
    min:[room[0],-.15,room[1]],max:[room[2],8.31,room[3]]}));
  const water=stage.own(new WaterSurface(light,{waves,bounds:pool,depth:2.35,room,ceiling:9.55,airClearance:.29,
    width:lean?480:904,height:lean?288:542,wetWidth:lean?300:500,wetHeight:lean?525:880,grid:lean?118:204,
    hdr,absorption,scatter:[.009,.074,.112],overscan:1.24,airLayers:1,subLayers:4,
    depthCorrection:!lean&&!query.has('simple')}));
  // The water is opaque to the primary view. Its own cameras still see
  // both halves of the building through their explicit masks.
  water.mesh.layers.enable(2);
  const views=query.has('exakt')?water:new WaterViewCache(water,{distance:.068,turn:.012});
  const focus=stage.own(new SmoothCaustics(light,{waves,depth:2.35,bounds:pool,mipmaps:true,absorption,waterline:true,
    grid:lean?78:124,size:lean?228:396,layers:2,samples:lean?0:4,strength:1.096,underwaterShadow:wetShadow}));
  const hall=stage.own(bathHall({light,windowMap,water,focus,lm,probe,lean,stone,cedar}));
  const sky=stage.own(light.sky({clouds:false,stars:false}));scene.add(hall.root,sky,water.mesh);probe.exclude(water.mesh);
  // Primary-view particles never enter the shadow, water or glass captures.
  c.layers.enable(4);
  const wake=stage.own(new BubbleWake({groups:4,particles:lean?16:31,life:5.38,delay:.39,spread:.136,
    radius:[.0011,.00597],absorption,seed:1817}));
  wake.mesh.layers.set(4);wake.mesh.visible=true;scene.add(wake.mesh);
  const dust=lean?null:stage.own(new ParticleCloud({count:1936,seed:145,shadow,ambient:.025,
    extent:[3.8,2.14,4.76],speed:[.003,.022],rise:0,wind:[.024,-.011,.036],swirl:.006,
    size:[.00135,.0057],life:[6,19],power:1.55,stretch:0,start:0xfff0cc,end:0xe1e4ff,opacity:.38}));
  if(dust){dust.mesh.layers.set(4);dust.mesh.position.set(1.17,3.075,-5.7);scene.add(dust.mesh)}
  const breath=new DiveBreath(wake,line);
  const air=stage.own(new Atmosphere({lighting:light,shadow,density:.0097,shafts:.575,range:32,forward:.378,
    flame:0,smoke:0,glow:0,steps:1,lightSteps:lean?8:25,spotSteps:lean?5:12,size:8,
    spot:lamps,spotIndex:0,spotPower:.297,haze:[.076,.103,.119]}));
  const shafts=stage.own(new Underwater({air,focus,line,steps:lean?7:13,range:16,
    strength:.073,forward:.56,jitter:lean?.065:.035}));
  const flecks=stage.own(suspended(shafts,light.filter,lean?835:2140));
  scene.add(flecks.mesh);
  const grade={contrast:1.064,saturation:1.078,warmth:.035,vignette:.285,threshold:1.13,bloom:lean?null:.162,
    atmosphere:shafts,packed:true,scale:lean?.25:.407,distortion:.048,reducedMotion:caps.reduceMotion};
  const lens=stage.pass=stage.own(new LensPass(r,{...grade,output,sharpness:.218,droplets:waterlineDroplets(drops,line),
    autoExposure:hdr?{key:.149,minEV:-.96,maxEV:1.48,speedUp:1.75,speedDown:3.24}:false,
    temporal:hdr&&!query.has('roh')?{jitter:.87,history:.846}:false}));
  let daylight=1,lamp=false,epoch=1,cut=true;
  const pivot=new T.Vector3(),forward=new T.Vector3(),lampSource=new T.Vector3(),lampColor=0xffeed2;
  const lampEye=new T.Vector3(),lampAxis=new T.Vector3();
  const state={wake,dust,flecks,shafts,views,light,focus,shadow,wetShadow,probe,hall,lens,output,drops,grade,water,line,air,waves,ripples,caps,lean,
    stamps:0,previousCaptures:0,
    get lamp(){return lamp},get daylight(){return daylight},
    set lamp(value){lamp=!!value;epoch++},
    set daylight(v){
      if(v===daylight&&epoch!==1)return;
      daylight=v;u.saltDay.value=v;
      u.saltZenith.value.setRGB(.154,.269,.355).multiplyScalar(.16+.84*v);
      u.saltGround.value.setRGB(.076,.104,.118).multiplyScalar(.27+.73*v);
      u.saltHorizon.value.setRGB(.39,.482,.49).multiplyScalar(.23+.77*v);
      u.saltAir.value.setRGB(.207,.314,.36).multiplyScalar(.23+.77*v);
      u.saltEnergy.value.setRGB(...sunEnergy).multiplyScalar(v);
      water.scatter.set(.009,.074,.112).multiplyScalar(.108+.892*v);
      lamps.set(1,[0,3.8,9.75],0xffb468,10.48+12*(1-v),8.8,.74);epoch++
    },
    cut(){cut=true;lens.cut();drops.clear();breath.reset();epoch++},
    reset(){
      for(const effect of [shadow,wetShadow,probe,water,focus])effect?.invalidate();
      this.cut()
    },
    update(t,dt){
      const look=c.getWorldDirection(forward);
      lampSource.set(.194,-.155,-.145).applyQuaternion(c.quaternion).add(c.position);
      pivot.copy(look).multiplyScalar(5).add(c.position).sub(lampSource).normalize();
      if(lamp){
        lamps.set(0,lampSource,lampColor,73.5,18.75,.259).cone(0,pivot,.403,.205);
        if(!lampAxis.equals(pivot)||!lampEye.equals(lampSource)){
          lampAxis.copy(pivot);lampEye.copy(lampSource);epoch++
        }
      }
      else lamps.off(0);
      shadow.update(r,scene,u.saltSun.value,anchor,t);
      surfaceRings(wake,ripples,dt);
      ripples.update(dt);light.setTime(t);focus.update(r,t);
      wetShadow?.update(r,scene,focus.direction,below,t);
      if(trackWaterline(c,line,dt,cut,drops,lens))this.stamps++;
      const submerged=waterlineLayers(c,line);
      if(breath.update(c,t,dt))this.onBreath?.(breath.point);
      if(wake.active){
        wake.source.copy(focus.direction);
        wake.update(dt,stage.dimensions.y,(.16+.94*daylight+(lamp?.66:0))*line.fraction)
      }
      flecks.update(t,stage.dimensions.y,line.fraction);
      if(dust){
        dust.mesh.visible=!submerged;
        if(!submerged){
          dust.uniforms.birth.value.x=.296*daylight;
          dust.seek(t,stage.dimensions.y)
        }
      }
      cut=false;
      drops.update(dt,{roll:c.rotation.z,width:stage.dimensions.x,height:stage.dimensions.y});
      air.seek(t);
      probe.capture(r,scene);views.capture(r,scene,c,epoch,epoch+focus.count)
    }
  };
  state.daylight=1;
  stage.use((stage,dt)=>state.update(stage.time,dt));return state
}
