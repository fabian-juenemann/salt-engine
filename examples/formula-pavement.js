import * as T from 'three';
import {lightGLSL} from '../engine/lighting.js';
import {clamp} from '../engine/math.js';
import {StripMask} from '../engine/strip-mask.js';
import {stripGeometry,stripLineGLSL,stripSpecularGLSL} from '../engine/strip-geometry.js';

// One unwrapped shadow strip covers the entire circuit. R stores static
// occlusion and G stores a recommended speed in m/s for the racing aid.
export class TrackSheet {
  constructor(track,sun,pace,maxTexture=4096){
    this.track=track;this.sun=sun;
    const mask=this.mask=new StripMask({width:192,height:4096,channels:2,maxTexture,
      spanX:2*track.wall,spanY:track.length,wrapY:true,mipmaps:true});
    this.w=mask.width;this.h=mask.height;this.data=mask.data;
    for(let i=0;i<this.h;i++){
      const target=Math.min(255,Math.round(3*pace[Math.floor(i*pace.length/this.h)]));
      for(let j=0;j<this.w;j++)this.data[2*(i*this.w+j)+1]=target
    }
  }
  stamp(s,u,du,ds,w,amount=.65){
    this.mask.capsule(u+this.track.wall,s,du,ds,w,a=>255*amount*Math.min(1,2*a))
  }
  cast(s,u,height,radius,strength=.65){
    const p=this.track.at(s),l=this.sun;
    const k=-height/Math.max(.16,l.y),a=(p.tz*l.x-p.tx*l.z)*k,b=(p.tx*l.x+p.tz*l.z)*k;
    this.stamp(s,u,a,b,radius,strength)
  }
  texture(){return this.mask.texture}
}

