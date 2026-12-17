// Optional LensPass stages. New code for Salt. Neither stage reads pixels
// back during rendering. The history contains scene-linear, ungraded light.
import {
  HalfFloatType,LinearFilter,Matrix4,NearestFilter,RedFormat,RGBFormat,RGBAFormat,
  UnsignedByteType,UnsignedInt101111Type,Vector2,Vector3,Vector4,WebGLRenderTarget
} from 'three';
import {VIEW_GLSL,viewTarget} from './view-rect.js';

const u=value=>({value});

// Stratified 8-point pattern. Opposite pairs sum to zero. A cut gets a
// separate unshifted sample so a single rendered frame is always centered.
const samples=[-3,1, 3,-1, 1,7, -1,-7, -7,-3, 7,3, 5,-5, -5,5];
const resolve=motion=>`
varying vec2 vUV;
${VIEW_GLSL}
uniform sampler2D currentImage,sceneZ,lastImage;
uniform vec2 pixel,jitterShift,jitterOffset;
uniform vec4 zRange,lastRange;
uniform mat4 previousClip;
uniform float historyWeight;
// A neighbour texel of this pixel, clamped to the active corner of s.
vec4 saltTap(sampler2D s,ivec2 o){return texelFetch(s,clamp(ivec2(gl_FragCoord.xy)+o,ivec2(0),SV_SIZE(s)-1),0);}
#ifdef SPLIT_DEPTH
  uniform sampler2D lastDepth;
  layout(location = 1) out vec4 storedDepth;
#endif
// Store log depth normalized by each frame's own near/far. This keeps
// useful precision at distance and also works on the RGBA8 fallback.
float depthCode(float z,vec4 range){
  return log2(max(1.,mix(range.x,range.y,z)*range.z))*range.w;
}
float storedZ(vec2 uv){
  #ifdef SPLIT_DEPTH
    return textureLod(lastDepth,SV_CLAMP(lastDepth,uv),0.).r;
  #else
    return textureLod(lastImage,SV_CLAMP(lastImage,uv),0.).a;
  #endif
}
bool silhouette(vec2 uv,float oldZ,float expected){
  // Both depth fields must contain the same edge near the projected pixel,
  // in the direction of the sample change. A moving foreground uncovers
  // areas whose previous depth was uniform. Never borrow those colors.
  vec2 dx=vec2(jitterShift.x*pixel.x,0.),dy=vec2(0.,jitterShift.y*pixel.y);
  float prior=min(abs(storedZ(uv-dx)-expected),abs(storedZ(uv-dy)-expected));
  float zx=depthCode(textureLod(sceneZ,SV_CLAMP(sceneZ,vUV+dx),0.).r,zRange);
  float zy=depthCode(textureLod(sceneZ,SV_CLAMP(sceneZ,vUV+dy),0.).r,zRange);
  return max(prior,min(abs(zx-oldZ),abs(zy-oldZ)))<Z_TOL*2.5;
}
bool movingEdge(float z,out vec2 uv){
  // At a moving silhouette it is the nearer surface that carries the
  // contour. Confirm that both sides of that contour were in the previous
  // frame before borrowing its motion for a partially covered pixel.
  float l=saltTap(sceneZ,ivec2(-1,0)).r;
  float r=saltTap(sceneZ,ivec2(1,0)).r;
  float b=saltTap(sceneZ,ivec2(0,-1)).r;
  float t=saltTap(sceneZ,ivec2(0,1)).r;
  float front=min(z,min(min(l,r),min(b,t)));
  float back=max(z,max(max(l,r),max(b,t)));
  if(front==back||depthCode(front,zRange)-depthCode(back,zRange)<Z_TOL*4.)return false;
  vec4 a=previousClip*vec4(vUV*2.-1.,front*2.-1.,1.);
  vec4 d=previousClip*vec4(vUV*2.-1.,back*2.-1.,1.);
  if(a.w<=0.||d.w<=0.||any(greaterThan(abs(a.xy),vec2(a.w))))return false;
  float za=depthCode(clamp(a.z/a.w*.5+.5,0.,1.),lastRange);
  float zd=depthCode(clamp(d.z/d.w*.5+.5,0.,1.),lastRange);
  uv=a.xy/a.w*.5+.5;
  vec2 center=(floor(uv/pixel)+.5)*pixel;
  vec2 axis=sign(vec2(r-l,t-b))*pixel;
  float oldA=storedZ(center-2.*axis),oldD=storedZ(center+2.*axis);
  if(max(abs(za-oldA),abs(zd-oldD))>Z_TOL*3.)return false;
  // A fully uncovered background sample has its own parallax. Avoid
  // carrying a different pattern along with the nearer contour.
  if(z==back&&abs(storedZ(uv)-zd)<=Z_TOL){
    vec3 now=textureLod(currentImage,SV_CLAMP(currentImage,vUV+axis),0.).rgb;
    vec3 old=textureLod(lastImage,SV_CLAMP(lastImage,center+axis),0.).rgb;
    if(any(greaterThan(abs(old-now),.12+.18*max(now,old))))return false;
  }
  return true;
}
// Cubic reconstruction for a moving camera. Collapse the two positive
// coefficients of each axis into a linear sample. The four outer corner
// products are small, so normalize the remaining five weights instead.
vec3 historyRGB(vec2 uv){
  vec2 a=floor(uv/pixel-.5)+.5;
  vec2 t=uv/pixel-a,s=1.-t;
  vec2 left=-.68*t*s*s,right=-.68*t*t*s;
  vec2 middle=1.-left-right;
  vec2 sampleUV=(a+(t*t*(3.-2.*t)-left)/middle)*pixel;
  vec2 l=left*middle.yx,h=right*middle.yx;
  vec3 c=textureLod(lastImage,SV_CLAMP(lastImage,sampleUV),0.).rgb*(middle.x*middle.y);
  c+=textureLod(lastImage,SV_CLAMP(lastImage,vec2((a.x-1.)*pixel.x,sampleUV.y)),0.).rgb*l.x;
  c+=textureLod(lastImage,SV_CLAMP(lastImage,vec2((a.x+2.)*pixel.x,sampleUV.y)),0.).rgb*h.x;
  c+=textureLod(lastImage,SV_CLAMP(lastImage,vec2(sampleUV.x,(a.y-1.)*pixel.y)),0.).rgb*l.y;
  c+=textureLod(lastImage,SV_CLAMP(lastImage,vec2(sampleUV.x,(a.y+2.)*pixel.y)),0.).rgb*h.y;
  return c/(middle.x*middle.y+l.x+l.y+h.x+h.y);
}
#ifdef SPLIT_DEPTH
vec3 roundPacked(vec3 c){
  // Some devices truncate R11G11B10F writes. Explicitly round to the
  // nearest representable significand to avoid a cumulative dark bias.
  uvec3 b=floatBitsToUint(clamp(c,0.,64512.));
  b=(b+uvec3(65536u,65536u,131072u))&uvec3(0xfffe0000u,0xfffe0000u,0xfffc0000u);
  return uintBitsToFloat(b);
}
#endif
${motion?._shader??''}
#ifdef YCOCG_CLIP
vec3 toYCoCg(vec3 c){return vec3(.25*c.r+.5*c.g+.25*c.b,.5*c.r-.5*c.b,-.25*c.r+.5*c.g-.25*c.b);}
vec3 fromYCoCg(vec3 c){return vec3(c.x+c.y-c.z,c.x+c.z,c.x-c.y-c.z);}
#endif
void main(){
  ivec2 ij=ivec2(gl_FragCoord.xy);
  vec3 c=texelFetch(currentImage,ij,0).rgb;
  float z=texelFetch(sceneZ,ij,0).r;
  float code=depthCode(z,zRange);
  gl_FragColor=vec4(c,code);
  #ifdef SPLIT_DEPTH
    storedDepth=vec4(code);
  #endif
  if(historyWeight<=0.)return;
  vec3 a=saltTap(currentImage,ivec2(-1,0)).rgb;
  vec3 b=saltTap(currentImage,ivec2(1,0)).rgb;
  vec3 d=saltTap(currentImage,ivec2(0,-1)).rgb;
  vec3 e=saltTap(currentImage,ivec2(0,1)).rgb;
  vec3 lo=min(c,min(min(a,b),min(d,e)));
  vec3 hi=max(c,max(max(a,b),max(d,e)));
  // History clamping on a constant patch always yields c.
  if(all(equal(lo,hi)))return;
  #ifdef OBJECT_SLOTS
    if(objectMoving&&resolveActor(z,c,a,b,d,e,lo,hi))return;
  #endif
  // Both resolved images live on pixel centers. Reproject those centers
  // with UNJITTERED matrices. Jitter only selects the current light sample.
  vec4 q=previousClip*vec4(vUV*2.-1.,z*2.-1.,1.);
  if(q.w<=0.||abs(q.z)>q.w*1.00001)return;
  vec3 prev=q.xyz/q.w*.5+.5;
  if(any(lessThan(prev.xy,pixel*.5))||any(greaterThan(prev.xy,1.-pixel*.5)))return;
  #ifdef OBJECT_SLOTS
    if(objectMoving&&coveredBefore(prev.xy))return;
  #endif
  float speed=length((prev.xy-vUV)/pixel);
  float prior=storedZ(prev.xy),expected=depthCode(clamp(prev.z,0.,1.),lastRange);
  bool contour=false;
  bool mismatch=abs(prior-expected)>Z_TOL;
  if(speed>.001){
    vec2 candidate;
    contour=movingEdge(z,candidate);
    if(contour)prev.xy=candidate;
    else if(mismatch)return;
  }else if(mismatch&&!silhouette(prev.xy,prior,expected))return;
  vec2 velocity=(prev.xy-vUV)/pixel;
  bool fractional=distance(velocity,round(velocity))>.001;
  vec3 color=fractional?historyRGB(prev.xy):textureLod(lastImage,SV_CLAMP(lastImage,prev.xy),0.).rgb;
  if(contour&&fractional){
    c=textureLod(currentImage,SV_CLAMP(currentImage,vUV-jitterOffset*pixel),0.).rgb;
  }
  vec3 valid;
  #ifdef YCOCG_CLIP
  {vec3 cy=toYCoCg(c),ay=toYCoCg(a),by=toYCoCg(b),dy=toYCoCg(d),ey=toYCoCg(e);
  vec3 mu=(cy+ay+by+dy+ey)*.2;
  vec3 sigma=sqrt(max((cy*cy+ay*ay+by*by+dy*dy+ey*ey)*.2-mu*mu,vec3(0.)));
  valid=fromYCoCg(clamp(toYCoCg(color),mu-1.25*sigma,mu+1.25*sigma));}
  #else
  valid=clamp(color,lo,hi);
  #endif
  float w=historyWeight/(1.+.065*speed);
  gl_FragColor.rgb=mix(c,valid,w);
  #ifdef SPLIT_DEPTH
    gl_FragColor.rgb=roundPacked(gl_FragColor.rgb);
  #endif
}
`;

