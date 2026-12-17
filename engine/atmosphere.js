// Changes to Babylon.js fireProceduralTexture.fragment.fx (Apache-2.0,
// Copyright 2023 The Babylon.js team). Replaced its 2D fBm with the advected
// 3D tile in flameField, shaped the density and integrated emission in depth.
// Ray/box bounds and front-to-back loop adapted from Three.js webgl_volume_cloud.
// Third-party notices and terms in NOTICE.txt.
import {VIEW_GLSL} from './view-rect.js';
import {Vector3,Vector4,Color,UnsignedByteType} from 'three';
import {turbulenceVolume} from './turbulence.js';

const u=value=>({value});
// Closed-form lamp airlight (Salt 2.0 M3). Single scattering of up to AIR_LAMPS point or spot lamps in a
// homogeneous medium, with zero raymarch steps: along a ray o+rd*s the in-scattered light of an isotropic lamp of
// intensity I is sigma*phase*I*integral(1/r^2) ds, and with d the distance of the lamp to the ray and t measured from
// the closest point, integral(1/(d^2+t^2)) dt = (atan(t1/d)-atan(t0/d))/d. The range window subtracts 1/R^2 so the
// glow reaches zero at the lamp range: the term (t1-t0)/R^2. The segment is clipped in closed form to the range
// sphere, the cone of a spot lamp (one quadratic) and the scene depth tScene, so a lamp never glows through a wall.
// Phase and transmittance are taken at the median point of the integrand, s=tc+d*tan(mean angle).
export const LAMP_AIRLIGHT_GLSL=`
#ifdef AIR_LAMPS
uniform vec4 saltLampPos[AIR_LAMPS],saltLampColor[AIR_LAMPS],saltLampDir[AIR_LAMPS];
uniform vec4 saltLampParams;
float saltLampPhase(float g,float mu){
  float t=max(.001,1.+g*g-2.*g*mu);
  return .07957747*(1.-g*g)*inversesqrt(t)/t;
}
vec2 saltLampSpan(vec3 o,vec3 rd,vec4 pos,vec4 dir,float tScene){
  float tc=-dot(o,rd);
  vec3 c=o+rd*tc;
  float h2=1./pos.w-dot(c,c);
  if(h2<=0.)return vec2(1.,0.);
  float h=sqrt(h2);
  vec2 span=vec2(max(0.,tc-h),min(tScene,tc+h));
  if(span.y>span.x&&dir.w>0.){
    float ca=dot(o,dir.xyz),ra=dot(rd,dir.xyz),c2=dir.w*dir.w;
    // The forward half-space ca+ra*s>=0 first: the quadratic alone is the double cone, and on rays through or
    // near the apex its roots carry no reliable side information.
    if(abs(ra)>1.e-9){
      float sh=-ca/ra;
      if(ra>0.)span.x=max(span.x,sh);else span.y=min(span.y,sh);
    }else if(ca<0.)return vec2(1.,0.);
    if(span.y<=span.x)return vec2(1.,0.);
    float A=ra*ra-c2,B=ca*ra-c2*dot(o,rd),C=ca*ca-c2*dot(o,o);
    if(abs(A)<1.e-6){
      if(abs(B)>1.e-9){float r=-.5*C/B;if(B>0.)span.x=max(span.x,r);else span.y=min(span.y,r);}
      else if(C<0.)return vec2(1.,0.);
    }else{
      float disc=B*B-A*C;
      // A>0 with disc<0 is rounding on a ray through the apex (a double root), not a miss.
      if(disc>=0.||A>0.){
        float q=sqrt(max(disc,0.));
        vec2 r=vec2((-B-q)/A,(-B+q)/A);
        r=vec2(min(r.x,r.y),max(r.x,r.y));
        if(A<0.)span=vec2(max(span.x,r.x),min(span.y,r.y));
        else if(ra>0.)span.x=max(span.x,r.y);
        else span.y=min(span.y,r.x);
      }else return vec2(1.,0.);
    }
  }
  return span;
}
vec3 saltLampSegment(vec3 o,vec3 rd,vec4 pos,vec4 dir,vec4 col,float tScene,float ext){
  vec2 span=saltLampSpan(o,rd,pos,dir,tScene);
  if(span.y<=span.x)return vec3(0.);
  float tc=-dot(o,rd);
  float d=max(length(o+rd*tc),col.w);
  vec2 a=atan((span-tc)/d);
  float energy=max(0.,(a.y-a.x)/d-(span.y-span.x)*pos.w);
  float sm=tc+d*tan(.5*(a.x+a.y));
  vec3 m=o+rd*sm;
  vec3 l=m*inversesqrt(max(dot(m,m),1.e-8));
  float w=saltLampPhase(saltLampParams.y,-dot(l,rd));
  if(dir.w>0.&&saltLampParams.z>0.)w*=smoothstep(dir.w,dir.w+max((1.-dir.w)*saltLampParams.z,1.e-5),dot(l,dir.xyz));
  return col.rgb*(energy*w*exp(-ext*max(sm,0.)));
}
vec3 saltLampAirlight(vec3 eye,vec3 rd,float tScene,float sigma,float ext){
  vec3 sum=vec3(0.);
  if(sigma<=0.)return sum;
  for(int i=0;i<AIR_LAMPS;i++){
    vec4 col=saltLampColor[i];
    if(col.w>0.)sum+=saltLampSegment(eye-saltLampPos[i].xyz,rd,saltLampPos[i],saltLampDir[i],col,tScene,ext);
  }
  return sum*sigma;
}
#endif
`;
const air=`
precision highp sampler3D;
uniform sampler3D windTile;
uniform mat4 invViewProj;
uniform vec3 eyePos,saltSun,saltEnergy,hazeColor,flowWind,emitterPos;
uniform vec4 fogSettings,sourceFX;
uniform float localTime,emitterScale,airDiffuse,rayBudget;
uniform sampler2D sceneZ;
#ifdef AIR_SHADOW
 precision highp sampler2DShadow;
 uniform mat4 saltShadowVP;
 uniform sampler2DShadow saltDepth;
#endif
#ifdef ROOF_COUNT
 uniform vec4 skyWindows[ROOF_COUNT];
 uniform float roofHeight;
#endif
#ifdef AIR_SPOT
 uniform vec4 spotPos,spotColor,spotCone;
 uniform float spotPower;
#endif
varying vec2 vUV;
${VIEW_GLSL}
float sat(float v){return clamp(v,0.,1.);}
%%FILTER%%
vec3 inverseRay(vec3 dir){
  return (step(vec3(0.),dir)*2.-1.)/max(abs(dir),vec3(.000001));
}
vec2 hitBox(vec3 eye,vec3 dir,vec3 lo,vec3 hi){
  vec3 invDir=inverseRay(dir);
  vec3 a=(lo-eye)*invDir,b=(hi-eye)*invDir;
  vec3 f=max(a,b),n=min(a,b);
  return vec2(max(n.x,max(n.y,n.z)),min(f.x,min(f.y,f.z)));
}
float hg(float g,float mu){
  float t=max(.001,1.+g*g-2.*g*mu);
  return .07957747*(1.-g*g)*inversesqrt(t)/t;
}
float attenuation(float depth,vec2 plume){
  return 1.-plume.y*smoothstep(-.4,.4,depth-plume.x);
}
#ifdef SUN_SHAFTS
// Integrate only the part of a ray inside both the shadow map and the
// optional window. Inverse CDF samples have equal Beer-Lambert weights.
vec3 integral(vec3 rd,vec2 span,vec2 plume,vec3 origin,vec3 speed,float density){
  if(span.y<=span.x)return vec3(0.);
  float a=exp(-span.x*density),b=exp(-span.y*density);
  float stepT=(a-b)/float(LIGHT_STEPS);
  float T=a-.5*stepT;
  vec3 sum=vec3(0.);
  for(int i=0;i<LIGHT_STEPS;i++){
    float s=-log(max(T,1.e-12))/density;
    float power=attenuation(s,plume);
    #ifdef AIR_SHADOW
      power*=textureGrad(saltDepth,origin+speed*s,vec2(0.),vec2(0.));
    #endif
    #ifdef AIR_FILTER
      sum+=power*tintAt(eyePos+rd*s);
    #else
      sum+=power;
    #endif
    T-=stepT;
  }
  return sum*stepT;
}
vec3 skyScatter(vec3 rd,float ds,float density,vec2 plume){
  vec2 span=vec2(0.,ds);
  vec3 origin=vec3(0.),speed=vec3(0.);
  #ifdef AIR_SHADOW
    origin=(saltShadowVP*vec4(eyePos,1.)).xyz*.5+.5;
    speed=mat3(saltShadowVP)*rd*.5;
    vec2 hit=hitBox(origin,speed,vec3(0.),vec3(1.));
    span=vec2(max(0.,hit.x),min(ds,hit.y));
  #endif
  if(span.y<=span.x)return vec3(0.);
  vec3 sum=vec3(0.);
  #ifdef ROOF_COUNT
    if(saltSun.y<=.0001)return vec3(0.);
    // Intersect a world-space view ray with each sun-extruded horizontal
    // opening. The projection updates when the sun moves, without a bake.
    vec2 slope=saltSun.xz/saltSun.y;
    vec2 p=eyePos.xz+(roofHeight-eyePos.y)*slope;
    vec2 inv=inverseRay(vec3(rd.xz-rd.y*slope,rd.y)).xy;
    float h=(roofHeight-eyePos.y)*inverseRay(rd).y;
    if(rd.y>=0.)span.y=min(h,span.y);else span.x=max(h,span.x);
    for(int i=0;i<ROOF_COUNT;i++){
      vec4 w=skyWindows[i];
      vec2 a=(w.xy-p)*inv,b=(w.zw-p)*inv;
      vec2 nearT=min(a,b),farT=max(a,b);
      vec2 cut=vec2(max(span.x,max(nearT.x,nearT.y)),min(span.y,min(farT.x,farT.y)));
      sum+=integral(rd,cut,plume,origin,speed,density);
    }
  #else
    sum=integral(rd,span,plume,origin,speed,density);
  #endif
  return sum*saltEnergy*(fogSettings.y*hg(fogSettings.z,dot(rd,saltSun)));
}
#endif
#ifdef AIR_SPOT
vec3 spotScatter(vec3 rd,float ds,float density,vec2 plume){
  vec3 eye=eyePos-spotPos.xyz;
  float t=-dot(eye,rd);
  vec3 closest=eye+rd*t;
  float b2=dot(closest,closest);
  float r2=1./spotPos.w;
  if(b2>=r2)return vec3(0.);
  float d=sqrt(max(0.,r2-b2));
  vec2 hit=vec2(max(0.,t-d),min(ds,t+d));
  if(hit.y<=hit.x)return vec3(0.);
  // Sampling linearly in angle absorbs 1/(distance^2 + radius^2).
  float b=sqrt(max(.00001,b2+spotColor.w*spotColor.w));
  vec2 arcs=atan((hit-t)/b);
  float delta=(arcs.y-arcs.x)/float(SPOT_STEPS);
  float acc=0.;
  for(int i=0;i<SPOT_STEPS;i++){
    float s=t+b*tan(arcs.x+delta*(float(i)+.5));
    vec3 local=eye+rd*s;
    float d2=max(dot(local,local),.00001);
    vec3 dir=local*inversesqrt(d2);
    float gate=max(0.,1.-spotPos.w*d2);
    float beam=smoothstep(0.,1.,dot(spotCone,vec4(dir,1.)));
    acc+=gate*gate*beam*attenuation(s,plume)*exp(-density*s)*hg(.27,-dot(rd,dir));
  }
  return spotColor.rgb*(spotPower*density*acc*delta/b);
}
#endif
${LAMP_AIRLIGHT_GLSL}
vec3 mist(vec3 rd,float ds,vec2 plume,out float trans,out float front){
  float density=fogSettings.x;
  if(density<=0.){trans=1.;front=1.;return vec3(0.);}
  trans=exp(-ds*density);
  front=exp(-min(ds,plume.x)*density);
  vec3 light=hazeColor*((1.-mix(trans,front,plume.y))*airDiffuse);
  #ifdef SUN_SHAFTS
    if(fogSettings.y*rayBudget>0.&&dot(saltEnergy,vec3(1.))>0.)light+=skyScatter(rd,ds,density,plume)*rayBudget;
  #endif
  #ifdef AIR_SPOT
    if(spotPower>0.&&dot(spotColor.rgb,vec3(1.))>0.)light+=spotScatter(rd,ds,density,plume);
  #endif
  return light;
}
const mat3 twist=mat3(.8,-.6,0., .36,.48,-.8, .48,.64,.6);
// Advect two scales at different speeds. A folded burning surface creates
// bright thin fronts separated by cooler, translucent gas.
vec4 flameField(vec3 p,float phase,float burst){
  float h=max(0.,p.y);
  vec3 q=p;
  q.xz-=flowWind.xz*(.11*h+.057*h*h);
  float rise=localTime*.49;
  vec3 a=vec3(q.x*.62,q.y*.287-rise,q.z*.62);
  vec4 first=textureLod(windTile,a,0.);
  vec3 warp=first.rgb-.5;
  // Guard the second lookup with worst-case UNORM trilinear bounds.
  // Its green perturbation adds at most .41*.5 to f. The RB and RGB
  // displacements are at most .24*sqrt(.5) and .35*sqrt(.75).
  #ifdef AIR_UNORM
    float hi=warp.r+.205;
    float reach=max(.653-.286*h+hi*(.84+.524*h),.44+.18*min(h,2.76)+hi*1.16);
    if(length(q.xz+warp.gb*(.42+.41*min(3.,h)))>reach+.17){
      if(burst<=0.)return vec4(0.);
      float e=1.-exp2(-phase*4.3);
      vec3 s=p-vec3(0.,.61+.84*phase,0.);
      s.y*=1.24-.29*e;
      if(length(s+warp*(.29+1.24*e))>.654+1.23*e+1.28*hi)return vec4(0.);
    }
  #endif
  vec3 detail=twist*(a*2.39+warp*.45+vec3(rise*.1,rise*.55,0.));
  vec4 second=textureLod(windTile,detail,0.);
  float f=warp.r+.41*(second.g-.5);
  vec2 bend=warp.gb*(.42+.41*min(3.,h))+(second.rb-.5)*.24;
  float radial=length(q.xz+bend);
  float fuel=.572-.286*h-radial+f*(.84+h*.524);
  float front=1.-smoothstep(.009,.081,abs(fuel));
  float hot=smoothstep(-.05,.34,fuel);
  float shape=smoothstep(-.035,.085,p.y)*(1.-smoothstep(1.48,2.41,h));
  float wisps=.31+1.12*smoothstep(.31,.645,second.b-.43*warp.g);
  float flame=shape*sourceFX.x*(front*wisps+.235*hot);
  float heat=sat(.88-.39*h+warp.b*1.73+(second.r-.5)*1.21+hot*.31);
  float smokeRadius=.16+.18*min(h,2.76);
  float smoke=smoothstep(-.28,.19,smokeRadius-radial+f*1.16);
  smoke*=smoothstep(.1,.64,h)*(1.-smoothstep(2.46,4.42,h))*sourceFX.y;
  smoke*=.047+1.63*smoothstep(.32,.731,first.b*.58+second.r*.42);
  float afterglow=0.;
  if(burst>0.){
    float expansion=1.-exp2(-phase*4.3);
    vec3 sphere=p-vec3(0.,.61+.84*phase,0.);
    sphere.y*=1.24-.29*expansion;
    vec3 curl=warp*(.29+1.24*expansion)+(second.rgb-.5)*.35;
    float edge=.19+1.23*expansion-length(sphere+curl)+f*1.28;
    float cloud=smoothstep(-.16,.33,edge)*burst;
    float burning=cloud*(1.-smoothstep(.036,1.21,phase+f*2.18));
    heat=max(heat,burning*sat(1.03-phase*.86+warp.g*1.6));
    flame=max(flame,burning*wisps*(.19+1.35*(1.-smoothstep(.032,.42,abs(edge)))));
    smoke+=cloud*smoothstep(.11,.87,phase)*(.4+2.6*second.g);
    afterglow=burning*(1.-smoothstep(.2,.94,phase));
  }
  smoke*=1.-sat(flame*.84);
  // A precomputed density gradient breaks up the smoke's upper contours.
  float scatter=sat((first.a-.43)*3.6+(second.a-.44)*2.45);
  vec3 soot=mix(vec3(.012,.011,.01),vec3(.143,.153,.168),scatter);
  soot*=.38+.63*smoothstep(0.,3.2,h);
  soot+=vec3(.316,.066,.007)*(sourceFX.x*max(0.,1.-h*.54)*(1.-smoothstep(.31,1.23,radial))+afterglow);
  float extinction=smoke*(1.17+1.93*second.r);
  vec3 color=mix(vec3(.92,.032,.001),vec3(3.76,.66,.008),smoothstep(.06,.68,heat));
  color=mix(color,vec3(5.3,2.21,.214),smoothstep(.68,1.,heat));
  vec3 radiance=color*(flame*sourceFX.w)+vec3(1.11,.16,.012)*afterglow;
  return vec4(soot*extinction+radiance,extinction+flame*.81);
}
void main(){
  float depth=textureLod(sceneZ,SV_CLAMP(sceneZ,vUV),0.).r;
  vec4 h=invViewProj*vec4(vUV*2.-1.,depth*2.-1.,1.);
  vec3 view=h.xyz/max(.000001,h.w)-eyePos;
  float distanceToEye=max(length(view),.00001);
  vec3 rd=view/distanceToEye;
  float ds=min(distanceToEye,fogSettings.w);
  float phase=sourceFX.z;
  float burst=phase>=0.?smoothstep(0.,.12,phase)*(1.-smoothstep(1.1,3.3,phase)):0.;
  vec3 incoming=vec3(0.);
  float remaining=1.,center=0.;
  if(sourceFX.x+sourceFX.y+burst>0.){
    float invScale=1./emitterScale;
    vec3 eye=(eyePos-emitterPos)*invScale;
    float r=burst>0.?2.48:1.55;
    float top=burst>0.||sourceFX.y>0.?4.72:2.41;
    vec2 span=hitBox(eye,rd,vec3(-r,-.025,-r),vec3(r,top,r));
    span=vec2(max(0.,span.x),min(distanceToEye*invScale,span.y));
    if(span.x<span.y){
      float stepSize=(span.y-span.x)/float(PLUME_STEPS);
      float t=span.x+.5*stepSize;
      vec3 dp=rd*stepSize;
      vec3 p=eye+rd*t;
      for(int i=0;i<PLUME_STEPS;i++){
        vec4 field=flameField(p,phase,burst);
        if(field.a>0.){
          float attenuation=exp(-stepSize*field.a);
          float weight=remaining*(1.-attenuation);
          incoming+=field.rgb*(weight/max(.00001,field.a));
          center+=weight*t;
          remaining*=attenuation;
          if(remaining<.009)break;
        }
        p+=dp;t+=stepSize;
      }
    }
  }
  // Use the opacity centroid to retain light between the plume and eye.
  float front,trans;
  vec2 plume=vec2(emitterScale*center/max(.00001,1.-remaining),1.-remaining);
  vec3 total=mist(rd,ds,plume,trans,front)+incoming*front;
  #ifdef AIR_LAMPS
    total+=saltLampAirlight(eyePos,rd,distanceToEye,saltLampParams.x<0.?fogSettings.x:saltLampParams.x,fogSettings.x);
  #endif
  gl_FragColor=vec4(total*HDR_ENCODE,trans*remaining);
}
`;

