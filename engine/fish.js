// Procedural fish in a length-normalized local frame. +X nose, +Y dorsal.
// The profile, fins and socket all use the same cross section, including at LOD changes.
import {BufferGeometry,Float32BufferAttribute,Int16BufferAttribute,Uint16BufferAttribute} from 'three';
import {TAU,clamp,lerp,smooth} from './math.js';

const {sin,cos,abs,max,sqrt}=Math;
// x, top, bottom, half-width. A shallow caudal peduncle meets the fork inside the fan.
const form=[
  [-.322, .005, .005,0],[-.305,.026,-.018,.011],[-.266,.034,-.025,.016],
  [-.202,.047,-.039,.024],[-.147,.071,-.059,.038],[-.064,.101,-.087,.059],
  [ .044,.129,-.115,.078],[.139,.137,-.127,.088],[.216,.135,-.124,.090],
  [ .282,.125,-.109,.086],[.338,.106,-.093,.079],[.390,.079,-.078,.069],
  [ .440,.049,-.059,.053],[.476,.023,-.043,.036],[.495,.004,-.031,.021],
  [ .502,-.015,-.015,0]
];
function section(x,k){
  let j=0;
  while(j<form.length-2&&form[j+1][0]<x)j++;
  const a=form[j],b=form[j+1],p=form[j-1]||a,q=form[j+2]||b;
  const dx=b[0]-a[0],t=clamp((x-a[0])/dx),v=1-t;
  const u=(b[k]-p[k])/(b[0]-p[0]),w=(q[k]-a[k])/(q[0]-a[0]);
  return lerp(a[k],b[k],t*t*(3-2*t))+t*v*dx*(u*v-w*t)
}
function contour(x,y){
  const high=section(x,1),low=section(x,2),s=clamp((2*y-high-low)/max(.0001,high-low),-1,1);
  return section(x,3)*sqrt(1-s*s)*(1-.11*s*s)
}

function surface(){
  const p=[],m=[],faces=[];
  function vertex(x,y,z,part,u=0,v=0){
    p.push(x,y,z);
    m.push(Math.round(65535*part/8),Math.round(65535*clamp(u)),Math.round(65535*clamp(v)));
    return p.length/3-1
  }
  function strip(a,b,closed=false){
    const n=max(a.length,b.length);
    for(let i=0;i<n-(closed?0:1);i++){
      const j=(i+1)%n,l=a[i]??a[0],r=b[i]??b[0],ll=a[j]??a[0],rr=b[j]??b[0];
      if(l!==ll)faces.push(l,ll,r);
      if(r!==rr)faces.push(ll,rr,r)
    }
  }
  // Swing rays from root to the shaped perimeter. Keep the two end rays distinct.
  function fan(part,rays,steps,shape){
    let last;
    for(let j=0;j<=steps;j++){
      const row=[],v=j/steps;
      for(let i=0;i<=rays;i++){
        const u=i/rays;
        row.push(vertex(...shape(u,v),part,u,v))
      }
      if(last)strip(last,row);
      last=row
    }
  }
  function finish(){
    const g=new BufferGeometry();
    g.setIndex(faces);g.setAttribute('position',new Float32BufferAttribute(p,3));
    g.setAttribute('mark',new Uint16BufferAttribute(m,3,true));
    g.computeVertexNormals();
    const normals=Int16Array.from(g.attributes.normal.array,n=>Math.round(32767*n));
    g.setAttribute('normal',new Int16BufferAttribute(normals,3,true));
    return g
  }
  return {vertex,strip,fan,finish}
}