function historyTarget(hdr,split){
  const t=new WebGLRenderTarget(1,1,{
    type:split?UnsignedInt101111Type:hdr?HalfFloatType:UnsignedByteType,
    format:split?RGBFormat:RGBAFormat,count:split?2:1,depthBuffer:false,
    minFilter:LinearFilter,magFilter:LinearFilter,generateMipmaps:false
  });
  t.texture.name='Salt temporal radiance';
  if(split){
    const z=t.textures[1];
    z.name='Salt temporal depth';z.format=RedFormat;z.type=HalfFloatType
  }
  return t
}

export class TemporalResolve{
  constructor(lens,shader,{history=.94,jitter=1,compact=lens.packed,motion=null,ycocgClip=false}={}){
    if(!(Number.isFinite(history)&&history>=0&&history<1&&Number.isFinite(jitter)&&jitter>=0&&jitter<=1))
      throw RangeError('Bad temporal parameters');
    if(motion!==null&&(typeof motion?._attach!=='function'||typeof motion?._shader!=='string'))throw TypeError('Expected ObjectMotion');
    if(motion?.owner||motion?.disposed)throw Error('ObjectMotion needs one live lens');
    this.motion=motion;
    const split=this.compact=!!(lens.hdr&&compact);
    this.bpp=split?6:lens.hdr?8:4;
    this.history=history;this.jitter=jitter;this._enabled=true;
    this.offset=new Vector2();this.projection=new Matrix4();this.inverse=new Matrix4();this.view=null;
    this.read=historyTarget(lens.hdr,split);this.write=historyTarget(lens.hdr,split);
    const {sceneZ,previousClip,pixel,saltView}=lens.uniforms;
    this.material=shader('Salt temporal resolve',resolve(motion),{
      sceneZ,previousClip,pixel,saltView,currentImage:u(lens.main.texture),lastImage:u(null),
      lastDepth:u(null),historyWeight:u(0),zRange:u(new Vector4()),lastRange:u(new Vector4()),
      jitterShift:u(new Vector2()),jitterOffset:u(this.offset),...motion?.uniforms
    },{Z_TOL:lens.hdr?'.0012':'.0038',...(split?{SPLIT_DEPTH:1}:{}),...(motion?{OBJECT_SLOTS:motion.capacity}:{}),...(ycocgClip?{YCOCG_CLIP:1}:{})});
    this.reset()
  }
  get enabled(){return this._enabled}
  set enabled(value){
    if(!!value===this._enabled)return;
    this._enabled=!!value;this.reset();
    if(!value){this.read.dispose();this.write.dispose();this.motion?._suspend()}
  }
  get bytes(){return this.enabled?2*this.read.width*this.read.height*this.bpp+(this.motion?.bytes??0):0}
  resize(w,h){
    this.read.setSize(w,h);this.write.setSize(w,h);
    this.motion?._resize(w,h);this.reset()
  }
  // Subrect view of the history targets. Called by LensPass.setView; null leaves it.
  setView(view,kx,ky){
    this.view=view;
    viewTarget(this.read,kx,ky);viewTarget(this.write,kx,ky);this.reset()
  }
  reset(){this.frames=0;this.offset.set(0,0);this.motion?._reset()}
  begin(camera,jump){
    if(jump)this.reset();
    if(!this.frames||!this.history||!this.jitter)return false;
    const i=((this.frames-1)&7)*2;
    const step=this.material.uniforms.jitterShift.value.copy(this.offset);
    this.offset.set(samples[i],samples[i+1]).multiplyScalar(this.jitter/16);
    step.set(Math.sign(step.x-this.offset.x),Math.sign(step.y-this.offset.y));
    const p=camera.projectionMatrix;
    this.projection.copy(p);this.inverse.copy(camera.projectionMatrixInverse);
    // At negative view Z, adding to column 2 moves the projected image
    // left/down. This samples a point right/up of the pixel center.
    // A subrect view jitters by its active texels, not the allocated ones.
    const view=this.view;
    p.elements[8]+=2*this.offset.x/(view?view.x:this.read.width);
    p.elements[9]+=2*this.offset.y/(view?view.y:this.read.height);
    camera.projectionMatrixInverse.copy(p).invert();
    return true
  }
  restore(camera){
    camera.projectionMatrix.copy(this.projection);
    camera.projectionMatrixInverse.copy(this.inverse)
  }
  resolve(screen,camera){
    const p=this.material.uniforms,{near,far}=camera;
    p.zRange.value.set(1/near,1/far,far,1/Math.log2(far/near));
    p.historyWeight.value=Math.min(this.history,this.frames/(this.frames+1));
    p.lastImage.value=this.frames?this.read.texture:null;
    p.lastDepth.value=this.frames&&this.compact?this.read.textures[1]:null;
    screen(this.material,this.write);
    this.motion?._commit();
    const swap=this.read;this.read=this.write;this.write=swap;
    p.lastRange.value.copy(p.zRange.value);this.frames++;
    return this.read.texture
  }
  dispose(){
    this.read.dispose();this.write.dispose();this.material.dispose();
    this.motion?._detach();this.motion=null;this.reset()
  }
}

