import {
  Color,DoubleSide,Float32BufferAttribute,InstancedBufferAttribute,InstancedBufferGeometry,
  Mesh,ShaderMaterial,Sphere,Vector2,Vector3,Vector4
} from 'three';
import {clamp,lerp,random,smooth,TAU} from './math.js';

const u=value=>({value});
const defaults=[
  // The cover and surface film describe retained precipitation. They can lag
  // a shower even when seeking backwards or skipping a long stretch of time.
  {at:0,hour:17.44,cloud:.24,wind:.34,wet:.05},
  {at:.25,hour:18.32,cloud:1,wind:.98,rain:1,wet:1},
  {at:.5,hour:23.1,cloud:.08,wind:.16,wet:.47},
  {at:.75,hour:7.8,cloud:.79,wind:.52,snow:.96,cover:.93},
  {at:.9,hour:13,cloud:.38,wind:.28,cover:.16,wet:.4}
];
const channels=['cloud','wind','rain','snow','cover','wet'];
function key(source,index,all){
  const k={at:source.at,hour:source.hour};
  if(!(Number.isFinite(k.at)&&k.at>=0&&k.at<1&&Number.isFinite(k.hour)&&k.hour>=0&&k.hour<24)
    ||(index===0?k.at!==0:k.at<=all[index-1].at))throw RangeError('Expected ordered weather keys starting at zero');
  for(const name of channels){
    const value=source[name]??0;
    if(!(Number.isFinite(value)&&value>=0&&value<=1))throw RangeError('Bad weather level '+name);
    k[name]=value
  }
  return k
}
const coverHeader=`
uniform float saltCover;
`;
const coverPaint=`
  if(saltCover>0.){
    float drift=noiseAt(P.xz*.052)*.58+noiseAt(P.xz*.33)*.42;
    float slope=max(0.,geometricNormal.y*.86+N.y*.14);
    float powder=smoothstep(.04,.31,saltCover-.65*(1.-slope)-.38*drift)*smoothstep(.06,.68,slope);
    base=mix(base,vec3(.69,.78,.85)*(.8+.34*drift),powder);
    rough=mix(rough,.85,powder);metal*=1.-powder;
    N=normalize(mix(N,geometricNormal,.72*powder));
  }
`;

// One directional light. The nighttime emitter is an art-directed moon,
// not a solar ephemeris. Hour interpolation always runs forwards through 24.
export class WeatherCycle{
  constructor({duration=96,keys=defaults,yaw=.17,bearing=.17,haze=.019}={}){
    if(!(Number.isFinite(duration)&&duration>0&&Number.isFinite(yaw)&&Number.isFinite(bearing)
      &&Number.isFinite(haze)&&haze>=0&&Array.isArray(keys)&&keys.length))throw RangeError('Bad weather cycle');
    this.duration=duration;this.keys=keys.map(key);this.yaw=yaw;this.bearing=bearing;this.haze=haze;
    this.state={sun:new Vector3(),flow:new Vector3(),energy:new Color(),zenith:new Color(),
      horizon:new Color(),ground:new Color(),air:new Color()};
    this.uniforms={saltCover:u(0),saltSnow:u(0)};
    this.sample(0)
  }
  sample(seconds,lighting,motionTime=seconds){
    if(!Number.isFinite(seconds)||!Number.isFinite(motionTime))throw RangeError('Invalid weather time');
    const s=this.state,keys=this.keys;
    s.phase=(seconds%this.duration)/this.duration;
    if(s.phase<0)s.phase+=1;
    let i=0;
    while(i+1<keys.length&&keys[i+1].at<=s.phase)i++;
    const a=keys[i],b=keys[i+1]||keys[0];
    const t=smooth(a.at,b.at||1,s.phase);
    for(const name of channels)s[name]=lerp(a[name],b[name],t);
    s.hour=(a.hour+((b.hour-a.hour+24)%24)*t)%24;
    const orbit=(s.hour-6)*TAU/24,altitude=Math.sin(orbit);
    const day=s.day=smooth(-.24,.105,altitude),high=smooth(.04,.68,altitude);
    const height=.039+Math.abs(altitude)*lerp(.17,.82,day);
    const az=this.yaw-.22*Math.cos(orbit)+.065*Math.sin(orbit*2),along=Math.sqrt(1-height*height);
    s.sun.set(Math.sin(az)*along,height,-Math.cos(az)*along);
    const storm=Math.max(s.rain,s.snow*.58),cloud=smooth(.21,1,s.cloud);
    const gold=(1-high)*day*(1-cloud),diffuse=.139+.861*day;
    s.shadow=(1-.79*cloud)*(1-.14*storm);
    s.haze=this.haze*(.8+.31*day+.91*cloud+2.65*storm);
    const gain=(1-.90*cloud)*(1-.29*storm);
    s.energy.setRGB(lerp(.31,4.85,day),lerp(.49,2.49+1.85*high,day),lerp(.91,1.05+2.78*high,day)).multiplyScalar(gain);
    s.zenith.setRGB(.083+.102*high+.18*cloud,.213+.192*high+.153*cloud,.406+.28*high+.028*cloud).multiplyScalar(diffuse);
    s.horizon.setRGB(.51+.31*gold+.29*high,.66-.16*gold+.19*high,.78-.5*gold+.18*high).multiplyScalar(diffuse);
    s.air.setRGB(.29+.15*gold+.33*high,.45-.1*gold+.29*high,.62-.28*gold+.24*high).multiplyScalar(diffuse);
    s.ground.setRGB(.111+.19*s.cover,.114+.22*s.cover,.104+.29*s.cover).multiplyScalar(diffuse);
    const direction=this.bearing+.19*Math.sin(.53*motionTime)+.12*Math.sin(.27*motionTime);
    s.gust=s.wind*(.74+.16*Math.sin(motionTime*1.94)+.1*Math.sin(motionTime*.72));
    s.flow.set(Math.cos(direction)*s.gust,0,Math.sin(direction)*s.gust);
    this.uniforms.saltCover.value=s.cover;this.uniforms.saltSnow.value=s.snow;
    if(lighting){
      const U=lighting.uniforms;
      U.saltSun.value.copy(s.sun);U.saltEnergy.value.copy(s.energy);
      U.saltHorizon.value.copy(s.horizon);U.saltZenith.value.copy(s.zenith);
      U.saltAir.value.copy(s.air);U.saltGround.value.copy(s.ground);
      U.saltTime.value=motionTime;U.saltWind.value.copy(s.flow);
      U.saltHaze.value=s.haze;U.saltCloud.value=s.cloud;U.saltRain.value=s.rain;
      U.saltDay.value=s.day;U.saltWet.value=s.wet;
      if(U.saltShadowPower)U.saltShadowPower.value=s.shadow
    }
    return s
  }
  seek(seconds,lighting,motionTime=seconds){
    return this.sample(seconds,lighting,motionTime)
  }
  surface(o={}){
    return {...o,uniforms:{...o.uniforms,...this.uniforms},fragmentHeader:coverHeader+(o.fragmentHeader||''),paint:(o.paint||'')+coverPaint}
  }
}

