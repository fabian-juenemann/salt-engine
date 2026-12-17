import {Color,LinearMipmapLinearFilter,PerspectiveCamera,Vector2,Vector3,Vector4} from 'three';
import {noiseMap} from './lighting.js';
import {VIEW_GLSL} from './view-rect.js';

const slot=value=>({value});
const valid=(value,min,max)=>Number.isFinite(value)&&value>=min&&value<=max;
const triple=(v,min,max)=>Array.isArray(v)&&v.length===3&&[...v].every(n=>valid(n,min,max));
function strengthOf(n){
  if(!valid(n,0,4))throw RangeError('Expected underwater strength in [0,4]');
  return n
}

const clip=`
// Clip both the camera ray and its sunward projection before the loop.
// A parallel ray on an edge belongs to the closed volume.
vec2 saltUClip(vec2 t,vec2 origin,vec2 delta){
  // A far-plane inverse can perturb a parallel ray. Compare its entire
  // projected traverse against the same epsilon as point containment.
  bvec2 fixedAxis=lessThan(abs(delta)*max(t.y,.00001),vec2(.00001));
  if(any(greaterThan(mix(vec2(0.),abs(origin-.5),fixedAxis),vec2(.50001))))return vec2(0.);
  vec2 k=1./mix(delta,vec2(1.),fixedAxis);
  vec2 a=-origin*k,b=(1.-origin)*k;
  vec2 n=mix(min(a,b),vec2(0.),fixedAxis);
  vec2 f=mix(max(a,b),vec2(t.y),fixedAxis);
  return vec2(max(t.x,max(n.x,n.y)),min(t.y,min(f.x,f.y)));
}
`;

// The two modes share the same world-space projection. The projected grid
// stores displacement relative to a flat interface, with one channel per
// depth. Sample it at the same heights as Caustics.surface(). In open water
// the moving aperture is a two-frequency approximation in surface metres.
function field(layers,bounded){
  return `
#ifndef SALT_UNDERWATER_FIELD
#define SALT_UNDERWATER_FIELD
uniform sampler2D saltUMap;
uniform vec3 saltUL,saltUSigma,saltUEnergy,saltUFill;
uniform vec2 saltUHeight;
${bounded?'uniform vec4 saltUArea;':''}
${layers?`
uniform vec4 saltUFocus;
uniform float saltUFlux,saltUScale;
float saltURaw(vec2 entry,float h,float lod){
  vec4 light=textureLod(saltUMap,(entry-saltUArea.xy)*saltUArea.zw,lod);
  ${layers===1?'return light.r;':layers===2?'return mix(light.r,light.g,clamp(1.25*saltUFocus.y*h-.25,0.,1.));':`
  float slice=clamp(${layers-.75}*saltUFocus.y*h-.25,0.,${layers-1}.);
  return dot(light,max(vec4(0.),1.-abs(slice-vec4(0.,1.,2.,3.))));`}
}
float saltUFluxScale(){return saltUFocus.w*saltUFocus.z*saltUFlux/saltUScale;}
`:`
uniform float saltUClock;
float saltURaw(vec2 entry,float h,float lod){
  vec2 inv=1./vec2(textureSize(saltUMap,0));
  vec2 q=mat2(.866,.5,-.5,.866)*entry;
  vec2 wind=vec2(.128,-.087)*saltUClock;
  float a=textureLod(saltUMap,(q*.69+wind)*inv,max(0.,lod-1.6)).r;
  float b=textureLod(saltUMap,(q*2.35-wind*1.41+vec2(a,-a)*1.67)*inv,lod).r;
  float beam=smoothstep(.35,.8,a);
  float caustic=1.-smoothstep(.012,.134,abs(.64*b+.36*a-.56));
  return (.13+2.24*beam)*(.61+caustic*1.31);
}
float saltUFluxScale(){return 1.;}
`}
${bounded?clip:''}
bool saltWaterContains(vec3 p){
  float h=saltUHeight.x-p.y;
  return h>=0.&&h<=saltUHeight.y${bounded?'&&all(lessThanEqual(abs((p.xz-saltUArea.xy)*saltUArea.zw-.5),vec2(.50001)))':''};
}
vec2 saltUSpan(vec3 p,vec3 ray,float limit){
  float h=saltUHeight.x-p.y;
  vec2 t=vec2(0.,limit);
  if(abs(ray.y)>1.e-7){
    vec2 ends=vec2(h,h-saltUHeight.y)/ray.y;
    t=vec2(max(0.,min(ends.x,ends.y)),min(limit,max(ends.x,ends.y)));
  }else if(h<0.||h>saltUHeight.y)return vec2(0.);
  return ${bounded?'saltUClip(t,(p.xz-saltUArea.xy)*saltUArea.zw,ray.xz*saltUArea.zw)':'t'};
}
vec3 saltWaterMedium(vec3 radiance,vec3 eye,vec3 p){
  vec3 delta=p-eye;
  vec2 t=saltUSpan(eye,delta,1.);
  float path=length(delta)*max(0.,t.y-t.x);
  return mix(saltUFill,radiance,exp(-saltUSigma*path));
}
vec3 saltWaterEntry(vec3 p){
  return p+saltUL*(max(0.,saltUHeight.x-p.y)/saltUL.y);
}
float saltWaterGain(vec3 p,float lod){
  if(!saltWaterContains(p))return 0.;
  float h=saltUHeight.x-p.y;
  vec2 entry=saltWaterEntry(p).xz;
  ${bounded?`
  vec2 a=(entry-saltUArea.xy)*saltUArea.zw;
  if(any(greaterThan(abs(a-.5),vec2(.50001))))return 0.;`:''}
  return saltURaw(entry,h,lod)*saltUFluxScale();
}
vec3 saltWaterLight(vec3 p,float lod){
  float h=max(0.,saltUHeight.x-p.y);
  return saltUEnergy*saltWaterGain(p,lod)*exp(-saltUSigma*(h/saltUL.y));
}
#endif
`
}

