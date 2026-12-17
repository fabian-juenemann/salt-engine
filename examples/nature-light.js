import {MistLayer} from '../engine/mist.js';
import {SourceFocus} from '../engine/source-focus.js';
import {LensGlare} from '../engine/glare.js';
import {LocalLights} from '../engine/local-lights.js';
import {Droplets} from '../engine/droplets.js';
import {LensPass} from '../engine/lens.js';
import {smooth} from '../engine/math.js';

// Low light, skylight and mist have separate colours. Only the sun and the
// thin upper edge of the mist take the full orange of the late afternoon.
export function lakesideLight(stage,light,sky,low,reduceMotion,lake){
  const mist=stage.own(new MistLayer({lighting:light,map:sky.map,floor:lake-.035,height:3.14,
    start:2.6,range:42,tile:39,steps:low?6:9,shadow:!low,ambient:.82}));
  const glass=stage.own(new Droplets({low,capacity:low?32:59,strength:.45,glint:.63,centerProtection:1}));
  const lens=stage.own(new LensPass(stage.renderer,{bloom:low?null:.12,threshold:1.04,maxBlur:14,taps:low?5:9,
    temporal:!low&&{history:.742,jitter:.79},sharpness:0,reducedMotion:reduceMotion,blurScale:.5,
    atmosphere:mist,droplets:glass,scale:low?.21:.276,contrast:1.058,saturation:1.131,vignette:.19,exposure:1.039}));
  const glare=stage.own(new LensGlare({lean:true,maxLights:1,strength:.52}).attach(lens));
  const U=light.uniforms;
  const sun=[{direction:U.saltSun.value,color:U.saltEnergy.value,intensity:1,minLuminance:1.8,angularRadius:.0053}];
  function update(dt,state){
    const dusk=state.day*(1.-smooth(.08,.51,state.sun.y))*(1-state.cloud*.63);
    const blue=state.snow*.35+state.rain*.73;
    const direct=U.saltEnergy.value,air=U.saltAir.value,dome=U.saltZenith.value;
    direct.r*=1.+.14*dusk;direct.g*=1.+.04*dusk;direct.b*=1.-.071*dusk;
    air.r*=1.-.61*dusk-.2*blue;
    air.g*=1.-.36*dusk-.14*blue;
    air.b*=1.+.18*dusk;
    dome.r*=1.-.34*dusk;
    dome.g*=1.+.134*dusk;
    dome.b*=1.+.053*dusk;
    U.saltGround.value.r*=.76;U.saltGround.value.g*=.94;U.saltGround.value.b*=1.24;
    U.saltHorizon.value.b*=1.+.16*dusk;
    const night=1.-state.day;
    // Keep skylight and ground bounce at their authored night levels.
    mist.optics.x=.043+.081*dusk+.146*state.rain+.091*state.snow;
    mist.optics.y=.61+.34*dusk;
    mist.update(dt*1.6,state.flow);
    lens.grade.set(1.039+.046*state.day,1.103+.082*state.rain-.166*night,-.064*dusk,.182+.062*state.rain);
    lens.exposure=1.034+.41*state.rain*state.day+.155*night;
  }
  function project(dt,state,mode,cut){
    if(cut)glare.cut();
    if(stage.pass!==lens)return;
    const {camera,dimensions}=stage;
    sun[0].intensity=1.04*state.day;
    glare.update(camera,sun,dt);
    if(glass.active||state.rain>.01)glass.update(dt,{width:dimensions.x,height:dimensions.y,rain:state.rain*.49});
    mist.enabled=mode!=='tracks';
    if(mode==='tracks')lens.exposure*=1.2;
    lens.bloom=low?0:mode==='wide'?.108:.064
  }
  return {lens,mist,glass,glare,update,project}
}

// Keep one real firefly as a light source. Do not rank it again every
// frame or the pool of light would jump between neighbouring insects.
// Holding an identity does not alter its flight or its response to a tap.
export function meadowLights(){
  const lamp=new LocalLights(1);
  lamp.apply='if(saltEmitterColor[0].g>0.){'+lamp.apply+'}';
  const focus=new SourceFocus({radius:.46,release:Infinity,vertical:.14,
    accept:a=>a.species==='firefly'&&a.state==='glow'&&a.position.y>=.42,
    retain:a=>a.state!=='hidden'&&a.state!=='return'});
  let source=null,following=null;
  function update(insects,state,enabled,flower){
    const dark=enabled&&state.day<.21&&state.rain<.21&&state.snow<.14;
    const previous=source;
    source=dark?focus.choose(insects.agents,flower,source):null;
    if(source)lamp.set(0,source.position,0xd7ff5f,.0062*source.glow,.39,.029);
    else if(previous)lamp.off(0);
    return source!==previous
  }
  return {lamp,update,
    watch(){following=source;return following},
    stop(){following=null},
    get available(){return !!source},
    get following(){return following},
    get active(){return following!==null&&following===source}}
}