const SUN_SIDE_OFFSETS={
  front:0,
  'front-left':-45,
  'camera-left':-45,
  'front-right':45,
  'camera-right':45,
  'side-left':-80,
  'side-right':80,
  backlight:180,
  back:180,
  rim:165
};

/**
 * Compute the exact WeatherCycle `yaw` (radians) that places the sun on the desired side
 * relative to a camera at `cameraAzimuth` degrees (0=+Z looking -Z, 90=+X looking -X) at `hour`.
 * Eliminates accidentally backlit black signs and trial-and-error yaw guessing.
 */
export function yawForSun({cameraAzimuth=0,side='front-left',hour=13}={}){
  const sideOffset=typeof side==='number'?side:(SUN_SIDE_OFFSETS[side]??-45);
  const desiredDeg=cameraAzimuth+sideOffset;
  const desiredRad=desiredDeg*Math.PI/180;
  // WeatherCycle sun XZ = [sin(az), -cos(az)]. Match [sin(desiredRad), cos(desiredRad)] via az = PI - desiredRad.
  const targetAz=Math.PI-desiredRad;
  const orbit=(hour-6)*TAU/24;
  const wobble=-.22*Math.cos(orbit)+.065*Math.sin(orbit*2);
  let yaw=targetAz-wobble;
  while(yaw>Math.PI)yaw-=TAU;
  while(yaw<-Math.PI)yaw+=TAU;
  return Math.round(yaw*10000)/10000;
}

/**
 * Compute the normalized world sun direction vector [x, y, z] produced by WeatherCycle at `hour` and `yaw`.
 */
export function sunVector(hour=13,yaw=.17){
  const orbit=(hour-6)*TAU/24,altitude=Math.sin(orbit);
  const day=smooth(-.24,.105,altitude);
  const height=.039+Math.abs(altitude)*lerp(.17,.82,day);
  const az=yaw-.22*Math.cos(orbit)+.065*Math.sin(orbit*2),along=Math.sqrt(1-height*height);
  return [Math.sin(az)*along,height,-Math.cos(az)*along];
}