function validateRoof(skylights){
  const {height,panes}=skylights;
  if(!Number.isFinite(height)||!Array.isArray(panes)||panes.length<1||panes.length>8)throw RangeError('Bad skylights');
  return panes.map((p,i)=>{
    if(p.length!==4||!p.every(Number.isFinite)||p[0]>=p[2]||p[1]>=p[3])throw RangeError('Expected [minX, minZ, maxX, maxZ]');
    for(let j=0;j<i;j++){
      const b=panes[j];
      if(p[0]<b[2]&&b[0]<p[2]&&p[1]<b[3]&&b[1]<p[3])throw RangeError('Overlapping skylights');
    }
    return new Vector4(...p)
  })
}
export class Atmosphere{
  constructor({shadow=null,lighting=null,steps=24,lightSteps=14,noise=null,size=48,seed=1821,
    position=[0,0,0],scale=1,flame=1,smoke=1,glow=1.6,density=.038,shafts=1,forward=.44,
    range=38,haze=[.127,.18,.245],wind=[.24,0,.03],diffuse=1,filter=lighting?.filter,skylights=null,
    spot=null,spotIndex=0,spotPower=1,spotSteps=14,lamps=null}={}){
    if(!(Number.isInteger(steps)&&steps>0&&steps<=128&&Number.isInteger(lightSteps)&&lightSteps>0&&lightSteps<=64&&
      Number.isInteger(spotSteps)&&spotSteps>0&&spotSteps<=64&&scale>0&&Math.abs(forward)<1&&range>0&&
      [wind,position,haze].every(v=>v.length===3&&v.every(Number.isFinite))&&Number.isFinite(scale+range)&&
      [flame,smoke,glow,density,shafts,spotPower,diffuse].every(v=>Number.isFinite(v)&&v>=0)))throw RangeError('Bad atmosphere');
    if(lamps!=null&&!(lamps instanceof LampAirlight))throw TypeError('Expected lamps from createLampAirlight');
    this.shadow=shadow||lighting?.shadow;
    if(this.shadow&&(!this.shadow.uniforms?.saltShadowVP||!this.shadow.uniforms.saltDepth))throw TypeError('Expected sun shadow uniforms');
    if(spot&&(!Number.isInteger(spotIndex)||!spot.cones?.[spotIndex]))throw RangeError('Expected a spotlight slot');
    if(filter&&typeof filter.header!=='string')throw TypeError('Expected a tintAt shader');
    const panes=skylights&&validateRoof(skylights);
    this.noise=noise||turbulenceVolume(size,seed);this.ownsNoise=!noise;
    this.position=new Vector3(...position);this.wind=new Vector3(...wind);
    this.fog=new Vector4(density,shafts,forward,range);
    this.effects=new Vector4(flame,smoke,-1,glow);
    this.uniforms={...filter?.uniforms,windTile:u(this.noise),fogSettings:u(this.fog),hazeColor:u(new Color(...haze)),flowWind:u(this.wind),
      emitterPos:u(this.position),emitterScale:u(scale),sourceFX:u(this.effects),localTime:u(0),airDiffuse:u(diffuse),rayBudget:u(1),
      saltSun:lighting?.uniforms.saltSun||u(new Vector3(0,1,0)),saltEnergy:lighting?.uniforms.saltEnergy||u(new Color(4,4,4)),
      ...(this.shadow?{saltShadowVP:this.shadow.uniforms.saltShadowVP,saltDepth:this.shadow.uniforms.saltDepth}:{}),
      ...(panes?{skyWindows:u(panes),roofHeight:u(skylights.height)}:{}),
      ...(spot?{spotPos:u(spot.positions[spotIndex]),spotColor:u(spot.colors[spotIndex]),spotCone:u(spot.cones[spotIndex]),spotPower:u(spotPower)}:{})};
    this.defines={PLUME_STEPS:steps,LIGHT_STEPS:lightSteps};
    if(this.noise.type===UnsignedByteType)this.defines.AIR_UNORM=1;
    if(this.shadow||panes||filter)this.defines.SUN_SHAFTS=1;
    if(this.shadow)this.defines.AIR_SHADOW=1;
    if(panes)this.defines.ROOF_COUNT=panes.length;
    if(spot){this.defines.AIR_SPOT=1;this.defines.SPOT_STEPS=spotSteps}
    if(filter)this.defines.AIR_FILTER=1;
    // Lamps share their uniform objects: setLamp() changes the glow without a new program.
    this.lamps=lamps;
    if(lamps){Object.assign(this.uniforms,lamps.uniforms);this.defines.AIR_LAMPS=lamps.capacity}
    this.shader=air.replace('%%FILTER%%',()=>filter?.header||'');this.start=-Infinity
  }
  get active(){return this.fog.x>0||this.effects.x>0||this.effects.y>0||this.effects.z>=0||!!this.lamps?.litIn(this)}
  trigger(time=this.uniforms.localTime.value){
    if(!Number.isFinite(time))throw RangeError('Bad event time');
    this.start=time;this.effects.z=0;return this
  }
  cancel(){this.start=-Infinity;this.effects.z=-1;return this}
  seek(time){
    if(!Number.isFinite(time))throw RangeError('Bad effect time');
    this.uniforms.localTime.value=time;
    const age=time-this.start;this.effects.z=age>=0&&age<3.3?age:-1;return this
  }
  dispose(){if(this.ownsNoise)this.noise.dispose()}
}