const fragment=`
${VIEW_GLSL}
uniform mat4 invViewProj;
uniform vec3 eyePos;
uniform sampler2D sceneZ;
varying vec2 vUV;
`;

const scatter=`
uniform vec4 saltUOptics;
#ifdef SALT_U_SHADOW
precision highp sampler2DShadow;
uniform sampler2DShadow saltUDepth;
uniform mat4 saltUShadowVP;
uniform float saltUShadowBias,saltUShadowPower;
#endif

// Interleaved gradient noise, Jorge Jimenez, SIGGRAPH 2014.
float saltUPhase(vec2 pixel){
  return fract(52.9829189*fract(dot(pixel,vec2(.06711056,.00583715))));
}
vec3 saltUSun(vec3 ray,vec2 t,float h){
  float flux=saltUFluxScale();
  if(flux<=0.||dot(saltUEnergy,vec3(1.))<=0.)return vec3(0.);
  vec2 slope=saltUL.xz/saltUL.y;
  vec2 entry=eyePos.xz+slope*h;
  vec2 stepXZ=ray.xz-slope*ray.y;
  #ifdef SALT_U_AREA
    t=saltUClip(t,(entry-saltUArea.xy)*saltUArea.zw,stepXZ*saltUArea.zw);
    if(t.y<=t.x)return vec3(0.);
  #endif

  // Total optical distance at s is s + (h - s*ray.y) / light.y.
  // Traverse from shortest to longest, keeping each exponential in [0,1].
  float slopeT=1.-ray.y/saltUL.y;
  bool reverse=slopeT<0.;
  float lengthStep=(t.y-t.x)/float(SALT_U_STEPS);
  float ds=reverse?-lengthStep:lengthStep;
  float start=reverse?t.y:t.x;
  vec3 loss=saltUSigma*(abs(slopeT)*lengthStep);
  vec3 ratio=exp(-loss);
  // Mean transmission over the segment, including the zero-slope limit.
  vec3 mean=mix((1.-ratio)/max(loss,vec3(.001)),1.-.5*loss,lessThan(loss,vec3(.001)));
  vec3 weight=mean*exp(-saltUSigma*(start+max(0.,h-start*ray.y)/saltUL.y));

  // A fixed subpixel phase preserves the sampling lattice across frames.
  float phase=saltUPhase(gl_FragCoord.xy);
  phase=.5+(phase-.5)*saltUOptics.w;
  float s=start+(reverse?1.-phase:phase)*ds;
  entry+=stepXZ*s;
  stepXZ*=ds;
  float depth=h-ray.y*s;
  #ifdef SALT_U_GRID
    vec2 footprint=stepXZ*saltUArea.zw*vec2(textureSize(saltUMap,0));
    float lod=min(3.6,.5*log2(1.+.195*dot(footprint,footprint)));
  #else
    float lod=min(1.7,.5*log2(1.+.29*dot(stepXZ,stepXZ)));
  #endif
  #ifdef SALT_U_SHADOW
    vec3 shadow=(saltUShadowVP*vec4(eyePos+ray*s,1.)).xyz*.5+.5;
    vec3 shadowStep=mat3(saltUShadowVP)*ray*(ds*.5);
    shadow.z-=saltUShadowBias;
  #endif
  vec3 sum=vec3(0.);
  for(int i=0;i<SALT_U_STEPS;i++){
    float power=saltURaw(entry,depth,lod);
    #ifdef SALT_U_SHADOW
      vec3 d=abs(shadow-.5);
      float fade=1.-smoothstep(.41,.5,max(d.x,max(d.y,d.z)));
      power*=1.-(1.-textureGrad(saltUDepth,shadow,vec2(0.),vec2(0.)))*saltUShadowPower*fade;
      shadow+=shadowStep;
    #endif
    #ifdef SALT_U_TINT
      sum+=weight*power*tintAt(vec3(entry.x,saltUHeight.x,entry.y));
    #else
      sum+=weight*power;
    #endif
    entry+=stepXZ;
    depth-=ray.y*ds;
    weight*=ratio;
  }
  float g=saltUOptics.y;
  float p=max(.001,1.+g*g-2.*g*dot(ray,saltUL));
  float phaseWeight=.07957747*(1.-g*g)*inversesqrt(p)/p;
  return sum*saltUEnergy*(flux*phaseWeight*lengthStep);
}

vec3 saltUWet(){
  if(saltUOptics.x<=0.)return vec3(0.);
  float z=textureLod(sceneZ,SV_CLAMP(sceneZ,vUV),0.).r;
  vec4 p=invViewProj*vec4(vUV*2.-1.,z*2.-1.,1.);
  vec3 v=p.xyz/max(.000001,p.w)-eyePos;
  float endT=length(v);
  if(endT<=.00001)return vec3(0.);
  vec3 ray=v/endT;
  vec2 t=saltUSpan(eyePos,ray,min(endT,saltUOptics.z));
  float h=saltUHeight.x-eyePos.y;
  if(t.y<=t.x)return vec3(0.);
  vec3 sum=saltUSun(ray,t,h);
  #ifdef AIR_SPOT
    if(spotPower>0.&&dot(spotColor.rgb,vec3(1.))>0.){
      // A near-eye torch has similar path lengths in both directions.
      float k=max(.001,2.*saltUSigma.g);
      sum+=spotScatter(ray,t.y,k,vec2(0.))*(.265/k);
    }
  #endif
  return sum*saltUOptics.x;
}

void main(){
  #ifdef SALT_U_LINE
    float wet=saltUnder(vUV);
  #else
    float wet=saltWaterContains(eyePos)?1.:0.;
  #endif
  vec4 dry=vec4(0.,0.,0.,1.);
  if(wet<1.){
    #ifdef SALT_U_AIR
      saltDryPass(dry);
    #endif
    if(wet<=0.){gl_FragColor=dry;return;}
  }
  // Existing surface shaders already attenuate the eye path. Only add
  // scattered radiance on the wet side, also in partial-coverage pixels.
  vec3 radiance=saltUWet()*HDR_ENCODE;
  // Dither only the packed RGBA8 fallback. Thin shafts can be fainter than
  // a single encoded step. A static pattern keeps paused frames stable.
  if(HDR_ENCODE<.5&&any(greaterThan(radiance,vec3(0.)))){
    radiance=max(vec3(0.),radiance+(saltUPhase(gl_FragCoord.yx)-.5)/255.);
  }
  gl_FragColor=mix(dry,vec4(radiance,1.),wet);
}
`;