// A fixed seed per flake, with the ground contact evaluated only at creation.
// The clock wraps without a jump because both position and phase are periodic.
const snowVertex=`
attribute vec4 flake;
uniform vec4 snowRect,snowInfo;
uniform vec2 snowDrift;
uniform vec3 snowTime;
varying vec3 vIce;
void main(){
  gl_Position=vec4(2.,2.,2.,1.);
  float amount=smoothstep(.92*flake.w,.92*flake.w+.08,snowTime.y);
  if(amount<.001)return;
  float phase=fract(snowTime.x+float(gl_InstanceID)*snowTime.z);
  float jitter=fract(flake.y*29.12+flake.x*13.47);
  vec2 root=snowRect.xy+flake.xy*snowRect.zw;
  float h=phase*snowInfo.y;
  float sway=6.283185*(phase*2.+jitter);
  vec2 drift=snowDrift*h+vec2(cos(sway),sin(sway*.5))*(.21*phase);
  vec4 p=viewMatrix*vec4(root.x+drift.x,snowInfo.x+flake.z*snowInfo.y+h,root.y+drift.y,1.);
  if(p.z>-.13)return;
  float pixel=-2.*p.z/(projectionMatrix[1][1]*snowInfo.z);
  float r=snowInfo.w*(.58+.94*jitter);
  float w=max(1.05*pixel,r);
  p.xy+=position.xy*w;
  vIce=vec3(position.xy,amount*min(1.,r/w)*smoothstep(.15,.55,-p.z)*smoothstep(.0,.026,phase)*(1.-smoothstep(.86,1.,phase)));
  gl_Position=projectionMatrix*p;
}
`;
const snowFragment=`
varying vec3 vIce;
uniform vec3 snowTint;
void main(){
  float weight=1.-smoothstep(.07,.96,dot(vIce.xy,vIce.xy));
  gl_FragColor=vec4(snowTint,weight*vIce.z*.93);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
export class Snow{
  constructor({count=3100,min=[-6,-8],max=[6,5],bottom=0,height=6,period=4.5,
    seed=755,color=0xeff8ff,radius=.012,ground}={}){
    const width=max[0]-min[0],length=max[1]-min[1];
    if(!(Number.isInteger(count)&&count>0&&count<=1000000&&[min[0],min[1],width,length,bottom,height,period,radius].every(Number.isFinite)
      &&height>0&&period>0&&width>0&&length>0&&radius>0))throw RangeError('Bad snow volume');
    const a=new Uint16Array(count*4),rnd=random(seed);
    for(let i=0;i<a.length;i+=4){
      a[i]=rnd()*65536;a[i+1]=rnd()*65536;a[i+3]=rnd()*65536;
      const x=min[0]+width*a[i]/65535,z=min[1]+length*a[i+1]/65535;
      const y=ground?ground(x,z):bottom;
      if(!Number.isFinite(y))throw RangeError('Bad snow contact');
      a[i+2]=Math.round(65535*clamp((y-bottom)/height))
    }
    const g=new InstancedBufferGeometry();
    g.setAttribute('position',new Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3));
    g.setIndex([0,1,2,2,3,0]);g.instanceCount=count;
    g.setAttribute('flake',new InstancedBufferAttribute(a,4,true));
    g.boundingSphere=new Sphere(new Vector3(min[0]+width*.5,bottom+height,min[1]+length*.5),
      Math.hypot(width*.5+height*.56,height,length*.5+height*.56)+1+2*radius);
    this.count=count;this.phase=0;this.period=period;this.tint=new Color(color);
    this.uniforms={snowInfo:u(new Vector4(bottom,height,1080,radius)),snowRect:u(new Vector4(...min,width,length)),
      snowTime:u(new Vector3(0,0,1/count)),snowTint:u(this.tint),snowDrift:u(new Vector2())};
    this.mesh=new Mesh(g,new ShaderMaterial({name:'Salt snow',vertexShader:snowVertex,fragmentShader:snowFragment,
      uniforms:this.uniforms,side:DoubleSide,forceSinglePass:true,transparent:true,depthWrite:false}));
    this.mesh.name='Snow';this.mesh.renderOrder=9101;this.mesh.visible=false;this.mesh.userData.noBake=true
  }
  update(dt,intensity,wind=null,pixels=1080){
    if(!(Number.isFinite(dt)&&dt>=0&&Number.isFinite(intensity)&&Number.isFinite(pixels)&&pixels>0
      &&(!wind||Number.isFinite(wind.x+wind.z))))throw RangeError('Bad snowfall sample');
    this.mesh.visible=intensity>0;
    if(!this.mesh.visible)return this;
    this.phase=(this.phase+dt/this.period)%1;
    this.uniforms.snowInfo.value.z=pixels;
    this.uniforms.snowTime.value.set(1-this.phase,clamp(intensity),1/this.count);
    this.uniforms.snowDrift.value.set(-clamp(wind?.x||0,-1,1)*.52,-clamp(wind?.z||0,-1,1)*.52);
    return this
  }
  dispose(){this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose()}
}