export function fishShape(tier){
  const close=tier===0,far=tier===2;
  const g=surface(),n=close?28:far?4:10;
  const stations=far?[-.322,-.258,-.052,.206,.389,.502]:form.map(v=>v[0]);
  let last;
  for(let i=0;i<stations.length;i++){
    const steps=i&&close?3:1;
    for(let k=1;k<=steps;k++){
      const row=[],x=i?lerp(stations[i-1],stations[i],k/steps):stations[i];
      const top=section(x,1),bottom=section(x,2),width=section(x,3);
      if(!width)row.push(g.vertex(x,top,0,0));
      else for(let j=0;j<n;j++){
        const a=TAU*j/n,h=cos(a);
        row.push(g.vertex(x,lerp(bottom,top,.5+.5*h),width*sin(a)*(1-.11*h*h),0))
      }
      if(last)g.strip(last,row,true);
      last=row
    }
  }

  // First spines, soft dorsal rays, anal fin and a forked, slightly asymmetric caudal fan.
  g.fan(1,close?46:far?3:9,close?5:1,(u,v)=>{
    const x=.219-.423*u;
    const crest=.038+.076*sin(Math.PI*Math.min(1,u*2.7))**1.25+.026*sin(Math.PI*u);
    const reach=.87*crest*(1-.5*u)*(.16+.84*sin(Math.PI*u)**.38);
    const ray=close ? .0029*(.73+.27*cos(u*21))*cos(23*TAU*u)*v*v*v : 0;
    return [x-v*(.026+.084*(1-u)**1.4),section(x,1)-.012+v*(reach+.012)+ray,.009*sin(3.2*u)*v*v]
  });
  g.fan(2,close?14:far?2:5,close?4:1,(u,v)=>{
    const x=.018-.206*u;
    return [x-v*(.047+.037*(1-u)),section(x,2)+.012-v*(.022+.061*sin(Math.PI*u)**.57*(1-.72*u)),.004*v*sin(5*u)]
  });
  g.fan(3,close?52:far?4:12,close?6:1,(u,v)=>{
    const r=2*u-1,w=abs(r);
    const tip=-.374-.161*w**1.48+.044*smooth(.877,1.017,w);
    const ray=close ? .0012*v*v*cos(26*TAU*u) : 0;
    return [lerp(-.277+.008*w,tip,v)+ray,.004+r*lerp(.024,.159-.008*(1-r)-.008*smooth(.929,1,w),v),.014*v*v*sin(4*r)]
  });
  if(!far)for(const side of [-1,1]){
    g.fan(4,close?14:4,close?5:1,(u,v)=>{
      const x=.175+.019*u,y=.018-.041*u;
      const endX=-.061+.12*u*u,endY=.013-.096*u**.86;
      return [lerp(x,endX,v),lerp(y,endY,v)-.008*sin(Math.PI*v),
        side*(contour(x,y)-.004+v*(.059+.023*sin(u*3.1)))]
    });
    g.fan(5,close?9:3,close?3:1,(u,v)=>{
      const x=.159-.061*u,y=-.112+.007*u;
      return [x-v*(.138-.083*u),y-v*(.067-.018*u),side*(.018+v*(.044+.008*u))]
    });
    // The cornea follows the actual head profile. The outermost ring sinks into the skin.
    const rings=close?[0,.22,.46,.60,.78,.88,.95,1]:[0,.82,1],segments=close?26:9;
    let prev;
    for(const r of rings){
      const row=[];
      for(let j=0;j<(r?segments:1);j++){
        const a=j*TAU/segments,dx=r*cos(a),dy=r*sin(a)*side;
        const x=.361+.035*dx,y=.024+.036*dy;
        const cap=.0178*sqrt(1-r*r)+.0035*Math.exp(-((r-.91)**2)*460)-.002;
        row.push(g.vertex(x,y,side*(contour(x,y)+cap),6,.5+.5*dx,.5+.5*dy))
      }
      if(prev)g.strip(prev,row,true);
      prev=row
    }
  }
  if(close){
    // Separate beveled lip rolls, dark commissure and a curved operculum margin.
    for(const side of [-1,1]){
      g.fan(7,22,6,(u,v)=>{
        const s=u*2-1,w=abs(s),a=v*Math.PI;
        const x=.501-.067*w**1.42,thickness=.009*(1-.85*w);
        const y=-.015-.017*w+.007*w*w+side*thickness*v;
        return [x+(.0036+sin(a)*.003)*(1-w),y,
          Math.sign(s)*(contour(x,y)+.002+.003*sin(a))*Math.min(1,10*w)]
      });
      g.fan(8,24,4,(u,v)=>{
        const y=-.107+.209*u;
        const x=.217+.061*(2*u-1)**2+.013*sin(5*u)+.017*v;
        return [x,y,side*(contour(x,y)-.002+.008*sin(v*2.54))]
      })
    }
  }
  return g.finish()
}

export function wakeShape(){
  const g=surface();
  for(const sign of [-1,1])g.fan(0,14,1,(u,v)=>[u,v-.5,sign]);
  return g.finish()
}