// Camera-only scenes can opt into a matching surface shader without a
// reflection camera. A projected grid already has its own BRDF hook.
function directBeam(tint){
  return `
  if(saltWaterContains(P)){
    vec3 subHalf=V+saltUL;subHalf*=inversesqrt(max(.0000001,dot(subHalf,subHalf)));
    vec3 sunlit=directBRDF(base,f0,metal,rough,nv,max(0.,dot(N,saltUL)),
      sat(dot(N,subHalf)),sat(dot(saltUL,subHalf)))*saltWaterLight(P,.48)*shadow;
    ${tint?'sunlit*=tintAt(saltWaterEntry(P));':''}
    color+=sunlit-direct;direct=sunlit;
  }
`
}

function areaOf(bounds,grid){
  let box;
  if(bounds!=null){
    if(!Array.isArray(bounds)||bounds.length!==4||![...bounds].every(Number.isFinite))throw RangeError('Expected finite underwater bounds');
    const [x,z,r,b]=bounds;
    if(!(r-x>=1.e-5&&b-z>=1.e-5&&Number.isFinite(r-x+(b-z))))throw RangeError('Expected underwater bounds [minX,minZ,maxX,maxZ]');
    box=new Vector4(x,z,1/(r-x),1/(b-z))
  }
  if(!grid)return box;
  if(box&&!grid.equals(box))throw RangeError('Underwater bounds disagree with the caustic grid');
  return grid
}
function bodyOf(air){
  if(!air)return fragment;
  if(!air.uniforms||!air.defines||typeof air.shader!=='string'||!air.fog?.isVector4)throw TypeError('Expected an Atmosphere');
  // Give the existing dry integrator its own entry point in the same pass.
  const source=air.shader.replace(/\bvoid\s+main\s*\(\s*\)/,'void saltDryPass(out vec4 saltDryColor)');
  if(source===air.shader||!source.includes('gl_FragColor'))throw TypeError('Expected an Atmosphere shader entry point');
  // saltDryPass runs inside the non-uniform wet < 1 branch: every depth read there needs an explicit LOD.
  const dry=source.replaceAll('gl_FragColor','saltDryColor')
    .replace(/texture2D\(sceneZ,(SV_CLAMP\(sceneZ,vUV\)|vUV)\)/g,'textureLod(sceneZ,$1,0.)');
  if(/texture2D\(\s*sceneZ/.test(dry))throw TypeError('Expected an Atmosphere depth read with an explicit LOD');
  return dry
}

export class Underwater{
  constructor({air=null,line=null,focus=null,pattern=null,bounds=line?.bounds,level=focus?.level??line?.level??0,
    depth=focus?.depth??line?.depth??16,direction,energy,absorption,shadow=true,
    strength=.052,forward=.46,range=21,steps=10,jitter=.67,scatter:fill=[.009,.074,.112]}={}){
    strengthOf(strength);
    if(!(triple(fill,0,4096)&&valid(level,-1.e6,1.e6)&&valid(depth,1.e-5,1.e5)&&valid(forward,-.95,.95)&&valid(range,1.e-5,1.e5)&&
       Number.isInteger(steps)&&steps>=1&&steps<=64&&valid(jitter,0,1)&&typeof shadow==='boolean'))
      throw RangeError('Bad underwater volume or integration settings');
    if(focus){
      if(!focus.uniforms?.saltCFocus?.value?.isTexture||!focus.uniforms?.saltCBox?.value?.isVector4||
          !focus.lighting?.uniforms?.saltEnergy||![1,2,3,4].includes(focus.layers)||focus.closed)throw TypeError('Expected live Caustics');
      if(pattern||energy!==undefined||direction!==undefined||absorption!==undefined||focus.level!==level||focus.depth!==depth)
        throw RangeError('Caustics supply the pattern, light, absorption, level and depth')
    }else{
      direction??=[-.32,.82,.49];energy??=[2.6,6.3,7.8];absorption??=[.32,.132,.089];
      if(!(triple(direction,-1.e6,1.e6)&&direction[1]>.01*Math.hypot(...direction)&&
           triple(energy,0,4096)&&triple(absorption,0,100)))throw RangeError('Bad underwater RGB or upward light direction');
      if(pattern!==null&&(!pattern?.isTexture||pattern.isCubeTexture||pattern.isDepthTexture||pattern.isData3DTexture||
        pattern.isDataArrayTexture||pattern.isCompressedArrayTexture))throw TypeError('Expected a 2D intensity pattern')
    }
    const a=focus?.uniforms,box=areaOf(bounds,a?.saltCBox.value);
    if(line){
      if(typeof line.header!=='string'||!line.uniforms?.saltWLMode)throw TypeError('Expected a Waterline');
      if(!box?.equals(areaOf(line.bounds))||level!==line.level||depth!==line.depth)throw RangeError('Waterline and water volume disagree')
    }
    const airSource=bodyOf(air),filter=focus?.lighting.filter,extraTint=!air?.defines.AIR_FILTER&&filter;
    this.focus=focus;
    this.line=line;
    this.air=air;
    this.closed=false;
    this.ownsPattern=!focus&&pattern===null;
    if(this.ownsPattern){
      pattern=noiseMap(64,631);
      pattern.generateMipmaps=true;pattern.minFilter=LinearMipmapLinearFilter;pattern.name='Water aperture'
    }
    this.pattern=focus?.texture??pattern;
    this.bytes=this.ownsPattern?5461:0;
    this.steps=steps;
    this.direction=focus?.direction??new Vector3(...direction).normalize();
    this.absorption=focus?.absorption??new Vector3(...absorption);
    this.energy=focus?.lighting.uniforms.saltEnergy.value??new Color(...energy);
    this.scatter=new Vector3(...fill);
    this.header=field(focus?.layers,!!box);
    this.defines={...air?.defines,SALT_U_STEPS:steps};
    this.uniforms={...air?.uniforms,...line?.uniforms,...extraTint?.uniforms,
      saltUHeight:slot(new Vector2(level,depth)),saltUOptics:slot(new Vector4(strength,forward,range,jitter)),
      saltUFill:slot(this.scatter),saltUMap:a?.saltCFocus??slot(this.pattern),saltUL:a?.saltCL??slot(this.direction),
      saltUSigma:a?.saltCAbsorption??slot(this.absorption),saltUEnergy:focus?.lighting.uniforms.saltEnergy??slot(this.energy)};
    if(air)this.defines.SALT_U_AIR=1;
    if(line)this.defines.SALT_U_LINE=1;
    if(box){this.uniforms.saltUArea=a?.saltCBox??slot(box);this.defines.SALT_U_AREA=1}
    if(focus){
      this.defines.SALT_U_GRID=1;
      if(filter||air?.defines.AIR_FILTER)this.defines.SALT_U_TINT=1;
      Object.assign(this.uniforms,{saltUFocus:a.saltCParams,saltUFlux:a.saltCFlux,saltUScale:a.saltCScale});
      if(shadow&&focus.underwaterShadow){
        this.defines.SALT_U_SHADOW=1;
        Object.assign(this.uniforms,{saltUDepth:a.saltCSubDepth,saltUShadowVP:a.saltCSubVP,
          saltUShadowBias:a.saltCSubBias,saltUShadowPower:a.saltCSubPower})
      }
    }else this.uniforms.saltUClock=slot(0);
    this.shader=[airSource,extraTint?.header,line?.header,this.header,scatter].join('\n')
  }
  get active(){
    return !this.closed&&(!!this.air?.active||(this.strength>0&&(!this.line||this.line.fraction>0)))
  }
  get strength(){return this.uniforms.saltUOptics.value.x}
  set strength(n){this.uniforms.saltUOptics.value.x=strengthOf(n)}
  surface(options={}){
    if(this.closed)throw Error('Underwater disposed');
    const base=this.focus?this.focus.surface(options):options;
    const uniforms={...base.uniforms};
    for(const name in this.uniforms)if(name.startsWith('saltU'))uniforms[name]=this.uniforms[name];
    return {...base,uniforms,fragmentHeader:this.header+(base.fragmentHeader||''),
      shade:(this.focus?'':directBeam(options.filter))+(base.shade||''),
      medium:(base.medium||'')+'\ncolor=saltWaterMedium(color,cameraPosition,P);\n'}
  }
  seek(seconds){
    if(!Number.isFinite(seconds)||Math.abs(seconds)>1.e9)throw RangeError('Bad underwater time');
    if(this.uniforms.saltUClock)this.uniforms.saltUClock.value=seconds;
    return this
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;
    if(this.ownsPattern)this.pattern.dispose()
  }
}

// ViewTarget reprojects the world-space hit through the stored capture VP.
// Keep its source camera still over a small, bounded movement of the eye.
// The main camera and the refracted and reflected ray directions stay live.
function sourceAt(out,camera,x,z){
  out.matrix.copy(camera.matrixWorld);
  const a=out.matrix.elements;
  a[12]=x;a[14]=z;
  out.matrixWorldNeedsUpdate=true;
  out.near=camera.near;out.far=camera.far;out.zoom=camera.zoom;
  out.projectionMatrix.copy(camera.projectionMatrix);
  out.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
  out.layers.mask=camera.layers.mask
}

export class WaterViewCache{
  constructor(surface,{distance=.1,turn=.018}={}){
    if(!surface?.dry?.target||!surface.waves?.sample||!surface.uniforms?.directWater||
       typeof surface.capture!=='function'||surface.closed)throw TypeError('Expected a live WaterSurface');
    if(!valid(distance,0,1)||!valid(turn,0,.2))throw RangeError('Bad water capture tolerance');
    this.surface=surface;
    this.distance=distance;this.turn=turn;
    this._view=new PerspectiveCamera();this._view.matrixAutoUpdate=false;
    this._sample=new Vector4();this._source=null;this.reused=0
  }
  invalidate(){
    this._source=null;this.surface.invalidate();return this
  }
  capture(renderer,scene,camera,epoch=0,wetEpoch=epoch){
    const w=this.surface;
    if(w.closed||w.busy||!w.mesh.visible)return false;
    if(!camera?.isPerspectiveCamera)throw TypeError('Water needs a perspective camera');
    camera.updateWorldMatrix(true,false);
    const m=camera.matrixWorld.elements,x=m[12],z=m[14],h=w.level-m[13],b=w.bounds;
    const inside=x>=b[0]&&z>=b[1]&&x<=b[2]&&z<=b[3]&&h<=w.depth;
    const sub=inside&&h>0,view=this._view,a=view.matrix.elements,dry=w.dry;
    const dx=x-a[12],dz=z-a[14],dy=sub?0:m[13]-a[13];
    const distance2=dx*dx+dy*dy+dz*dz;
    // Looking up through Snell's window magnifies errors around occluders.
    // Narrow the spatial tolerance as that opening approaches the centre.
    const gaze=sub?Math.max(0,Math.min(1,(-m[9]-.31)*2.62)):0;
    const tolerance=this.distance*(1-gaze);
    const band=Math.max(.21,w.waves.amplitude+(w.waves.ripples?.heightRange||0)+.025);
    let hold=this._source===camera&&dry.count===this._stamp&&dry.ready&&!dry.dirty&&dry.lastEpoch===epoch&&
      sub===w.underwater&&inside===this._inside&&Math.abs(h)>band&&distance2<=tolerance*tolerance&&
      view.layers.mask===camera.layers.mask&&view.far===camera.far;
    if(hold&&!sub){
      // A mirror is angle-sensitive. Its overscan must cover the movement.
      let error=0;
      for(let i=0;i<12;i++){const e=a[i]-m[i];error+=e*e}
      hold=w.overscan>1&&error<=2*this.turn*this.turn&&view.projectionMatrix.equals(camera.projectionMatrix)
    }
    if(!hold){
      this._source=null;
      const changed=w.capture(renderer,scene,camera,epoch,wetEpoch);
      if(Math.abs(h)>band&&dry.ready&&dry.lastEpoch===epoch&&dry.previous.equals(camera.matrixWorld)){
        sourceAt(view,camera,x,z);
        this._source=camera;this._inside=inside;this._stamp=dry.count
      }
      return changed
    }
    // The dry opening seen from below depends only on X and Z. Follow the
    // real rotation, projection and depth in the dynamic wet mirror.
    if(sub)sourceAt(view,camera,a[12],a[14]);
    try{
      const changed=w.capture(renderer,scene,view,epoch,wetEpoch);
      if(dry.count===this._stamp&&distance2>0)this.reused++;
      return changed
    }finally{
      // The material path starts at the true eye, including local wave height.
      const offset=inside?w.waves.sample(x,z,this._sample).z:0;
      w.uniforms.directWater.value.set(h+offset,w.level,inside?1:0)
    }
  }
}
