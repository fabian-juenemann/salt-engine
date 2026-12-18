// Analytical S-warped Milky Way volumetric raymarcher.
// Derived from saltkit-webgl/engine/galaxy.js (shared engine copy left untouched).
// Adds the Gaia S-shaped outer disc warp (+Y toward l=90 deg / +Z, -Y toward l=270 deg / -Z,
// with the Sun at (0.53, 0.0013, 0) on the line of nodes), a subtle outer concentric ripple,
// widened vertical ray bounds with warped midplane intersection, and restrained ESA-style
// palette (obsidian void, warm ivory-white barred bulge, dark espresso-umber dust lanes,
// muted slate-blue young star associations, and delicate rose H II emission knots).

import {
  AdditiveBlending,BufferAttribute,BufferGeometry,CustomBlending,Data3DTexture,DataTexture,
  Group,HalfFloatType,LinearFilter,LinearMipmapLinearFilter,Mesh,NoBlending,OneFactor,OneMinusSrcAlphaFactor,
  PlaneGeometry,Points,RepeatWrapping,ShaderMaterial,Vector3,Vector4,WebGLRenderTarget
} from 'three';
import {clamp,lerp,random,smooth,TAU} from './math.js';

const {abs,cos,floor,log,max,min,sin,sqrt}=Math;
const sq=x=>x*x,band=x=>1/sq(1+x*x);
const quantize=x=>Math.round(clamp(x)*255);
const uniform=value=>({value});
const solarX=.53,solarY=.0013;

// Default normalized radius where the Gaia S-warp starts (~9.2 kpc, outside the solar circle 0.53;
// Romero-Gomez et al. 2019; Poggio et al. 2020).
export const DEFAULT_WARP_ONSET=.60;

// Shared analytical Gaia-style S-warp + gentle outer Great Wave ripple.
// Must stay identical to GLSL warpHeight(vec2 xz) below.
export function warpHeight(x,z,onset=DEFAULT_WARP_ONSET){
  const r=sqrt(x*x+z*z);
  if(r<onset)return 0;
  const t=smooth(onset,max(onset+.05,.93),r);
  const sinPhi=z/max(r,1e-5);
  const sWarp=.118*t*(.42+.58*t)*sinPhi;
  const ripple=.012*sin((r-.48)*20)*smooth(.44,.92,r)*(.35+.65*abs(sinPhi));
  return sWarp+ripple;
}

