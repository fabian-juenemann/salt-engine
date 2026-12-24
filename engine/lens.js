import {
  WebGLRenderTarget,LinearFilter,LinearMipmapLinearFilter,NearestFilter,DepthTexture,AlwaysDepth,
  HalfFloatType,UnsignedByteType,UnsignedInt101111Type,UnsignedIntType,RGBFormat,RGBAFormat,RedFormat,SRGBColorSpace,
  Matrix4,Vector2,Vector3,Vector4,Quaternion,Color,Object3D,Mesh,PlaneGeometry,ShaderMaterial,WebGLCoordinateSystem
} from 'three';
import {FullScreenQuad} from 'three/addons/postprocessing/Pass.js';
import {clamp} from './math.js';
import {compileForTarget} from './context.js';
import {SUN_STATIC_LAYER} from './sun-shadows.js';
import {TemporalResolve,ExposureMeter} from './temporal.js';
import {VIEW_GLSL,viewTarget,viewDefine} from './view-rect.js';
import {AmbientOcclusion,AO_DEFAULTS,CONTACT_DEFAULTS,OCCLUSION_GLSL} from './ao.js';
import {createPrepass} from './prepass.js';
import {createDepthPyramid} from './depth-pyramid.js';
import {AERIAL_GLSL,hasAerialUniforms} from './aerial.js';
import {registerCaptureGuard} from './capture-scope.js';
import {LENS_USES,USES_GLSL,LensVariants,keepShown} from './lens-variants.js';
import {settling} from './steady-marks.js';