// The direct vertex path and the optional GPU pose pass use the very same
// orbit. FishSchool.pose mirrors these equations for a single gameplay probe.
const motionUniforms=`
uniform vec4 course,clockPhase,form,formRate;
uniform vec2 taper;
uniform vec4 source[3];
uniform vec3 force,forceRate;
const float tau=6.28318530718;`;
const solve=`
  float radius=course.x,scale=course.y*(.76+.48*schoolA.w);
  float w=course.z,drift=clockPhase.y+tau*schoolB.z;
  float wave=sin(drift),swell=cos(drift);
  float phi=clockPhase.x+tau*schoolA.x+.021*wave*course.w;
  float s=sin(phi),c=cos(phi),s2=2.*s*c,c2=c*c-s*s;
  vec2 lane=schoolA.yz*2.-1.+vec2(.085*wave,.075*swell);
  float r=1.+form.x*lane.x+taper.x*lane.y;
  vec3 harmonic=vec3(form.z*s2,form.w*s2,form.z*c2);
  vec3 radial=vec3(s,0.,c);
  vec3 p=radius*(radial*r+vec3(0.,lane.y*form.y,0.)+harmonic);
  vec3 tangent=vec3(c*r+2.*form.z*c2,2.*form.w*c2,-s*r-2.*form.z*s2);
  vec3 acceleration=-radial*r-4.*harmonic;
  float dw=w*2.7,angleRate=w+.021*dw*swell*course.w;
  vec3 velocity=tangent*angleRate;
  velocity+=radial*(formRate.x*lane.x+.085*dw*swell*form.x+taper.y*lane.y-.075*dw*wave*taper.x);
  velocity.y+=formRate.y*lane.y-.075*dw*wave*form.y;
  velocity=radius*(velocity+vec3(formRate.z*s2,formRate.w*s2,formRate.z*c2));
  float alarm=0.;
  for(int i=0;i<3;i++){
    if(force[i]>0.){
      vec3 delta=p-source[i].xyz;
      float reach=source[i].w,core=.0625*reach;
      float d2=dot(delta,delta)+core*core;
      if(d2>=reach*reach)continue;
      float d=sqrt(d2),q=1.-d/reach,speed=dot(velocity,delta)/d;
      float k=2.65*q*q*force[i],dk=2.65*q*(q*forceRate[i]-2.*speed/reach*force[i]);
      vec3 radialRate=vec3(c,0.,-s)*angleRate;
      float hand=schoolB.x<.5?-.34:.34;
      float shift=.66*dot(delta,radial)+hand*d;
      float change=.66*(dot(velocity,radial)+dot(delta,radialRate))+hand*speed;
      vec3 driftOffset=shift*radial+vec3(0.,.66*delta.y,0.);
      vec3 turn=change*radial+shift*radialRate+vec3(0.,.66*velocity.y,0.);
      p+=driftOffset*k;
      velocity+=k*turn+dk*driftOffset;
      alarm+=q*force[i];
    }
  }
  vec3 forward=normalize(velocity+.000001*tangent);
  vec3 side=normalize(vec3(-forward.z,0.,forward.x)+vec3(0.,0.,.000001));
  vec3 up=cross(side,forward);
  float curvature=dot(acceleration,side)/max(.15,dot(tangent,tangent));
  float bank=clamp(.24*curvature+.066*wave+.33*dot(tangent,side),-.57,.57);
  float roll=sin(bank),level=cos(bank);
  mat3 frame=mat3(forward,up*level+side*roll,side*level-up*roll);
  float beat=clockPhase.z*(.8125+.0625*floor(6.99*schoolB.w))+tau*schoolB.y+.25*swell;
  float drive=.173+.024*schoolA.w+.066*clamp(alarm,0.,1.);
  float bend=clamp(.44*curvature*scale/radius+.28*dot(tangent,side),-.28,.28);`;

// One fragment per animal. Full float attachments keep position, direction
// and phase in sync at close range. No history or CPU readback is needed.
export const poseFragment=`
${motionUniforms}
uniform highp usampler2D starts;
layout(location=0) out vec4 offset;
layout(location=1) out vec4 velocityState;
layout(location=2) out vec4 bendState;
void main(){
  ivec2 cell=ivec2(gl_FragCoord.xy);
  cell.x*=2;
  vec4 schoolA=vec4(texelFetch(starts,cell,0))*(1./65535.);
  vec4 schoolB=vec4(texelFetch(starts,cell+ivec2(1,0),0))*(1./65535.);
  ${solve}
  offset=vec4(p,scale);
  velocityState=vec4(forward,beat);
  bendState=vec4(bank,bend,drive,schoolB.x);
}`;