// Projected gas survey in the galaxy's own frame. RGBA are young stars,
// extinction, H II emission and fine local vertical undulation (the global
// Gaia S-warp is evaluated analytically in warpHeight for exact symmetry).
function nursery(seed,size){
  const next=random(seed),source=new Float32Array(256*256);
  for(let i=0;i<source.length;i++)source[i]=next()*2-1;
  function noise(x,z){
    const i=floor(x),j=floor(z),a=i&255,b=(i+1)&255;
    const c=(j&255)<<8,d=((j+1)&255)<<8;
    const u=x-i,v=z-j;
    return lerp(lerp(source[c+a],source[c+b],u),lerp(source[d+a],source[d+b],u),v);
  }
  const bytes=new Uint8Array(size*size*4);
  for(let row=0,k=0;row<size;row++){
    const z=(row+.5)*2/size-1;
    for(let col=0;col<size;col++,k+=4){
      const x=(col+.5)*2/size-1,r2=x*x+z*z;
      if(r2>=1){bytes[k+3]=128;continue;}
      const r=sqrt(r2),rim=1-smooth(.64,.996,r);
      const bend=noise(5*x+47,5*z+23);
      const phase=3.68*log((r+.027)/.260)-.435+.228*bend+.17*x-.208*z+.17*noise(2.4*x+22,3.8*z+11);
      const c=cos(phase),s=sin(phase),u=c*x-s*z,v=s*x+c*z;
      const tide=noise(6*u,5*v+94),breaks=noise(11*x+80,11*z);
      const whorl=noise(18*u+63,19*v-34);
      const drift=.014*breaks+.005*whorl+.0038*noise(39*x,39*z+67);
      const a=u+drift*2.7,b=v-drift*3.1;
      const strand=noise(46*a,41*b),knot=noise(71*x+5*whorl,71*z+3*strand);
      const grit=noise(139*a+strand,136*b+whorl);
      const split=noise(29*x-12,31*z-24);
      const wave=(u<0?-b:b)*.262+.003*split;
      const fork=(v<0?a:-a)*.274+.017*tide+.008*breaks;
      const spur=x-solarX+.297*z+.44*z*z+.53*drift;
      const local=(1-smooth(.091,.278,abs(z)))*smooth(.26,.41,x);
      const envelope=smooth(.109,.277,r)*rim;
      const w=.042+.018*tide+.014*r;
      const main=band((wave-.004)/w)*(.89+.41*tide+.19*bend);
      const minor=band((fork+.009+.018*bend)/(.038+.008*r))*(.54-.34*tide+.25*breaks);
      const orion=local*band(spur/.023);
      const mainLane=band((wave+.018)/(.017+.006*tide));
      const shoulder=band((wave+.037-.011*whorl)/.006);
      const feather=.068*noise(3*x+24,4*z+8)+.026*breaks;
      const interarm=.052+.26*band((.071-abs(wave)-feather)/.024);
      const associations=main+minor+.53*orion+interarm;
      const clumps=clamp(.565+.29*tide+.21*breaks+.31*whorl+.35*strand+.24*knot+.18*grit,0,1.58);
      const blue=envelope*associations*(.068+.58*sq(clumps))*(1.14-.38*r);
      const carbon=clamp(.66-.24*breaks+.22*tide+.43*strand-.31*split+.29*grit,0,1.42);
      const along=.907*x+.421*z,cross=.907*z-.421*x;
      const bar=band((cross+.67*along*(.27-abs(along))+.006*knot)/.008)*
        smooth(.017,.062,r)*(1-smooth(.174,.29,r));
      const ridge=mainLane+.58*shoulder+.46*band((fork+.017+.018*bend)/.014)+.57*local*band((spur+.009)/.013);
      const dust=(.42*bar+envelope*(.056+.126*associations+.78*ridge))*(.098+sq(carbon))*1.12;
      // Keep fine turbulent corrugation only; global S-warp comes from warpHeight().
      const elevation=.009*bend+.006*breaks+.003*split+.0015*whorl;
      bytes[k]=quantize(blue);
      bytes[k+1]=quantize(dust);
      bytes[k+2]=quantize(blue*sq(clamp((knot+.63*split+.38*grit-.82)*2.0)));
      bytes[k+3]=quantize(.5+elevation/.064);
    }
  }
  // Compact, delicate H II emission knots along dense spiral arms (ESA reference restraint).
  const complexes=random(seed^0xb13612);
  for(let n=0;n<380;n++){
    let i,j,placed=false;
    for(let attempt=0;attempt<96;attempt++){
      i=floor(complexes()*size);j=floor(complexes()*size);
      if(bytes[(j*size+i)*4]>44+138*complexes()){placed=true;break;}
    }
    if(!placed)continue;
    const scale=size*(.00060+.0021*complexes()**3),power=.09+.34*complexes();
    for(let s=0;s<5;s++){
      const radius=scale*(s?.30+.56*complexes():1);
      const cx=i+(s?scale*(complexes()-.5)*3.6:0),cz=j+(s?scale*(complexes()-.5)*3.6:0);
      const strength=power*(s?.26+.28*complexes():1);
      for(let y=max(0,floor(cz-3*radius));y<=min(size-1,cz+3*radius);y++){
        for(let x=max(0,floor(cx-3*radius));x<=min(size-1,cx+3*radius);x++){
          const k=(y*size+x)*4,d=(sq(cx-x)+sq(cz-y))/sq(radius);
          const glow=strength*(.11+bytes[k]/192)/sq(1+d);
          bytes[k+2]=min(255,bytes[k+2]+Math.round(255*glow));
        }
      }
    }
  }
  const texture=new DataTexture(bytes,size,size);
  texture.name='Milky Way / warped stellar associations and dust lanes';
  texture.minFilter=LinearMipmapLinearFilter;texture.magFilter=LinearFilter;
  texture.generateMipmaps=true;texture.needsUpdate=true;
  return texture;
}