// 1/2048 stop resolution in two bytes. A second pair carries the target
// for optional diagnostics. No float target or readback needed to meter.
const exposureSample=`
float unpackEV(vec2 c){return (dot(c,vec2(65280.,255.))-32768.)/2048.;}
`;
const meter=`
${VIEW_GLSL}
uniform sampler2D beauty,priorEV;
uniform vec4 settings;
uniform vec2 rates;
// Subject metering (off while subjectShape.x is 0): rect centre xy and half size zw in view uv;
// shape: subject weight, clip tolerance, largest shift from the scene meter in stops, log2 clip luminance.
uniform vec4 subjectRect,subjectShape;
// Subject lift (a photographic dodge, applied by the final pass): x wanted subject-over-surround
// separation in stops, y largest lift in stops (0 turns it off). Written to texel (1, 0).
uniform vec2 subjectLift;
// The lens exposure: the meter works on exposed light, the light the final pass and the clip limit see.
uniform float timeExposure;
#ifdef VEIL
  uniform sampler2D veil;
  uniform bool hasVeil;
#endif
${exposureSample}
float meterLuma(vec2 uv){
  vec3 c=textureLod(beauty,SV_CLAMP(beauty,uv),0.).rgb;
  #ifdef VEIL
    if(hasVeil){vec4 h=textureLod(veil,SV_CLAMP(veil,uv),0.);c=c*h.a+h.rgb/HDR_ENCODE;}
  #endif
  // Exposed before the clamp, so physical luminance (applyPhotometry) is not cut at 256.
  float l=dot(c,vec3(.2126,.7152,.0722))*timeExposure;
  // A NaN or infinite pixel never reaches the log average.
  if(isnan(l))l=0.;
  if(isinf(l))l=l>0.?256.:0.;
  return clamp(l,.000244140625,256.);
}
// Weighted share of the scene lattice whose exposed log luminance lies beyond limit:
// above it for side 1 (clipped highlights), below it for side -1 (crushed shadows).
float beyond(float ev,float limit,float side){
  float hit=0.,all=0.;
  for(int i=0;i<96;i++){
    vec2 uv=vec2((float(i)+.5)/96.,fract(float(i)*.61803399+.5));
    vec2 v=uv-.5;
    float w=1.-1.8*dot(v,v);
    hit+=w*step(0.,side*(log2(meterLuma(uv))+ev-limit));all+=w;
  }
  return hit/all;
}
// Subject weighting: 32 Vogel-disc samples with a Gaussian falloff blend with the scene mean.
// The shift from the scene meter is bounded, and it never clips (or crushes) more of the frame
// than the scene meter does plus the tolerance: a bisection on the exposure.
float subjectTarget(float sceneMean,float sceneTarget){
  float sum=0.,weight=0.;
  for(int i=0;i<32;i++){
    float r=sqrt((float(i)+.5)/32.),a=float(i)*2.39996323;
    float w=exp(-2.*r*r);
    vec2 uv=clamp(subjectRect.xy+subjectRect.zw*r*vec2(cos(a),sin(a)),0.,1.);
    sum+=w*log2(meterLuma(uv));weight+=w;
  }
  float want=clamp(settings.x-mix(sceneMean,sum/weight,subjectShape.x),settings.y,settings.z);
  want=clamp(want,sceneTarget-subjectShape.z,sceneTarget+subjectShape.z);
  if(want==sceneTarget)return want;
  float side=want>sceneTarget?1.:-1.,limit=side>0.?subjectShape.w:-9.4;
  float allowed=beyond(sceneTarget,limit,side)+subjectShape.y;
  if(beyond(want,limit,side)<=allowed)return want;
  float a=sceneTarget,b=want;
  for(int k=0;k<8;k++){
    float m=.5*(a+b);
    if(beyond(m,limit,side)>allowed)b=m;else a=m;
  }
  return a;
}
// Display-referred separation of the subject over its surround (the lattice outside 1.25 times the
// subject ellipse) at exposure ev, with x/(1+x) standing in for the output shoulder, and the lift
// that reaches subjectLift.x stops: one Newton step on the display slope of the subject.
float subjectLiftEV(float ev){
  float s=0.,sw=0.,o=0.,ow=0.;
  for(int i=0;i<32;i++){
    float r=sqrt((float(i)+.5)/32.),a=float(i)*2.39996323;
    float w=exp(-2.*r*r);
    float d=meterLuma(clamp(subjectRect.xy+subjectRect.zw*r*vec2(cos(a),sin(a)),0.,1.))*exp2(ev);
    s+=w*d/(1.+d);sw+=w;
  }
  for(int i=0;i<96;i++){
    vec2 uv=vec2((float(i)+.5)/96.,fract(float(i)*.61803399+.5));
    vec2 q=(uv-subjectRect.xy)/max(subjectRect.zw,vec2(.001));
    vec2 v=uv-.5;
    float w=(1.-1.8*dot(v,v))*step(1.5625,dot(q,q));
    float d=meterLuma(uv)*exp2(ev);
    o+=w*d/(1.+d);ow+=w;
  }
  if(ow<=0.)return 0.;
  float ds=s/sw;
  return clamp((subjectLift.x-log2(max(ds,1.e-6)/max(o/ow,1.e-6)))/max(1.-ds,.25),0.,subjectLift.y);
}
vec2 packEV(float ev){
  float code=floor(ev*2048.+32768.5);
  return vec2(floor(code/256.),mod(code,256.))/255.;
}
void main(){
  // Sparse deterministic samples on a golden-ratio lattice. A fixed
  // pattern avoids pumping caused by a changing random meter footprint.
  float sum=0.,weight=0.;
  for(int i=0;i<96;i++){
    vec2 uv=vec2((float(i)+.5)/96.,fract(float(i)*.61803399+.5));
    vec2 v=uv-.5;
    float w=1.-1.8*dot(v,v);
    sum+=w*log2(meterLuma(uv));weight+=w;
  }
  float target=clamp(settings.x-sum/weight,settings.y,settings.z),lift=0.;
  if(subjectShape.x>0.){
    target=subjectTarget(sum/weight,target);
    if(subjectLift.y>0.)lift=subjectLiftEV(target);
  }
  // A two texel meter (subject lift on) keeps the lift in texel (1, 0).
  ivec2 at=ivec2(gl_FragCoord.x>1.?1:0,0);
  if(at.x==1)target=lift;
  float ev=target;
  if(settings.w>0.){
    float last=unpackEV(texelFetch(priorEV,at,0).rg);
    ev=mix(last,target,target>last?rates.x:rates.y);
  }
  gl_FragColor=vec4(packEV(ev),packEV(target));
}
`;
function meterTarget(){
  const t=new WebGLRenderTarget(1,1,{depthBuffer:false,minFilter:NearestFilter,magFilter:NearestFilter});
  t.texture.name='Salt exposure';return t
}

