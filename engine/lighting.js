import {contactFilter} from './shadowing.js';
import {
  Color,Vector2,Vector3,ShaderMaterial,TextureLoader,RepeatWrapping,SRGBColorSpace,NoColorSpace,
  LinearFilter,BackSide,FrontSide,BoxGeometry,Mesh,DataTexture,RedFormat,UnsignedByteType
} from 'three';
import {probeGLSL} from './probes.js';
import {random,clamp} from './math.js';

const U=value=>({value});
const rgb=(r,g,b)=>new Color().setRGB(r,g,b);
const shared=`
uniform float saltTime, saltWet, saltDeep, saltHaze, saltRain, saltCloud, saltDay;
uniform vec3 saltSun, saltEnergy, saltZenith, saltHorizon, saltGround, saltAir, saltAbyss, saltWind;
uniform float saltEnvPower, saltEnvTurn, saltEnvMax, saltExposure;
uniform sampler2D saltNoise;
#ifdef SALT_ENV
uniform sampler2D saltEnv;
#endif
float sat(float v){return clamp(v,0.,1.);}
float sq(float v){return v*v;}
float pow5(float v){float k=v*v;return k*k*v;}
float noiseAt(vec2 uv){return textureLod(saltNoise,uv,0.).r;}
vec2 saltLatLong(vec3 d){
  return vec2(atan(d.z,d.x)*.1591549431+.5+saltEnvTurn,asin(clamp(d.y,-1.,1.))*.3183098862+.5);
}
vec3 skyColor(vec3 d){
  float up=sat(d.y);
  vec3 c=mix(saltHorizon,saltZenith,sqrt(up));
  c=mix(c,saltGround,smoothstep(.0,.32,-d.y));
  return c;
}
#ifdef SALT_PROBE_SKY
float saltSkyLight=1.;
uniform float saltSkyOcclusion;
#endif
vec3 environmentColor(vec3 d,float r){
  vec3 c=skyColor(d);
  #ifdef SALT_ENV
    vec3 picture=textureLod(saltEnv,saltLatLong(d),r*saltEnvMax).rgb;
    c=mix(c,picture*saltEnvPower,.91*saltDay*(1.-saltCloud*.75));
  #endif
  #ifdef SALT_PROBE_SKY
    c*=saltSkyLight;
  #endif
  return mix(c,saltAbyss*(.2+.65*max(d.y,0.)),saltDeep);
}
vec3 airPerspective(vec3 c,vec3 ray,float distanceToEye){
  float d=distanceToEye*saltHaze;
  float m=sat(dot(ray,saltSun));
  vec3 air=saltAir+.2*saltEnergy*sq(sq(m));
  vec3 absorb=exp2(-d*mix(vec3(1.,.92,.8),vec3(3.35,1.08,.88),saltDeep));
  return mix(mix(air,saltAbyss,saltDeep),c,absorb);
}
`;
// The backdrop and the open part of a static reflection use the same
// sky model. Never box-project a sun or a cloud behind a distant opening.
export function skyModel(clouds=true,stars=true,reflected=true){
  return `vec3 saltVisibleSky(vec3 ray,float rough){
        float s=sat(dot(ray,saltSun));
        vec3 sky=skyColor(ray);
        #ifdef SALT_ENV
          sky=mix(sky,`+(reflected?'textureLod(saltEnv,saltLatLong(ray),rough*saltEnvMax)':'texture2D(saltEnv,saltLatLong(ray))')+`.rgb*saltEnvPower,saltDay*(1.-saltCloud*.75));
        #endif
        `+(stars?`
        if(saltDay<.98&&ray.y>0.){
          vec2 grid=saltLatLong(ray)*vec2(870.,435.);
          float h=textureLod(saltNoise,(floor(grid)+.5)/128.,0.).r;
          float d=length(fract(grid)-.5);
          sky+=smoothstep(.977,.999,h)*(1.-smoothstep(.04,.31,d))*smoothstep(0.,.26,ray.y)*(1.-saltDay);
        }`:'')+`
        float halo=pow(s,14.)*.07+pow(s,112.)*.34+smoothstep(.99987,.99997,s)*7.;
        sky+=halo*saltEnergy/(1.+78.*rough*rough);
        `+(clouds?`
        if(saltCloud>0.001&&ray.y>0.){
          vec2 q=ray.xz*.08/(ray.y+.04)+saltWind.xz*saltTime*.00045;
          float shape=noiseAt(q*.21)*.58+noiseAt(q*.53)*.29+noiseAt(q*1.3)*.13;
          float k=smoothstep(.46-.21*saltCloud,.85-.18*saltCloud,shape);
          sky=mix(sky,mix(saltHorizon*1.6,saltAir*.55,saltRain)*(.57+k),k*saltCloud*smoothstep(0.,.14,ray.y));
        }`:'')+`

        return sky;
      }
  `
}
const encode=`
#include <tonemapping_fragment>
#include <colorspace_fragment>
`;
const vertexHeader=`
uniform float saltTime,saltWet,saltDeep;
uniform vec3 saltWind;
varying vec3 vWorld,vNorm,vTint;
varying vec2 vUV;
#ifdef SALT_PACKED
attribute vec4 saltPbr;
varying vec4 vPbr;
#endif
#ifdef SALT_SHADOW
uniform mat4 saltShadowVP;
varying vec3 vSunUV;
#endif
#ifdef SALT_PROBE
varying vec4 vProbe;
#endif
vec3 unitNormal(mat3 m,vec3 n){
  return m*(n/max(vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2])),vec3(.0000001)));
}
`;
function vertex(o){
  return vertexHeader+(o.probes?probeGLSL:'')+(o.vertexHeader||'')+`
void main(){
  vec3 pos=position,nor=normal;
  vec3 tint=vec3(1.);
  vec2 texcoord=uv;
  #ifdef USE_COLOR
    tint=color.rgb;
  #endif
  #ifdef USE_INSTANCING_COLOR
    tint*=instanceColor;
  #endif
  #ifdef SALT_PACKED
    vPbr=saltPbr;
  #endif
  `+(o.deform||'')+`
  #ifdef USE_INSTANCING
    nor=unitNormal(mat3(instanceMatrix),nor);
    pos=(instanceMatrix*vec4(pos,1.)).xyz;
  #endif
  vec3 worldPos=(modelMatrix*vec4(pos,1.)).xyz;
  vec3 worldNormal=normalize(unitNormal(mat3(modelMatrix),nor));
  `+(o.world||'')+`
  vWorld=worldPos;vNorm=worldNormal;vUV=texcoord;vTint=tint;
  #ifdef SALT_PROBE
    vProbe=saltProbe(worldPos+.04*worldNormal,worldNormal);
  #endif
  #ifdef SALT_SHADOW
    vSunUV=(saltShadowVP*vec4(worldPos,1.)).xyz*.5+.5;
  #endif
  gl_Position=projectionMatrix*viewMatrix*vec4(worldPos,1.);
}`
}
const receiver=`
#ifdef SALT_SHADOW
  precision highp sampler2DShadow;
  uniform sampler2DShadow saltDepth;
  uniform vec2 saltShadowStep;
  uniform vec3 saltShadowX,saltShadowY;
  uniform float saltShadowBias,saltShadowPower;
  varying vec3 vSunUV;
  #ifdef SALT_CONTACT
  ${contactFilter}
  #endif
  float sunShadow(float cosine,vec3 geometricNormal){
    vec3 q=vSunUV;
    float edge=max(max(abs(q.x-.5),abs(q.y-.5)),abs(q.z-.5));
    if(edge>=.5||cosine<=0.)return 1.;
    vec2 grad=vec2(dot(saltShadowX,geometricNormal),dot(saltShadowY,geometricNormal))/max(.075,cosine);
    q.z-=saltShadowBias+.63*dot(abs(grad),saltShadowStep);
    #ifdef SALT_CONTACT
      float lit=saltPenumbra.x>.001?penumbraFilter(q,grad):texture(saltDepth,q);
    #elif defined(SALT_SOFT)
      vec2 s=saltShadowStep*.72;
      vec3 a=vec3(s,dot(grad,s));
      s.x=-s.x;vec3 b=vec3(s,dot(grad,s));
      float lit=.25*(texture(saltDepth,q+a)+texture(saltDepth,q+b)+texture(saltDepth,q-b)+texture(saltDepth,q-a));
    #else
      float lit=texture(saltDepth,q);
    #endif
    return 1.-(1.-lit)*saltShadowPower*(1.-smoothstep(.41,.5,edge));
  }
#else
  float sunShadow(float cosine,vec3 geometricNormal){return 1.;}
#endif
`;
const pbr=`
varying vec3 vWorld,vNorm,vTint;
varying vec2 vUV;
uniform vec3 baseColor,emission;
uniform vec4 saltFactors;
uniform vec2 saltTile,saltOffset;
uniform float saltReflection,saltBounce,saltGrain;
#ifdef SALT_PACKED
  varying vec4 vPbr;
#endif
#ifdef SALT_PROBE
  varying vec4 vProbe;
#endif
#ifdef SALT_MAP
  uniform sampler2D paintMap;
#endif
#ifdef SALT_NORMAL
  uniform sampler2D saltNormal;
  uniform float saltNormalScale;
  vec3 perturb(vec3 p,vec3 N,vec2 uv){
    vec3 q0=dFdx(p),q1=dFdy(p);
    vec2 st0=dFdx(uv),st1=dFdy(uv);
    vec3 r0=cross(q1,N),r1=cross(N,q0);
    vec3 T=r0*st0.x+r1*st1.x,B=r0*st0.y+r1*st1.y;
    float scale=inversesqrt(max(1.e-12,max(dot(T,T),dot(B,B))));
    vec3 n=texture2D(saltNormal,uv).xyz*2.-1.;
    return normalize(N*n.z+(n.x*T+n.y*B)*scale*saltNormalScale);
  }
#endif
// GGX with correlated visibility, Fresnel-Schlick and energy-conserving diffuse.
vec3 directBRDF(vec3 c,vec3 f0,float metal,float r,float nv,float nl,float nh,float lh){
  float a=r*r,a2=a*a;
  float D=.318309886/(sq(nh*nh*(a2-1.)+1.)+.000001)*a2;
  float V=.5/max(.0001,mix(2.*nl*nv,nl+nv,a));
  vec3 F=f0+(1.-f0)*pow5(1.-lh);
  return ((1.-metal)*(1.-F)*c*.318309886+D*V*F)*nl;
}
`;
function fragment(o){
  return shared+receiver+pbr+(o.reflector?.header||'')+(o.lamp?.header||'')+(o.filter?.header||'')+(o.fragmentHeader||'')+`
void main(){
  vec3 P=vWorld,V=cameraPosition-P;
  float dist=length(V);V/=max(dist,.0001);
  vec3 N=normalize(vNorm);
  #ifdef DOUBLE_SIDED
    N=gl_FrontFacing?N:-N;
  #endif
  vec3 geometricNormal=N;
  vec2 uv0=vUV*saltTile+saltOffset;
  vec3 base=baseColor*vTint;
  float rough=saltFactors.x,metal=saltFactors.y,ao=saltFactors.z,alpha=saltFactors.w;
  vec3 emit=emission;
  #ifdef SALT_PACKED
    rough=vPbr.x;metal=vPbr.y;emit+=base*vPbr.z;ao*=vPbr.w;
  #endif
  #ifdef SALT_MAP
    vec4 texel=texture2D(paintMap,uv0);
    base*=texel.rgb;alpha*=texel.a;
  #endif
  #ifdef SALT_NORMAL
    N=perturb(P,N,uv0);
  #endif
  #ifdef SALT_GRAIN
    float grain=noiseAt(uv0*.7);
    base*=1.+(grain-.5)*saltGrain;
    rough+=saltGrain*(grain-.5)*.4;
  #endif
  `+(o.coat||'')+`
  #ifdef SALT_WET
    float wet=saltWet*sat(N.y*1.65+.08);
    base*=1.-.24*wet;rough=mix(rough,.14,wet);
  #endif
  `+(o.paint||'')+`
  #ifdef SALT_CLIP
    if(alpha<SALT_CLIP)discard;
  #endif
  float variance=max(dot(dFdx(N),dFdx(N)),dot(dFdy(N),dFdy(N)));
  #ifdef SALT_POOL
    rough=clamp(sqrt(rough*rough+min(.19,variance*.52)),.042,1.);
  #else
    rough=clamp(sqrt(rough*rough+min(.19,variance*.52)),.09,1.);
  #endif
  float nv=clamp(dot(N,V),.0001,1.),nl=max(0.,dot(N,saltSun));
  vec3 H=normalize(V+saltSun);
  float lh=sat(dot(saltSun,H)),nh=sat(dot(N,H));
  vec3 f0=mix(vec3(.04),base,metal);
  #ifdef SALT_POOL
    f0=mix(f0,vec3(.0204),pool);
  #endif
  float shadow=sunShadow(dot(geometricNormal,saltSun),geometricNormal);
  vec3 direct=directBRDF(base,f0,metal,rough,nv,nl,nh,lh)*saltEnergy*shadow;
  `+(o.filter?'direct*=tintAt(P);':'')+`
  float up=N.y*.5+.5;
  vec3 ambient=mix(saltGround,saltZenith,up)*.55+.21*saltHorizon;
  #ifdef SALT_PROBE
    vec3 incoming=ambient*vProbe.a+vProbe.rgb*saltBounce*mix(.08,1.,saltDay);
    #ifdef SALT_PROBE_SKY
      // Adapted from PlayCanvas probe-volume-chunks.js, MIT. Only sky fallback is affected.
      const vec3 luma=vec3(.2126,.7152,.0722);
      float transmission=sat(dot(incoming,luma)/max(1.e-6,dot(ambient,luma)));
      saltSkyLight=mix(1.,transmission,saltSkyOcclusion);
    #endif
    ambient=incoming;
  #endif
  vec3 indirect=base*(1.-metal)*ambient;
  vec3 R=reflect(-V,N);
  vec3 reflection=`+(o.reflector?.sample||'environmentColor(R,rough)')+`;
  vec3 edgeF=f0+(max(vec3(1.-rough),f0)-f0)*pow5(1.-nv);
  vec3 color=direct+(indirect*(1.-edgeF)+reflection*edgeF*saltReflection*(1.-rough*.49))*ao+emit;
  `+(o.shade||'')+(o.lamp?.apply||'')+(o.medium||'')+`
  color=airPerspective(color,-V,dist)*saltExposure;
  gl_FragColor=vec4(max(vec3(0.),color),alpha);
  `+encode+`
}`
}