function cirrus(seed,lean){
  const size=64,next=random(seed^0x966f15),n=size*size*size;
  const samples=new Float32Array(n),field=new Float32Array(n),bytes=new Uint8Array(4*n);
  for(let i=0;i<n;i++)samples[i]=next()*2-1;
  for(let m=4,weight=.64;m<=size;m*=2,weight*=.61){
    const mask=m-1,ratio=m/size;
    for(let k=0,i=0;k<size;k++){
      const z=k*ratio,iz=z|0,fz=smooth(0,1,z-iz),z0=iz*m*m,z1=((iz+1)&mask)*m*m;
      for(let j=0;j<size;j++){
        const y=j*ratio,iy=y|0,fy=smooth(0,1,y-iy),y0=iy*m,y1=((iy+1)&mask)*m;
        const a=z0+y0,b=z0+y1,c=z1+y0,d=z1+y1;
        for(let l=0;l<size;l++,i++){
          const x=l*ratio,p=x|0,q=(p+1)&mask,fx=smooth(0,1,x-p);
          const near=lerp(lerp(samples[a+p],samples[a+q],fx),lerp(samples[b+p],samples[b+q],fx),fy);
          const far=lerp(lerp(samples[c+p],samples[c+q],fx),lerp(samples[d+p],samples[d+q],fx),fy);
          field[i]+=lerp(near,far,fz)*weight;
        }
      }
    }
  }
  for(let i=0;i<n;i++){
    const a=field[i],b=field[(i+(n>>1)+31*size+17)%n],c=field[(i+11*size*size+9*size+27)%n];
    bytes[4*i]=quantize(.12+.72*band((a+.13*b)/.232)+.25*c);
    bytes[4*i+1]=quantize(.5+.81*b+.22*a);
    bytes[4*i+2]=quantize(.5+.73*c);
    bytes[4*i+3]=quantize(.5+.8*a+.22*b);
  }
  const length=lean?size/2:size;
  const pixels=lean?new Uint8Array(4*length**3):bytes;
  if(lean){
    const row=4*size,plane=row*size;
    for(let z=0,j=0;z<size;z+=2)for(let y=0;y<size;y+=2)for(let x=0;x<size;x+=2){
      let i=z*plane+y*row+x*4;
      for(let k=0;k<4;k++,i++){
        const a=i+row,b=i+plane,c=a+plane;
        pixels[j++]=(bytes[i]+bytes[i+4]+bytes[a]+bytes[a+4]+bytes[b]+bytes[b+4]+bytes[c]+bytes[c+4]+4)>>3;
      }
    }
  }
  const texture=new Data3DTexture(pixels,length,length,length);
  texture.name='Milky Way / three-dimensional cirrus';
  texture.minFilter=texture.magFilter=LinearFilter;
  texture.wrapS=texture.wrapT=texture.wrapR=RepeatWrapping;
  texture.needsUpdate=true;
  return texture;
}

function population(seed,lean,survey,warpOnset=DEFAULT_WARP_ONSET){
  const next=random(seed^0xc9482c),global=lean?23400:58500,local=lean?900:2300;
  const layers=5,count=global+layers*local;
  const positions=new Float32Array(3*count),properties=new Uint8Array(4*count);
  const {data,width}=survey.image;
  const bell=()=>next()+next()+next()+next()-2;
  for(let i=0;i<count;i++){
    const nearby=i>=global,layer=nearby?1+floor((i-global)/local):0;
    let x,y,z,young=false;
    if(nearby){
      const size=.105*.225**(layer-1);
      x=solarX+size*bell();z=size*bell();
      y=warpHeight(x,z,warpOnset)+solarY+min(.022,size)*bell();
      young=next()<.18;
    }else{
      young=next()<.51;
      if(young){
        let j;
        for(let a=0;a<15;a++){
          x=2*next()-1;z=2*next()-1;
          j=(floor((x+1)*width*.5)+width*floor((z+1)*width*.5))*4;
          if(data[j]>.2+next()*94)break;
        }
        if(x*x+z*z>=1||!data[j]){x*=.43;z*=.43;young=false;}
        y=warpHeight(x,z,warpOnset)+(data[j+3]/255-.5)*.064+.015*bell();
      }else{
        const theta=TAU*next(),r=.983*sqrt(next())*(.42+.58*next());
        x=r*cos(theta);z=r*sin(theta);
        const isHalo=next()<.14;
        y=(isHalo?0:warpHeight(x,z,warpOnset)*.88)+bell()*(isHalo?.089:.030);
      }
    }
    const p=i*3,a=i*4;
    positions[p]=x;positions[p+1]=y;positions[p+2]=z;
    properties[a]=quantize(next()**4);
    properties[a+1]=quantize(young?.04+.54*next():.18+.82*next());
    properties[a+2]=layer;properties[a+3]=floor(256*next());
  }
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new BufferAttribute(positions,3));
  geometry.setAttribute('stellar',new BufferAttribute(properties,4));
  return geometry;
}