// clip 21: luma 252 of 255 (the white level of light-review) starts at 21.5 on the Salt photographic
// curve; crush -9.4 stops: luma 3 of 255 (its black level) ends at 2^-9.41.
// The final pass fades the subject lift out above an exposed luminance of 2, so it never clips.
const SUBJECT_DEFAULTS=Object.freeze({weight:.6,tolerance:.02,range:1.5,clip:21,radius:.5,separation:.35,lift:0});
const CENTRE=Object.freeze([.5,.5,.22,.3]);
const _subject=/* @__PURE__ */new Vector3(),_clip=/* @__PURE__ */new Vector4();
const unit=(v,name)=>{if(!(Number.isFinite(v)&&v>=0&&v<=1))throw RangeError(`Bad ${name}`);return v};
function liftOf(v,name){if(!(Number.isFinite(v)&&v>=0&&v<=2))throw RangeError(`Bad ${name}`);return v}
function subjectOptions({subjectWeight=0,subjectRect=null,tolerance=SUBJECT_DEFAULTS.tolerance,subjectRange=SUBJECT_DEFAULTS.range,
  clip=SUBJECT_DEFAULTS.clip,subjectLift=SUBJECT_DEFAULTS.lift,separation=SUBJECT_DEFAULTS.separation}={}){
  unit(subjectWeight,'subject weight');unit(tolerance,'clip tolerance');
  if(!(Number.isFinite(subjectRange)&&subjectRange>=0&&subjectRange<=6))throw RangeError('Bad subject range');
  if(!(Number.isFinite(clip)&&clip>0))throw RangeError('Bad clip luminance');
  liftOf(subjectLift,'subject lift');liftOf(separation,'subject separation');
  return {subjectWeight,subjectRect:rectOf(subjectRect),tolerance,subjectRange,clip,subjectLift,separation}
}
// [x0, y0, x1, y1] in view uv (origin lower left) to centre and half size; null stays null.
function rectOf(r){
  if(r===null||r===undefined)return null;
  if(!Array.isArray(r)||r.length!==4||!r.every(Number.isFinite)||!(r[2]>r[0]&&r[3]>r[1]))
    throw TypeError('Expected a subject rect [x0, y0, x1, y1] in view uv');
  return [(r[0]+r[2])/2,(r[1]+r[3])/2,(r[2]-r[0])/2,(r[3]-r[1])/2]
}