export const swimVertex=`
attribute vec3 mark;
varying vec3 vWorld,vNormal,vRest,vMark;
varying vec2 vVariation;
${motionUniforms}
#ifdef SECTOR_SIZE
  uniform sampler2D pose0,pose1,pose2;
  uniform vec4 block[SECTORS];
  uniform mat4 projectView;
  uniform mat3 worldNormal;
  #ifdef WAKE
    flat varying float trailPower;
  #elif defined(COVERAGE)
    flat varying vec2 maskRange;
  #endif
#else
  attribute vec4 schoolA,schoolB;
#endif
void main(){
#ifdef SECTOR_SIZE
  int band=gl_InstanceID/SECTOR_SIZE;
  int laneIndex=gl_InstanceID-band*SECTOR_SIZE;
  vec4 descriptor=block[band];
  if(laneIndex>=int(descriptor.y)){gl_Position=vec4(3.,3.,3.,1.);return;}
  int id=int(descriptor.x)+laneIndex;
  ivec2 cell=ivec2(id&127,id>>7);
  #ifdef WAKE
    trailPower=descriptor.z;
  #elif defined(COVERAGE)
    maskRange=descriptor.zw;
  #endif
  vec4 a=texelFetch(pose0,cell,0),b=texelFetch(pose1,cell,0),c=texelFetch(pose2,cell,0);
  vec3 p=a.xyz,forward=b.xyz;
  vec4 schoolB=vec4(c.w,0.,0.,0.);
  float scale=a.w,beat=b.w,bank=c.x,bend=c.y,drive=c.z;
  vec3 side=normalize(vec3(-forward.z,0.,forward.x)+vec3(0.,0.,.000001));
  vec3 up=cross(side,forward);
  float roll=sin(bank),level=cos(bank);
  mat3 frame=mat3(forward,up*level+side*roll,side*level-up*roll);
#else
  ${solve}
#endif
  vec3 local=position,n=normal;
  #ifdef WAKE
    // Two counter-rotating filaments, trailing the caudal tips. First-order
    // circular arc and delayed tail phase, not a velocity-field simulation.
    float age=position.x,tip=position.z;
    float lag=beat-3.85-age*6.;
    float width=(.011+.063*age)*position.y;
    local.x=-.493-1.6*age;
    local.y=tip*(.117+.055*age*sin(lag))+.013*age+width;
    local.z=drive*.60*sin(lag)+bend*local.x*local.x+tip*(age*.15+width);
    vMark=vec3(age,position.y,tip);
  #else
    vMark=vec3(floor(mark.x*8.+.5),mark.yz);
    if(vMark.x==4.){
      float flap=sin(beat*.5+.7*sign(local.z));
      local.z+=sign(local.z)*vMark.z*(flap*.038-.015);
      local.y+=vMark.z*.035*cos(beat*.5);
      n.z+=.28*flap*n.x;
    }
    if(vMark.x==1.||vMark.x==2.)local.z+=.012*vMark.z*sin(beat-3.*mark.y);
    // A traveling wave and its spatial derivative. Turn curvature and fin lag
    // both affect the spine. Rotate the section and its normal together.
    float x=max(.0,.24-position.x),phase=beat-5.3*x;
    float sn=sin(phase),cs=cos(phase);
    float swing=drive*sn*(1.+.21*cs)+bend;
    float slope=x*(5.3*x*drive*(cs+.21*(cs*cs-sn*sn))-2.*swing);
    float shift=x*x*swing+.006*sin(beat+.45);
    mat2 steer=mat2(1.,slope,-slope,1.)*inversesqrt(1.+slope*slope);
    local.xz=vec2(position.x+.025*x*x*sn*sn,shift)+steer*vec2(0.,local.z);
    n.xz=steer*n.xz;
  #endif
  vRest=position;
  vVariation=vec2(schoolB.x,clockPhase.w);
  vec4 world=modelMatrix*vec4(p+frame*local*scale,1.);
  vWorld=world.xyz;
  #ifdef SECTOR_SIZE
    vNormal=worldNormal*(frame*n);
    gl_Position=projectView*world;
  #else
    vNormal=transpose(mat3(viewMatrix))*(normalMatrix*(frame*n));
    gl_Position=projectionMatrix*(viewMatrix*world);
  #endif
}`;