const farDepth=`
  #ifdef USE_REVERSED_DEPTH_BUFFER
    gl_Position.z=0.;
  #else
    gl_Position.z=gl_Position.w;
  #endif
`;
const output=`
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;
const volumeVertex=`
varying vec3 vSight;
void main(){
  vec2 slope=(position.xy+projectionMatrix[2].xy)/vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
  vSight=transpose(mat3(modelViewMatrix))*vec3(slope,-1.);
  gl_Position=vec4(position.xy,0.,1.);
  ${farDepth}
}`;

const medium=`
uniform sampler2D uLanes;
uniform highp sampler3D uCloud;
uniform vec3 uEye;
uniform float uAtlas,uNear,uInside,uWarpOnset;
const vec3 sunLocation=vec3(.53,.0013,0.);
// Slightly warmer russet-umber dust reddening to match ESA Gaia edge-on dust lanes.
const vec3 reddening=vec3(1.,1.54,2.30);
float sq(float x){return x*x;}
float peak(float y){return 1./sq(1.+y*y);}
float warpHeight(vec2 xz){
  float r=length(xz);
  if(r<uWarpOnset)return 0.;
  float t=smoothstep(uWarpOnset,max(uWarpOnset+.05,.93),r);
  float sinPhi=xz.y/max(r,.00001);
  float sWarp=.118*t*(.42+.58*t)*sinPhi;
  float ripple=.012*sin((r-.48)*20.)*smoothstep(.44,.92,r)*(.35+.65*abs(sinPhi));
  return sWarp+ripple;
}
float heightAt(vec2 xz,vec4 layer,vec4 cloud){
  return warpHeight(xz)+.064*(layer.w-.5)+.009*(cloud.z-.5);
}
vec3 drift(vec3 p){
  return vec3(1.87*p.x-1.09*p.z,1.31*p.x+2.06*p.z,5.51*p.y);
}
vec4 wisps(vec3 p,vec4 cloud){
  vec3 folded=vec3(39.*(p.x-p.z),56.*p.y-5.2*(p.x+p.z),7.*p.z+3.*p.x);
  return textureLod(uCloud,folded+cloud.bga*.48,0.);
}
float folds(vec3 p,vec4 cloud,vec4 small){
  vec3 v=p-sunLocation;
  float shell=1.-smoothstep(.0025,.013,dot(v,v));
  float slope=v.y-.002-.011*(cloud.b-.5)-.086*v.z-.003*(small.a-.5);
  return shell*peak(slope*147.);
}
float density(vec3 p,float y,vec4 slab,vec4 clouds,vec4 small,float wall){
  float fine=(small.r-.32)*1.3;
  float local=smoothstep(.000012,.00021,dot(p-sunLocation,p-sunLocation));
  float fluff=.20+1.66*clouds.r+.39*clouds.a+fine;
  float tendrils=1220.*wall*sq(max(0.,small.r+.32*clouds.r+.46*small.g-.72));
  return (278.*slab.g*peak(y*104.)*sq(max(.04,fluff))+tendrils)*local;
}
`;

const volumeFragment=medium+`
varying vec3 vSight;
uniform float uVolume,uQuality;
uniform vec2 uBudget;

float glow(vec3 ro,vec3 rd,vec3 widths){
  vec3 o=ro/widths,d=rd/widths;
  float m=inversesqrt(dot(d,d));
  vec3 n=d*m;
  float t=-dot(o,n);
  vec3 h=o+n*t;
  return exp2(-dot(h,h))*(m/widths.y)*smoothstep(-2.,2.,t);
}
vec3 heart(vec3 o,vec3 d){
  mat2 bar=mat2(.907,-.421,.421,.907);
  o.xz=bar*o.xz;d.xz=bar*d.xz;
  float veil=glow(o,d,vec3(.275,.118,.205));
  float bridge=glow(o,d,vec3(.252,.034,.058));
  float bulge=glow(o,d,vec3(.104,.074,.092));
  float starburst=glow(o,d,vec3(.032,.024,.030));
  float centre=glow(o,d,vec3(.008,.006,.008));
  // Creamy warm ivory-white barred bulge (restrained to match ESA Gaia reference, never blown-out white).
  return vec3(.042,.038,.036)*veil+vec3(.41,.30,.20)*bridge+
    vec3(.58,.47,.36)*bulge+vec3(1.32,1.12,.88)*starburst+vec3(2.85,2.70,2.42)*centre;
}