/**
 * CPU mirror of the meter shader's target (no smoothing): lumaAt(u, v) returns the linear luminance
 * at view uv. options: key, minEV, maxEV, subjectWeight, subject ([cx, cy, hx, hy] centre and half
 * size, default the centre region), tolerance, subjectRange, clip, timeExposure (the lens exposure,
 * default 1). Returns the target in stops and its parts: { target, scene, sceneMean, subjectMean }.
 */
export function meterTargetEV(lumaAt,{key=.18,minEV=-3,maxEV=3,subjectWeight=0,subject=null,
  tolerance=SUBJECT_DEFAULTS.tolerance,subjectRange=SUBJECT_DEFAULTS.range,clip=SUBJECT_DEFAULTS.clip,
  subjectLift=SUBJECT_DEFAULTS.lift,separation=SUBJECT_DEFAULTS.separation,timeExposure=1}={}){
  if(typeof lumaAt!=='function')throw TypeError('Expected lumaAt(u, v)');
  if(![key,minEV,maxEV].every(Number.isFinite)||key<=0||minEV< -15||maxEV>15||minEV>maxEV)throw RangeError('Bad exposure parameters');
  if(!(Number.isFinite(timeExposure)&&timeExposure>0))throw RangeError('Bad time exposure');
  subjectOptions({subjectWeight,tolerance,subjectRange,clip,subjectLift,separation});
  if(subject!==null&&!(Array.isArray(subject)&&subject.length===4&&subject.every(Number.isFinite)))
    throw TypeError('Expected a subject [cx, cy, hx, hy] in view uv');
  // Same as the shader: exposed, NaN to the floor, infinity to the ceiling, then clamped.
  const L=(x,y)=>{
    const l=lumaAt(x,y)*timeExposure;
    if(Number.isNaN(l))return .000244140625;
    return Math.min(256,Math.max(.000244140625,l))
  };
  const fract=x=>x-Math.floor(x),cl=(x,a,b)=>Math.min(b,Math.max(a,x));
  const lattice=[];
  for(let i=0;i<96;i++){
    const x=(i+.5)/96,y=fract(i*.61803399+.5),vx=x-.5,vy=y-.5;
    lattice.push([Math.log2(L(x,y)),1-1.8*(vx*vx+vy*vy)])
  }
  let sum=0,weight=0;
  for(const [l,w] of lattice){sum+=w*l;weight+=w}
  const lk=Math.log2(key),sceneMean=sum/weight,scene=cl(lk-sceneMean,minEV,maxEV);
  if(!(subjectWeight>0))return {target:scene,scene,sceneMean,subjectMean:null,lift:0};
  const r4=subject??CENTRE;
  let ss=0,sw=0;
  for(let i=0;i<32;i++){
    const r=Math.sqrt((i+.5)/32),a=i*2.39996323,w=Math.exp(-2*r*r);
    ss+=w*Math.log2(L(cl(r4[0]+r4[2]*r*Math.cos(a),0,1),cl(r4[1]+r4[3]*r*Math.sin(a),0,1)));sw+=w
  }
  const subjectMean=ss/sw;
  let want=cl(lk-(sceneMean+(subjectMean-sceneMean)*subjectWeight),minEV,maxEV);
  want=cl(want,scene-subjectRange,scene+subjectRange);
  const out={target:want,scene,sceneMean,subjectMean,lift:0};
  const liftAt=ev=>{
    if(!(subjectLift>0))return 0;
    let s=0,sw=0,o=0,ow=0;
    for(let i=0;i<32;i++){
      const r=Math.sqrt((i+.5)/32),a=i*2.39996323,w=Math.exp(-2*r*r);
      const d=L(cl(r4[0]+r4[2]*r*Math.cos(a),0,1),cl(r4[1]+r4[3]*r*Math.sin(a),0,1))*2**ev;
      s+=w*d/(1+d);sw+=w
    }
    for(let i=0;i<96;i++){
      const x=(i+.5)/96,y=fract(i*.61803399+.5),qx=(x-r4[0])/Math.max(r4[2],.001),qy=(y-r4[1])/Math.max(r4[3],.001);
      if(qx*qx+qy*qy<1.5625)continue;
      const d=2**(lattice[i][0]+ev);
      o+=lattice[i][1]*d/(1+d);ow+=lattice[i][1]
    }
    if(!(ow>0))return 0;
    const ds=s/sw;
    return cl((separation-Math.log2(Math.max(ds,1e-6)/Math.max(o/ow,1e-6)))/Math.max(1-ds,.25),0,subjectLift)
  };
  if(want===scene){out.lift=liftAt(want);return out}
  const side=want>scene?1:-1,limit=side>0?Math.log2(clip):-9.4;
  const beyond=ev=>{let hit=0,all=0;for(const [l,w] of lattice){if(side*(l+ev-limit)>=0)hit+=w;all+=w}return hit/all};
  const allowed=beyond(scene)+tolerance;
  if(beyond(want)<=allowed){out.lift=liftAt(want);return out}
  let lo=scene,hi=want;
  for(let k=0;k<8;k++){const m=.5*(lo+hi);if(beyond(m)>allowed)hi=m;else lo=m}
  out.target=lo;out.lift=liftAt(lo);return out
}

