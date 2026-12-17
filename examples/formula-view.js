import * as T from 'three';
import {Lighting} from '../engine/lighting.js';
import {LensPass} from '../engine/lens.js';
import {LensGlare} from '../engine/glare.js';
import {smooth} from '../engine/math.js';
import {VehicleCamera} from '../engine/vehicle-camera.js';
import {Assembly} from './formula-shape.js';
import {TrackSheet,buildPavement} from './formula-pavement.js';
import {buildCircuit} from './formula-circuit.js';
import {buildCoast} from './formula-coast.js';
import {FormulaCar} from './formula-car.js';
import {makeHarbour} from './formula-harbour.js';
import {TyreWake} from './formula-wake.js';

const signal=session=>session.mode==='lights'?Math.min(5,1+Math.floor((2.5-session.countdown)*2)):
  session.mode==='running'&&session.elapsed<1.6?-1:0;
class CameraMount extends VehicleCamera {
  constructor(stage,settings,car,race){
    super(stage.camera,{...settings,view:settings.camera,model:car,ground:race.track,
      route:race.track,wall:race.track.wall,halfWidth:race.track.half,cg:race.vehicle.cg,
      reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches});
    this.frame={}
  }
  session(p,s,dt,time){
    const cut=this.nextCut||s.camCut!==this.lastCut;
    this.lastCut=s.camCut;
    if(s.mode!=='ready'){
      const f=this.frame;
      f.time=time;f.impact=s.impact;f.offset=s.projected.u;f.cut=cut;
      return this.update(p,dt,f)
    }
    const c=this.camera,a=c.aspect,road=p.y-s.vehicle.cg,sn=Math.sin(p.yaw),cs=Math.cos(p.yaw);
    let fov;
    if(cut||this.view!=='showroom')this.model.setCockpit(false);
    this.nextCut=false;this.view='showroom';
    const orbit=this.reduced?0:.19*Math.sin(.28*time);
    let x=-3.4+orbit,z=-5.74,y=1.27,tx=2.45,ty=.94;
    // Preserve horizontal framing on narrow screens. Portrait places
    // the vehicle between the title and the launch controls.
    if(a<1.2){
      x=-2.76+orbit;z=-7.55*Math.max(1,.54/a);y=1.53;tx=.29;ty=1.39;fov=62
    }else{
      fov=2*Math.atan(Math.tan(.34034)*1.78/Math.min(2.07,a))*180/Math.PI;
      if(a>2.07){z-=.72;x-=.35;tx+=.41;y=1.18}
    }
    c.position.set(p.x+x*cs+z*sn,road+y,p.z+z*cs-x*sn);
    c.lookAt(this.target.set(p.x+tx*cs,road+ty,p.z-tx*sn));
    this.finish(fov);
    return cut
  }
}

export class FormulaView {
  constructor(stage,scene,race,media){
    const e=scene.environment,{maps}=media,t=race.track,world=stage.scene;
    this.stage=stage;this.session=race;this.media=media;
    const sunColor=new T.Color(e.sunColor);
    const light=this.light=stage.own(new Lighting({direction:e.sun,
      energy:sunColor.clone().multiplyScalar(e.sunPower*1.43).toArray(),haze:e.density*.78,exposure:e.exposure}));
    const uniforms=light.uniforms,sun=uniforms.saltSun.value;
    uniforms.saltAir.value.set(e.haze).multiplyScalar(.78);
    uniforms.saltHorizon.value.set(e.horizon).multiplyScalar(.91);
    uniforms.saltZenith.value.set(e.sky).multiplyScalar(1.7);
    uniforms.saltWind.value.set(e.wind,0,e.wind*.34);
    uniforms.saltCloud.value=e.cloud;uniforms.saltWet.value=e.wetness;
    uniforms.saltRain.value=e.wetness*.5;
    const key=new T.DirectionalLight(e.sunColor,e.sunPower);key.position.copy(sun);
    world.add(key,new T.HemisphereLight('#c7e9ff','#cca988',1.25),stage.own(light.sky({stars:false})));
    world.fog=new T.FogExp2(e.haze,e.density*.78);
    const owner=this.site=stage.own(new Assembly(world,'Costa Lume'));
    const sheet=new TrackSheet(t,sun,race.pace,stage.renderer.capabilities.maxTextureSize||2048);
    this.vegetation=buildCoast(owner,scene,t,sun,light,maps,sheet);
    this.circuit=buildCircuit(owner,scene,t,sun,sheet);
    this.guidance=buildPavement(owner,scene,t,light,maps,sheet);
    this.harbour=stage.own(makeHarbour(world,scene.world.harbour,{sun,wind:e.wind,materials:maps}));
    this.car=stage.own(new FormulaCar(world,scene.vehicle,{light,sun,materials:maps}));
    if(scene.race.ghost){
      this.ghost=stage.own(new FormulaCar(world,scene.vehicle,{ghost:true}));
      this.ghost.root.visible=false
    }
    this.camera=new CameraMount(stage,scene.controls,this.car,race);
    this.guide=scene.controls.guide;
    this.wake=stage.own(new TyreWake(world));
    const lens=this.lens=new LensPass(stage.renderer,{hdr:true,packed:true,
      bloom:.068,sharpness:.31,threshold:1.14,exposure:.895,contrast:1.07,saturation:.947,vignette:.16,
      reducedMotion:this.camera.reduced,taps:4});
    this.glare=stage.own(new LensGlare({maxLights:1,lean:true,strength:e.glare}).attach(lens));
    stage.pass=stage.own(lens);
    this.emitters=[{type:'sun',direction:sun,color:sunColor,intensity:e.sunPower,minLuminance:1.28}];
    this.pose={};this.trace={};this.sun=sun;
    this.memory=this.site.report()
  }
  update(dt,time){
    const s=this.session,stage=this.stage,c=stage.camera,track=s.track;
    const p=s.vehicle.sample(this.pose),g=this.trace;
    this.signal=signal(s);
    this.shade=track.shade(s.projected.s);
    this.light.setTime(time);this.circuit(time,this.signal);
    this.guidance.set(s.projected.s,this.guide&&s.mode!=='ready'&&!s.guided?1:0,Math.abs(p.speed));
    this.car.setShade(this.shade).update(p,dt);
    if(this.ghost){
      const dist=s.ghostAt(g)?Math.hypot(g.x-p.x,g.z-p.z):0;
      this.ghost.root.visible=dist>=1.8;
      if(dist>=1.8)this.ghost.setOpacity(smooth(1.8,5.3,dist)).update(g,dt);
    }
    const cut=this.camera.session(p,s,dt,time);
    if(cut){this.lens.cut();this.glare.cut()}
    this.harbour.update(dt,time,c);
    this.wake.update(p,dt,time,s.camCut,c,stage.dimensions.y);
    this.glare.update(c,this.emitters,cut?undefined:dt);
    return p
  }
  report(){
    return {camera:this.camera.view,guide:this.guide,lensHDR:this.lens.hdr,glare:this.glare.count,
      vegetation:this.vegetation,visibleGhost:!!this.ghost?.root.visible,geometry:this.memory,
      car:this.car.report(),harbour:this.harbour.report(),lensBytes:this.lens.bytes,
      sampledTextureBytes:this.media.bytes,smoke:this.wake.count}
  }
}