// ---------------------------------------------------------------------------------------------------------------------
// Closed-form lamp airlight (Salt 2.0 M3). See LAMP_AIRLIGHT_GLSL for the maths. Up to 8 lamps glow in the 1/3
// resolution veil of the LensPass, in the same pass as the atmosphere: zero raymarch steps, zero texture units,
// zero extra passes. Every setter writes preallocated vectors; nothing allocates per frame.
const LAMP_MAX=8;
// Named reads (no generic keyed load, which boxes a double on every call).
const vx=v=>v.x!==undefined?v.x:v[0],vy=v=>v.y!==undefined?v.y:v[1],vz=v=>v.z!==undefined?v.z:v[2];
const _lampP=new Vector3(),_lampD=new Vector3(),_lampC=new Color();
function readVec(out,v){
  if(v.x!==undefined){out.x=v.x;out.y=v.y;out.z=v.z}else{out.x=v[0];out.y=v[1];out.z=v[2]}
  return out
}
function readColor(out,v){
  if(typeof v==='number'){
    // A hex colour: an integer 0..0xffffff (NaN, Infinity, fractions and negatives fail (v|0)===v or the range).
    if(!((v|0)===v&&v>=0&&v<=0xffffff))throw RangeError('Bad lamp settings');
    out.setHex(v);return out
  }
  if(v.r!==undefined){out.r=v.r;out.g=v.g;out.b=v.b}else{out.r=v[0];out.g=v[1];out.b=v[2]}
  return out
}
function lampCheck(lamps,i){
  if(lamps.disposed)throw Error('LampAirlight was disposed');
  if(typeof i!=='number'||(i|0)!==i||i<0||i>=lamps.capacity)throw RangeError('Bad lamp index');
}
export class LampAirlight{
  constructor({capacity=8,density=null,anisotropy=0,softness=.25,core=.05}={}){
    if(!Number.isInteger(capacity)||capacity<1||capacity>LAMP_MAX)throw RangeError(`Expected one to ${LAMP_MAX} lamps`);
    if(density!==null&&!(Number.isFinite(density)&&density>=0))throw RangeError('Bad lamp scattering density');
    if(!(Number.isFinite(anisotropy)&&Math.abs(anisotropy)<1))throw RangeError('Bad lamp anisotropy');
    if(!(Number.isFinite(softness)&&softness>=0&&softness<=1))throw RangeError('Bad lamp cone softness');
    if(!(Number.isFinite(core)&&core>0))throw RangeError('Bad lamp core radius');
    this.capacity=capacity;this.core=core;this.disposed=false;
    const vectors=()=>Array.from({length:capacity},()=>new Vector4(0,0,0,0));
    this._pos=vectors();this._col=vectors();this._dir=vectors();
    for(const p of this._pos)p.w=1;
    // x scattering per metre (negative: follow the atmosphere density), y anisotropy, z cone softness.
    this.params=new Vector4(density??-1,anisotropy,softness,0);
    this.uniforms={saltLampPos:u(this._pos),saltLampColor:u(this._col),saltLampDir:u(this._dir),saltLampParams:u(this.params)};
    this.defines={AIR_LAMPS:capacity};
  }
  /** Lamps with light. */
  get count(){let n=0;for(let i=0;i<this.capacity;i++)if(this._col[i].w>0)n++;return n}
  /** True when a lamp glows in this atmosphere: a lit lamp and a scattering density above zero. */
  litIn(atmosphere){
    const sigma=this.params.x<0?atmosphere?.fog?.x??0:this.params.x;
    return !this.disposed&&sigma>0&&this.count>0
  }
  /**
   * One lamp. position in metres (world), linear colour, intensity in candela (as a Three point light), range in
   * metres (the glow reaches zero there). A direction and cosOuter in (0, 1) make a spot cone.
   */
  setLamp(i,position,color,intensity,range,direction=null,cosOuter=0){
    lampCheck(this,i);
    if(position==null||color==null)throw RangeError('Bad lamp settings');
    // Arrays and plain objects are copied into a scratch Vector3 or Color first, so the reads below always see
    // one type (a polymorphic load or phi of doubles boxes them).
    const P=position.isVector3?position:readVec(_lampP,position),C=color.isColor?color:readColor(_lampC,color);
    const x=P.x,y=P.y,z=P.z,r=C.r,g=C.g,b=C.b;
    // v*0===0 only for finite numbers; no builtin call (an uninlined builtin call boxes its double argument).
    if(typeof x!=='number'||typeof y!=='number'||typeof z!=='number'||typeof r!=='number'||typeof g!=='number'||
      typeof b!=='number'||typeof intensity!=='number'||typeof range!=='number'||
      !(x*0===0&&y*0===0&&z*0===0&&r*0===0&&g*0===0&&b*0===0&&intensity*0===0&&range*0===0)||
      r<0||g<0||b<0||intensity<0||range<=0)
      throw RangeError('Bad lamp settings');
    if(intensity===0||r+g+b===0)return this.clear(i);
    // Direct field writes, and only of changed values: Three's Vector4 fields are generic in V8, so every double
    // written is a new heap number. A lamp set again with the same values each frame allocates nothing.
    const d=this._dir[i],p=this._pos[i],c=this._col[i];
    if(direction==null){if(d.x!==0)d.x=0;if(d.y!==0)d.y=0;if(d.z!==0)d.z=0;if(d.w!==0)d.w=0}
    else{
      const D=direction.isVector3?direction:readVec(_lampD,direction);
      const dx=D.x,dy=D.y,dz=D.z;
      const len=(dx*dx+dy*dy+dz*dz)**.5;
      if(!(len>0&&len*0===0)||!(cosOuter>0&&cosOuter<1))throw RangeError('A spot lamp needs a direction and cosOuter in (0, 1)');
      const nx=dx/len,ny=dy/len,nz=dz/len;
      if(d.x!==nx)d.x=nx;if(d.y!==ny)d.y=ny;if(d.z!==nz)d.z=nz;if(d.w!==cosOuter)d.w=cosOuter;
    }
    const w=1/(range*range);
    // A range of 1e-200 or 1e200 passes the checks above, but its window 1/range^2 is Infinity or 0.
    if(!(w>0&&w*0===0))throw RangeError('Bad lamp range');
    const lr=r*intensity,lg=g*intensity,lb=b*intensity,core=this.core;
    if(p.x!==x)p.x=x;if(p.y!==y)p.y=y;if(p.z!==z)p.z=z;if(p.w!==w)p.w=w;
    if(c.x!==lr)c.x=lr;if(c.y!==lg)c.y=lg;if(c.z!==lb)c.z=lb;if(c.w!==core)c.w=core;
    return this
  }
  /**
   * Set lamps 0..n-1 from a list ({position, color, intensity, range, direction?, cosOuter?}) and clear the rest.
   * A setup call; per frame use setLamp with a Vector3 and a Color (no allocation).
   */
  setLamps(list){
    if(this.disposed)throw Error('LampAirlight was disposed');
    if(!list||!(list.length<=this.capacity))throw RangeError(`Expected at most ${this.capacity} lamps`);
    for(let i=0;i<this.capacity;i++){
      const l=list[i];
      if(i<list.length&&l)this.setLamp(i,l.position,l.color,l.intensity??1,l.range??l.radius,l.direction??null,l.cosOuter??0);
      else this.clear(i);
    }
    return this
  }
  clear(i){lampCheck(this,i);this._col[i].set(0,0,0,0);this._dir[i].set(0,0,0,0);return this}
  /**
   * Add the lamps to the atmosphere of an existing LensPass (lens.air, lens.volumes). Rebuilds that one program.
   * Returns a function that takes them out again (true when it did).
   */
  install(lens){
    if(this.disposed)throw Error('LampAirlight was disposed');
    const air=lens?.air,mat=lens?.volumes;
    if(!air||!mat?.isShaderMaterial)throw TypeError('LampAirlight.install expects a LensPass with an atmosphere');
    if(air.lamps&&air.lamps!==this)throw Error('The atmosphere already has other lamps');
    if(!String(mat.fragmentShader).includes('saltLampAirlight'))throw Error('The lens atmosphere shader has no lamp airlight');
    if(mat.defines?.AIR_LAMPS===this.capacity&&mat.uniforms.saltLampPos?.value===this._pos){air.lamps=this;return ()=>false}
    if(mat.uniforms.saltLampPos)throw Error('The lens atmosphere already reads other lamps');
    Object.assign(mat.uniforms,this.uniforms);
    mat.defines={...mat.defines,AIR_LAMPS:this.capacity};
    mat.needsUpdate=true;air.lamps=this;
    return ()=>{
      if(air.lamps!==this||mat.uniforms.saltLampPos?.value!==this._pos)return false;
      for(const key of Object.keys(this.uniforms))delete mat.uniforms[key];
      const {AIR_LAMPS,...rest}=mat.defines;mat.defines=rest;
      mat.needsUpdate=true;air.lamps=null;
      return true
    }
  }
  dispose(){if(this.disposed)return;for(let i=0;i<this.capacity;i++)this.clear(i);this.disposed=true}
}
export function createLampAirlight(options){return new LampAirlight(options)}