export class ExposureMeter{
  static get decoder(){return exposureSample}
  constructor(lens,shader,{key=.18,minEV=-3,maxEV=3,speedUp=2,speedDown=5,...subject}={}){
    if(![key,minEV,maxEV,speedUp,speedDown].every(Number.isFinite)||
      key<=0||minEV< -15||maxEV>15||minEV>maxEV||speedUp<=0||speedDown<=0)
      throw RangeError('Bad exposure parameters');
    const extra=Object.keys(subject).find(k=>!['subjectWeight','subjectRect','tolerance','subjectRange','clip','subjectLift','separation'].includes(k));
    if(extra)throw TypeError(`Unknown exposure option ${extra}`);
    const o=subjectOptions(subject);
    this.speedUp=speedUp;this.speedDown=speedDown;this._enabled=true;
    this.read=meterTarget();this.write=meterTarget();
    const {beauty,veil,hasVeil,saltView}=lens.uniforms,timeExposure=lens.uniforms.timeExposure??u(1);
    this.material=shader('Salt meter',meter,{
      beauty,veil,hasVeil,saltView,timeExposure,priorEV:u(null),settings:u(new Vector4(Math.log2(key),minEV,maxEV,0)),rates:u(new Vector2()),
      subjectRect:u(new Vector4(...CENTRE)),subjectShape:u(new Vector4(0,o.tolerance,o.subjectRange,Math.log2(o.clip))),
      subjectLift:u(new Vector2(o.separation,0))
    },veil?{VEIL:1,HDR_ENCODE:lens.hdr?'1.0':'.125'}:{});
    this._weight=o.subjectWeight;this._rect=o.subjectRect;this._target=null;this._radius=SUBJECT_DEFAULTS.radius;
    /** Subject region of the last frame in view uv (centre and half size), or null while metering the scene only. */
    this.subjectRegion=null;
    this._region=new Vector4();
    this._lift=0;this.setLift(o.subjectLift,o.separation);
    this.reset()
  }
  /** Largest subject lift in stops (0 off) and the wanted subject-over-surround separation. */
  get subjectLift(){return this._lift}
  /**
   * Photographic dodge: while subject metering is on, the final pass brightens a soft region around
   * the subject until it stands separation stops over its surround, by at most lift stops. The first
   * nonzero lift widens the two meter targets to 2 x 1 texels (16 bytes).
   */
  setLift(lift,separation=this.material.uniforms.subjectLift.value.x){
    liftOf(lift,'subject lift');liftOf(separation,'subject separation');
    this._lift=lift;this.material.uniforms.subjectLift.value.set(separation,lift);
    const width=lift>0?2:1;
    if(this.read.width!==width){this.read.setSize(width,1);this.write.setSize(width,1);this.reset()}
    return this
  }
  /** True while the final pass should apply the lift texel. */
  get lifting(){return this._lift>0&&this.subjectRegion!==null&&this.read.width===2}
  /** Weight of the subject in the log average, 0 to 1. 0 meters the scene exactly as before. */
  get subjectWeight(){return this._weight}
  set subjectWeight(v){this._weight=unit(v,'subject weight')}
  /** Subject rect [x0, y0, x1, y1] in view uv, or null. A projected subject wins over it. */
  get subjectRect(){const r=this._rect;return r?[r[0]-r[2],r[1]-r[3],r[0]+r[2],r[1]+r[3]]:null}
  set subjectRect(r){this._rect=rectOf(r)}
  /** The followed subject (Object3D or point), or null. */
  get subject(){return this._target}
  /**
   * Meter on a subject: an Object3D or a world point with a world radius. Its projection becomes the
   * subject disc each frame; off screen the meter falls back to the rect, then to the centre.
   * weight sets subjectWeight (default .6 when it was 0). null stops following.
   */
  setSubject(target,{radius=SUBJECT_DEFAULTS.radius,weight}={}){
    if(target!==null&&!target?.isObject3D&&!(Number.isFinite(target?.x)&&Number.isFinite(target?.y)&&Number.isFinite(target?.z)))
      throw TypeError('Expected an Object3D, a point or null');
    if(!(Number.isFinite(radius)&&radius>0))throw RangeError('Bad subject radius');
    this._target=target;this._radius=radius;
    if(weight!==undefined)this.subjectWeight=weight;
    else if(target&&this._weight===0)this._weight=SUBJECT_DEFAULTS.weight;
    return this
  }
  /** Clip tolerance, shift range and clip luminance of the subject meter. */
  setProtection({tolerance,subjectRange,clip}={}){
    const s=this.material.uniforms.subjectShape.value;
    if(tolerance!==undefined)s.y=unit(tolerance,'clip tolerance');
    if(subjectRange!==undefined){
      if(!(Number.isFinite(subjectRange)&&subjectRange>=0&&subjectRange<=6))throw RangeError('Bad subject range');
      s.z=subjectRange
    }
    if(clip!==undefined){
      if(!(Number.isFinite(clip)&&clip>0))throw RangeError('Bad clip luminance');
      s.w=Math.log2(clip)
    }
    return this
  }
  /**
   * Place the subject region for this frame (LensPass.render calls it before update). Projects the
   * subject with the view camera; no allocation.
   */
  aim(camera){
    const p=this.material.uniforms,shape=p.subjectShape.value,rect=p.subjectRect.value;
    shape.x=0;this.subjectRegion=null;
    if(this._weight<=0)return this;
    let set=false;
    const t=this._target;
    if(t&&camera?.isCamera){
      if(t.isObject3D)t.getWorldPosition(_subject);else _subject.set(t.x,t.y,t.z);
      const c=_clip.set(_subject.x,_subject.y,_subject.z,1).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
      // In front of the near plane and before the far plane only.
      if(c.w>1e-6&&c.z>=-c.w&&c.z<=c.w){
        const e=camera.projectionMatrix.elements,x=.5+.5*c.x/c.w,y=.5+.5*c.y/c.w;
        const hx=Math.min(.5,.5*this._radius*Math.abs(e[0])/c.w),hy=Math.min(.5,.5*this._radius*Math.abs(e[5])/c.w);
        if(x>-hx&&x<1+hx&&y>-hy&&y<1+hy){rect.set(x,y,Math.max(hx,.01),Math.max(hy,.01));set=true}
      }
    }
    if(!set&&this._rect){const r=this._rect;rect.set(r[0],r[1],r[2],r[3]);set=true}
    if(!set)rect.set(CENTRE[0],CENTRE[1],CENTRE[2],CENTRE[3]);
    shape.x=this._weight;this.subjectRegion=this._region.copy(rect);
    return this
  }
  get enabled(){return this._enabled}
  set enabled(value){if(!!value!==this._enabled){this._enabled=!!value;this.reset()}}
  get bytes(){return 8*this.read.width}
  reset(){this.valid=false}
  update(screen,dt,jump){
    const p=this.material.uniforms;
    p.priorEV.value=this.valid?this.read.texture:null;
    p.settings.value.w=+(this.valid&&!jump);
    p.rates.value.set(-Math.expm1(-dt*this.speedUp),-Math.expm1(-dt*this.speedDown));
    screen(this.material,this.write);
    const swap=this.read;this.read=this.write;this.write=swap;
    this.valid=true;return this.read.texture
  }
  async sample(renderer){
    if(!this.valid)return {ev:0,targetEV:0};
    const data=new Uint8Array(4);
    await renderer.readRenderTargetPixelsAsync(this.read,0,0,1,1,data);
    const decode=i=>(data[i]*256+data[i+1]-32768)/2048;
    return {ev:decode(0),targetEV:decode(2)}
  }
  dispose(){this.read.dispose();this.write.dispose();this.material.dispose();this.reset()}
}