// Surface uniforms are shared by reference. Update weather and light once for the whole rig.
export class Lighting{
  constructor({direction=[-.56,.78,.48],energy=[4.1,3.8,3.45],haze=.0032,
    environment=null,probes=null,shadow=null,lamp=null,exposure=1,noise,reflection=1,filter=null,probeOcclusion=1}={}){
    this.filter=filter;this.probeOcclusion=clamp(probeOcclusion);
    this.ownsNoise=!noise;this.noise=noise||noiseMap();this.environment=environment;this.shadow=shadow;this.materials=new Set();
    this.reflection=reflection;this.probes=probes;this.lamp=lamp;
    const sun=new Vector3(...direction).normalize();if(!sun.lengthSq())sun.set(0,1,0);
    this.uniforms={
      saltTime:U(0),saltWet:U(0),saltDeep:U(0),saltHaze:U(haze),saltRain:U(0),saltCloud:U(0),saltDay:U(1),
      saltSun:U(sun),saltEnergy:U(rgb(...energy)),saltZenith:U(rgb(.37,.58,.95)),
      saltHorizon:U(rgb(.94,1.03,1.12)),saltGround:U(rgb(.51,.43,.36)),
      saltAir:U(rgb(.75,.82,.96)),saltAbyss:U(rgb(.024,.27,.39)),saltWind:U(new Vector3(1,0,.2)),
      saltEnv:U(environment),saltNoise:U(this.noise),saltEnvPower:U(1.3),saltEnvTurn:U(0),
      saltEnvMax:U(Math.max(1,Math.log2(environment?.image?.width||512)-1.5)),saltExposure:U(exposure)
    };
    if(shadow)Object.assign(this.uniforms,shadow.uniforms);
    if(probes)Object.assign(this.uniforms,{saltField:U(probes.texture),fieldScale:U(probes.scale),fieldMin:U(probes.min),fieldSize:U(probes.size)},probes.uniforms);
  }
  setTime(seconds){this.uniforms.saltTime.value=seconds;return this}
  surface(options={}){
    const o={...options};o.probes=!!this.probes&&o.probes!==false;
    const defines={};
    if(this.environment&&o.environment!==false)defines.SALT_ENV=1;
    if(this.shadow&&o.shadow!==false){
      defines.SALT_SHADOW=1;
      if(o.soft!==false){
        if(this.shadow.contact&&o.soft!=='pcf')defines.SALT_CONTACT=1;
        else defines.SALT_SOFT=1
      }
    }
    if(o.probes){defines.SALT_PROBE=1;if(this.probes.uniforms?.saltFieldMix)defines.SALT_BLEND=1}
    if(o.lamp!==false)o.lamp=o.lamp||this.lamp;
    if(o.filter===undefined)o.filter=this.filter;
    if(o.probes&&(o.probeOcclusion??this.probeOcclusion)>0)defines.SALT_PROBE_SKY=1;
    if(o.packed)defines.SALT_PACKED=1;
    if(o.wetLayer)defines.SALT_POOL=1;
    if(o.map)defines.SALT_MAP=1;if(o.normalMap)defines.SALT_NORMAL=1;
    if(o.grain)defines.SALT_GRAIN=1;if(o.wet!==false)defines.SALT_WET=1;
    if(o.alphaTest>0)defines.SALT_CLIP=clamp(o.alphaTest).toFixed(4);
    const uniforms={...this.uniforms,...o.reflector?.uniforms,...o.lamp?.uniforms,...o.filter?.uniforms,baseColor:U(new Color(o.color??0xffffff)),emission:U(new Color(o.emission??0).multiplyScalar(o.intensity??1)),
      saltFactors:U(new Float32Array([o.roughness??.54,o.metalness??0,o.ao??1,o.opacity??1])),
      saltTile:U(new Vector2(...(o.tile||[1,1]))),saltOffset:U(new Vector2(...(o.offset||[0,0]))),
      saltSkyOcclusion:U(clamp(o.probeOcclusion??this.probeOcclusion)),saltReflection:U(o.reflection??this.reflection),saltBounce:U(o.bounce??1),saltGrain:U(o.grain??0),
      paintMap:U(o.map||null),saltNormal:U(o.normalMap||null),saltNormalScale:U(o.normalScale??1),...o.uniforms};
    const transparent=o.transparent??((o.opacity??1)<1);
    const mat=new ShaderMaterial({name:o.name||'Salt surface',vertexShader:vertex(o),fragmentShader:fragment(o),
      uniforms,defines,side:o.side??FrontSide,vertexColors:!!o.vertexColors,transparent,depthWrite:o.depthWrite??!transparent,
      depthTest:o.depthTest??true,toneMapped:o.toneMapped!==false,forceSinglePass:true});
    this.materials.add(mat);const forget=()=>{this.materials.delete(mat);mat.removeEventListener('dispose',forget)};
    mat.addEventListener('dispose',forget);return mat
  }
  glass({tint=0x94e0ed,opacity=.1,edge=.82,ior=1.48,roughness=.08,side=FrontSide,uniforms={},paint='',shade='',...opts}={}){
    const f0=Math.pow((ior-1)/(ior+1),2);
    return this.surface({...opts,name:opts.name||'Thin dielectric',color:tint,opacity,transparent:true,side,roughness,wet:false,depthWrite:false,shadow:false,probes:false,
      uniforms:{fresnelInfo:U(new Vector2(f0,edge)),...uniforms},fragmentHeader:'uniform vec2 fresnelInfo;\n'+(opts.fragmentHeader||''),paint,
      shade:`
      float refl=fresnelInfo.x+(1.-fresnelInfo.x)*pow5(1.-nv);
      float rim=pow(1.-nv,2.4);
      float glint=pow(sat(dot(R,saltSun)),180.)*2.;
      color=mix(base,reflection,min(1.,.54+refl*.63))+glint*saltEnergy+emit;
      alpha=sat(alpha+(rim*fresnelInfo.y+.06*refl+glint*.65));
      `+shade})
  }
  sky({clouds=true,stars=true}={}){
    const material=new ShaderMaterial({name:'Sky and atmosphere',uniforms:this.uniforms,defines:this.environment?{SALT_ENV:1}:{},
      side:BackSide,depthTest:true,depthWrite:false,
      vertexShader:`
      varying vec3 vRay;
      void main(){vRay=position;vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);gl_Position=p.xyww;}`,
      fragmentShader:shared+skyModel(clouds,stars,false)+`
      varying vec3 vRay;
      void main(){
        vec3 ray=normalize(vRay);
        vec3 sky=saltVisibleSky(ray,0.);
        sky=mix(sky,saltAbyss*(.25+.8*max(0.,ray.y)),saltDeep);
        gl_FragColor=vec4(sky*saltExposure,1.);
        `+encode+`
      }`
    });
    // A clay or depth override must never turn the far-plane box into a 2 m cube at the origin.
    material.allowOverride=false;
    const object=new Mesh(new BoxGeometry(2,2,2),material);
    object.name='Sky';object.frustumCulled=false;object.renderOrder=9000;object.userData.noBake=true;object.userData.saltSky=true;
    object.dispose=()=>{object.removeFromParent();object.geometry.dispose();material.dispose()};
    return object
  }
  dispose(){for(const mat of this.materials)mat.dispose();if(this.ownsNoise)this.noise.dispose()}
}
export function noiseMap(size=128,seed=421){
  if(!Number.isInteger(size)||size<1||size>4096)throw RangeError('Bad noise size');
  const next=random(seed),data=new Uint8Array(size*size);
  // One channel. Preserve the same seeded field as the former RGB triples.
  for(let i=0;i<data.length;i++){data[i]=next()*256;next();next()}
  const tex=new DataTexture(data,size,size,RedFormat,UnsignedByteType);
  tex.wrapS=tex.wrapT=RepeatWrapping;tex.minFilter=tex.magFilter=LinearFilter;tex.needsUpdate=true;return tex
}
export async function picture(url,{color=true,repeat=true,anisotropy=2,renderer}={}){
  const t=await new TextureLoader().loadAsync(url);
  t.colorSpace=color?SRGBColorSpace:NoColorSpace;
  if(repeat)t.wrapS=t.wrapT=RepeatWrapping;
  t.anisotropy=Math.min(anisotropy,renderer?.capabilities.getMaxAnisotropy()??4);return t
}
export {shared as lightGLSL,encode as outputGLSL};
const sunParts=new WeakMap();
export function combineSun(...filters){
  const parts=filters.filter(Boolean).flatMap(f=>sunParts.get(f)||f);
  if(parts.length<2)return parts[0]||null;
  const uniforms={};let header='',product='';
  for(let i=0;i<parts.length;i++){
    const f=parts[i],name='saltFilter'+i;
    for(const [key,slot] of Object.entries(f.uniforms||{})){
      if(uniforms[key]&&uniforms[key]!==slot)throw Error('Sun filter collision: '+key);
      uniforms[key]=slot
    }
    header+=f.header.replace(/\btintAt\b/g,name)+'\n';product+=(i?'*':'')+name+'(P)'
  }
  const combo={uniforms,header:header+'vec3 tintAt(vec3 P){return '+product+';}\n'};
  sunParts.set(combo,parts);return combo
}