export const wakeFragment=`
varying vec3 vMark,vWorld;
uniform float turbidity;
#ifdef SECTOR_SIZE
  flat varying float trailPower;
#else
  uniform float trailPower;
#endif
void main(){
  float l=1.-abs(2.*vMark.y),t=vMark.x;
  float opacity=trailPower*l*l*(1.-t)*(1.-t)*smoothstep(0.,.075,t);
  gl_FragColor=vec4(.34,.85,1.,opacity*exp(-2.*turbidity*length(vWorld-cameraPosition)));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export const fishFragment=`
varying vec3 vWorld,vNormal,vRest,vMark;
varying vec2 vVariation;
uniform vec3 sun,backColor,stripeColor,finColor,haze;
uniform float turbidity,lightPower,caustics;
#ifdef COVERAGE
  #ifdef SECTOR_SIZE
    flat varying vec2 maskRange;
  #else
    uniform vec2 maskRange;
  #endif
#endif
const float tau=6.28318530718;
float ink(float center,float blur,float x){return 1.-smoothstep(max(.0,center-blur),center+blur,abs(x));}
float hash21(vec2 v){
  vec3 p=fract(vec3(v.xyx)*vec3(.1031,.1030,.0973));
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
void main(){
  #ifdef COVERAGE
  if(maskRange.x>0.||maskRange.y<1.){
    float d=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
    if(d<maskRange.x||d>=maskRange.y)discard;
  }
  #endif
  vec3 delta=cameraPosition-vWorld;
  float distanceToEye=length(delta);
  vec3 V=delta/max(.0001,distanceToEye),N=normalize(vNormal);
  if(dot(N,V)<0.)N=-N;
  vec3 H=normalize(V+sun);
  float viewDot=max(.0,dot(N,V)),sunDot=max(.0,dot(N,sun)),spec=max(.0,dot(H,N));
  float fresnel=pow(1.-viewDot,3.);
  float var=vVariation.x,time=vVariation.y;
  float x=vRest.x,y=vRest.y;
  float lat=y-.007-.015*sin(8.*x+.25);
  float part=vMark.x;
  vec2 uv=vMark.yz;
  float stripe=ink(.017+.012*smoothstep(-.28,.12,-x),.003,lat);
  float deep=smoothstep(-.028,.051,lat);
  vec3 blue=backColor*vec3(.39+.37*var,.52+.29*var,.91-.22*var);
  vec3 pearl=mix(vec3(.61,.74,.77),vec3(.056,.25,.37),smoothstep(-.106,-.009,lat));
  vec3 pigment=mix(pearl,blue,deep)*(1.-.81*smoothstep(.032,.119,lat));
  vec3 gold=stripeColor*vec3(.90+var*.23,.61+var*.32,.32+var*.27);
  float glaze=.23,shininess=74.;
  float lightMask=1.;
  vec3 emission=vec3(0.);
  #if LEVEL==0
    float px=max(.00005,max(fwidth(x),fwidth(y)));
  #endif
  if(part<.5||part>7.5){
    // A cool dorsal cap, a discontinuous gold lateral stripe, silvery countershading.
    stripe*=1.-smoothstep(.275,.35,x);
    pigment=mix(pigment,gold,.97*stripe);
    pigment+=vec3(.047,.16,.17)*ink(.003,.002,lat+.034)*smoothstep(.27,.46,.5-x);
    float operculum=x-.217-.061*pow(abs((y+.0025)*9.57),2.)-.013*sin(5.*((y+.107)/.209));
    pigment*=1.-.72*ink(.004,.003,operculum);
    pigment+=vec3(.059,.088,.087)*ink(.007,.005,operculum-.012);
    float eye=length(vec2(x-.361,y-.024));
    pigment*=.16+.84*smoothstep(.032,.055,eye);
    pigment*=1.-.66*ink(.024,.018,lat)*smoothstep(.23,.36,x);
    #if LEVEL==0
      float cheek=smoothstep(.20,.29,x)*(1.-smoothstep(.40,.48,x));
      pigment=mix(pigment,pigment*vec3(1.67,.82,.73),cheek*(1.-smoothstep(-.074,.020,y)));
      float snout=.5+.5*sin(x*91.+15.*y);
      pigment+=vec3(.003,.022,.032)*snout*cheek;
      vec2 freckles=vec2(67.*x,70.*y);
      float grainHead=hash21(floor(freckles)+floor(39.*var));
      vec2 offset=.18+.64*vec2(hash21(floor(freckles)-12.),hash21(floor(freckles)+4.));
      float fleck=ink(.06+.146*grainHead,.045+px*21.,length(fract(freckles)-offset));
      pigment+=vec3(.043,.235,.189)*fleck*grainHead*grainHead*cheek*smoothstep(.042,.07,eye);
      float arc=length(vec2((x-.378)*.69,(y-.021)*1.13));
      float mask=smoothstep(.23,.32,x)*(1.-smoothstep(.37,.45,x));
      pigment+=vec3(.006,.138,.222)*mask*ink(.002,.0008+px,arc-.058-.006*sin(34.*x+51.*y));
      pigment*=1.-.31*mask*ink(.003,.001+px,arc-.064-.006*sin(34.*x+51.*y));
      pigment*=1.-.61*ink(.013,.035,length(vec2((x-.135)*.51,y+.027-.13*(x-.15))));
      float mouth=y+.015+.010*smoothstep(.0,.06,.501-x);
      float jaw=smoothstep(.427,.455,x)*ink(.0019,px+.001,mouth);
      pigment=mix(pigment,vec3(.027,.011,.012),jaw);
      pigment*=1.-.8*ink(.005,.0015+px,length(vec2(x-.439,(y-.011)*1.48)));
      if(part>7.5)pigment*=.76+.39*uv.y;
      // Among the two rows of overlapping ellipses select the forwardmost
      // scale covering this point. Its crescent ends on the adjacent row.
      vec2 tile=vec2((x-.51*y*y+.009*sin(18.*y))*65.,(y-.009*sin(10.*x)+.003*cos(33.*y))*53.);
      float footprint=max(fwidth(tile.x),fwidth(tile.y));
      float scaleMask=(1.-smoothstep(.24,.74,footprint))*smoothstep(-.30,-.20,x)*
        (1.-smoothstep(-.005,.014,operculum));
      vec2 row=floor(tile.y)+vec2(0.,1.),dy=tile.y-row,shift=.5*mod(row,2.);
      vec2 rim=tile.x+.98*sqrt(max(vec2(0.),1.-dy*dy));
      vec2 center=floor(rim-shift)+shift;
      vec2 id=center.x>center.y?vec2(center.x,row.x):vec2(center.y,row.y);
      float grain=hash21(id+floor(39.*var));
      vec2 cell=tile-id;
      float curve=center.x>center.y?rim.x-center.x:rim.y-center.y;
      float seam=ink(.033,.035+.36*footprint,curve);
      float flash=ink(.055,.05+.34*footprint,curve-.109)*smoothstep(-.49,.21,cell.y);
      float face=.82+.38*grain-.36*seam+.086*cell.y;
      pigment*=mix(1.,face,scaleMask);
      pigment+=scaleMask*vec3(.047,.19,.28)*flash*(.18+1.2*grain);
      glaze+=scaleMask*(.32*flash+.31*(grain-.5));
      spec=clamp(spec+scaleMask*(.004*grain+.008*cell.y-.012*seam),0.,1.);
      shininess+=scaleMask*(grain-.5)*67.;
      emission+=vec3(.012,.097,.128)*scaleMask*grain*grain*smoothstep(.022,.067,lat);
      // Fine blue photic line and spotted dorsal scales.
      float dotMask=ink(.002,.0008+px,lat-.039)*(1.-smoothstep(.23,.29,x));
      emission+=vec3(.008,.165,.31)*dotMask;
      vec2 d=vec2(x*19.+.04*sin(41.*y),lat*28.);
      d.x+=.5*mod(floor(d.y),2.);
      float spot=ink(.133,.033+px*15.,length(fract(d)-.5));
      float dorsal=spot*smoothstep(.036,.054,lat)*(1.-smoothstep(.19,.28,x));
      pigment=mix(pigment,vec3(.007,.027,.039),.94*dorsal);
    #elif LEVEL==2
      pigment*=.16+.84*smoothstep(.029,.045,eye);
    #endif
  }else if(part<5.5){
    float tail=part==3.?1.:0.,wing=part==4.?1.:0.;
    float ribs=part==3.?26.:part==1.?23.:13.;
    float u=uv.x,v=uv.y;
    float margin=smoothstep(.92,.99,v);
    float tip=1.-smoothstep(.0,.12,min(u,1.-u));
    float ray=.5;
    #if LEVEL==0
      float phase=(u+.009*v*v*sin(u*13.+var)+.0018*sin(41.*u))*ribs;
      float fade=1.-smoothstep(.17,.6,fwidth(phase));
      ray=mix(.43,pow(.5+.5*cos(tau*phase),3.)+.18*v*v*pow(.5+.5*cos(2.*tau*phase),3.),fade);
    #endif
    float band=ink(.045,.018,v-.84+.045*sin(u*7.));
    pigment=mix(finColor,gold,.095+.41*ray+.29*tip);
    pigment=mix(pigment,vec3(.06,.17,.22),(.27+.66*wing)*(1.-ray)*(1.-tip));
    pigment*=.33+.47*ray+.29*tip+.24*tail;
    pigment=mix(pigment,blue*.15,(.46+.47*tail-.4*wing)*band);
    pigment=mix(pigment,vec3(.36,.56,.58),margin*(.38+.32*ray));
    glaze=.058;
    emission=pigment*(.065+.19*abs(dot(N,sun)));
  }else if(part<6.5){
    vec2 iris=2.*uv-1.;
    float d=length(iris),pupil=length((iris-vec2(.056,.013))*vec2(.95,1.04));
    float f=.5;
    #if LEVEL==0
      float angle=atan(iris.y,iris.x);
      f+=.31*sin(angle*41.+3.*sin(13.*angle)+7.*d)+.14*sin(angle*82.+4.*d);
    #endif
    pigment=mix(vec3(.088,.032,.009),vec3(.74,.37,.056),f);
    pigment=mix(pigment,vec3(.26,.39,.39),smoothstep(.64,.83,d));
    pigment=mix(pigment,vec3(.005,.011,.019),smoothstep(.77,.85,d));
    pigment+=vec3(.42,.21,.07)*ink(.024,.018,pupil-.54);
    pigment=mix(vec3(.001,.002,.003),pigment,smoothstep(.50,.525,pupil));
    glaze=.54;shininess=295.;
    lightMask=.18;
    emission=vec3(.038,.095,.135)*smoothstep(.02,.74,iris.y)*(1.-smoothstep(.65,.89,d));
    emission+=vec3(1.17,1.31,1.36)*ink(.082,.045,length(iris-vec2(-.21,.29)));
  }else{
    pigment=mix(vec3(.007,.003,.006),vec3(.31,.18,.119),smoothstep(.21,.76,uv.y));
    glaze=.046;
  }
  float lightBand=1.;
  #if LEVEL<2
    vec2 flow=vWorld.xz+vWorld.y*vec2(.37,.12);
    float a=sin(4.5*flow.x+time+sin(7.*flow.y-time));
    float b=sin(6.*flow.y-time+.71*sin(8.*flow.x+time));
    lightBand+=caustics*(.42*ink(.024,.18,a+b)+.14*(a+b));
  #endif
  vec3 ambient=vec3(.096,.19,.26)+vec3(.044,.075,.087)*N.y;
  vec3 direct=vec3(.95,.98,.89)*lightPower*lightBand*(.065+.935*sunDot);
  vec3 refl=reflect(-V,N);
  vec3 sky=vec3(.23,.63,.81)*smoothstep(-.13,.77,refl.y);
  vec3 sheen=sky*(.035+.31*fresnel)*lightMask;
  sheen+=glaze*(.35+.65*lightBand)*lightPower*pow(spec,shininess)*vec3(1.87,2.14,2.53);
  vec3 color=pigment*(ambient+direct)+sheen+emission;
  vec3 water=haze*(.92-.33*V.y);
  vec3 transmission=exp(-turbidity*distanceToEye*vec3(1.68,1.,.9));
  gl_FragColor=vec4(mix(water,color,transmission),1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