const vertex=`
attribute vec3 lane;
varying vec3 P,N,road;
varying vec2 arc;
void main(){
  P=position;N=normal;road=lane;arc=uv;
  gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
}`;
const fragment=lightGLSL+stripLineGLSL+stripSpecularGLSL+`
uniform sampler2D asphalt,asphaltN,asphaltARM,grassTile,gravelTile,lightSheet;
uniform vec4 sizeInfo;
uniform vec2 tunnel,bridge;
uniform vec3 ink,primary,brand;
uniform vec3 race;
varying vec3 P,N,road;
varying vec2 arc;
void main(){
  float u=arc.x,s=arc.y,dist=distance(P,cameraPosition);
  float absU=abs(u),edge=absU-sizeInfo.x,kerb=sizeInfo.y,len=sizeInfo.z;
  vec3 V=normalize(cameraPosition-P);
  vec2 chart=vec2(u*.5/sizeInfo.w+.5,s/len);
  vec2 mask=texture2D(lightSheet,chart).rg;
  float vis=1.-.86*mask.r;
  float over=smoothstep(tunnel.x-4.,tunnel.x+5.,s)*(1.-smoothstep(tunnel.y-6.,tunnel.y+4.,s));
  // Evaluate derivatives before choosing a surface. A one-pixel apron
  // supplies the neighbouring normal at the kerb without shading the verge.
  vec2 gx=dFdx(arc),gy=dFdy(arc),pixel=abs(gx)+abs(gy);
  vec2 aa=clamp(pixel*.58,.001,.34),coords=arc;
  vec3 geometric=normalize(N),n=geometric;
  if(edge<=kerb+pixel.x){
    vec3 tex=textureGrad(asphaltN,coords*.31,gx*.31,gy*.31).xyz*2.-1.;
    vec2 tangent=road.xy;
    n=normalize(n+vec3(tangent.y,0.,-tangent.x)*tex.x*.37+vec3(tangent.x,0.,tangent.y)*tex.y*.37);
  }
  vec3 dn=fwidth(n);
  vec3 color;
  if(edge<=kerb){
    vec3 base=textureGrad(asphalt,coords*.31,gx*.31,gy*.31).rgb;
    float stain=textureGrad(asphalt,coords*.047+vec2(.31,.28),gx*.047,gy*.047).g;
    float tone=clamp(.65+stain*5.8,.66,1.42);
    vec3 arm=textureGrad(asphaltARM,coords*.31,gx*.31,gy*.31).rgb;
    base=base*vec3(1.13,1.2,1.31)*tone;
    float fade=smoothstep(35.,160.,dist);
    float seam=saltStripLine(absU-sizeInfo.x*.46,.018,aa.x);
    float repair=saltStripLine(mod(s+u*.14,34.)-15.,.016,aa.y);
    float line=smoothstep(.12,1.55,abs(absU-.91));
    float rubber=(1.-line)*(.21+.06*sin(s*.071));
    base*=1.-rubber-(1.-fade)*.47*max(seam,repair);
    // Faded shoulders, solid white edge and diagonal red/cream kerbs.
    float paint=0.;
    float station=s>len*.5?s-len:s;
    float lineWidth=.105;
    if(station> -157.&&station<6.){
      float checker=step(.5,fract(.5*(floor((u+sizeInfo.x)/.6)+floor(station/.6))));
      float box=smoothstep(-aa.y,.12+aa.y,station+1.2)*(1.-smoothstep(1.2-aa.y,1.2+aa.y,station));
      base=mix(base,mix(vec3(.016),ink,checker),box*.89);
      float row=mod(station+(u>0.?0.:5.)+1.,10.)-5.;
      float slot=absU-2.56;
      float grid=max(saltStripLine(abs(slot)-1.16,.06,aa.x)*saltStripLine(row,2.1,aa.y),saltStripLine(slot,1.2,aa.x)*saltStripLine(row-2.09,.064,aa.y));
      paint=grid*step(station,-5.)*step(-144.,station);
      float streak=saltStripLine(abs(slot)-.82,.15+3.*stain,aa.x)*smoothstep(-2.,-.3,row)*(1.-smoothstep(1.4,4.,row));
      base*=1.-.33*streak*step(station,-5.);
      paint=max(paint,saltStripLine(abs(station)-1.37,.057,aa.y));
    }
    paint=max(paint,saltStripLine(edge+.19,lineWidth,aa.x));
    base=mix(base,ink,paint*.87);
    float rumble=smoothstep(-aa.x,aa.x,edge);
    float red=smoothstep(-.04-aa.y,.04+aa.y,sin((s+.34*edge)*1.571));
    vec3 border=mix(ink,primary,mix(red,.5,smoothstep(.35,2.,pixel.y)));
    border*=.68+.21*cos(edge*4.8)+stain*2.7;
    base=mix(base,border,rumble);
    base=mix(base,brand,.88*saltStripLine(edge-kerb+.035,.058,aa.x));
    // Measured map variation feeds the same height-correlated GGX model as
    // Salt's standard materials. The polished groove narrows the lobe.
    float wet=saltWet;
    float facing=max(0.,dot(n,V)),sun=max(0.,dot(n,saltSun));
    vec3 refl=reflect(-V,n);
    vec3 H=normalize(V+saltSun);
    float nh=sat(dot(n,H)),lh=sat(dot(saltSun,H));
    float rough=clamp(arm.g-.27*rubber+.09*paint,.3,.93);
    float puddle=smoothstep(.04,.087,stain);
    float alpha=mix(rough*rough,.045,wet*(.75+.25*puddle));
    float glint=saltStripSpecular(facing,sun,nh,lh,alpha,mix(.041,.022,wet),dn);
    float fresnel=pow5(1.-facing);
    color=base*(vec3(.69,.78,.95)*arm.r+saltEnergy*sun*vis*.57)*(1.-.41*wet);
    color+=skyColor(refl)*(.014+.052*fresnel+.43*wet*fresnel)*(.54+.46*vis);
    color+=saltEnergy*vis*min(2.4,.74*sun*glint);
    float tube=pow(abs(cos(.29*s)),4.);
    vec3 under=base*(vec3(.27,.29,.33)+vec3(1.,.51,.19)*(.26+.91*tube));
    under+=vec3(.058,.025,.007)*saltStripLine(absU-sizeInfo.x+.5,.25,aa.x);
    color=mix(color,under,over);
    if(race.y>.5){
      float ahead=mod(s-race.x+len,len);
      float mark=abs(u)+.14*abs(mod(s+abs(u)*.9,5.)-2.5);
      float target=mask.g*85.;
      vec3 hint=mix(vec3(.04,1.34,.83),vec3(1.98,.16,.03),smoothstep(-2.,3.,race.z-target));
      float shown=smoothstep(6.,13.,ahead)*(1.-smoothstep(46.,100.,ahead));
      color=mix(color,hint,(1.-smoothstep(.15,.23+aa.x,mark))*shown*.54);
    }
  }else{
    vec3 grass=textureGrad(grassTile,coords*.22,gx*.22,gy*.22).rgb*vec3(.38,.57,.23);
    vec3 gravel=textureGrad(gravelTile,coords*.28,gx*.28,gy*.28).rgb*vec3(2.07,2.23,2.48);
    vec3 base=mix(grass,gravel,road.z);
    float deck=smoothstep(bridge.x-2.,bridge.x,s)*(1.-smoothstep(bridge.y,bridge.y+2.,s));
    base=mix(base,gravel*vec3(.47,.59,.63)+vec3(.046),max(over,deck));
    float bands=saltStripLine(mod(s+.76*absU,3.6)-1.8,.24,aa.y)*deck;
    base=mix(base,ink,.68*bands);
    base=mix(brand,base,smoothstep(kerb+.47,kerb+.55,edge));
    float light=max(0.,dot(geometric,saltSun));
    color=base*(vec3(.66,.76,.87)+.61*light*saltEnergy*vis)*(1.-saltWet*.22);
    color*=1.-.78*over;
  }
  color*=1.-.45*smoothstep(sizeInfo.w-1.6,sizeInfo.w,absU);
  color=airPerspective(color,-V,dist);
  gl_FragColor=vec4(color*saltExposure,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function buildPavement(owner,scene,track,light,maps,sheet){
  const {identity,materials}=scene;
  const u=value=>({value}),race=new T.Vector3();
  const mat=owner.keep(new T.ShaderMaterial({
    name:'Costa Lume | tarmac, wet sheen and rumble strips',vertexShader:vertex,fragmentShader:fragment,
    uniforms:{...light.uniforms,lightSheet:u(owner.keep(sheet.mask).texture),
      asphalt:u(maps[materials.road]),asphaltN:u(maps.asphaltNormal),
      asphaltARM:u(maps.asphaltSurface),
      grassTile:u(maps[materials.grass]),gravelTile:u(maps[materials.gravel]),
      sizeInfo:u(new T.Vector4(track.half,track.curb,track.length,track.wall)),tunnel:u(new T.Vector2(...track.tunnel)),
      bridge:u(new T.Vector2(...track.bridge)),
      ink:u(new T.Color(identity.ink)),primary:u(new T.Color(identity.primary)),brand:u(new T.Color(identity.dark)),race:u(race)}
  }));
  const r=track.half,w=track.curb,offsets=[-track.wall-.18,-r-w,-r-w*.5,-r,0,r,r+w*.5,r+w,track.wall+.18];
  const n=offsets.length;
  for(let start=0;start<track.count;start+=170){
    const last=Math.min(track.count,start+170);
    let p,s,loose;
    const g=stripGeometry(n,last-start+1,(j,row,k,{position:v,uv,normal:norm,lane})=>{
      if(j===0){
        const i=start+row;
        p=track.nodes[i%track.count];s=i*track.ds;
        loose=clamp((track.bed.sample(track.wall-.9,s).loose-.24)/.62)
      }
      const x=offsets[j],fixed=j===2||j===n-3;
      v[3*k]=p.x+p.tz*x;v[3*k+1]=p.y+p.bank*x+(fixed?.033:0);v[3*k+2]=p.z-p.tx*x;
      norm[3*k]=-p.grade*p.tx-p.bank*p.tz;norm[3*k+1]=1;norm[3*k+2]=-p.grade*p.tz+p.bank*p.tx;
      uv[2*k]=x;uv[2*k+1]=s;
      lane[3*k]=p.tx;lane[3*k+1]=p.tz;lane[3*k+2]=loose
    },{normal:3,lane:3});
    const mesh=owner.mesh(g,mat,'Circuit '+start);
    mesh.renderOrder=-2
  }
  return race
}