float concentrate(float u,float mid,float nearWeight){
  float fourth=sq(u*u);
  float closeUp=u*(.045+fourth*(.29+fourth*.665));
  if(nearWeight>=1.)return closeUp;
  float offset=u-mid;
  float relative=offset/max(.0001,offset<0.?mid:1.-mid);
  float settled=mid+offset*(.285+.715*relative*relative);
  return mix(settled,closeUp,nearWeight);
}
void main(){
  vec3 o=uEye,d=normalize(vSight);
  float centre=-dot(o,d);
  float impact=dot(o,o)-sq(max(0.,centre));
  vec3 nucleus=impact<1.?heart(o,d):vec3(0.);
  float dy=abs(d.y)<.00001?.00001:d.y;
  // Widened vertical slab to enclose the full S-warp + local undulation + disc thickness.
  vec2 bounds=(vec2(-.24,.24)-o.y)/dy;
  float a=max(.0000001,dot(d.xz,d.xz)),b=dot(o.xz,d.xz),c=dot(o.xz,o.xz)-1.;
  float discriminant=b*b-a*c;
  float chord=sqrt(max(0.,discriminant));
  float start=max(0.,max(min(bounds.x,bounds.y),(-b-chord)/a));
  float end=min(max(bounds.x,bounds.y),(-b+chord)/a);
  float span=end-start;
  vec3 light=vec3(0.),through=vec3(1.);
  float veil=0.;
  if(discriminant>0.&&span>.000001){
    float tMid=-o.y/dy;
    if(abs(d.y)>.14){
      tMid=(warpHeight(o.xz+d.xz*clamp(tMid,start,end))-o.y)/dy;
      tMid=(warpHeight(o.xz+d.xz*clamp(tMid,start,end))-o.y)/dy;
    }else{
      tMid=.5*(start+end);
    }
    float mid=clamp((tMid-start)/span,0.,1.);
    float focus=uNear*(1.-smoothstep(.0,.12,start));
    float grazing=1.-smoothstep(.06,.26,abs(d.y));
    float extent=mix(span,2.1,focus);
    float steps=clamp(uQuality*mix(uBudget.x,uBudget.y,smoothstep(.12,1.,extent)),8.,52.);
    float inv=1./steps;
    float projectedWidth=sqrt(a)*uAtlas;
    bool resolvedGas=length(uEye-sunLocation)<.383;
    float noise=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
    float jitter=.5+(.43-.29*focus)*(noise-.5);
    float t=start;
    for(int i=0;i<52;i++){
      float u=min(1.,float(i+1)*inv);
      float su=mix(concentrate(u,mid,focus),u,grazing*(1.-focus)*.76);
      float nextT=min(end,start+extent*su);
      float ds=max(0.,nextT-t),at=t+ds*jitter;
      vec3 p=o+d*at;
      float radius2=dot(p.xz,p.xz);
      float lod=clamp(log2(max(1.,ds*projectedWidth*.49)),0.,4.75);
      vec4 lane=textureLod(uLanes,p.xz*.5+.5,lod);
      vec3 uvw=drift(p);
      vec4 cloud=textureLod(uCloud,uvw,0.);
      vec4 small=vec4(.32,.5,.5,.5);
      float wall=0.;
      vec3 nearby=vec3(0.);
      if(resolvedGas&&at<.25&&ds<.022){
        float k=(1.-smoothstep(.075,.25,at))*(1.-smoothstep(.004,.022,ds));
        small=mix(small,wisps(p,cloud),k);
        cloud.y+=.50*(small.y-.5);cloud.z+=.24*(small.a-.5);
        wall=k*folds(p,cloud,small);
        vec3 local=p-sunLocation+.009*(cloud.yzw-.5)+.0045*(small.agr-.5);
        vec3 nebula=(local-vec3(.019,.004,.032))*vec3(104.,147.,92.);
        vec3 cluster=(local-vec3(.035,.001,.012))*vec3(94.,133.,83.);
        float excitation=sq(max(.02,small.a+small.y*.65+cloud.g*.41-.67));
        nearby=(vec3(210.,52.,82.)*exp2(-dot(nebula,nebula))+
            vec3(56.,98.,178.)*exp2(-dot(cluster,cluster)))*excitation*wall;
      }
      float y=p.y-heightAt(p.xz,lane,cloud);
      float thin=peak(y*104.),thick=peak(y*30.);
      float mass=(1.-radius2*radius2)/sq(1.+2.35*radius2);
      float textureWeight=.32+.91*cloud.g+.36*cloud.a;
      // ESA Gaia restrained dusty taupe-ivory disc & pale silvery-slate blue young associations,
      // extending softly all the way to the true 50 kly (r = 1.0) perimeter ring.
      vec3 old=mass*(vec3(2.30,1.94,1.66)*thick+vec3(1.96,1.82,1.70)*thin)*textureWeight;
      vec3 young=vec3(8.6,10.4,15.6)*lane.r*thin*(.045+1.45*sq(textureWeight));
      vec3 emission=vec3(62.,12.,26.)*lane.b*peak(y*176.)*(.05+1.8*sq(cloud.g));
      float tau=density(p,y,lane,cloud,small,wall)*ds;
      float resolved=.095+.905*smoothstep(.009,.17,at);
      vec3 halfPath=exp2(-.5*tau*reddening);
      // Trim relative to the warped midplane y so the curved outer rim is never sliced flat.
      float trim=1.-smoothstep(.054,.078,abs(y));
      light+=through*halfPath*((old+young)*resolved+emission+nearby)*(trim*ds);
      through*=halfPath*halfPath;
      veil+=tau*smoothstep(-.064,.064,centre-at);
      t=nextT;
      if(u>=1.||t>=end||through.r<.003)break;
    }
  }
  // Narrow vertical cluster integral anchored to the warped midplane (2 fixed-point steps).
  if(abs(d.y)>.15&&start<end){
    float tn=-o.y/dy;
    tn=(warpHeight(o.xz+d.xz*clamp(tn,start,end))-o.y)/dy;
    tn=(warpHeight(o.xz+d.xz*clamp(tn,start,end))-o.y)/dy;
    if(tn>=start&&tn<=end){
      vec2 hit=o.xz+d.xz*tn;
      float r2=dot(hit,hit);
      if(r2<.995){
        vec2 uv=hit*.5+.5;
        float height=(textureLod(uLanes,uv,0.).a-.5)*.064;
        vec4 young=textureLod(uLanes,uv+.26*d.xz*height/dy,0.);
        float edgeFade=1.-smoothstep(.82,.998,r2);
        float narrow=smoothstep(.15,.36,abs(d.y))*.62/sqrt(abs(d.y))*edgeFade;
        vec3 clusters=vec3(.24,.25,.31)*sq(young.r)+vec3(.68,.16,.28)*young.b;
        light+=clusters*sqrt(through)*narrow;
      }
    }
  }
  light+=nucleus*exp2(-reddening*veil);
  light*=1.-.48*uInside-.246*uNear;
  gl_FragColor=uVolume*vec4(light,1.-through.g);
  ${output}
}`;

const starVertex=medium+`
attribute vec4 stellar;
uniform float uPointScale,uStars,uStarDust;
varying vec3 vLight;
varying vec2 vShape;
float column(vec3 delta){
  float dy=abs(delta.y)<.000001?.000001:delta.y;
  vec2 limits=(vec2(-.22,.22)-uEye.y)/dy;
  float lo=max(0.,min(limits.x,limits.y)),hi=min(1.,max(limits.x,limits.y));
  if(hi<=lo)return 0.;
  float stepSize=(hi-lo)/float(STAR_SAMPLES);
  float sum=0.;
  float footprint=length(delta.xz)*stepSize;
  float lod=clamp(log2(max(1.,footprint*uAtlas*.39)),0.,4.);
  for(int i=0;i<STAR_SAMPLES;i++){
    vec3 p=uEye+delta*(lo+stepSize*(float(i)+.5));
    vec4 lane=textureLod(uLanes,p.xz*.5+.5,lod);
    vec4 cloud=textureLod(uCloud,drift(p),0.);
    vec4 small=vec4(.32,.5,.5,.5);
    float wall=0.;
    if(length(p-sunLocation)<.114){
      small=wisps(p,cloud);wall=folds(p,cloud,small);
    }
    sum+=density(p,p.y-heightAt(p.xz,lane,cloud),lane,cloud,small,wall);
  }
  return sum*length(delta)*stepSize;
}
void main(){
  vec3 delta=position-uEye;
  float distanceToEye=length(delta);
  vec3 view=mat3(modelViewMatrix)*delta;
  float localScale=stellar.z<.5?1.:.105*pow(.225,stellar.z-1.);
  float d=distanceToEye/localScale;
  float m=stellar.x/255.,heat=stellar.y/255.;
  float flux=.011+.16*m+1.26*m*m*m+3.46*pow(m,12.);
  float visibility=stellar.z<.5?.097+.903/(1.+8.8*d*d):1.-smoothstep(.38,2.4,d);
  float strength=visibility*(.59+2.23/(1.+9.6*d*d))*flux;
  if(stellar.z>.5)strength*=.41;
  if(strength<.0017||view.z>=0.||d<.00001){
    gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;vLight=vec3(0.);vShape=vec2(1.);return;
  }
  gl_Position=projectionMatrix*vec4(view,1.);
  ${farDepth}
  vec3 hue=mix(vec3(.66,.78,1.),vec3(1.,.955,.88),smoothstep(.0,.58,heat));
  hue=mix(hue,vec3(1.,.68,.44),smoothstep(.58,1.,heat));
  if(any(greaterThan(abs(gl_Position.xy),vec2(gl_Position.w*1.04)))){
    gl_PointSize=1.;vLight=vec3(0.);vShape=vec2(1.);return;
  }
  float depth=column(delta)*uStarDust;
  float extent=.77+.14*stellar.w/255.+.12*m+.64*smoothstep(.03,2.6,strength)+.38/(1.+90.*d);
  float radius=extent*uPointScale;
  gl_PointSize=clamp(radius*(3.25+3.1*smoothstep(.18,1.,strength)),2.,14.);
  vShape=vec2(gl_PointSize/radius,smoothstep(.14,1.3,strength));
  vLight=uStars*strength*hue*exp2(-reddening*depth);
}`;

const starFragment=`
varying vec3 vLight;
varying vec2 vShape;
void main(){
  vec2 xy=(gl_PointCoord-.5)*vShape.x;
  float rr=dot(xy,xy);
  float psf=exp2(-3.13*rr)+.052*vShape.y*exp2(-.57*rr);
  gl_FragColor=vec4(vLight*psf,1.);
  ${output}
}`;

function factor(n){
  if(!(n>=0&&n<=1&&Number.isFinite(n)))throw RangeError('Galaxy factors must be in [0,1]');
  return n;
}
const fractions={};
function configure(object,name,order){
  object.name=name;object.frustumCulled=false;object.renderOrder=order;
  object.raycast=()=>{};object.userData.noBake=true;
  return object;
}

export function buildGalaxy({scene,lean=false,seed=173,warpOnset=DEFAULT_WARP_ONSET}={}){
  if(!Number.isSafeInteger(seed))throw RangeError('Galaxy seed must be a safe integer');
  if(!Number.isFinite(warpOnset)||warpOnset<0||warpOnset>.9)throw RangeError('Galaxy warpOnset must be in [0, 0.9]');
  const root=new Group(),sun=new Vector3(solarX,solarY,0);
  root.name='Milky Way (warped)';root.userData.noBake=true;
  const lanes=nursery(seed,lean?448:768),cloud=cirrus(seed,lean);
  const field=population(seed,lean,lanes,warpOnset),eye=new Vector3(),viewport=new Vector4();
  const common={
    uEye:uniform(eye),uLanes:uniform(lanes),uCloud:uniform(cloud),
    uAtlas:uniform(lanes.image.width),uNear:uniform(0),uInside:uniform(0),uWarpOnset:uniform(warpOnset)
  };
  const uVolume=uniform(1),uStars=uniform(1),uStarDust=uniform(1),uQuality=uniform(1),uPointScale=uniform(1);
  const minSamples=lean?12:18,maxSamples=lean?22:38;
  const surface=new ShaderMaterial({
    name:'Milky Way / warped stellar and dust volume',vertexShader:volumeVertex,fragmentShader:volumeFragment,
    uniforms:{...common,uVolume,uQuality,uBudget:uniform([minSamples,maxSamples])},
    depthWrite:false,blending:CustomBlending,
    blendSrc:OneFactor,blendDst:OneMinusSrcAlphaFactor
  });
  const pointMaterial=new ShaderMaterial({
    name:'Milky Way / warped resolved sources',vertexShader:starVertex,fragmentShader:starFragment,
    uniforms:{...common,uStars,uStarDust,uPointScale},defines:{STAR_SAMPLES:lean?4:7},
    depthWrite:false,blending:AdditiveBlending
  });
  const volume=configure(new Mesh(new PlaneGeometry(2,2),surface),'Galactic volume',10002);
  const stars=configure(new Points(field,pointMaterial),'Resolved stars',10003);
  stars.onBeforeRender=renderer=>{
    uPointScale.value=clamp(sqrt(renderer.getCurrentViewport(viewport).w/980),.75,1.66);
  };
  root.add(volume,stars);scene?.add(root);
  let closed=false,time=0,resolved=null;

  function allocate(width,height){
    const target=new WebGLRenderTarget(width,height,{type:HalfFloatType,depthBuffer:false});
    target.texture.name='Milky Way / integrated light';
    const proxy=new Mesh(volume.geometry,new ShaderMaterial({
      name:'Milky Way / low resolution',uniforms:surface.uniforms,defines:surface.defines,
      vertexShader:volumeVertex,fragmentShader:volumeFragment,
      blending:NoBlending,depthWrite:false,depthTest:false
    }));
    proxy.frustumCulled=false;proxy.matrixAutoUpdate=false;
    const present=new ShaderMaterial({
      name:'Milky Way / integrated sky',depthWrite:false,blending:CustomBlending,
      blendSrc:OneFactor,blendDst:OneMinusSrcAlphaFactor,
      uniforms:{uLight:uniform(target.texture)},
      vertexShader:`
        varying vec2 vUV;
        void main(){
          vUV=uv;gl_Position=vec4(position.xy,0.,1.);
          ${farDepth}
        }`,
      fragmentShader:`
        varying vec2 vUV;
        uniform sampler2D uLight;
        void main(){
          gl_FragColor=texture2D(uLight,vUV);
          ${output}
        }`
    });
    return {target,proxy,present};
  }

  function prepare(renderer,camera,width,height,scale=.625){
    if(closed)return false;
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||
      !Number.isFinite(scale)||scale<.25||scale>1)
      throw RangeError('Expected positive integer dimensions and a scale in [.25,1]');
    volume.material=surface;
    if(scale===1||!root.visible||!volume.visible)return false;
    if(!camera?.isPerspectiveCamera)throw TypeError('Expected a perspective camera');
    const w=Math.ceil(width*scale),h=Math.ceil(height*scale);
    if(w>renderer.capabilities.maxTextureSize||h>renderer.capabilities.maxTextureSize||
      !renderer.extensions.has('EXT_color_buffer_float')&&!renderer.extensions.has('EXT_color_buffer_half_float'))
      return false;
    resolved??=allocate(w,h);
    const {target,proxy,present}=resolved;
    target.setSize(w,h);
    volume.updateWorldMatrix(true,false);proxy.matrix.copy(volume.matrixWorld);proxy.matrixWorldNeedsUpdate=true;
    const last=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),mip=renderer.getActiveMipmapLevel();
    const auto=renderer.autoClear,xr=renderer.xr.enabled;
    const shadows=renderer.shadowMap,shadowAuto=shadows.autoUpdate,shadowDirty=shadows.needsUpdate;
    try{
      renderer.autoClear=false;renderer.xr.enabled=false;
      shadows.autoUpdate=shadows.needsUpdate=false;
      renderer.setRenderTarget(target);renderer.render(proxy,camera);
      volume.material=present;
      return true;
    }finally{
      shadows.autoUpdate=shadowAuto;shadows.needsUpdate=shadowDirty;
      renderer.setRenderTarget(last,face,mip);renderer.autoClear=auto;renderer.xr.enabled=xr;
    }
  }

  function sample(seconds,camera,options=fractions){
    if(closed)return;
    const {opacity=1,stars:points=1,volume:body=1,quality=1}=options;
    if(!Number.isFinite(seconds)||!camera?.isPerspectiveCamera)
      throw TypeError('Expected finite seconds and a perspective camera');
    if(!Number.isFinite(quality)||quality<.25||quality>1.5)
      throw RangeError('Galaxy quality must be in [.25,1.5]');
    const a=factor(opacity),b=factor(body),c=factor(points);
    time=seconds;volume.material=surface;
    camera.getWorldPosition(eye);root.worldToLocal(eye);
    const vertical=max(abs(eye.y-warpHeight(eye.x,eye.z,warpOnset)),sqrt(eye.x*eye.x+eye.z*eye.z)-1);
    common.uNear.value=1-smooth(.022,.103,vertical);
    common.uInside.value=1-smooth(.031,.437,vertical);
    uQuality.value=quality;
    uVolume.value=a*b;uStars.value=a*c;uStarDust.value=b;
    volume.visible=uVolume.value>0;stars.visible=uStars.value>0;
  }

  function report(){
    const atlas=lanes.image.data.byteLength,noise=cloud.image.data.byteLength;
    const attributes=field.attributes;
    const points=attributes.position.array.byteLength+attributes.stellar.array.byteLength;
    const prepared=!!resolved&&volume.visible&&volume.material===resolved.present;
    const targetBytes=resolved?resolved.target.width*resolved.target.height*8:0;
    return {seed,lean,time,closed,prepared,targetBytes,stars:attributes.position.count,
      draws:closed?0:Number(volume.visible)+Number(stars.visible)+Number(prepared),
      minSamples:max(8,minSamples*uQuality.value),maxSamples:min(52,maxSamples*uQuality.value),
      distanceToSun:eye.distanceTo(sun),atlasBytes:atlas,cloudBytes:noise,pointBytes:points};
  }

  function dispose(){
    if(closed)return;
    closed=true;root.removeFromParent();root.remove(volume,stars);
    volume.visible=stars.visible=false;
    if(resolved){
      volume.material=surface;
      resolved.target.dispose();resolved.proxy.material.dispose();resolved.present.dispose();resolved=null;
    }
    for(const obj of [lanes,cloud,volume.geometry,field,surface,pointMaterial])obj.dispose();
  }

  return {root,sun,stars,volume,sample,prepare,report,dispose};
}