/** Objects on this layer draw after a copy of the scene depth, so soft particles can read it. */
export const SOFT_LAYER=30;
const SOFT_BIT=1<<SOFT_LAYER;
const u=value=>({value});
const AERIAL_KEYS=['saltAerialLUT','saltAerialInfo','saltAerialSun'];
const vertex=`
varying vec2 vUV;
void main(){
  vUV=position.xy*.5+.5;
  gl_Position=vec4(position.xy,0.,1.);
}`;
// Film grain dither of the default path; an output shader dithers itself.
// Same text as the inline dither in compose(); setOutput() checks the match against compose().
const DITHER='if(lensFilm.x>0.)o.rgb+=(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5)*lensFilm.x;';
const compose=(output,droplets)=>`
varying vec2 vUV;
${VIEW_GLSL}${USES_GLSL}
uniform sampler2D beauty,sceneZ;
uniform vec2 pixel;
uniform vec4 grade,lens;
uniform vec4 glass,optics;
uniform mat4 previousClip;
uniform float timeExposure,glowGain,enlarged;
#ifdef HALF_BLUR
  uniform sampler2D blurBuffer;
#endif
#ifdef PACKED_BLUR
  uniform sampler2D blurInput;
#endif
#ifdef METER
  uniform sampler2D exposureEV;
  uniform bool hasExposure;
  // Subject region of the meter (centre, half size in view uv) and 1 while its lift texel is live.
  uniform vec4 lensSubject;
  uniform float lensSubjectLift;
  ${ExposureMeter.decoder}
#endif
#ifdef VEIL
  uniform sampler2D veil;
  uniform bool hasVeil;
#endif
#ifdef GLOW
  uniform sampler2D highlights;
#endif
#ifdef UPSCALE
  uniform sampler2D lensUpscaled;
#endif
uniform vec2 lensOutPixel;
${droplets?.glsl??''}
${output?.glsl??''}
float invZ(float raw){return max(1.e-7,mix(lens.z,lens.w,raw));}
// First radial coefficient of the inverse lens map. Normalizing by the
// sensor diagonal keeps circles circular at both portrait and landscape.
vec2 sourceUV(vec2 uv){
  if(!SALT_LENS_USES(${LENS_USES.distortion})||optics.x==0.)return uv;
  vec2 p=uv*2.-1.;
  float radius2=dot(p*p,optics.yz);
  return .5+.5*p*((1.+optics.x*radius2)/(1.+max(0.,optics.x)));
}
vec3 throughAir(vec3 c,vec2 uv){
  #ifdef VEIL
  if(hasVeil){
    vec4 h=textureLod(veil,SV_CLAMP(veil,uv),0.);
    c=c*h.a+h.rgb/HDR_ENCODE;
  }
  #endif
  return c;
}
vec3 exposed(vec2 uv){return throughAir(textureLod(beauty,SV_CLAMP(beauty,uv),0.).rgb,uv);}
// Compressed light in [0,1): the space of the upscaler and the sharpener.
vec3 packLight(vec3 c){return c/(1.+max(c.r,max(c.g,c.b)));}
// The picture at display size: the EASU image when the canvas is larger.
vec3 shown(vec2 uv){
  #ifdef UPSCALE
    if(SALT_LENS_USES(${LENS_USES.upscale})&&enlarged>0.)return throughAir(textureLod(lensUpscaled,uv,0.).rgb,uv);
  #endif
  return exposed(uv);
}
// Robust contrast-adaptive sharpening after AMD FidelityFX FSR 1.0 RCAS (MIT,
// see NOTICE.txt), written from the published algorithm: the strongest negative
// lobe that keeps the five-tap cross inside the packed range, times optics.w,
// halved where the cross looks like noise. It runs at display resolution after
// the temporal resolve, so sharpened detail never returns to the history.
vec3 sharpen(vec3 c,vec2 uv){
  vec2 s=SALT_LENS_USES(${LENS_USES.upscale})&&enlarged>0.?lensOutPixel:pixel;
  vec3 e=packLight(c),b=packLight(shown(uv-vec2(0.,s.y))),h=packLight(shown(uv+vec2(0.,s.y)));
  vec3 d=packLight(shown(uv-vec2(s.x,0.))),f=packLight(shown(uv+vec2(s.x,0.)));
  float bL=b.g+.5*(b.r+b.b),dL=d.g+.5*(d.r+d.b),eL=e.g+.5*(e.r+e.b),fL=f.g+.5*(f.r+f.b),hL=h.g+.5*(h.r+h.b);
  float spread=max(max(max(bL,dL),max(fL,hL)),eL)-min(min(min(bL,dL),min(fL,hL)),eL);
  float calm=1.-.5*clamp(abs(.25*(bL+dL+fL+hL)-eL)/max(spread,1.e-5),0.,1.);
  vec3 lo=min(min(b,d),min(f,h)),hi=max(max(b,d),max(f,h));
  vec3 room=max(-min(lo,e)/(4.*hi+1.e-5),(1.-max(hi,e))/(4.*lo-4.));
  float lobe=max(-.1875,min(max(room.r,max(room.g,room.b)),0.))*optics.w*calm;
  vec3 r=(lobe*(b+d+f+h)+e)/(4.*lobe+1.);
  return r/max(1.e-4,1.-max(r.r,max(r.g,r.b)));
}
float footprint(vec2 center,float raw,out float coc,out vec2 shift){
  coc=clamp(glass.x*(1.-lens.x*invZ(raw)),-glass.y,glass.y);
  shift=vec2(0.);
  if(lens.y>0.&&glass.z>0.){
    vec2 ndc=center*2.-1.;
    vec4 p=previousClip*vec4(ndc,raw*2.-1.,1.);
    // Keep the signed direction even when the previous position was
    // behind the eye. Bound the displacement before the perspective divide.
    vec2 motion=(p.xy-ndc*p.w)*(.5*lens.y)/pixel;
    shift=motion/max(max(p.w,.001),length(motion)/glass.z);
  }
  return abs(coc)+length(shift);
}
vec3 integrate(vec3 original,vec2 center,float invDepth,float coc,vec2 shift){
  float radius=abs(coc);
  // A single spiral integrates the finite aperture and shutter. Reject
  // cross-depth samples so foreground objects do not paint the background.
  float a=6.283185*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  vec2 circle=vec2(cos(a),sin(a));
  vec3 sum=original;float weights=1.;
  for(int i=0;i<BLUR_TAPS;i++){
    float q=(float(i)+.5)/float(BLUR_TAPS);
    vec2 uv=clamp(center+pixel*(circle*(sqrt(q)*radius)+shift*(q-.5)),0.,1.);
    #ifdef PACKED_BLUR
      vec4 layer=textureLod(blurInput,SV_CLAMP(blurInput,uv),0.);
      float z=layer.a;
    #else
      float z=invZ(textureLod(sceneZ,SV_CLAMP(sceneZ,uv),0.).r);
    #endif
    float gate=1.-smoothstep(.018*z,.19*z,z-invDepth);
    if(coc<-.01)gate=max(gate,.25);
    if(gate>0.){
      #ifdef PACKED_BLUR
        vec3 tap=layer.rgb;
      #else
        vec3 tap=exposed(uv);
      #endif
      float w=gate*(1.+.18*min(4.,dot(tap,vec3(.21,.72,.07))));
      sum+=tap*w;weights+=w;
    }
    circle=mat2(-.73736887,.67549029,-.67549029,-.73736887)*circle;
  }
  return sum/weights;
}
#ifdef HALF_BLUR
vec3 upsampleBlur(vec2 uv,float z,vec3 original){
  // A single linear sample on a smooth surface, a depth-aware 2x2
  // reconstruction on an occlusion boundary. Keep isolated fine geometry.
  vec4 blur=textureLod(blurBuffer,SV_CLAMP(blurBuffer,uv),0.);
  if(abs(z-blur.a)<.008*z)return blur.rgb;
  ivec2 size=SV_SIZE(blurBuffer);
  vec2 pos=uv*vec2(size)-.5,f=fract(pos);
  ivec2 base=ivec2(floor(pos));
  vec3 sum=vec3(0.);float weights=0.;
  for(int j=0;j<2;j++)for(int i=0;i<2;i++){
    ivec2 k=ivec2(i,j);
    vec4 b=texelFetch(blurBuffer,clamp(base+k,ivec2(0),size-1),0);
    vec2 w=mix(1.-f,f,vec2(k));
    float weight=w.x*w.y*(1.-smoothstep(.012*z,.09*z,abs(z-b.a)));
    sum+=b.rgb*weight;weights+=weight;
  }
  return weights>.0001?sum/weights:original;
}
#endif
#ifdef PACK_BLUR
void main(){
  // Use one representative depth per footprint. Average color on smooth
  // regions, sample its actual surface when the footprint spans two layers.
  ivec2 size=SV_SIZE(sceneZ);
  vec2 p=vUV*vec2(size);
  ivec2 ij=ivec2(p),other=clamp(ij+ivec2(sign(fract(p)-.5)),ivec2(0),size-1);
  float z=invZ(texelFetch(sceneZ,ij,0).r);
  float x=invZ(texelFetch(sceneZ,ivec2(other.x,ij.y),0).r);
  float y=invZ(texelFetch(sceneZ,ivec2(ij.x,other.y),0).r);
  float xy=invZ(texelFetch(sceneZ,other,0).r);
  float delta=max(max(abs(z-x),abs(z-y)),abs(z-xy));
  vec2 uv=delta>.015*z?(vec2(ij)+.5)*pixel:vUV;
  gl_FragColor=vec4(exposed(uv),z);
}
#elif defined(MAKE_BLUR)
void main(){
  float raw=textureLod(sceneZ,SV_CLAMP(sceneZ,vUV),0.).r,coc;
  vec2 shift;
  float extent=footprint(vUV,raw,coc,shift),z=invZ(raw);
  #ifdef PACKED_BLUR
    vec3 c=texelFetch(blurInput,ivec2(gl_FragCoord.xy),0).rgb;
  #else
    vec3 c=exposed(vUV);
  #endif
  if(extent>1.75)c=integrate(c,vUV,z,coc,shift);
  gl_FragColor=vec4(c,z);
}
#else
uniform mat4 invViewProj;
uniform vec3 eyePos,lensSunWay,lensFadeColor;
uniform vec4 lensFog,lensFogLight,lensFogSun,lensFilm,lensCurtain;
uniform vec4 lensGradeSphere[4],lensGradeShape[4],lensGradeTint[4];
uniform float lensWorld;
#ifdef SKY_AERIAL
${AERIAL_GLSL}
#endif
#ifdef OCCLUSION
  ${OCCLUSION_GLSL}
#endif
vec3 lensSample(vec3 original,float raw,vec2 center){
  float coc;vec2 shift;
  float extent=footprint(center,raw,coc,shift);
  if(extent<.55)return original;
  float z=invZ(raw);
  #ifdef HALF_BLUR
    #ifdef NATIVE_SHUTTER
      if(glass.x<=0.)return integrate(original,center,z,coc,shift);
    #endif
    if(extent>=3.25)return upsampleBlur(center,z,original);
    if(extent>1.75)return mix(integrate(original,center,z,coc,shift),
      upsampleBlur(center,z,original),smoothstep(1.75,3.25,extent));
  #endif
  return integrate(original,center,z,coc,shift);
}
vec3 worldAt(vec2 uv,float raw){
  vec4 h=invViewProj*vec4(uv*2.-1.,raw*2.-1.,1.);
  return h.xyz/h.w;
}
// Exponential height fog, integrated in closed form from the eye to the
// surface. The sky integrates to the far distance and stops at maxOpacity.
// lensFog: density at eye height, falloff, max opacity, sky distance.
vec3 heightFog(vec3 c,vec3 world,float raw){
  vec3 ray=world-eyePos;
  float span=max(length(ray),1.e-4);
  vec3 dir=ray/span;
  if(raw>=1.)span=lensFog.w;
  float k=max(lensFog.y*dir.y*span,-60.);
  float shape=abs(k)>1.e-3?(1.-exp(-k))/k:1.-.5*k;
  float opacity=min(lensFog.z,1.-exp(-lensFog.x*span*shape));
  // Schlick's approximation of the Henyey-Greenstein phase, peak scaled to one.
  float lobe=(1.-lensFogSun.a)/(1.-lensFogSun.a*dot(dir,lensSunWay));
  vec3 light=lensFogLight.rgb+lensFogSun.rgb*(lensFogLight.a*lobe*lobe);
  return mix(c,light,opacity);
}
// Up to four graded spheres with a smooth edge of width feather.
vec3 worldGrade(vec3 c,vec3 world){
  for(int i=0;i<4;i++){
    vec4 s=lensGradeSphere[i];
    if(s.w<=0.)continue;
    vec4 g=lensGradeShape[i],t=lensGradeTint[i];
    float w=1.-smoothstep(s.w-max(g.x,1.e-4*s.w),s.w,distance(world,s.xyz));
    if(w<=0.)continue;
    vec3 d=c*t.rgb*exp2(g.y)*vec3(1.+t.a*.12,1.,1.-t.a*.12);
    d=mix(vec3(dot(d,vec3(.2126,.7152,.0722))),d,g.z);
    d=max(vec3(0.),(d-.18)*g.w+.18);
    c=mix(c,d,w);
  }
  return c;
}
#ifdef GLOW
// Film halation: light that crossed the emulsion returns from the film base as
// a red glow around bright sources. Reuses the mips of the bloom highlights;
// lensCurtain.w is zero when they are not kept (SoftGlow stores a wide glow).
vec3 halation(vec2 uv){
  vec3 h=.55*textureLod(highlights,uv,2.2*lensCurtain.w).rgb+.45*textureLod(highlights,uv,3.8*lensCurtain.w).rgb;
  return vec3(1.,.36,.12)*(dot(h,vec3(.3,.5,.2))*lensFilm.z/(HDR_ENCODE*max(timeExposure,1.e-12)));
}
#endif
// Film grain, the dither and the curtain act on the output values. Grain is a
// per-frame integer hash, strongest in the mid tones. The dither is
// interleaved gradient noise (Jimenez 2014) of one output step.
vec4 lensFinish(vec4 o){
  if(SALT_LENS_USES(${LENS_USES.grain})&&lensFilm.y>0.){
    uvec3 v=uvec3(uvec2(gl_FragCoord.xy),uint(lensFilm.w))*1664525u+1013904223u;
    v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;
    v^=v>>16u;
    v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;
    float n=float(v.x>>8u)*(1./16777216.)-.5;
    float l=clamp(dot(o.rgb,vec3(.2126,.7152,.0722)),0.,1.);
    o.rgb=max(o.rgb+n*lensFilm.y*(.3+2.8*l*(1.-l)),0.);
  }
  if(SALT_LENS_USES(${LENS_USES.curtain})&&lensCurtain.y>0.)o.rgb=mix(o.rgb,lensFadeColor,lensCurtain.y);
  ${output?'':`if(lensFilm.x>0.)o.rgb+=(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5)*lensFilm.x;`}
  if(SALT_LENS_USES(${LENS_USES.curtain})&&lensCurtain.x>0.)o.rgb*=clamp((min(vUV.y,1.-vUV.y)-lensCurtain.x)/lensCurtain.z+.5,0.,1.);
  return o;
}
void main(){
  vec2 uv=sourceUV(vUV);
  ${droplets?`vec4 wetLens=saltDroplets(vUV);
  uv=clamp(uv+wetLens.xy,vec2(0.),vec2(1.));`:''}
  vec3 c=shown(uv);
  if(SALT_LENS_USES(${LENS_USES.sharpen})&&optics.w>0.)c=sharpen(c,uv);
  float raw=1.;
  bool lensNeedZ=SALT_LENS_USES(${LENS_USES.blur})&&(glass.x>0.||lens.y>0.)||SALT_LENS_USES(${LENS_USES.fog})&&lensFog.x>0.||SALT_LENS_USES(${LENS_USES.world})&&lensWorld>0.;
  #ifdef OCCLUSION
  lensNeedZ=lensNeedZ||SALT_LENS_USES(${LENS_USES.occlusion})&&lensOcclusionMix.x+lensOcclusionMix.y>0.;
  #endif
  #ifdef SKY_AERIAL
  lensNeedZ=true;
  #endif
  if(lensNeedZ)raw=texture2D(sceneZ,SV_CLAMP(sceneZ,uv)).r;
  if(SALT_LENS_USES(${LENS_USES.blur})&&(glass.x>0.||lens.y>0.))c=lensSample(c,raw,uv);
  #ifdef OCCLUSION
    // Ambient occlusion and contact shadows darken the scene before fog and glow.
    if(SALT_LENS_USES(${LENS_USES.occlusion})&&lensOcclusionMix.x+lensOcclusionMix.y>0.&&raw<1.){
      vec2 o=mix(vec2(1.),occlusionAt(uv,1./invZ(raw)),lensOcclusionMix);
      float aoVal=o.x*o.y;
      if(lensAoProtect>0.){
        float multi=aoVal+aoVal*(1.-aoVal)*.35;
        float lum=dot(c,vec3(.2126,.7152,.0722));
        c*=mix(aoVal,mix(multi,1.,smoothstep(.5,2.5,lum)),lensAoProtect);
      }else c*=aoVal;
    }
  #endif
  #ifdef SKY_AERIAL
    // RGB aerial perspective of the SkyLUT on every opaque surface; the sky itself already holds it.
    if(raw<1.){vec3 ray=worldAt(uv,raw)-eyePos;float span=length(ray);c=saltAerial(c,ray/max(span,1.e-4),span);}
  #endif
  if(SALT_LENS_USES(${LENS_USES.fog})&&lensFog.x>0.||SALT_LENS_USES(${LENS_USES.world})&&lensWorld>0.){
    vec3 world=worldAt(uv,raw);
    if(SALT_LENS_USES(${LENS_USES.world})&&lensWorld>0.)c=worldGrade(c,world);
    if(SALT_LENS_USES(${LENS_USES.fog})&&lensFog.x>0.)c=heightFog(c,world,raw);
  }
  #ifdef GLOW
    if(SALT_LENS_USES(${LENS_USES.glow})&&glowGain>0.){
      // The highlights target is never a subrect (its mips must not see stale texels): plain uv.
      vec3 halo=.38*textureLod(highlights,uv,1.3).rgb+.36*textureLod(highlights,uv,2.9).rgb+.26*textureLod(highlights,uv,4.7).rgb;
      // The highlights hold exposed light (bounded for an 8-bit target); back to scene scale, since c is
      // exposed below. Exposing them twice would square timeExposure.
      c+=halo*(glowGain/(HDR_ENCODE*max(timeExposure,1.e-12)));
    }
    if(SALT_LENS_USES(${LENS_USES.halation})&&lensFilm.z>0.)c+=halation(uv);
  #endif
  ${droplets?'c=c*wetLens.z+vec3(wetLens.w);':''}
  c*=vec3(1.+grade.z*.12,1.,1.-grade.z*.12);
  c=mix(vec3(dot(c,vec3(.2126,.7152,.0722))),c,grade.y);
  c=max(vec3(0.),(c-.18)*grade.x+.18);
  vec2 offset=vUV-.5;
  c*=timeExposure*(1.-grade.w*smoothstep(.04,.47,dot(offset,offset)));
  #ifdef METER
    if(hasExposure)c*=exp2(unpackEV(texelFetch(exposureEV,ivec2(0),0).rg));
    if(hasExposure&&lensSubjectLift>0.){
      // Photographic dodge of the subject: a soft ellipse, faded out in the highlights so it never clips.
      vec2 q=(uv-lensSubject.xy)/(1.5*max(lensSubject.zw,vec2(.001)));
      float lift=unpackEV(texelFetch(exposureEV,ivec2(1,0),0).rg)*exp(-dot(q,q));
      c*=exp2(lift*(1.-smoothstep(2.,8.,dot(c,vec3(.2126,.7152,.0722)))));
    }
  #endif
  ${output?'gl_FragColor=saltOutput(c);':`gl_FragColor=vec4(c,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>`}
  gl_FragColor=lensFinish(gl_FragColor);
}
#endif
`;
// FidelityFX Super Resolution 1.0 EASU after AMD (MIT, see NOTICE.txt),
// written for WebGL 2 from the published algorithm: twelve texelFetch reads in
// place of gathers, a directional, anisotropic Lanczos-2 approximation without
// sin or sqrt, and the result held to the range of the four nearest texels.
// Works on packed light so a bright edge does not ring.
const easu=`
varying vec2 vUV;
${VIEW_GLSL}
uniform sampler2D beauty;
uniform vec2 lensEasuScale,lensEasuShift;
vec3 packLight(vec3 c){return c/(1.+max(c.r,max(c.g,c.b)));}
vec3 tap(ivec2 p,ivec2 last){return packLight(texelFetch(beauty,clamp(p,ivec2(0),last),0).rgb);}
float luma(vec3 c){return c.g+.5*(c.r+c.b);}
// Gradient and edge strength of one corner of the bilinear quad, weighted by w.
void slope(inout vec2 dir,inout float len,float w,float a,float b,float c,float d,float e){
  float x=min(1.,abs(d-b)/max(max(abs(d-c),abs(c-b)),1.e-5));
  float y=min(1.,abs(e-a)/max(max(abs(e-c),abs(c-a)),1.e-5));
  dir+=vec2(d-b,e-a)*w;
  len+=(x*x+y*y)*w;
}
void lobe(inout vec3 sum,inout float weights,vec2 off,vec2 dir,vec2 len2,float lob,float clp,vec3 c){
  vec2 v=vec2(dot(off,dir),off.y*dir.x-off.x*dir.y)*len2;
  float d2=min(dot(v,v),clp);
  float base=.4*d2-1.,window=lob*d2-1.;
  base*=base;window*=window;
  float w=(1.5625*base-.5625)*window;
  sum+=c*w;weights+=w;
}
void main(){
  ivec2 last=SV_SIZE(beauty)-1;
  // Texel i of a shifted view holds the light at i plus the shift.
  vec2 pp=gl_FragCoord.xy*lensEasuScale-.5-lensEasuShift,fp=floor(pp);
  pp-=fp;
  ivec2 o=ivec2(fp);
  //    b c
  //  e f g h
  //  i j k l
  //    n m
  vec3 b=tap(o+ivec2(0,-1),last),c=tap(o+ivec2(1,-1),last);
  vec3 e=tap(o+ivec2(-1,0),last),f=tap(o,last),g=tap(o+ivec2(1,0),last),h=tap(o+ivec2(2,0),last);
  vec3 i=tap(o+ivec2(-1,1),last),j=tap(o+ivec2(0,1),last),k=tap(o+ivec2(1,1),last),l=tap(o+ivec2(2,1),last);
  vec3 n=tap(o+ivec2(0,2),last),m=tap(o+ivec2(1,2),last);
  float bL=luma(b),cL=luma(c),eL=luma(e),fL=luma(f),gL=luma(g),hL=luma(h);
  float iL=luma(i),jL=luma(j),kL=luma(k),lL=luma(l),nL=luma(n),mL=luma(m);
  vec2 dir=vec2(0.);float len=0.;
  slope(dir,len,(1.-pp.x)*(1.-pp.y),bL,eL,fL,gL,jL);
  slope(dir,len,pp.x*(1.-pp.y),cL,fL,gL,hL,kL);
  slope(dir,len,(1.-pp.x)*pp.y,fL,iL,jL,kL,nL);
  slope(dir,len,pp.x*pp.y,gL,jL,kL,lL,mL);
  float r2=dot(dir,dir);
  dir=r2<1./32768.?vec2(1.,0.):dir*inversesqrt(r2);
  len*=.5;len*=len;
  // Stretch along the edge up to sqrt(2) on diagonals, shrink across it.
  float stretch=dot(dir,dir)/max(abs(dir.x),abs(dir.y));
  vec2 len2=vec2(1.+(stretch-1.)*len,1.-.5*len);
  float lob=.5-.29*len,clp=1./lob;
  vec3 sum=vec3(0.);float weights=0.;
  lobe(sum,weights,vec2(0.,-1.)-pp,dir,len2,lob,clp,b);
  lobe(sum,weights,vec2(1.,-1.)-pp,dir,len2,lob,clp,c);
  lobe(sum,weights,vec2(-1.,1.)-pp,dir,len2,lob,clp,i);
  lobe(sum,weights,vec2(0.,1.)-pp,dir,len2,lob,clp,j);
  lobe(sum,weights,vec2(0.,0.)-pp,dir,len2,lob,clp,f);
  lobe(sum,weights,vec2(-1.,0.)-pp,dir,len2,lob,clp,e);
  lobe(sum,weights,vec2(1.,1.)-pp,dir,len2,lob,clp,k);
  lobe(sum,weights,vec2(2.,1.)-pp,dir,len2,lob,clp,l);
  lobe(sum,weights,vec2(2.,0.)-pp,dir,len2,lob,clp,h);
  lobe(sum,weights,vec2(1.,0.)-pp,dir,len2,lob,clp,g);
  lobe(sum,weights,vec2(1.,2.)-pp,dir,len2,lob,clp,m);
  lobe(sum,weights,vec2(0.,2.)-pp,dir,len2,lob,clp,n);
  vec3 p=clamp(sum/max(weights,1.e-5),min(min(f,g),min(j,k)),max(max(f,g),max(j,k)));
  gl_FragColor=vec4(p/max(1.e-4,1.-max(p.r,max(p.g,p.b))),1.);
}`;
// Copy the scene depth into a second depth image that soft particles may read.
const depthCopy=`
uniform sampler2D sceneZ;
void main(){gl_FragDepth=texelFetch(sceneZ,ivec2(gl_FragCoord.xy),0).r;}`;
// Modified Kawase 4-corner kernel from pmndrs/postprocessing 6.39.6
// (Copyright 2015 Raoul van Rueschen, Zlib, see NOTICE.txt).
// Salt folds the highlight threshold and atmosphere layers into the kernel.
// It always fills the whole highlights target, also under a subrect view:
// the reads clamp to the active corner, so the mips never mix stale texels.
const glint=`
varying vec2 vUV;
${VIEW_GLSL}
uniform sampler2D beauty;
uniform vec2 pixel;
uniform float knee,timeExposure;
#ifdef VEIL
  uniform sampler2D veil;
  uniform bool hasVeil;
#endif
#ifdef GLOW_METERED
  uniform sampler2D exposureEV;
  uniform bool hasExposure;
  ${ExposureMeter.decoder}
#endif
#ifdef SKY_AERIAL
uniform sampler2D sceneZ;
uniform mat4 invViewProj;
uniform vec3 eyePos;
${AERIAL_GLSL}
// The glow sees the same aerial perspective as the final pass.
vec3 glowAerial(vec3 c,vec2 uv){
  float raw=texture2D(sceneZ,SV_CLAMP(sceneZ,uv)).r;
  if(raw>=1.)return c;
  vec4 h=invViewProj*vec4(uv*2.-1.,raw*2.-1.,1.);
  vec3 ray=h.xyz/h.w-eyePos;
  float span=length(ray);
  return saltAerial(c,ray/max(span,1.e-4),span);
}
#endif
vec3 highlight(vec2 uv){
  vec3 c=texture2D(beauty,SV_CLAMP(beauty,uv)).rgb;
  #ifdef VEIL
    if(hasVeil){vec4 a=texture2D(veil,SV_CLAMP(veil,uv));c=c*a.a+a.rgb/HDR_ENCODE;}
  #endif
  #ifdef SKY_AERIAL
    c=glowAerial(c,uv);
  #endif
  #ifdef GLOW_METERED
    // SoftGlow: the threshold acts on the fully exposed light (lens and meter), and the
    // result returns to the scale the final pass exposes again.
    float metered=hasExposure?exp2(unpackEV(texelFetch(exposureEV,ivec2(0),0).rg)):1.;
    c*=timeExposure*metered;
    float m=max(c.r,max(c.g,c.b));
    return c*(max(m-knee,0.)/max(.001,m))/metered;
  #endif
  c*=timeExposure;
  float l=max(c.r,max(c.g,c.b));
  return c*(max(l-knee,0.)/max(.001,l));
}
void main(){
  vec2 s=pixel*2.;
  vec3 sum=highlight(vUV)*4.
    +(highlight(vUV+vec2(s.x,0.))+highlight(vUV-vec2(s.x,0.))+highlight(vUV+vec2(0.,s.y))+highlight(vUV-vec2(0.,s.y)))*2.
    +(highlight(vUV+s)+highlight(vUV+vec2(-s.x,s.y))+highlight(vUV-s)+highlight(vUV+vec2(s.x,-s.y)));
  gl_FragColor=vec4(sum*(.0625*HDR_ENCODE),1.);
}
`;
function shader(name,fragmentShader,uniforms,defines){
  return new ShaderMaterial({name,vertexShader:vertex,fragmentShader,uniforms,defines,depthTest:false,depthWrite:false})
}
function target(type,depthBuffer,generateMipmaps=false){
  return new WebGLRenderTarget(1,1,{depthBuffer,stencilBuffer:false,
    type,format:type===UnsignedInt101111Type?RGBFormat:RGBAFormat,magFilter:LinearFilter,
    minFilter:generateMipmaps?LinearMipmapLinearFilter:LinearFilter,generateMipmaps})
}

// Checks for the live settings objects. Each returns the accepted value.
const flag=(v,name)=>{if(typeof v!=='boolean')throw TypeError(`Expected boolean ${name}`);return v};
const within=(lo,hi)=>(v,name)=>{if(!(Number.isFinite(v)&&v>=lo&&v<=hi))throw RangeError(`Bad ${name}`);return v};
const above=lo=>(v,name)=>{if(!(Number.isFinite(v)&&v>lo))throw RangeError(`Bad ${name}`);return v};
const finite=(v,name)=>{if(!Number.isFinite(v))throw RangeError(`Bad ${name}`);return v};
// Linear color from a Color, a 0xRRGGBB number (sRGB, as Three reads it) or linear [r, g, b].
function paint(out,v,name){
  if(v?.isColor)out.copy(v);
  else if(Number.isInteger(v)&&v>=0&&v<=0xffffff)out.setHex(v);
  else if(Array.isArray(v)&&v.length===3)out.fromArray(v);
  else throw TypeError(`Expected ${name} as Color, hexadecimal number or [r, g, b]`);
  if(!(Number.isFinite(out.r+out.g+out.b)&&Math.min(out.r,out.g,out.b)>=0))throw RangeError(`Bad ${name}`);
  return out
}
// A sealed object whose fields validate on assignment. A Color field keeps its
// instance: assigning copies into it, so references held by callers stay live.
function live(label,fields){
  const values={},out={};
  for(const [key,[value,check]] of Object.entries(fields)){
    values[key]=value;
    Object.defineProperty(out,key,{enumerable:true,get:()=>values[key],
      set:value?.isColor?v=>{paint(values[key],v,`${label} ${key}`)}:v=>{values[key]=check(v,`${label} ${key}`)}})
  }
  return Object.seal(out)
}
const ease=k=>k*k*(3-2*k);
// Move a curtain value towards goal over its seconds of stage time.
function advance(s,time,goal){
  if(Number.isNaN(s.start))s.start=time;
  else if(time<s.start)s.start=time-s.k*s.seconds;
  const k=s.seconds>0?clamp((time-s.start)/s.seconds,0,1):1;
  s.k=k;
  return s.value=s.from+(goal-s.from)*ease(k)
}
// Bar height per side, as a fraction of the image height.
const barHeight=(spec,aspect)=>spec>=1?Math.max(0,(1-aspect/spec)/2):spec;
const GRADE_KEYS=/* @__PURE__ */new Set(['center','radius','feather','tint','exposure','saturation','contrast','warmth']);
const _focus=/* @__PURE__ */new Vector3(),_rgb=/* @__PURE__ */new Color();

// Optional post chain for perspective scenes, sharing one opaque depth buffer.
// The shutter follows the camera. TAA can also use per-object transforms.
export class LensPass{
  constructor(renderer,{atmosphere=null,scale=1/3,hdr=true,packed=true,bloom=.16,threshold=.86,focus=6,
    aperture=0,shutter=0,maxBlur=15,maxMotion=34,taps=10,exposure=1,contrast=1,saturation=1,warmth=0,vignette=0,
    temporal=false,autoExposure=false,sharpness=0,distortion=0,reducedMotion=false,output=null,blurScale=1,blurPrefilter=false,
    droplets=null,nativeShutter=false,dither=true}={}){
    if(![taps,scale,focus,maxBlur,maxMotion,aperture,shutter,exposure,threshold,bloom??0,contrast,saturation,warmth,vignette]
      .every(Number.isFinite)||!(Number.isInteger(taps)&&taps>0&&taps<=40&&scale>0&&scale<=1&&focus>0&&maxBlur>=0&&maxMotion>=0))
      throw RangeError('Bad lens parameters');
    if(output&&(typeof output.glsl!=='string'||(output.present!==undefined&&typeof output.present!=='function')))
      throw TypeError('Expected a lens output shader');
    if(droplets&&(typeof droplets.glsl!=='string'||!droplets.uniforms||typeof droplets.uniforms!=='object'))
      throw TypeError('Expected a lens droplet shader');
    if([temporal,autoExposure].some(x=>typeof x!=='boolean'&&(!x||typeof x!=='object'||Array.isArray(x))))
      throw TypeError('Expected boolean or lens settings');
    if(blurScale!==1&&blurScale!==.5)throw RangeError('Bad blur scale');
    // A Stage with scaling 'internal' may render smaller than its canvas. The
    // last pass enlarges the picture, unless a custom output draws the canvas.
    this.enlarges=!output?.present;
    // Sharpening set by a render mode. The larger of both values counts.
    this.autoSharpness=0;
    this.distortion=distortion;this.sharpness=sharpness;this.reducedMotion=reducedMotion;this.output=output;this.droplets=droplets;
    this.dither=dither;
    this.hdr=!!(hdr&&renderer.extensions.has('EXT_color_buffer_float'));
    this.packed=!!(this.hdr&&packed);this.scale=scale;this.air=atmosphere;this.bloom=bloom??0;
    this.focus=focus;this.aperture=aperture;this.shutter=shutter;this.exposure=exposure;
    this.grade=new Vector4(contrast,saturation,warmth,vignette);
    this._settleBuf=new Float64Array(8);this._settleSnap=true;
    const type=this.hdr?HalfFloatType:UnsignedByteType;
    this.main=target(this.packed?UnsignedInt101111Type:type,true);this.main.texture.name='Salt linear scene';
    this.main.depthTexture=new DepthTexture(1,1,UnsignedIntType);
    this.main.depthTexture.minFilter=this.main.depthTexture.magFilter=NearestFilter;
    this.eye=new Vector3();this.rotation=new Quaternion();this.previous=new Matrix4();this.viewProj=new Matrix4();
    this.lastEye=new Vector3();this.lastRotation=new Quaternion();this.lastTime=NaN;this.history=false;
    const def={BLUR_TAPS:taps,HDR_ENCODE:this.hdr?'1.0':'.125'};
    this.uniforms={beauty:u(this.main.texture),sceneZ:u(this.main.depthTexture),eyePos:u(this.eye),
      invViewProj:u(new Matrix4()),previousClip:u(new Matrix4()),pixel:u(new Vector2(1,1)),
      grade:u(this.grade),timeExposure:u(exposure),lens:u(new Vector4()),glass:u(new Vector4(aperture,maxBlur,maxMotion,0)),
      glowGain:u(bloom),knee:u(threshold),enlarged:u(0),optics:u(new Vector4()),
      // Subrect view: active/allocated scale (xy) and active size in texels (zw). Read under SALT_VIEW only.
      saltView:u(new Vector4(1,1,1,1))};
    /** Shift of this frame in render pixels, for effects that read the depth. Zero unless a still image settles. */
    this.jitter=new Vector2();
    /** The StillImage of this pass, or null. It attaches itself. */
    this.still=null;
    // Active view in texels. Equal to the allocated size unless setSubrect(true) and setView() shrink it.
    this.view=new Vector2(1,1);this._subrect=false;this._aoView={x:1,y:1,kx:1,ky:1};this.prepass=null;this.pyramid=null;this.pyramidActive=false;this.disposed=false;
    this._gl=renderer;
    this.quad=new FullScreenQuad(null);
    if(this.air){
      this.veil=target(type,false);def.VEIL=1;
      this.veil.texture.name='Salt scattering and transmittance';
      Object.assign(this.uniforms,{veil:u(this.veil.texture),hasVeil:u(true)});
      this.volumes=shader('Salt atmosphere',this.air.shader,{...this.uniforms,...this.air.uniforms},{...this.air.defines,HDR_ENCODE:def.HDR_ENCODE})
    }
    this.blurScale=this.hdr?blurScale:1;
    this.blurPrefilter=this.blurScale===.5&&!!blurPrefilter;
    this.nativeShutter=!!nativeShutter;
    if(this.blurScale===.5){
      this.blur=target(HalfFloatType,false);this.blur.texture.name='Salt aperture and shutter';
      const kernel={...def,MAKE_BLUR:1};
      if(this.blurPrefilter){
        this.blurInput=target(HalfFloatType,false);
        this.blurInput.texture.name='Salt prefiltered light and inverse depth';
        this.blurInput.texture.minFilter=this.blurInput.texture.magFilter=NearestFilter;
        this.prefilter=shader('Salt blur downsample',compose(null),this.uniforms,{...def,PACK_BLUR:1});
        this.uniforms.blurInput=u(this.blurInput.texture);kernel.PACKED_BLUR=1
      }
      this.blurring=shader('Salt half-size blur',compose(null),this.uniforms,kernel);
      def.HALF_BLUR=1;this.uniforms.blurBuffer=u(this.blur.texture);
      if(this.nativeShutter)def.NATIVE_SHUTTER=1
    }
    if(bloom!==null){
      this.halo=target(this.packed?UnsignedInt101111Type:type,false,true);def.GLOW=1;
      this.halo.texture.name='Salt highlights';this.uniforms.highlights=u(this.halo.texture);
      this.glint=shader('Salt soft highlights',glint,this.uniforms,def)
    }
    this.temporal=temporal?new TemporalResolve(this,shader,temporal):null;
    this.autoExposure=autoExposure?new ExposureMeter(this,shader,autoExposure):null;
    if(this.autoExposure){
      def.METER=1;this.uniforms.exposureEV=u(null);this.uniforms.hasExposure=u(true);
      // The final pass shares the subject region object of the meter.
      this.uniforms.lensSubject=this.autoExposure.material.uniforms.subjectRect;this.uniforms.lensSubjectLift=u(0)
    }
    // Features of the final pass. Each is a uniform branch of the one final
    // program, so turning one on links nothing new and costs nothing when off.
    Object.assign(this.uniforms,{lensOutPixel:u(new Vector2(1,1)),lensSunWay:u(new Vector3(0,1,0)),lensFadeColor:u(new Vector3()),
      lensFog:u(new Vector4()),lensFogLight:u(new Vector4()),lensFogSun:u(new Vector4()),lensFilm:u(new Vector4()),
      lensCurtain:u(new Vector4(0,0,1,0)),lensWorld:u(0),
      lensGradeSphere:u(Array.from({length:4},()=>new Vector4(0,0,0,0))),lensGradeShape:u(Array.from({length:4},()=>new Vector4(0,0,1,1))),
      lensGradeTint:u(Array.from({length:4},()=>new Vector4(1,1,1,0)))});
    if(this.enlarges){def.UPSCALE=1;this.uniforms.lensUpscaled=u(null)}
    // Ambient occlusion needs float render targets for its linear depth.
    if(this.hdr){def.OCCLUSION=1;this.uniforms.lensOcclusion=u(null);this.uniforms.lensOcclusionMix=u(new Vector2());this.uniforms.lensAoProtect=u(0)}
    this.ao=live('ambient occlusion',{enabled:[false,flag],radius:[AO_DEFAULTS.radius,above(0)],
      intensity:[AO_DEFAULTS.intensity,within(0,8)],bias:[AO_DEFAULTS.bias,within(0,.9)],protect:[false,flag]});
    this.contactShadows=live('contact shadows',{enabled:[false,flag],strength:[CONTACT_DEFAULTS.strength,within(0,1)],
      length:[CONTACT_DEFAULTS.length,above(0)]});
    this.sunDirection=new Vector3(.4,.8,.45).normalize();this.sunColor=new Color(1,1,1);
    this.heightFog=live('height fog',{enabled:[false,flag],density:[.012,within(0,1e3)],falloff:[.08,within(0,1e3)],
      base:[0,finite],color:[new Color(.62,.7,.8)],sunGlow:[.15,within(0,64)],maxOpacity:[.95,within(0,1)]});
    this.halation=live('halation',{enabled:[false,flag],amount:[.3,within(0,4)]});
    this.grain=live('grain',{enabled:[false,flag],amount:[.05,within(0,1)]});
    this.dof=live('depth of field',{enabled:[false,flag],fStop:[2.8,within(.5,64)],
      target:[null,(v,name)=>{
        if(v!==null&&!v?.isObject3D&&!(Number.isFinite(v?.x)&&Number.isFinite(v?.y)&&Number.isFinite(v?.z)))
          throw TypeError(`Expected ${name} as Object3D, a point or null`);
        return v
      }]});
    this._aoFade=1;this._occlusionPass=null;this._easuMaterial=null;this._upscaled=null;this._soft=null;
    // M3: a fresh allocation (not a DRS step) drops the reflections for one frame. One frame record, reused.
    this._sized=false;this._ssrFrame={color:null,prevViewProj:null};this._opaque={color:null,depth:null,width:1,height:1};
    this._projection=new Matrix4();this._grades=[null,null,null,null];this._frame=0;
    this._bars={value:0,from:0,goal:0,seconds:0,start:NaN,k:1};
    this._fading={value:0,from:0,goal:0,seconds:0,start:NaN,k:1,color:new Color(0,0,0),fromColor:new Color(0,0,0),toColor:new Color(0,0,0)};
    // Overlays draw after the final pass. One view object serves every draw.
    /** False skips every overlay, live and in photos. */
    this.overlaysVisible=true;
    this._overlays=[];this._overlaying=false;this._overlayGone=false;
    this._overlayView={renderer:null,camera:null,target:null,screen:true,time:0};
    const merge=(base,extra)=>{
      if(!extra)return base;
      if(Object.keys(extra).some(name=>name in base))throw RangeError('Lens uniform collision');
      return {...base,...extra}
    };
    const optics=merge(this.uniforms,droplets?.uniforms);
    this.final=shader('Salt camera',compose(output,droplets),merge(optics,output?.uniforms),def);
    if(output?.usesSDRShader)this.standardFinal=shader('Salt SDR camera',compose(null,droplets),optics,def);
    this.photoFinal=null;
    if(output&&!output.usesSDRShader)this.photoFinal=shader('Salt photo camera',compose(null,droplets),optics,def);
    // setOutput() rebuilds the final pass from these while nothing has patched it yet.
    this._optics=optics;this._pristine=this.final.fragmentShader;
    // Shader texts of the final pass that the engine wrote, for trimFinal. Droplets bring GLSL of their own.
    // The defines are a copy, because the materials share def and anyone may write to it.
    this._known=new Set(output||droplets?[]:[vertex,this._pristine]);this._defines=Object.freeze({...def});
    // A renderer with another outputBufferType draws canvas passes into a target of its own.
    this._drawnInto=null;this._redirected=false;
    // The value of each uniform in the last picture on the canvas, kept from the first trimmed frame on.
    this._shown=new WeakMap();this._trims=false;
    if(this.quad._mesh)this.quad._mesh.onBeforeRender=gl=>{this._drawnInto=gl.getRenderTarget()};
    // M2 pipeline (setPipeline), the SkyLUT of the aerial perspective (setSky) and the pass order of the last frame.
    this._pipe=null;this._sky=null;this._guard=null;this._sunWay=new Vector3();
    /** Steps of the last frame while a pipeline is set: sky.update, prepass, pyramid, shadows, vis, sky, main, glow, output. */
    this.passOrder=[];
    this._screen=(material,target)=>{
      this._renderer.setRenderTarget(target);this.quad.material=material;this.quad.render(this._renderer)
    };
    this._draw=(extended=false)=>{
      if(!this._renderer)return;
      const base=!extended&&this.standardFinal||this.final,live=this._renderer.getRenderTarget()===null;
      this.quad.material=this._variants&&!this.output&&!this._redirected?this._variants.pick(this._renderer,base):base;
      this._trimmed=this.quad.material!==base;
      // Three does not upload a uniform with needsUpdate false: the picture keeps the value it showed last. Every full
      // program needs that value, and one material has several of them, for the canvas and for the targets of photos.
      let held=null;
      if(this._trimmed){keepShown(this._shown,base.uniforms);this._trims=true}
      else if(this._trims){
        held=[];
        for(const name in base.uniforms){
          const uniform=base.uniforms[name];
          if(uniform?.needsUpdate===false&&this._shown.has(uniform))held.push({uniform,value:uniform.value,shown:this._shown.get(uniform)})
        }
      }
      if(held)for(const {uniform,shown} of held){uniform.value=shown;uniform.needsUpdate=true}
      // From the first trimmed frame on, full frames count too: a final material set later starts from the last picture.
      if(live&&!this._trimmed&&this._trims)keepShown(this._shown,base.uniforms,true);
      try{this.quad.render(this._renderer)}
      finally{if(held)for(const {uniform,value} of held){uniform.value=value;uniform.needsUpdate=false}}
      if(live&&this._redirected!==!!this._drawnInto){this._redirected=!!this._drawnInto;this._variants?.clear()}
    };
    const size=renderer.getDrawingBufferSize(new Vector2());
    this.resize(size.x,size.y);
    this.temporal?.motion?._attach(this.temporal);
    this._canvas=renderer.domElement;
    this._variants=null;this._trimmed=false;
    this._lost=()=>{this._variants?.clear();this.still?._lose()};
    this._restored=()=>{this.cut();this._variants?.clear();this.still?._lose(true)};
    this._canvas?.addEventListener?.('webglcontextlost',this._lost);
    this._canvas?.addEventListener?.('webglcontextrestored',this._restored)
  }
  get sharpness(){return this._sharpness}
  set sharpness(v){
    if(!Number.isFinite(v)||v<0||v>1)throw RangeError('Bad sharpness');
    this._sharpness=v
  }
  /** Set the RCAS sharpening amount, 0 to 1. The larger of this and autoSharpness counts. */
  setSharpen(amount){this.sharpness=amount;return this}
  get dither(){return this._dither}
  set dither(v){this._dither=flag(v,'dither')}
  /**
   * Draw the final pass on the canvas with a program that holds only the features in use. The picture is
   * the same and small GPUs save time. Off by default. Such programs compile in the background and the full
   * one draws until they are ready, so it needs KHR_parallel_shader_compile. Without it, in photos and with
   * droplets, a custom output or shader code that the engine did not write, the full program stays.
   */
  get trimFinal(){return !!this._variants}
  set trimFinal(v){
    if(flag(v,'trimFinal')===!!this._variants)return;
    if(v)this._variants=new LensVariants(shader('','',{},this._defines),{known:this._known});
    else{this._variants.dispose();this._variants=null}
  }
  /** True when the last frame drew with a trimmed final program. */
  get trimmed(){return this._trimmed}
  // An edit that the engine makes to a shader text of its own gives another one. Not for edits by others.
  _edited(before,after){if(this._known.has(before))this._known.add(after)}
  /** Render-mode amount of ambient occlusion and contact shadows, 0 to 1. Zero skips their passes. */
  get aoFade(){return this._aoFade}
  set aoFade(v){this._aoFade=within(0,1)(v,'ambient occlusion fade')}
  /** Ambient occlusion and contact shadows need float render targets. */
  get aoSupported(){return this.hdr}
  // Brightness where bloom begins.
  get threshold(){return this.uniforms.knee.value}
  set threshold(v){
    if(!(Number.isFinite(v)&&v>=0))throw RangeError('Bad bloom threshold');
    this.uniforms.knee.value=v
  }
  get distortion(){return this._distortion}
  set distortion(v){
    if(!Number.isFinite(v)||v<-.3||v>.5)throw RangeError('Bad lens distortion');
    this._distortion=v
  }
  // Apply the same inverse radial mapping before Raycaster.setFromCamera().
  sourceNDC({x,y},out=new Vector2()){
    const o=this.uniforms.optics.value,k=this.distortion;
    const f=(1+k*(o.y*x*x+o.z*y*y))/(1+Math.max(0,k));
    return out.set(x*f,y*f)
  }
  resize(w,h){
    if(!(Number.isInteger(w)&&w>0&&Number.isInteger(h)&&h>0))throw RangeError('Bad render size');
    this.main.setSize(w,h);
    // The prepass shares the main depth texture, so both targets always have one size.
    this.prepass?.resize(w,h);this.pyramid?.resize(w,h);
    this.temporal?.resize(w,h);
    this.blur?.setSize(Math.ceil(w/2),Math.ceil(h/2));
    this.blurInput?.setSize(Math.ceil(w/2),Math.ceil(h/2));
    this.veil?.setSize(Math.max(1,Math.round(w*this.scale)),Math.max(1,Math.round(h*this.scale)));
    this.halo?.setSize(Math.max(1,Math.round(w/5)),Math.max(1,Math.round(h/5)));
    this._occlusionPass?.resize(w,h);
    if(this._soft){this._soft.target.setSize(w,h);this._soft.uniforms.saltSoftPixel.value.set(1/w,1/h)}
    this._pipe?.vis?.resize(w,h);this._pipe?.ssr?.resize(w,h);
    this.uniforms.pixel.value.set(1/w,1/h);
    this.uniforms.optics.value.set(this.distortion,w*w/(w*w+h*h),h*h/(w*w+h*h),this.sharpness);
    this.uniforms.saltView.value.set(1,1,w,h);this.view.set(w,h);
    // setSize gave every target its full viewport back. A subrect lens starts at the full view.
    if(this._subrect)this._applyView(w,h);
    // Resolution changes invalidate spatial history while retaining EV.
    this.resized=true;this._sized=true
  }
  /**
   * Subrect resolution (photoreal30). The targets stay allocated at the Stage ceiling
   * (stage.ceiling) and a frame renders into their lower left stage.dimensions corner, so a
   * scale change costs no allocation and no compile. Turning it on or off recompiles the
   * passes once (the SALT_VIEW define): do it before warmup. Works with SoftGlow (its extract reads
   * the active corner with SV_CLAMP); not with temporal motion slots.
   */
  setSubrect(on){
    if(typeof on!=='boolean')throw TypeError('Expected boolean subrect');
    if(on===this._subrect)return this;
    if(on&&this.temporal?.motion)throw Error('Salt LensPass: subrect resolution does not support temporal motion slots');
    this._subrect=on;
    // Several passes share one defines object, so every material is marked for a rebuild.
    for(const m of this._viewMaterials()){viewDefine(m,on);m.needsUpdate=true}
    if(!on)this._applyView(this.main.width,this.main.height);
    return this
  }
  /** True while subrect resolution is on. */
  get subrect(){return this._subrect}
  /**
   * Render the next frames into the lower left w x h texels of the allocated targets. Below the
   * allocated size it needs setSubrect(true). Costs uniforms and viewports only.
   */
  setView(w,h){
    if(!(Number.isInteger(w)&&w>0&&Number.isInteger(h)&&h>0))throw RangeError('Bad lens view');
    const m=this.main;
    if(w>m.width||h>m.height)throw RangeError('The lens view exceeds the allocated size');
    if(!this._subrect&&(w!==m.width||h!==m.height))throw Error('Salt LensPass: a view below the allocated size needs setSubrect(true)');
    if(w!==this.view.x||h!==this.view.y)this._applyView(w,h);
    return this
  }
  _viewMaterials(){
    return [this.final,this.standardFinal,this.photoFinal,this.volumes,this.prefilter,this.blurring,this.glint,
      this.temporal?.material,this.autoExposure?.material,...(this._occlusionPass?.materials??[]),this._easuMaterial].filter(Boolean)
  }
  // Point every target, uniform and helper at the active w x h corner. No allocation.
  _applyView(w,h){
    const m=this.main,kx=w/m.width,ky=h/m.height,full=w===m.width&&h===m.height;
    this.view.set(w,h);
    this.uniforms.saltView.value.set(kx,ky,w,h);
    this.uniforms.pixel.value.set(1/w,1/h);
    const o=this.uniforms.optics.value;o.y=w*w/(w*w+h*h);o.z=h*h/(w*w+h*h);
    viewTarget(m,kx,ky);viewTarget(this.blur,kx,ky);viewTarget(this.blurInput,kx,ky);
    viewTarget(this.veil,kx,ky);viewTarget(this._soft?.target,kx,ky);
    this.temporal?.setView(full?null:this.view,kx,ky);
    const a=this._aoView;a.x=w;a.y=h;a.kx=kx;a.ky=ky;
    this._occlusionPass?.setView(full?null:a);
    this.prepass?.setView(w,h);this.pyramid?.setView(w,h);this._pipe?.vis?.setView(w,h);this._pipe?.ssr?.setView(w,h);
    this.resized=true
  }
  /**
   * Depth, normal and velocity prepass with the shared depth pyramid (photoreal30). The main
   * pass then draws every prepassed opaque material with depthFunc EQUAL and no depth writes.
   * Velocity and the pyramid need float render targets (hdr); without them the prepass writes
   * depth and normals only. Turn it on before warmup, which compiles its programs.
   */
  setPrepass(on){
    if(typeof on!=='boolean')throw TypeError('Expected boolean prepass');
    if(on===!!this.prepass)return this;
    if(on){
      const m=this.main,size={x:m.width,y:m.height};
      this.prepass=createPrepass(this._gl,{depthTexture:m.depthTexture,velocity:this.hdr,size});
      // Depth bounds only (RG16F level 0). A consumer that needs normals builds its own with options.normal.
      if(this.hdr)this.pyramid=createDepthPyramid(this._gl,{source:m.depthTexture,normal:null,size});
      this.prepass.setView(this.view.x,this.view.y);this.pyramid?.setView(this.view.x,this.view.y)
    }else{
      this.prepass.dispose();this.prepass=null;
      this.pyramid?.dispose();this.pyramid=null
    }
    return this
  }
  /**
   * Photographic output after construction (M2): switches the final pass to output in place and adds the
   * linear photoFinal. The three spots the output changes (its GLSL, the film dither, the final write)
   * move into the current final shader, so earlier patches that edit other spots (LensGlare, ShadowToe)
   * stay; SoftGlow must attach after it. Only an output without usesSDRShader or present. Recompiles once.
   */
  setOutput(output){
    if(output===this.output)return this;
    if(!output||typeof output.glsl!=='string'||output.usesSDRShader||output.present!==undefined)
      throw TypeError('Expected a lens output shader without usesSDRShader or present');
    if(this.standardFinal||this.output)throw Error('Salt LensPass: this lens already has an output');
    // SoftGlow patched the final pass; the new photoFinal would miss its patch.
    if(this.halo?.texture?.mipmapsAutoUpdate===false)throw Error('Salt LensPass: set the output before attaching SoftGlow');
    const base=this._optics,extra=output.uniforms??{},final=this.final;
    if(Object.keys(extra).some(name=>name in final.uniforms||name in base))throw RangeError('Lens uniform collision');
    const dg=this.droplets?.glsl??'',head=`uniform vec2 lensOutPixel;\n${dg}\n`,dither=DITHER;
    const write=`gl_FragColor=vec4(c,1.);\n  #include <tonemapping_fragment>\n  #include <colorspace_fragment>`;
    const move=source=>{
      for(const part of [head,dither,write])if(source.split(part).length!==2)return null;
      return source.replace(head,()=>head+output.glsl).replace(dither,'').replace(write,'gl_FragColor=saltOutput(c);')
    };
    // The move must turn the unpatched shader into exactly the one the constructor builds.
    if(move(this._pristine)!==compose(output,this.droplets))throw Error('Salt LensPass: unknown final shader version');
    const moved=move(final.fragmentShader);
    if(moved===null)throw Error('Salt LensPass: a patch changed the output spots of the final pass; set the output before it');
    this.output=output;
    final.fragmentShader=moved;
    // Patches may own a private copy of the uniforms; the shared dictionary stays as it is.
    if(final.uniforms===base)final.uniforms={...base,...extra};else Object.assign(final.uniforms,extra);
    final.needsUpdate=true;
    this._pristine=compose(output,this.droplets);
    this.photoFinal??=shader('Salt photo camera',compose(null,this.droplets),base,final.defines);
    if(this._subrect)viewDefine(this.photoFinal,true);
    this._aerialInto(this.photoFinal);
    this._variants?.clear();
    return this
  }
  /** The SkyLUT of the aerial perspective, or null. */
  get sky(){return this._sky}
  /**
   * RGB aerial perspective of a SkyLUT in the final pass and the glow extract (the same uniform objects
   * water and planar mirrors read), or null to remove it. Opaque pixels only: the sky holds its own.
   * Adds one texture unit to the final pass and recompiles it once.
   */
  setSky(sky){
    if(sky!==null&&!hasAerialUniforms(sky?.aerialUniforms))throw TypeError('Expected a SkyLUT (aerialUniforms) or null');
    if(sky===this._sky)return this;
    this._sky=sky;
    for(const m of [this.final,this.standardFinal,this.photoFinal,this.glint])if(m)this._aerialInto(m);
    this._aerialInto(null);
    return this
  }
  _aerialInto(material){
    const sky=this._sky,U=material?material.uniforms:this.uniforms;
    for(const key of AERIAL_KEYS)delete U[key];
    if(sky)Object.assign(U,sky.aerialUniforms);
    if(!material)return;
    const d=material.defines??={};
    const on=!!sky,low=!!sky?.low;
    if(!!d.SKY_AERIAL!==on||!!d.SKY_LOW!==low){
      delete d.SKY_AERIAL;delete d.SKY_LOW;
      if(on)d.SKY_AERIAL=1;
      if(on&&low)d.SKY_LOW=1;
    }
    material.needsUpdate=true
  }
  /** The M2 pipeline of setPipeline(), or null. */
  get pipeline(){return this._pipe}
  /**
   * The opaque HDR snapshot of this frame (M3): color is the TAAU snapshot (R11G11B10F, internal size, written
   * by its marker before the first transparent draw) or null without TAAU; depth is the prepass or main depth
   * at the same size. One reused object, so readers (water refraction, TAAU reactive mask) share one copy pass.
   */
  get opaqueSnapshot(){
    const s=this._opaque,m=this.main,t=this._pipe?.taau;
    // Only a snapshot of this frame at the main size: none in photos, on frame 0, after cut() or a resize.
    s.color=t?.hasSnapshot===true&&t.internalWidth===m.width&&t.internalHeight===m.height?t.snapshotTexture:null;
    s.depth=this.prepass?.depthTexture??m.depthTexture;
    s.width=m.width;s.height=m.height;return s
  }
  /**
   * M2 frame order (photoreal30): sky.update -> prepass -> pyramid -> shadows.update -> vis.render ->
   * sky pass -> main pass (EQUAL + indirect + vis) -> aerial and SoftGlow -> photographic output. The sky
   * pass draws where the prepass left the far plane, before the main pass, so transparent surfaces
   * blend over the sky. Hooked materials stop reading the visibility buffer after the main pass and
   * inside every capture scope (planar mirrors, water, cube probes), and prepassed materials return to
   * LEQUAL there. Pass timing marks sky, prepass, vis, shadows, scene and post. null removes it.
   * options: shadows (SunShadows), vis (VisBuffer, needs setPrepass(true) on an hdr lens), sky (SkyLUT),
   * sun (DirectionalLight), indirect (IndirectLight, refreshed when the sky changes), hide (objects
   * hidden for the prepass and main pass, such as a sky dome), skyPass (default true with sky), aerial
   * (default true with sky: setSky(sky)) and warm (extra materials for warmup).
   * M3 (Stage 3): ssr (SSR, traced after vis from the previous frame's colour, before the sky pass; passMs.ssr)
   * and taau (TAAU: replaces the temporal resolve, the EASU upscale and the final sharpening on screen
   * frames; passMs.taau). Its snapshot marker belongs in the scene (createPhotorealPipeline adds it).
   */
  setPipeline(options){
    if(options===null||options===undefined){
      if(this._pipe){
        this._guard?.();this._guard=null;this._pipe.vis?.detach?.();
        // The resolve that comes back has a stale history.
        if(this._pipe.taau)this.temporal?.reset();
        this._pipe=null;this.passOrder.length=0
      }
      return this
    }
    if(typeof options!=='object')throw TypeError('Expected pipeline options or null');
    const {shadows=null,vis=null,sky=null,sun=null,indirect=null,hide=[],skyPass=!!sky,aerial=!!sky,warm=[],ssr=null,taau=null,...rest}=options;
    const unknown=Object.keys(rest)[0];
    if(unknown)throw TypeError(`Unknown pipeline option ${unknown}`);
    if(shadows&&typeof shadows.update!=='function')throw TypeError('Expected SunShadows');
    if(vis&&(typeof vis.render!=='function'||typeof vis.suspend!=='function'))throw TypeError('Expected a VisBuffer');
    if(vis&&!(this.prepass&&this.pyramid))throw Error('Salt LensPass: the visibility buffer needs setPrepass(true) on an hdr lens');
    if(sky&&(typeof sky.renderSky!=='function'||typeof sky.update!=='function'))throw TypeError('Expected a SkyLUT');
    if(sun!==null&&!sun?.isDirectionalLight)throw TypeError('Expected a DirectionalLight sun or null');
    if(indirect&&typeof indirect.update!=='function')throw TypeError('Expected an IndirectLight');
    if(!Array.isArray(hide)||!hide.every(o=>o?.isObject3D))throw TypeError('Expected hide as an array of Object3D');
    if(!Array.isArray(warm)||!warm.every(m=>m?.isMaterial))throw TypeError('Expected warm as an array of materials');
    if(typeof skyPass!=='boolean'||typeof aerial!=='boolean')throw TypeError('Expected boolean skyPass and aerial');
    if(skyPass&&!sky)throw TypeError('The sky pass needs a sky');
    if(ssr&&(typeof ssr.render!=='function'||typeof ssr.setView!=='function'))throw TypeError('Expected an SSR');
    if(ssr&&!(this.prepass&&this.pyramid))throw Error('Salt LensPass: screen-space reflections need setPrepass(true) on an hdr lens');
    if(taau&&(typeof taau.resolve!=='function'||typeof taau.jitter!=='function'))throw TypeError('Expected a TAAU');
    if(taau&&!this.enlarges)throw Error('Salt LensPass: TAAU needs the lens final pass (no presenting output)');
    this.setPipeline(null);
    const pipe=this._pipe={shadows,vis,sky,sun,indirect,ssr,taau,hide:[...hide],skyPass,warm:[...warm],hidden:[],background:null,version:-1};
    if(ssr){
      // The previous main image is unencoded scene light on an hdr lens.
      ssr.resize(this.main.width,this.main.height);ssr.setView(this.view.x,this.view.y);ssr.setColorScale(1);ssr.reset()
    }
    if(taau){
      const pre=this.prepass;
      taau.setInputs({color:this.main.texture,depth:pre?.depthTexture??this.main.depthTexture,velocity:pre?.velocityTexture??null});
      taau.reset()
    }
    if(vis){
      vis.attach?.(this);
      vis.resize(this.main.width,this.main.height);vis.setView(this.view.x,this.view.y);vis.suspend()
    }
    if(sky&&aerial)this.setSky(sky);
    // Captures inside the frame (mirrors, water, probes) see neither the main view's visibility buffer nor EQUAL.
    const held={vis:false,main:false};
    this._guard=registerCaptureGuard({
      suspend:()=>{
        const v=pipe.vis,pre=this.prepass;
        held.vis=!!v&&v.materialUniforms.saltVisMix.value.x>0;if(held.vis)v.suspend();
        held.main=!!pre?._mainOn;if(held.main)pre.endMain()
      },
      resume:()=>{
        if(held.main)this.prepass?.beginMain();
        if(held.vis)pipe.vis?.resume();
        held.vis=held.main=false
      }
    });
    return this
  }
  // Objects of pipe.hide and a texture background stay out of the prepass and main pass while the sky pass draws.
  _hide(pipe,scene){
    const h=pipe.hidden;
    for(const o of pipe.hide)if(o.visible){o.visible=false;h.push(o)}
    const b=scene.background;
    if(pipe.skyPass&&b&&!b.isColor){pipe.background=b;scene.background=null}
  }
  _unhide(pipe,scene){
    const h=pipe.hidden;
    for(let i=0;i<h.length;i++)h[i].visible=true;
    h.length=0;
    if(pipe.background){scene.background=pipe.background;pipe.background=null}
  }
  // Sky images before anything reads them; the indirect light follows a changed sky.
  _pipeSky(pipe){
    const sky=pipe.sky;
    if(pipe.sun)sky.setSun(pipe.sun);
    sky.update();
    if(pipe.indirect&&sky.version!==pipe.version){pipe.version=sky.version;pipe.indirect.update()}
    this.passOrder.push('sky.update')
  }
  // After the prepass: pyramid, shadow maps, visibility buffer, reflections. Returns true when the pyramid
  // was rebuilt. frame: the previous colour for the reflections, or null (a cut or a new allocation).
  _pipeLight(stage,pipe,scene,c,pre,frame){
    const order=this.passOrder,sun=pipe.sun,vis=pipe.vis,ssr=pipe.ssr;
    const ssrOn=!!ssr&&ssr.enabled!==false&&ssr.quality!=='off';
    if(sun&&vis&&!vis.shadows){
      // Towards the sun, like SkyLUT.setSun: light position minus target position.
      const way=this._sunWay.copy(sun.position);
      if(sun.target)way.sub(sun.target.position);
      vis.setSun(way)
    }
    let pyramid=false;
    if((vis&&vis.enabled!==false||ssrOn)&&pre?.drawn&&this.pyramid){stage.passMark?.('prepass');this.pyramid.update(c,{hiZ:ssrOn});pyramid=true;order.push('pyramid')}
    if(pipe.shadows){stage.passMark?.('shadows');pipe.shadows.update(scene,c,sun);order.push('shadows')}
    if(vis){
      if(pyramid){stage.passMark?.('vis');vis.render(c);order.push('vis')}
      else vis.suspend()
    }
    if(ssr){
      // Traced with the jittered camera of this frame; materials read confidence 0 when it does not run.
      if(pyramid&&ssrOn&&frame){stage.passMark?.('ssr');if(ssr.render(c,frame))order.push('ssr')}
      else ssr.render(c,null)
    }
    return pyramid
  }
  get bytes(){
    const a=this.hdr&&!this.packed?8:4,m=this.main,v=this.veil,b=this.halo,e=this._upscaled,s=this._soft?.target;
    let bytes=m.width*m.height*(a+4)+(v?v.width*v.height*(this.hdr?8:4):0)+
      (this.temporal?.bytes??0)+(this.autoExposure?.bytes??0)+(this.blur?this.blur.width*this.blur.height*(this.blurInput?16:8):0)+
      (this._occlusionPass?.bytes??0)+(e?e.width*e.height*a:0)+(s?s.width*s.height*5:0);
    const pre=this.prepass,pyr=this.pyramid;
    if(pre)bytes+=pre.width*pre.height*(pre.velocity?8:4);
    if(pyr)bytes+=pyr.level0.width*pyr.level0.height*(pyr.normal?8:4)+(pyr.scratch.width*pyr.scratch.height+pyr.hiZ.width*pyr.hiZ.height)*4;
    if(b){
      let w=b.width,h=b.height;
      for(;;){
        bytes+=w*h*a;
        if(w===1&&h===1)break;
        w=Math.max(w>>1,1);h=Math.max(h>>1,1)
      }
    }
    return bytes
  }
  /** Snap the next settle() call immediately to the current lens target values (no damping). */
  snap(){
    this._settleSnap=true;
    return this
  }
  /**
   * Exponentially adapt bloom, exposure, threshold (knee), sharpness and grade toward the values
   * written by the caller on this frame.
   * Invariant: every scene/mode using settle() MUST write absolute target values to these five
   * properties every frame before calling settle(dt); partial writers will freeze or drift.
   */
  settle(dt,{rate=7}={}){
    if(!Number.isFinite(dt)||dt<0||!Number.isFinite(rate)||rate<0)throw RangeError('Bad settle parameters');
    const s=this._settleBuf,g=this.grade,kU=this.uniforms.knee;
    if(this._settleSnap||rate===0){
      this._settleSnap=false;
      s[0]=this.bloom;s[1]=this.exposure;s[2]=kU.value;s[3]=this.sharpness;
      s[4]=g.x;s[5]=g.y;s[6]=g.z;s[7]=g.w;
      return this
    }
    const k=-Math.expm1(-rate*dt);
    s[0]+=(this.bloom-s[0])*k;s[1]+=(this.exposure-s[1])*k;s[2]+=(kU.value-s[2])*k;s[3]+=(this.sharpness-s[3])*k;
    s[4]+=(g.x-s[4])*k;s[5]+=(g.y-s[5])*k;s[6]+=(g.z-s[6])*k;s[7]+=(g.w-s[7])*k;
    this.bloom=s[0];this.exposure=s[1];kU.value=s[2];this.sharpness=clamp(s[3],0,1);
    g.set(s[4],s[5],s[6],s[7]);
    return this
  }
  cut(){
    this.history=false;this.lastTime=NaN;this.lastCamera=this.lastScene=null;this._settleSnap=true;
    this.temporal?.reset();this.autoExposure?.reset();this.prepass?.cut();this._pipe?.ssr?.reset();this._pipe?.taau?.reset();
    this.still?._forget();
    // Between its frames too: a draw that fails may leave a shift or a buffer behind.
    if(this.still&&(this.still.count||this.still._armed||this.still.target))this.still.cancel();
    return this
  }
  /**
   * Grade one of four world-space spheres, or clear it with null. Exposure is in
   * stops; saturation, contrast and tint multiply; warmth is -1 to 1.
   */
  worldGrade(index,spec){
    if(!Number.isInteger(index)||index<0||index>3)throw RangeError('Bad world grade index');
    const U=this.uniforms,sphere=U.lensGradeSphere.value[index],shape=U.lensGradeShape.value[index],tint=U.lensGradeTint.value[index];
    if(spec===null){
      sphere.set(0,0,0,0);shape.set(0,0,1,1);tint.set(1,1,1,0);this._grades[index]=null
    }else{
      if(!spec||typeof spec!=='object'||Array.isArray(spec))throw TypeError('Expected a world grade or null');
      for(const key of Object.keys(spec))if(!GRADE_KEYS.has(key))throw TypeError(`Unknown world grade field ${key}`);
      const c=spec.center,center=new Vector3();
      if(c?.isVector3)center.copy(c);
      else if(Array.isArray(c)&&c.length===3)center.fromArray(c);
      else throw TypeError('Expected world grade center as Vector3 or [x, y, z]');
      if(!Number.isFinite(center.x+center.y+center.z))throw RangeError('Bad world grade center');
      const radius=above(0)(spec.radius,'world grade radius');
      const feather=within(0,Infinity)(spec.feather??radius*.25,'world grade feather');
      const color=paint(new Color(),spec.tint??0xffffff,'world grade tint');
      const exposure=within(-16,16)(spec.exposure??0,'world grade exposure');
      const saturation=within(0,4)(spec.saturation??1,'world grade saturation');
      const contrast=within(.05,4)(spec.contrast??1,'world grade contrast');
      const warmth=within(-1,1)(spec.warmth??0,'world grade warmth');
      sphere.set(center.x,center.y,center.z,radius);shape.set(feather,exposure,saturation,contrast);
      tint.set(color.r,color.g,color.b,warmth);
      this._grades[index]=Object.freeze({center:center.toArray(),radius,feather,tint:color.getHex(),exposure,saturation,contrast,warmth})
    }
    U.lensWorld.value=this._grades.some(Boolean)?1:0;
    return this
  }
  /** The validated settings of one world grade slot, or null. */
  worldGradeAt(index){
    if(!Number.isInteger(index)||index<0||index>3)throw RangeError('Bad world grade index');
    return this._grades[index]
  }
  /**
   * Black bars on screen output. A value of 1 or more is the aspect ratio of the
   * picture between the bars; below .5 it is the height of each bar as a
   * fraction of the image; 0 removes them. Eases over seconds of stage time.
   */
  letterbox(aspectOrHeight,seconds=0){
    const v=aspectOrHeight;
    if(!(Number.isFinite(v)&&(v===0||v>0&&v<.5||v>=1&&v<=16)))throw RangeError('Bad letterbox: 0, a bar height below .5 or an aspect from 1 to 16');
    const s=this._bars;
    s.from=s.value;s.goal=v;s.seconds=within(0,3600)(seconds,'letterbox seconds');s.start=NaN;s.k=0;
    return this
  }
  /** Fade screen output towards a color, alpha 0 (clear) to 1 (only the color), over seconds of stage time. */
  fade(alpha,seconds=0,color=0x000000){
    const s=this._fading;
    within(0,1)(alpha,'fade alpha');within(0,3600)(seconds,'fade seconds');
    const next=paint(_rgb,color,'fade color');
    s.fromColor.copy(s.value>0?s.color:next);s.toColor.copy(next);
    s.from=s.value;s.goal=alpha;s.seconds=seconds;s.start=NaN;s.k=0;
    return this
  }
  /** Bar height per side and fade alpha of the last frame. */
  get curtain(){return {bars:this._bars.value,fade:this._fading.value}}
  /**
   * Uniforms for soft particles. The first read turns on a late pass: the scene
   * draws without layer SOFT_LAYER, its depth is copied, then that layer draws.
   */
  get softUniforms(){
    if(!this._soft){
      const {width:w,height:h}=this.main;
      const t=new WebGLRenderTarget(w,h,{depthBuffer:true,stencilBuffer:false,type:UnsignedByteType,format:RedFormat,
        minFilter:NearestFilter,magFilter:NearestFilter,generateMipmaps:false});
      t.texture.name='Salt soft particle mask';
      t.depthTexture=new DepthTexture(w,h,UnsignedIntType);
      t.depthTexture.minFilter=t.depthTexture.magFilter=NearestFilter;
      const copy=new ShaderMaterial({name:'Salt depth copy',vertexShader:vertex,fragmentShader:depthCopy,
        uniforms:{sceneZ:this.uniforms.sceneZ},depthTest:true,depthWrite:true,depthFunc:AlwaysDepth,colorWrite:false});
      this._soft={target:t,copy,lights:[],uniforms:{saltSoftDepth:u(t.depthTexture),saltSoftClip:u(new Vector2(.1,1000)),
        saltSoftPixel:u(new Vector2(1/w,1/h))}};
      // Created mid-frame under DRS: the new target starts at the active corner, not the full size.
      viewTarget(t,this.view.x/w,this.view.y/h)
    }
    return this._soft.uniforms
  }
  _occlusion(){
    if(!this._occlusionPass&&this.hdr){
      this._occlusionPass=new AmbientOcclusion(this,shader);
      this._occlusionPass.resize(this.main.width,this.main.height);
      if(this._subrect){
        for(const m of this._occlusionPass.materials)viewDefine(m,true);
        const full=this.view.x===this.main.width&&this.view.y===this.main.height;
        this._occlusionPass.setView(full?null:this._aoView)
      }
    }
    return this._occlusionPass
  }
  _easu(){
    if(!this._easuMaterial&&this.enlarges){
      this._easuMaterial=shader('Salt EASU',easu,{beauty:this.uniforms.beauty,lensEasuScale:u(new Vector2(1,1)),lensEasuShift:u(new Vector2()),saltView:this.uniforms.saltView},{});
      if(this._subrect)viewDefine(this._easuMaterial,true)
    }
    return this._easuMaterial
  }
  /**
   * Draw a scene, or call a function, after the final pass on the active output: the screen live, the
   * linear photo target in a photo. A scene draws with camera, or with the view camera (the jittered
   * photo camera in a photo) when camera is null; a function gets that camera in view.camera.
   * Returns a handle whose remove() takes it out.
   */
  addOverlay(source,camera=null,{warmup=null}={}){
    const draw=typeof source==='function';
    if(!draw&&!source?.isObject3D)throw TypeError('Expected an overlay Object3D or draw function');
    if(camera!==null&&!camera?.isCamera)throw TypeError('Expected an overlay camera or null');
    if(warmup!==null&&typeof warmup!=='function')throw TypeError('Expected an overlay warmup function');
    if(!draw&&warmup)throw TypeError('A scene overlay is compiled by lens.warmup() and takes no warmup function');
    const entry={scene:draw?null:source,draw:draw?source:null,camera,warmup,gone:false};
    this._overlays.push(entry);
    const lens=this;
    return {
      get scene(){return entry.scene},
      get camera(){return entry.camera},
      get active(){return !entry.gone},
      remove(){
        if(entry.gone)return false;
        entry.gone=true;
        // A draw may remove an overlay; the list is compacted after the loop.
        if(lens._overlaying)lens._overlayGone=true;
        else lens._overlays.splice(lens._overlays.indexOf(entry),1);
        return true
      }
    }
  }
  /** Number of overlays added and not removed. */
  get overlayCount(){
    let n=0;
    for(const o of this._overlays)if(!o.gone)n++;
    return n
  }
  /**
   * Draw the overlays onto the current render target without clearing it. lens.render() calls this
   * after its final pass; a Stage without the lens (eco mode) may call it after its scene. Returns the
   * number drawn. No allocation.
   */
  renderOverlays(stage){
    const list=this._overlays;
    if(!list.length||!this.overlaysVisible)return 0;
    const r=stage.renderer,target=r.getRenderTarget(),face=r.getActiveCubeFace(),mip=r.getActiveMipmapLevel();
    const auto=r.autoClear,view=this._overlayView;
    view.renderer=r;view.camera=stage.camera;view.target=target;view.screen=target===null;view.time=stage.time??0;
    const prev=stage.passMark?.('post');
    let n=0;
    this._overlaying=true;
    try{
      r.autoClear=false;
      for(let i=0;i<list.length;i++){
        const o=list[i];
        if(o.gone)continue;
        if(o.draw){view.camera=o.camera??stage.camera;o.draw(view)}
        else r.render(o.scene,o.camera??stage.camera);
        n++;
        // A draw function may bind its own target. The next overlay draws on the output again.
        if(r.getRenderTarget()!==target||r.getActiveCubeFace()!==face||r.getActiveMipmapLevel()!==mip)r.setRenderTarget(target,face,mip);
        r.autoClear=false
      }
    }finally{
      this._overlaying=false;
      if(this._overlayGone){
        this._overlayGone=false;
        let k=0;
        for(let i=0;i<list.length;i++)if(!list[i].gone)list[k++]=list[i];
        list.length=k
      }
      r.autoClear=auto;view.renderer=view.camera=view.target=null;
      stage.passMark?.(prev)
    }
    return n
  }
  // Compile the overlays for one target. Scenes take their own lights, as in renderOverlays().
  _warmOverlays(r,camera,target,time){
    const jobs=[];
    for(const o of this._overlays){
      if(o.gone)continue;
      if(o.scene)jobs.push(compileForTarget(r,o.scene,o.camera??camera,undefined,target));
      else if(o.warmup){
        const old=r.getRenderTarget(),face=r.getActiveCubeFace(),mip=r.getActiveMipmapLevel();
        try{
          if(old!==target)r.setRenderTarget(target);
          jobs.push(o.warmup({renderer:r,camera:o.camera??camera,target,screen:target===null,time}))
        }finally{if(r.getRenderTarget()!==old)r.setRenderTarget(old,face,mip)}
      }
    }
    return jobs
  }
  // Compile only the fullscreen materials. Match FullScreenQuad's position
  // and UV attributes and its light-free scene, including the lack of normals.
  // Overlays compile for the current target. offscreen: true also compiles what
  // a photo draws into its linear target: the standard final pass and the overlays.
  // prepass: false leaves the scene programs of the prepass to a caller that
  // compiles them itself (Stage.warmManifest, rig.warmup).
  async warmup(view,{offscreen=false,prepass=true}={}){
    const {renderer:r,camera,time=0}=view;
    if(typeof offscreen!=='boolean')throw TypeError('Expected boolean offscreen');
    if(typeof prepass!=='boolean')throw TypeError('Expected boolean prepass');
    const old=r.getRenderTarget();
    const geometry=new PlaneGeometry(2,2).deleteAttribute('normal');
    const prepare=async(target,materials)=>materials.length?
      compileForTarget(r,new Mesh(geometry,materials),camera,undefined,target):undefined;
    try{
      // Occlusion and upscaling may switch on later, so their programs are
      // compiled here. Their render targets wait for the first frame that uses them.
      const pyrMats=this.pyramid?(this._pipe&&!this._pipe.ssr?[this.pyramid._first]:this.pyramid.materials):[];
      const linear=[this.glint,this.volumes,this._pipe?.taau?null:this.temporal?.material,
        this.autoExposure?.material,this.prefilter,this.blurring,...(this._pipe?.vis?[]:(this._occlusion()?.materials??[])),
        this._pipe?.taau?null:this._easu(),this._soft?.copy,...(this._pipe?.taau?[]:(this.temporal?.motion?._warmupMaterials??[])),...pyrMats,
        ...(this._pipe?.sky?.materials??[]),...(this._pipe?.vis?.materials??[]),...(this._pipe?.ssr?.materials??[]),
        ...(this._pipe?.taau?.materials??[]),...(this._pipe?.warm??[])].filter(Boolean);
      const display=[this.standardFinal??this.final];
      if(old===null&&this.standardFinal&&(this.output.active||this.output.reason==='ready'))
        display.push(this.final);
      // Every WebGLRenderTarget gives the same program variant (linear, no tone mapping), so
      // the lens target stands in for the photo target.
      const photo=offscreen&&old===null;
      if(photo)linear.push(this.standardFinal??this.photoFinal??this.final);
      const jobs=[prepare(this.main,linear),prepare(old,display),...this._warmOverlays(r,camera,old,time)];
      // Prepass variants and the invariant main programs (warm manifest of photoreal30).
      if(prepass&&this.prepass&&view.scene?.isObject3D)jobs.push(this.prepass.compile(view.scene,camera,this.main));
      // Sun shadow depth programs of the scene's casters (the shadow draw uses an override material).
      if(this._pipe?.shadows&&view.scene?.isObject3D)jobs.push(this._warmShadows(r,view.scene));
      if(photo)jobs.push(...this._warmOverlays(r,camera,this.main,time));
      await Promise.all(jobs)
    }finally{geometry.dispose()}
  }
  // Programs are created synchronously inside compile, so the casters wear the depth material only for that call.
  // The shadow camera sees layer 28 as in SunShadows.update(): compile() keeps only the lights on the camera's
  // layers (none), so the program key matches the shadow draw. Other objects drop their material for the call.
  _warmShadows(r,scene){
    const s=this._pipe.shadows,depth=s._depthMaterial,swapped=[];
    if(!depth||!s.staticTarget||!s._camera)return undefined;
    let casters=0;
    scene.traverse(o=>{
      if(!o.material)return;
      swapped.push(o,o.material);
      if(o.isMesh&&o.castShadow){o.material=depth;casters++}else o.material=null
    });
    const layers=s._camera.layers.mask,background=scene.background;
    try{
      if(!casters)return undefined;
      s._camera.layers.set(SUN_STATIC_LAYER);scene.background=null;
      return compileForTarget(r,scene,s._camera,scene,s.staticTarget)
    }finally{
      s._camera.layers.mask=layers;scene.background=background;
      for(let i=0;i<swapped.length;i+=2)swapped[i].material=swapped[i+1]
    }
  }
  async readExposure(renderer){
    const exposure=this.exposure;
    const {ev,targetEV}=this.autoExposure?await this.autoExposure.sample(renderer):{ev:0,targetEV:0};
    return {gain:exposure*2**ev,ev,targetEV}
  }
  focusAt(camera,position){
    camera.updateWorldMatrix(true,false);const e=camera.matrixWorldInverse.elements;
    this.focus=Math.max(camera.near,-(e[2]*position.x+e[6]*position.y+e[10]*position.z+e[14]));return this
  }
  // The depth of field front end: a thin lens of the camera's focal length and
  // film height at dof.fStop, focused on dof.target or lens.focus. World units
  // are meters. Returns the blur radius at infinity in render pixels.
  _dofFrame(c){
    const d=this.dof;
    if(!d.enabled)return null;
    let focus=this.focus;
    if(d.target){
      const p=d.target.isObject3D?d.target.getWorldPosition(_focus):d.target,e=c.matrixWorldInverse.elements;
      focus=Math.max(c.near,-(e[2]*p.x+e[6]*p.y+e[10]*p.z+e[14]))
    }
    const f=c.getFocalLength()*(c.zoom||1),film=c.getFilmHeight(),s=focus*1000;
    const blur=s>f?f*f/(d.fStop*(s-f)):Infinity;
    return {focus,aperture:Math.min(this.uniforms.glass.value.y,.5*blur/film*this.view.y)}
  }
  // Per-frame values of the final pass features. Nothing here allocates.
  _features(r,old,stage,c,time){
    const p=this.uniforms,screen=old===null;
    const film=p.lensFilm.value;
    film.set(this._dither&&(screen||old.texture?.type===UnsignedByteType)?1/255:0,
      this.grain.enabled?this.grain.amount:0,this.halation.enabled&&this.halo?this.halation.amount:0,
      this._frame=(this._frame+1)&1023);
    const out=stage.output?.x>0&&stage.output?.y>0?stage.output:stage.dimensions;
    const bars=this._bars,fading=this._fading;
    const bar=bars.goal||bars.value?advance(bars,time,barHeight(bars.goal,out.x/out.y)):0;
    let alpha=0;
    if(fading.goal||fading.value){
      alpha=advance(fading,time,fading.goal);
      fading.color.lerpColors(fading.fromColor,fading.toColor,ease(fading.k))
    }
    p.lensCurtain.value.set(screen?bar:0,screen?alpha:0,1/out.y,this.halo?.texture.mipmapsAutoUpdate===false?0:1);
    if(screen&&alpha>0){
      // The fade mixes output values: encode the color like the output.
      const color=r.outputColorSpace===SRGBColorSpace?fading.color.getRGB(_rgb,SRGBColorSpace):fading.color;
      p.lensFadeColor.value.set(color.r,color.g,color.b)
    }
    const fog=this.heightFog;
    if(fog.enabled&&fog.density>0){
      const k=fog.color,sun=this.sunColor;
      p.lensFog.value.set(Math.min(1e6,fog.density*Math.exp(Math.min(60,-fog.falloff*(this.eye.y-fog.base)))),
        fog.falloff,fog.maxOpacity,c.far);
      p.lensFogLight.value.set(k.r,k.g,k.b,fog.sunGlow);
      p.lensFogSun.value.set(sun.r,sun.g,sun.b,.72);
      p.lensSunWay.value.copy(this.sunDirection).normalize()
    }else p.lensFog.value.x=0
  }
  // Draw SOFT_LAYER after a copy of the depth, at the same jitter. Lights keep
  // the layers they had in the first pass, so lit particles match the scene.
  _late(r,scene,c,mask){
    const soft=this._soft,lights=soft.lights;
    soft.uniforms.saltSoftClip.value.set(c.near,c.far);
    r.autoClear=false;
    this._screen(soft.copy,soft.target);
    r.setRenderTarget(this.main);
    lights.length=0;
    scene.traverseVisible(o=>{if(o.isLight&&(o.layers.mask&mask)!==0&&(o.layers.mask&SOFT_BIT)===0)lights.push(o)});
    const background=scene.background,shadows=r.shadowMap,auto=shadows.autoUpdate,needs=shadows.needsUpdate,world=scene.matrixWorldAutoUpdate;
    try{
      for(const light of lights)light.layers.mask|=SOFT_BIT;
      scene.background=null;shadows.autoUpdate=false;shadows.needsUpdate=false;scene.matrixWorldAutoUpdate=false;
      c.layers.mask=SOFT_BIT;
      r.render(scene,c)
    }finally{
      for(const light of lights)light.layers.mask&=~SOFT_BIT;
      lights.length=0;
      scene.background=background;shadows.autoUpdate=auto;shadows.needsUpdate=needs;scene.matrixWorldAutoUpdate=world
    }
  }
  _upscale(screen,out,shift){
    let t=this._upscaled;
    if(!t){
      t=this._upscaled=target(this.main.texture.type,false);
      t.texture.name='Salt EASU image'
    }
    if(t.width!==out.x||t.height!==out.y)t.setSize(out.x,out.y);
    const m=this._easu();
    m.uniforms.lensEasuScale.value.set(this.view.x/out.x,this.view.y/out.y);
    m.uniforms.lensEasuShift.value.set(shift?.x??0,shift?.y??0);
    screen(m,t);
    this.uniforms.lensUpscaled.value=t.texture;
    this.uniforms.lensOutPixel.value.set(1/out.x,1/out.y)
  }
  render(stage){
    const {renderer:r,scene,camera:c,time=0}=stage;
    if(!Number.isFinite(time))throw RangeError('Bad lens time');
    if(!c.isPerspectiveCamera||c.coordinateSystem!==WebGLCoordinateSystem||c.reversedDepth||
      r.capabilities?.reversedDepthBuffer||r.capabilities?.logarithmicDepthBuffer||
      !(c.near>0&&c.far>c.near&&Number.isFinite(c.far)))throw TypeError('LensPass requires a conventional perspective camera');
    const D=stage.dimensions;
    if(this._subrect){
      // Allocated at the ceiling, drawn into the dimensions corner. A photo has no ceiling: its own size.
      const ce=stage.ceiling,cx=Math.max(D.x,ce?.x|0),cy=Math.max(D.y,ce?.y|0);
      if(this.main.width!==cx||this.main.height!==cy)this.resize(cx,cy);
      if(this.view.x!==D.x||this.view.y!==D.y)this._applyView(D.x,D.y)
    }else if(this.main.width!==D.x||this.main.height!==D.y)this.resize(D.x,D.y);
    const p=this.uniforms;
    // The Three getter already updates the camera and its parents. A custom
    // getter may rely on the explicit refresh and the original read order.
    if(c.getWorldQuaternion===Object3D.prototype.getWorldQuaternion){
      c.getWorldQuaternion(this.rotation);
      this.eye.setFromMatrixPosition(c.matrixWorld)
    }else{
      c.updateWorldMatrix(true,false);
      this.eye.setFromMatrixPosition(c.matrixWorld);c.getWorldQuaternion(this.rotation)
    }
    this.viewProj.multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse);
    p.invViewProj.value.copy(this.viewProj).invert();
    const jump=!this.history||this.lastCamera!==c||this.lastScene!==scene||time<this.lastTime||time-this.lastTime>.135||
      this.lastEye.distanceToSquared(this.eye)>4||Math.abs(this.rotation.dot(this.lastRotation))<.966;
    const reset=jump||this.resized;
    const stationary=reset||this.previous.equals(this.viewProj);
    if(stationary)p.previousClip.value.identity();
    else p.previousClip.value.multiplyMatrices(this.previous,p.invViewProj.value);
    const shutter=stationary||this.reducedMotion?0:clamp(this.shutter,0,2);
    const dof=this._dofFrame(c),aperture=dof?dof.aperture:this.aperture;
    p.lens.value.set(dof?dof.focus:this.focus,shutter,1/c.near,1/c.far);
    p.optics.value.x=this.distortion;p.optics.value.w=Math.min(1,Math.max(this.sharpness,this.autoSharpness));
    p.beauty.value=this.main.texture;
    p.glass.value.x=aperture;p.timeExposure.value=this.exposure;p.glowGain.value=this.halo?this.bloom:0;
    const old=r.getRenderTarget(),face=r.getActiveCubeFace(),mip=r.getActiveMipmapLevel(),auto=r.autoClear,xr=r.xr.enabled;
    // TAAU (M3) on screen frames: it upscales and sharpens itself; photos keep the M1 path.
    const pipe=this._pipe,tu=old===null&&this.enlarges&&pipe?.taau?pipe.taau:null;
    const enlarged=!!tu||old===null&&this.enlarges&&stage.output?.x>this.view.x;
    p.enlarged.value=enlarged?1:0;
    if(tu)p.optics.value.w=0;
    this._features(r,old,stage,c,time);
    // A running visibility buffer already darkens the materials (GTAO, contact shadows): no second pass.
    const visOn=!!(this._pipe?.vis&&this._pipe.vis.enabled!==false);
    const occlusion=this.hdr&&this._aoFade>0&&(this.ao.enabled||this.contactShadows.enabled)&&!visOn;
    // The prepass itself skips a disabled pass and an override material, and then reports drawn false.
    const pre=this.prepass??null;
    this._renderer=r;
    // Pass timing of the Stage: scene, then ao, then post. A view without passMark skips it.
    // A pipeline (setPipeline) marks sky, prepass, vis, shadows, scene, sky and post in M2 order.
    const order=this.passOrder;
    if(pipe)order.length=0;
    const mark=stage.passMark?.(pipe?.sky?'sky':pipe&&pre?'prepass':'scene');
    // This picture may be drawn inside a shifted frame of another StillImage, which then goes on as it was.
    const around=settling.value;settling.value=0;
    let pyramidDone=false,still=null;
    try{
      // The sky bucket holds only the sky images; the matrix update below belongs to the next pass.
      if(pipe?.sky){this._pipeSky(pipe);stage.passMark?.(pre?'prepass':'scene')}
      r.xr.enabled=false;r.autoClear=true;
      r.setRenderTarget(this.main);
      const taa=tu?null:this.temporal?.enabled?this.temporal:null;
      if(tu){
        const out=stage.output?.x>0&&stage.output?.y>0?stage.output:D,m=this.main;
        // Allocates only on a real size change; a DRS step keeps the history.
        if(tu.resize(out.x,out.y,m.width,m.height)||jump)tu.reset();
        if(tu.viewWidth!==this.view.x||tu.viewHeight!==this.view.y)tu.setView(this.view.x/m.width,this.view.y/m.height)
      }
      still=old===null&&!tu&&!taa&&this.still?._begin(c)?this.still:null;
      const shifted=tu?(tu.jitter(c),true):still?true:taa?.begin(c,reset),mask=c.layers.mask;
      // Reflections read the previous main image, still in this.main until the sky pass draws.
      const ssrFrame=pipe?.ssr&&!jump&&!this._sized?this._ssrFrame:null;
      if(ssrFrame){ssrFrame.color=this.main.texture;ssrFrame.prevViewProj=this.previous}
      const world=scene.matrixWorldAutoUpdate,clearDepth=r.autoClearDepth,clearColor=r.autoClearColor;
      try{
        // Three excludes parent scale from the view. Invert the matrices
        // actually used by rasterization, including the subpixel shift.
        if(shifted)p.invViewProj.value.multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse).invert();
        this._projection.copy(c.projectionMatrix);
        if(this._soft)c.layers.mask=mask&~SOFT_BIT;
        if(pipe)this._hide(pipe,scene);
        if(pre){
          // Both passes see the same world matrices, the same jitter and the same viewport.
          if(world)scene.updateMatrixWorld();
          scene.matrixWorldAutoUpdate=false;
          if('opaqueSort' in stage)pre.mainSort=stage.opaqueSort??null;
          if(pipe)stage.passMark?.('prepass');
          pre.render(scene,c,this.viewProj,stationary?this.viewProj:this.previous);
          if(pipe){order.push('prepass');pyramidDone=this._pipeLight(stage,pipe,scene,c,pre,ssrFrame);r.setRenderTarget(this.main)}
          // The main pass keeps the prepass depth and tests EQUAL against it.
          if(pre.drawn){r.autoClearDepth=false;pre.beginMain()}
        }else if(pipe){this._pipeLight(stage,pipe,scene,c,null,null);r.setRenderTarget(this.main)}
        if(pipe?.skyPass){
          // The sky fills the far plane before the main pass: depth-tested against the prepass depth,
          // else drawn over a cleared target. The main pass then keeps the colour.
          stage.passMark?.('sky');
          if(pre?.drawn)r.clear(true,false,false);else{r.clear(true,true,false);r.autoClearDepth=false}
          r.autoClear=false;
          pipe.sky.renderSky(r,p.invViewProj.value,this.eye);
          r.autoClear=true;r.autoClearColor=false;order.push('sky')
        }
        if(pipe)stage.passMark?.('scene');
        try{r.render(scene,c)}finally{
          pre?.endMain();
          // Mirrors and probes of the next frame run before this pass: they must not read this view's buffer.
          if(pipe){pipe.vis?.suspend();this._unhide(pipe,scene)}
        }
        if(pipe)order.push('main');
        taa?.motion?._capture(this,r,scene,c,shifted?taa.projection:c.projectionMatrix);
        if(this._soft)this._late(r,scene,c,mask)
      }finally{
        // A throw before the main draw (sky pass, a pass mark) must not leave EQUAL depth or a live buffer.
        pre?.endMain();
        if(pipe)pipe.vis?.suspend();
        c.layers.mask=mask;if(tu)tu.restore(c);else if(shifted)(still??taa).restore(c);scene.matrixWorldAutoUpdate=world;r.autoClearDepth=clearDepth;r.autoClearColor=clearColor;
        if(pipe)this._unhide(pipe,scene)
      }
      r.autoClear=false;
      stage.passMark?.('post');
      // On demand only: M1 has no reader, so the pyramid costs nothing until a consumer sets pyramidActive.
      if(!pyramidDone&&pre?.drawn&&this.pyramidActive&&this.pyramid)this.pyramid.update(c);
      const screen=this._screen;
      if(taa)p.beauty.value=taa.resolve(screen,c);
      if(tu){
        // One pass from the jittered internal corner to output size; the final reads it like the EASU image.
        stage.passMark?.('taau');
        p.lensUpscaled.value=tu.resolve(c,this.viewProj,stationary?this.viewProj:this.previous,{hasVelocity:!pre||pre.stats.movers>0});
        p.lensOutPixel.value.set(1/tu.outputWidth,1/tu.outputHeight);
        order.push('taau');
        stage.passMark?.('post')
      }
      if(this.air){
        p.hasVeil.value=this.air.active;
        if(p.hasVeil.value)screen(this.volumes,this.veil)
      }
      if(this.autoExposure){
        const meter=this.autoExposure;
        p.hasExposure.value=meter.enabled;
        if(meter.enabled)meter.aim(c);
        p.exposureEV.value=meter.enabled?meter.update(screen,jump?0:time-this.lastTime,jump):null;
        p.lensSubjectLift.value=meter.enabled&&meter.lifting?1:0
      }
      if(this.blur&&(aperture>0||shutter>0&&!this.nativeShutter)){
        if(this.blurInput)screen(this.prefilter,this.blurInput);
        screen(this.blurring,this.blur)
      }
      if(occlusion){
        stage.passMark?.('ao');
        p.lensOcclusion.value=this._occlusion().render(screen,{projection:this._projection,view:c.matrixWorldInverse,
          sun:this.sunDirection,ao:this.ao,contact:this.contactShadows});
        p.lensOcclusionMix.value.set(this.ao.enabled?this._aoFade:0,this.contactShadows.enabled?this._aoFade:0);
        p.lensAoProtect.value=this.ao.protect?1:0;
        stage.passMark?.('post')
      }else p.lensOcclusionMix?.value.set(0,0);
      if(this.glint&&(this.bloom>0||p.lensFilm.value.z>0)){screen(this.glint,this.halo);if(pipe)order.push('glow')}
      if(enlarged&&!tu)this._upscale(screen,stage.output,still?this.jitter:null);
      r.autoClear=false;r.setRenderTarget(old,face,mip);
      if(old===null&&!this.output&&r.toneMapping===0&&!this._warnedLinear){
        this._warnedLinear=true;
        console.warn('Salt LensPass: renderer.toneMapping is NoToneMapping without a custom output shader. Leave Stage linear:false so LensPass applies ACES tonemapping once on final output.')
      }
      if(old===null&&this.output?.present)this.output.present(r,this._draw,this.hdr,stage);
      else if(still)still._draw(screen,stage);
      else this._draw();
      if(pipe)order.push('output');
      if(this._overlays.length&&this.overlaysVisible){
        if(r.getRenderTarget()!==old||r.getActiveCubeFace()!==face||r.getActiveMipmapLevel()!==mip)r.setRenderTarget(old,face,mip);
        this.renderOverlays(stage)
      }
      this.lastEye.copy(this.eye);this.lastRotation.copy(this.rotation);this.previous.copy(this.viewProj);
      this.lastCamera=c;this.lastScene=scene;this.resized=this._sized=false;this.history=true;this.lastTime=time
    }catch(error){
      this.cut();throw error
    }finally{
      if(r.getRenderTarget()!==old||r.getActiveCubeFace()!==face||r.getActiveMipmapLevel()!==mip)r.setRenderTarget(old,face,mip);
      r.autoClear=auto;r.xr.enabled=xr;
      settling.value=around;
      stage.passMark?.(mark)
    }
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    this._canvas?.removeEventListener?.('webglcontextlost',this._lost);
    this._canvas?.removeEventListener?.('webglcontextrestored',this._restored);
    this._renderer=null;this.cut();
    this.setPipeline(null);this._sky=null;
    for(const o of this._overlays)o.gone=true;
    this._overlays.length=0;
    this._variants?.dispose();this._variants=null;this.still?.dispose();
    this.standardFinal?.dispose();
    this.photoFinal?.dispose();
    this.temporal?.dispose();this.autoExposure?.dispose();
    this.blur?.dispose();this.blurring?.dispose();
    this.blurInput?.dispose();this.prefilter?.dispose();
    this._occlusionPass?.dispose();this._occlusionPass=null;
    this._easuMaterial?.dispose();this._upscaled?.dispose();this._upscaled=null;
    if(this._soft){this._soft.target.dispose();this._soft.copy.dispose()}
    this.prepass?.dispose();this.prepass=null;this.pyramid?.dispose();this.pyramid=null;
    this.main.dispose();this.veil?.dispose();this.halo?.dispose();
    // FullScreenQuad shares one geometry across the process: release only the material reference.
    this.volumes?.dispose();this.final.dispose();this.glint?.dispose();this.quad.material=null
  }
}