// CPU mirror of saltLampAirlight, line for line (tests and tools). eye and rd are world vectors, rd unit length.
// Returns out, an [r, g, b] array (linear radiance before exposure).
export function lampAirlightCPU(lamps,eye,rd,tScene,sigma,ext=0,out=[0,0,0]){
  out[0]=out[1]=out[2]=0;
  if(!(sigma>0))return out;
  const g=lamps.params.y,soft=lamps.params.z,dx=vx(rd),dy=vy(rd),dz=vz(rd),ex=vx(eye),ey=vy(eye),ez=vz(eye);
  for(let i=0;i<lamps.capacity;i++){
    const col=lamps._col[i];
    if(!(col.w>0))continue;
    const pos=lamps._pos[i],dir=lamps._dir[i];
    const ox=ex-pos.x,oy=ey-pos.y,oz=ez-pos.z;
    // saltLampSpan, inlined (a call with double arguments would box them).
    const tc=-(ox*dx+oy*dy+oz*dz),qx=ox+dx*tc,qy=oy+dy*tc,qz=oz+dz*tc;
    const h2=1/pos.w-(qx*qx+qy*qy+qz*qz);
    if(h2<=0)continue;
    const h=Math.sqrt(h2);
    let s0=Math.max(0,tc-h),s1=Math.min(tScene,tc+h);
    if(s1>s0&&dir.w>0){
      const ca=ox*dir.x+oy*dir.y+oz*dir.z,ra=dx*dir.x+dy*dir.y+dz*dir.z,c2=dir.w*dir.w;
      if(Math.abs(ra)>1e-9){
        const sh=-ca/ra;
        if(ra>0)s0=Math.max(s0,sh);else s1=Math.min(s1,sh);
      }else if(ca<0)continue;
      if(s1<=s0)continue;
      const A=ra*ra-c2,B=ca*ra-c2*(ox*dx+oy*dy+oz*dz),C=ca*ca-c2*(ox*ox+oy*oy+oz*oz);
      if(Math.abs(A)<1e-6){
        if(Math.abs(B)>1e-9){const r=-.5*C/B;if(B>0)s0=Math.max(s0,r);else s1=Math.min(s1,r)}
        else if(C<0)continue;
      }else{
        const disc=B*B-A*C;
        if(disc>=0||A>0){
          const q=Math.sqrt(Math.max(disc,0)),ra0=(-B-q)/A,rb0=(-B+q)/A,lo=Math.min(ra0,rb0),hi=Math.max(ra0,rb0);
          if(A<0){s0=Math.max(s0,lo);s1=Math.min(s1,hi)}else if(ra>0)s0=Math.max(s0,hi);else s1=Math.min(s1,lo);
        }else continue;
      }
    }
    if(s1<=s0)continue;
    const d=Math.max(Math.sqrt(qx*qx+qy*qy+qz*qz),col.w);
    const a0=Math.atan((s0-tc)/d),a1=Math.atan((s1-tc)/d);
    const energy=Math.max(0,(a1-a0)/d-(s1-s0)*pos.w);
    const sm=tc+d*Math.tan(.5*(a0+a1));
    let mx=ox+dx*sm,my=oy+dy*sm,mz=oz+dz*sm;
    const il=1/Math.sqrt(Math.max(mx*mx+my*my+mz*mz,1e-8));mx*=il;my*=il;mz*=il;
    const mu=-(mx*dx+my*dy+mz*dz),t=Math.max(.001,1+g*g-2*g*mu);
    let w=.07957747*(1-g*g)/(Math.sqrt(t)*t);
    if(dir.w>0&&soft>0){
      const e=Math.min(Math.max((mx*dir.x+my*dir.y+mz*dir.z-dir.w)/Math.max((1-dir.w)*soft,1e-5),0),1);
      w*=e*e*(3-2*e);
    }
    const k=energy*w*Math.exp(-ext*Math.max(sm,0))*sigma;
    out[0]+=col.x*k;out[1]+=col.y*k;out[2]+=col.z*k;
  }
  return out
}
