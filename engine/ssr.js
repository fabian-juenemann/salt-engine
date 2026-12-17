// Half-resolution temporal Hi-Z screen-space reflections of photoreal30. Salt's own code.
//
// One RGBA16F texel per 2 x 2 pixels (the depth pyramid's level 0 grid), rgb reflected radiance, a confidence:
//   trace    one GGX ray per half texel: the half vector is a visible-normal sample (Heitz 2018, "Sampling the
//            GGX Distribution of Visible Normals"), driven by interleaved gradient noise (Jimenez 2014) whose
//            offset follows a frame index. The ray marches the min-Z pyramid (depth-pyramid.js): a cell whose
//            closest depth lies behind the ray along the whole cell is skipped one level coarser, a crossing
//            refines one level finer, and a crossing in a level 0 cell is a hit. A ray that is already behind
//            a level 0 cell counts as a hit within a thickness of 0.1 to 0.3 m (scaled by distance) and
//            passes behind otherwise. Sky and surfaces rougher than the ladder's cutoff exit at once with
//            confidence 0. A hit facing away from the ray is rejected. The hit point is reprojected into the
//            previous frame (prevViewProj) and reads the previous frame's HDR scene color there.
//            Confidence fades at the screen edges (current and previous frame), near the roughness cutoff
//            and for rays that return towards the viewer.
//   resolve  a confidence-weighted ratio estimator over the texel and its 4 neighbours (depth and normal
//            aware), then temporal accumulation with a ping-pong RGBA16F history reprojected by the prepass
//            velocity (movers) or by depth and prevViewProj (static), clipped to gamma x sigma of the
//            neighbourhood moments in YCoCg (and of the confidence).
// Two draws per frame (none on the 'off' rung). Materials read the resolved history with 1 texture unit
// before lights_fragment_end, where radiance is Three's indirect specular radiance:
//   radiance = mix(radiance, ssr.rgb, ssr.a * saltSsrMix)
// so probes and the environment stay underneath and a miss falls back to them. Captures (planar, water,
// cube) read confidence 0: the capture guard sets saltSsrMix to 0 while they draw.
// Subrect views: every target sits in its lower left corner (viewTarget rounding), full-resolution reads clamp with
// SV_CLAMP and SV_SIZE, half-resolution reads with the pyramid's active rect. Reads of the previous frame
// (frame.color, the history) use the layout of the previous render() (saltSsrPrev), so a DRS step never
// samples stale border texels or a stretched image. The ladder and setView only write uniforms and
// viewports. Nothing allocates per frame.

import {
  WebGLRenderTarget, HalfFloatType, RGBAFormat, NearestFilter, LinearFilter, ShaderMaterial, DataTexture, FloatType,
  Matrix4, Vector4
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { PREPASS_GLSL } from './prepass.js';
import { PYRAMID_GLSL } from './depth-pyramid.js';
import { VIEW_GLSL } from './view-rect.js';
import { registerCaptureGuard } from './capture-scope.js';
import { claimUnits, hookMaterial, removeTextureUnits, snapshotUnits } from './material-hooks.js';

export const SSR_DEFAULTS = Object.freeze({
  /** Minimum thickness of a depth sample in metres. */
  thickness: 0.1,
  /** Maximum thickness in metres. */
  thicknessMax: 0.3,
  /** Thickness added per metre of depth. */
  thicknessScale: 0.004,
  /** Longest ray in metres (view space). */
  maxDistance: 60,
  /** Screen-edge fade width, share of the screen. */
  fade: 0.1,
  /** History weight of the temporal accumulation. */
  history: 0.9,
  /** Variance clip width in standard deviations. */
  gamma: 1.25,
  /** History loss per half texel of motion: weight / (1 + motion x texels). */
  motion: 0.05,
  /** Scale of the color texture to material radiance (1 / HDR_ENCODE of the scene target). */
  colorScale: 1,
  /** Material mix, 0 to 1. */
  strength: 1
});

export const SSR_QUALITY = Object.freeze({
  high: Object.freeze({ roughnessCutoff: 0.45, maxSteps: 20, enabled: true }),
  medium: Object.freeze({ roughnessCutoff: 0.25, maxSteps: 10, enabled: true }),
  off: Object.freeze({ roughnessCutoff: 0, maxSteps: 0, enabled: false })
});

/** Loop bound of the march; maxSteps above it is clamped. */
export const SSR_MAX_STEPS = 32;

const MAT_ID = 'salt-ssr-v1';
const UNIT_KEY = 'salt-ssr';
const OWNERS = new WeakMap(); // material -> SSR that hooked it
// Sky cutoff: the pyramid stores min(far x (1 - 1/1024), 65504) in FP16, which rounds as low as
// far x (1 - 1/1024 - 1/2048); 0.997 stays below that for every far, 65000 below the FP16 cap.
const SKY_SCALE = 0.997, SKY_MAX = 65000;

/** Depth from which SSR treats a pixel (and a hit) as sky, for a camera far plane. */
export function ssrSkyDepth(far) { return Math.min(far * SKY_SCALE, SKY_MAX); }

const VERTEX = `
void main(){gl_Position=vec4(position.xy,0.,1.);}
`;

// Shared by both passes: view-space points from half-resolution texels (the pyramid's level 0 grid).
const COMMON = `
#define SALT_VIEW 1
${VIEW_GLSL}
${PREPASS_GLSL}
${PYRAMID_GLSL}
uniform vec4 saltSsrProj;
uniform vec4 saltSsrSize;
uniform vec4 saltSsrCam;
// The previous frame's layout: xy scale of frame.color's active subrect (active / allocated full size),
// zw the previous active full-resolution size (the history was written for it).
uniform vec4 saltSsrPrev;
uniform vec4 saltPyrClip;
uniform mat4 saltSsrReproj;
float saltSsrLinear(float raw){
  float v=(1.-raw)*saltPyrClip.x+raw*saltPyrClip.y;
  return saltPyrClip.z>.5?v:1./max(v,1.e-7);
}
vec3 saltSsrAt(vec2 ndc,float d){return vec3((ndc+saltSsrProj.zw)*saltSsrProj.xy*mix(d,1.,saltSsrCam.x),-d);}
vec2 saltSsrNdc(vec3 p){return p.xy/(saltSsrProj.xy*mix(-p.z,1.,saltSsrCam.x))-saltSsrProj.zw;}
// Centre of half texel q in normalised device coordinates: it covers full pixels 2q and 2q + 1.
vec2 saltSsrNdcOf(vec2 q){return (2.*q+1.)/saltSsrSize.zw*2.-1.;}
`;

// saltSsrQ: x roughness cutoff, y steps, z top pyramid level, w frame index.
// saltSsrRay: x thickness, y thickness max, z thickness per metre, w edge fade.
// saltSsrShade: x color scale, y facing fade start, z facing fade end.
// saltSsrCam: x orthographic, y sky depth, z near, w max distance.
const TRACE = `
${COMMON}
uniform sampler2D saltSsrNormal,saltSsrColor;
uniform highp sampler2D saltSsrZ;
uniform vec4 saltSsrQ,saltSsrRay,saltSsrShade;
float saltSsrIgn(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
// GGX visible normal sample (Heitz 2018), isotropic alpha a. Ve: unit view direction in the tangent frame
// (z along the normal). Returns the half vector in the same frame.
vec3 saltSsrVndf(vec3 Ve,float a,vec2 u){
  vec3 Vh=normalize(vec3(a*Ve.x,a*Ve.y,Ve.z));
  float l2=Vh.x*Vh.x+Vh.y*Vh.y;
  vec3 T1=l2>0.?vec3(-Vh.y,Vh.x,0.)*inversesqrt(l2):vec3(1.,0.,0.);
  vec3 T2=cross(Vh,T1);
  float r=sqrt(u.x),phi=6.28318531*u.y;
  float t1=r*cos(phi),t2=r*sin(phi),s=.5*(1.+Vh.z);
  t2=(1.-s)*sqrt(max(1.-t1*t1,0.))+s*t2;
  vec3 Nh=t1*T1+t2*T2+sqrt(max(1.-t1*t1-t2*t2,0.))*Vh;
  return normalize(vec3(a*Nh.x,a*Nh.y,max(Nh.z,1.e-6)));
}
// Ray depth at t (perspective: 1 / depth is linear in screen space; orthographic: depth is).
float saltSsrRayZ(float t,vec2 k){return saltSsrCam.x>.5?mix(k.x,k.y,t):1./mix(k.x,k.y,t);}
// t at which the ray reaches depth z, or 1e30 when it never moves deeper.
float saltSsrPlaneT(float z,vec2 k){
  if(saltSsrCam.x>.5)return k.y>k.x?(z-k.x)/(k.y-k.x):1.e30;
  return k.y<k.x?(1./z-k.x)/(k.y-k.x):1.e30;
}
void main(){
  ivec2 ij=ivec2(gl_FragCoord.xy);
  vec2 mm=saltPyrMinMax(0,ij);
  float d=mm.x;
  // Sky: nothing to reflect from.
  if(d>=saltSsrCam.y){gl_FragColor=vec4(0.);return;}
  // Of the 2 x 2 full pixels, the one whose depth the pyramid kept (a flat quad keeps its first pixel).
  ivec2 fs=SV_SIZE(saltSsrNormal),pick=min(ij*2,fs-1);
  if(mm.y-mm.x>=.03*d+1.e-4){
    float gap=1.e30;
    for(int k=0;k<4;k++){
      ivec2 f=min(ij*2+ivec2(k&1,k>>1),fs-1);
      float g=abs(saltSsrLinear(texelFetch(saltSsrZ,f,0).r)-d);
      if(g<gap){gap=g;pick=f;}
    }
  }
  vec4 nr=saltUnpackNormal(texelFetch(saltSsrNormal,pick,0));
  float rough=nr.w;
  // Rougher than the ladder's cutoff: probes only.
  if(rough>saltSsrQ.x){gl_FragColor=vec4(0.);return;}
  vec3 P=saltSsrAt(saltSsrNdcOf(vec2(ij)),d);
  vec3 V=saltSsrCam.x>.5?vec3(0.,0.,1.):normalize(-P);
  vec3 N=nr.xyz;
  if(dot(N,V)<0.)N=normalize(N-V*dot(N,V)*1.01);
  vec3 Tx=normalize(cross(abs(N.z)<.999?vec3(0.,0.,1.):vec3(1.,0.,0.),N)),Ty=cross(N,Tx);
  float f=5.588238*saltSsrQ.w;
  vec2 u=vec2(saltSsrIgn(vec2(ij)+f),saltSsrIgn(vec2(ij.yx)+vec2(29.,61.)+f));
  vec3 H=saltSsrVndf(vec3(dot(V,Tx),dot(V,Ty),dot(V,N)),max(rough*rough,.002),u);
  vec3 L=reflect(-V,Tx*H.x+Ty*H.y+N*H.z);
  if(dot(L,N)<=0.){gl_FragColor=vec4(0.);return;}
  // Ray in level 0 texel units from O to E, clipped to the near plane and the active rect.
  vec3 O=P+N*(.002*d+.005);
  // A tiny near plane can push the offset start behind the eye (1 / O.z blows up).
  if(O.z>=-1.e-4){gl_FragColor=vec4(0.);return;}
  float len=saltSsrCam.w;
  if(L.z>0.)len=min(len,(-saltSsrCam.z-O.z)/L.z*.99);
  if(len<=0.){gl_FragColor=vec4(0.);return;}
  vec3 E=O+L*len;
  vec2 lim=saltPyrRect[0].zw,hs=saltSsrSize.zw*.5;
  vec2 s0=(saltSsrNdc(O)*.5+.5)*hs,D=(saltSsrNdc(E)*.5+.5)*hs-s0;
  vec2 k=saltSsrCam.x>.5?vec2(-O.z,-E.z):vec2(-1./O.z,-1./E.z);
  float span=max(abs(D.x),abs(D.y));
  if(span<.5){gl_FragColor=vec4(0.);return;}
  float tEnd=1.;
  if(D.x>0.)tEnd=min(tEnd,(lim.x-.001-s0.x)/D.x);else if(D.x<0.)tEnd=min(tEnd,(.001-s0.x)/D.x);
  if(D.y>0.)tEnd=min(tEnd,(lim.y-.001-s0.y)/D.y);else if(D.y<0.)tEnd=min(tEnd,(.001-s0.y)/D.y);
  // An axis with (almost) no motion never crosses a cell edge: its exit is 1e30, never 0 (no stall when the
  // start sits on an edge). span >= .5 keeps the other axis moving.
  bvec2 par=lessThanEqual(abs(D),vec2(1.e-5));
  // Parallel axes: inv 0 plus a 1e30 offset, so every cell exit is one multiply-add with no per-step mix.
  vec2 inv=mix(1./mix(D,vec2(1.),vec2(par)),vec2(0.),vec2(par)),far=vec2(par)*1.e30,side=vec2(D.x<0.?0.:1.,D.y<0.?0.:1.);
  float eps=.01/span;
  // Start at the exit of the own level 0 cell.
  vec2 tb=((floor(s0)+side)-s0)*inv+far;
  float t=max(min(tb.x,tb.y),0.)+eps,hitT=-1.;
  int level=0,top=int(saltSsrQ.z),steps=int(saltSsrQ.y);
  // Hi-Z march over the min-Z pyramid.
  for(int i=0;i<${SSR_MAX_STEPS};i++){
    if(i>=steps||t>=tEnd)break;
    // Powers of two: the reciprocal is exact, so the multiply equals the division bit for bit.
    float size=float(1<<level);
    vec2 cell=floor((s0+D*t)*(1./size));
    tb=((cell+side)*size-s0)*inv+far;
    // Never behind t: FP32 rounding of the cell can put its exit a fraction of an ulp before t.
    float tExit=min(max(min(tb.x,tb.y),t),tEnd);
    float zmin=saltPyrMinMax(level,ivec2(cell)).x;
    float zr=saltSsrRayZ(t,k);
    if(zr<zmin){
      // In front of the closest depth of the cell: skip it unless the ray crosses that depth inside.
      float tp=saltSsrPlaneT(zmin,k);
      if(tp>=tExit){t=tExit+eps;level=min(level+1,top);}
      else if(level>0){t=max(t,tp);level--;}
      else{hitT=max(t,tp);break;}
    }else if(level>0)level--;
    else{
      // Behind a level 0 sample: a hit within the thickness, else the ray passes behind it.
      if(zr-zmin<clamp(saltSsrRay.x+saltSsrRay.z*zmin,saltSsrRay.x,saltSsrRay.y)){hitT=t;break;}
      t=tExit+eps;
    }
  }
  if(hitT<0.){gl_FragColor=vec4(0.);return;}
  vec2 hp=s0+D*hitT;
  ivec2 hc=clamp(ivec2(hp),ivec2(0),ivec2(lim)-1);
  float hz=saltPyrMinMax(0,hc).x;
  // A hit on a sky cell has no surface to reflect.
  if(hz>=saltSsrCam.y){gl_FragColor=vec4(0.);return;}
#ifdef SALT_SSR_PYR_NORMAL
  vec3 Nh=saltOctDecode(saltPyrOct(hc));
#else
  vec3 Nh=saltUnpackNormal(texelFetch(saltSsrNormal,min(hc*2,fs-1),0)).xyz;
#endif
  // Back faces: the hit surface must face the ray.
  if(dot(Nh,L)>=0.){gl_FragColor=vec4(0.);return;}
  vec4 pc=saltSsrReproj*vec4(saltSsrAt(hp/hs*2.-1.,hz),1.);
  if(pc.w<=0.){gl_FragColor=vec4(0.);return;}
  vec2 puv=pc.xy/pc.w*.5+.5,huv=hp/lim;
  vec2 edge=min(min(huv,1.-huv),min(puv,1.-puv));
  float em=min(edge.x,edge.y);
  // fade 0: smoothstep(0, 0, x) is undefined in GLSL, so a hard edge instead.
  float conf=saltSsrRay.w>0.?smoothstep(0.,saltSsrRay.w,em):step(0.,em);
  if(conf<=0.){gl_FragColor=vec4(0.);return;}
  conf*=clamp((saltSsrQ.x-rough)/(.25*saltSsrQ.x+1.e-4),0.,1.);
  conf*=1.-smoothstep(saltSsrShade.y,saltSsrShade.z,dot(L,V));
  // frame.color holds the previous frame, laid out for the previous view (DRS may have stepped since).
  vec2 cs=vec2(textureSize(saltSsrColor,0)),ca=max(floor(cs*saltSsrPrev.xy+.5),vec2(1.));
  vec3 c=textureLod(saltSsrColor,clamp(puv*saltSsrPrev.xy,.5/cs,(ca-.5)/cs),0.).rgb*saltSsrShade.x;
  c=any(isnan(c))||any(isinf(c))?vec3(0.):clamp(c,0.,6.e4);
  gl_FragColor=vec4(c,conf);
}
`;

// saltSsrTemporal: x history weight (0 after a reset), y gamma, z motion loss, w confidence clip floor.
const RESOLVE = `
${COMMON}
uniform sampler2D saltSsrTrace,saltSsrHistory;
#ifdef SALT_SSR_VELOCITY
uniform sampler2D saltSsrVelocity;
#endif
uniform vec4 saltSsrTemporal;
vec3 saltSsrYCoCg(vec3 c){return vec3(dot(c,vec3(.25,.5,.25)),dot(c,vec3(.5,0.,-.5)),dot(c,vec3(-.25,.5,-.25)));}
vec3 saltSsrRgb(vec3 y){return vec3(y.x+y.y-y.z,y.x+y.z,y.x-y.y-y.z);}
void main(){
  ivec2 ij=ivec2(gl_FragCoord.xy),top=ivec2(saltPyrRect[0].zw)-1;
  float d=saltPyrMinMax(0,ij).x;
  if(d>=saltSsrCam.y){gl_FragColor=vec4(0.);return;}
  // Ratio estimator: radiance weighted by confidence over the texel and its 4 neighbours, divided by the
  // summed confidence, so misses lower the confidence and never darken the radiance.
  // The 5 trace texels are fetched first. All misses (the common case: sky, rough, off-screen rays) give
  // confidence 0 whatever the weights are, so the 5 normal fetches and decodes are skipped; a single miss
  // adds no moments, so its YCoCg transform is skipped.
  vec4 S[5];
  ivec2 Q[5];
  bool anyHit=false;
  for(int n=0;n<5;n++){
    Q[n]=clamp(ij+(n==0?ivec2(0):n==1?ivec2(1,0):n==2?ivec2(-1,0):n==3?ivec2(0,1):ivec2(0,-1)),ivec2(0),top);
    S[n]=texelFetch(saltSsrTrace,Q[n],0);
    anyHit=anyHit||S[n].a>0.;
  }
  vec3 sum=vec3(0.),m1=vec3(0.),m2=vec3(0.);
  float hits=0.,weights=1.,a2=0.;
  if(anyHit){
#ifdef SALT_SSR_PYR_NORMAL
    vec3 N=saltOctDecode(saltPyrOct(ij));
#endif
    weights=0.;
    for(int n=0;n<5;n++){
      ivec2 q=Q[n];
      vec4 s=S[n];
      float w=n==0?1.:max(0.,1.-abs(saltPyrMinMax(0,q).x-d)/(.05*d+1.e-4));
#ifdef SALT_SSR_PYR_NORMAL
      if(n>0&&w>0.){float c=max(dot(N,saltOctDecode(saltPyrOct(q))),0.);c*=c;c*=c;w*=c*c;}
#endif
      weights+=w;
      if(s.a>0.){
        float wc=w*s.a;
        vec3 y=saltSsrYCoCg(s.rgb);
        sum+=s.rgb*wc;m1+=y*wc;m2+=y*y*wc;hits+=wc;a2+=w*s.a*s.a;
      }
    }
  }
  vec4 cur=vec4(hits>0.?sum/hits:vec3(0.),hits/weights);
  // History: velocity for movers, depth and prevViewProj for the rest.
  vec2 uv=(2.*vec2(ij)+1.)/saltSsrSize.zw;
  vec4 pc=saltSsrReproj*vec4(saltSsrAt(uv*2.-1.,d),1.);
  vec2 puv=pc.xy/max(pc.w,1.e-6)*.5+.5;
  bool mover=false;
#ifdef SALT_SSR_VELOCITY
  vec2 v=texelFetch(saltSsrVelocity,min(ij*2,SV_SIZE(saltSsrVelocity)-1),0).xy;
  if(dot(v,v)>0.){puv=uv-v;mover=true;}
#endif
  float wh=saltSsrTemporal.x;
  // A mover's velocity is valid even where the static reprojection falls behind the old camera.
  if((pc.w<=0.&&!mover)||any(lessThan(puv,vec2(0.)))||any(greaterThan(puv,vec2(1.))))wh=0.;
  wh/=1.+saltSsrTemporal.z*length((puv-uv)*saltSsrSize.zw*.5);
  // The history was written for the previous view: half texel = puv x previous full size / 2, clamped to the
  // previous active half texels (exact for odd sizes and across a DRS step).
  vec2 hsz=vec2(textureSize(saltSsrHistory,0)),pa=ceil(saltSsrPrev.zw*.5);
  vec4 h=wh>0.?textureLod(saltSsrHistory,clamp(puv*saltSsrPrev.zw*.5,vec2(.5),pa-.5)/hsz,0.):vec4(0.);
  // Variance clip in YCoCg: towards the neighbourhood mean, to gamma x sigma (skipped without history).
  if(hits>0.&&wh>0.){
    vec3 mean=m1/hits,sigma=sqrt(max(m2/hits-mean*mean,0.))*saltSsrTemporal.y+1.e-4;
    vec3 off=saltSsrYCoCg(h.rgb)-mean,r=abs(off)/sigma;
    float m=max(r.x,max(r.y,r.z));
    if(m>1.)h.rgb=saltSsrRgb(mean+off/m);
  }
  float am=cur.a,as=max(sqrt(max(a2/weights-am*am,0.))*saltSsrTemporal.y,saltSsrTemporal.w);
  h.a=clamp(h.a,max(am-as,0.),min(am+as,1.));
  float a=mix(cur.a,h.a,wh);
  vec3 rgb=(cur.rgb*cur.a*(1.-wh)+h.rgb*h.a*wh)/max(a,1.e-5);
  gl_FragColor=vec4(max(rgb,vec3(0.)),clamp(a,0.,1.));
}
`;

const MAT_PARS = `
uniform sampler2D saltSsrMap;
uniform vec4 saltSsrRead,saltSsrClip;
uniform float saltSsrMix;
`;

// Before lights_fragment_end: after the probe atlas (after lights_fragment_maps) and before RE_IndirectSpecular.
const MAT_MAIN = `
#if defined( RE_IndirectSpecular )
if(saltSsrMix>0.){
  vec4 saltSsr=textureLod(saltSsrMap,clamp(gl_FragCoord.xy*saltSsrRead.xy,saltSsrClip.xy,saltSsrClip.zw),0.);
  radiance=mix(radiance,saltSsr.rgb,saltSsr.a*saltSsrMix);
}
#endif
`;

function rgba16(name, filter) {
  const t = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType, format: RGBAFormat, depthBuffer: false, stencilBuffer: false,
    minFilter: filter, magFilter: filter, generateMipmaps: false
  });
  t.texture.name = name;
  return t;
}

// Viewport and scissor of a target to its lower left w x h, scissor test on while smaller. For a half target,
// w = ceil(view / 2) equals viewTarget's rounding of allocated x view / ceiling, in integers only.
function corner(t, w, h) {
  t.viewport.set(0, 0, w, h); t.scissor.set(0, 0, w, h);
  t.scissorTest = w < t.width || h < t.height;
}

function black() {
  const t = new DataTexture(new Float32Array(4), 1, 1, RGBAFormat, FloatType);
  t.name = 'Salt ssr black';
  t.needsUpdate = true;
  return t;
}

/** Half-resolution temporal Hi-Z screen-space reflections. See the file header. */
export class SSR {
  constructor(renderer, { prepass, pyramid, quality = 'high', guard = true, ...options } = {}) {
    if (!renderer?.isWebGLRenderer && !renderer?.getContext) throw TypeError('SSR expects a WebGLRenderer');
    if (!prepass?.normalTexture || !prepass.depthTexture) throw TypeError('SSR needs options.prepass with a normal image');
    if (!pyramid?.uniforms?.saltPyrLevel0) throw TypeError('SSR needs options.pyramid (depth-pyramid.js)');
    if (!SSR_QUALITY[quality]) throw RangeError(`SSR quality must be one of ${Object.keys(SSR_QUALITY).join(', ')}`);
    const o = { ...SSR_DEFAULTS, ...options };
    this.renderer = renderer;
    this.prepass = prepass;
    this.pyramid = pyramid;
    this.options = o;
    this.enabled = true;
    /** Why the passes cannot run, or null. */
    this.reason = renderer.extensions?.has?.('EXT_color_buffer_float') === false ? 'needs EXT_color_buffer_float' : null;
    this.trace = rgba16('Salt ssr trace', NearestFilter);
    this.history = [rgba16('Salt ssr history 0', LinearFilter), rgba16('Salt ssr history 1', LinearFilter)];
    this._cur = 0;
    this._black = black();
    this.saltView = new Vector4(1, 1, 1, 1);
    this._reproj = new Matrix4();
    const common = {
      ...pyramid.uniforms,
      saltView: { value: this.saltView },
      saltSsrProj: { value: new Vector4(1, 1, 0, 0) },
      saltSsrSize: { value: new Vector4(1, 1, 1, 1) },
      saltSsrCam: { value: new Vector4(0, 1e30, 0.1, o.maxDistance) },
      saltSsrPrev: { value: new Vector4(1, 1, 1, 1) },
      saltSsrReproj: { value: this._reproj }
    };
    this._common = common;
    this.uniforms = {
      ...common,
      saltSsrNormal: { value: prepass.normalTexture },
      saltSsrZ: { value: prepass.depthTexture },
      saltSsrColor: { value: this._black },
      saltSsrQ: { value: new Vector4(0, 0, pyramid.levels ?? 6, 0) },
      saltSsrRay: { value: new Vector4(o.thickness, o.thicknessMax, o.thicknessScale, o.fade) },
      saltSsrShade: { value: new Vector4(o.colorScale, 0.6, 0.95, 0) }
    };
    this.velocity = prepass.velocityTexture ?? null;
    this.resolveUniforms = {
      ...common,
      saltSsrTrace: { value: this.trace.texture },
      saltSsrHistory: { value: this.history[1].texture },
      saltSsrVelocity: { value: this.velocity },
      saltSsrTemporal: { value: new Vector4(0, o.gamma, o.motion, 0.1) }
    };
    const defines = pyramid.level0Texture?.format === RGBAFormat ? { SALT_SSR_PYR_NORMAL: 1 } : {};
    const make = (name, fragmentShader, uniforms, extra = {}) => new ShaderMaterial({
      name, vertexShader: VERTEX, fragmentShader, uniforms, defines: { ...defines, ...extra },
      depthTest: false, depthWrite: false, toneMapped: false
    });
    this._trace = make('Salt ssr trace', TRACE, this.uniforms);
    this._resolve = make('Salt ssr resolve', RESOLVE, this.resolveUniforms, this.velocity ? { SALT_SSR_VELOCITY: 1 } : {});
    this.quad = new FullScreenQuad(null);
    // Uniforms of hooked materials: one shared set, so a ladder step or a view change is a uniform write.
    this.materialUniforms = {
      saltSsrMap: { value: this.history[0].texture },
      saltSsrRead: { value: new Vector4(1, 1, 0, 0) },
      saltSsrClip: { value: new Vector4(0, 0, 1, 1) },
      saltSsrMix: { value: 0 }
    };
    this._materials = new Map();
    this._mix = 0;
    this._suspended = false;
    this._reset = true;
    this.frames = 0;
    this.disposed = false;
    this._w = this._h = 1;
    this._vw = this._vh = 1;
    // Active full-resolution view of the previous render() (frame.color and the history were made for it).
    this._pw = this._ph = 1;
    this.quality = quality;
    this._q = SSR_QUALITY[quality];
    this.setQuality(quality);
    this.resize(Math.max(1, prepass.width | 0), Math.max(1, prepass.height | 0));
    this._guard = { suspend: () => this.suspend(), resume: () => this.resume() };
    this._unguard = guard ? registerCaptureGuard(this._guard) : null;
    // A restored context brings back the targets with undefined contents: drop the history.
    this._restored = () => { this._reset = true; };
    this._canvas = renderer.domElement ?? null;
    this._canvas?.addEventListener?.('webglcontextrestored', this._restored);
  }

  /** The resolved buffer materials read (rgb radiance, a confidence). */
  get texture() { return this.history[this._cur].texture; }
  get traceTexture() { return this.trace.texture; }
  /** Materials of the two draws, for warmup. */
  get materials() { return [this._trace, this._resolve]; }
  get width() { return this._w; }
  get height() { return this._h; }
  get view() { return { x: this._vw, y: this._vh }; }
  /** Video memory of the three RGBA16F half-resolution targets (trace, two history). */
  get bytes() { return this.trace.width * this.trace.height * 8 * 3; }
  /** Hooked materials. */
  get applied() { return [...this._materials.keys()]; }
  /** Draws per render() on the current rung. */
  get draws() { return this._q.enabled && this.enabled && !this.reason ? 2 : 0; }

  /** Allocate for a full-resolution size (the ceiling). Resets the view and the history. */
  resize(w, h) {
    if (!(Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0)) throw RangeError('Bad SSR size');
    this._w = w; this._h = h;
    const hw = Math.max(1, Math.ceil(w / 2)), hh = Math.max(1, Math.ceil(h / 2));
    this.trace.setSize(hw, hh);
    this.history[0].setSize(hw, hh);
    this.history[1].setSize(hw, hh);
    this._reset = true;
    this.setView(w, h);
    // The old targets are gone: the previous layout is the new one.
    this._pw = this._vw; this._ph = this._vh;
    return this;
  }

  /** Use the lower left w x h of the full-resolution frame. Uniforms, viewports and scissors only. */
  setView(w, h) {
    w = Math.max(1, Math.min(this._w, w | 0));
    h = Math.max(1, Math.min(this._h, h | 0));
    this._vw = w; this._vh = h;
    const aw = Math.max(1, Math.ceil(w / 2)), ah = Math.max(1, Math.ceil(h / 2));
    this.saltView.set(w / this._w, h / this._h, w, h);
    corner(this.trace, aw, ah); corner(this.history[0], aw, ah); corner(this.history[1], aw, ah);
    this._common.saltSsrSize.value.set(aw, ah, w, h);
    // Map gl_FragCoord of the main pass onto the written half texels (full pixel / 2, exact for odd sizes),
    // clamped to them.
    const H = this.history[0];
    this.materialUniforms.saltSsrRead.value.set(0.5 / H.width, 0.5 / H.height, 0, 0);
    this.materialUniforms.saltSsrClip.value.set(0.5 / H.width, 0.5 / H.height, (aw - 0.5) / H.width, (ah - 0.5) / H.height);
    return this;
  }

  /** Step the quality ladder: 'high', 'medium' or 'off'. Uniform writes only, never a compile. */
  setQuality(name) {
    const q = SSR_QUALITY[name];
    if (!q) throw RangeError(`SSR quality must be one of ${Object.keys(SSR_QUALITY).join(', ')}`);
    const was = this._q.enabled;
    this.quality = name;
    this._q = q;
    const Q = this.uniforms.saltSsrQ.value;
    Q.x = q.roughnessCutoff;
    Q.y = Math.min(SSR_MAX_STEPS, q.maxSteps);
    if (!q.enabled) this._setMix(0);
    // History from before an off stretch is stale.
    if (q.enabled !== was) this._reset = true;
    return this;
  }

  /** Scale from the color texture to material radiance (1 / HDR_ENCODE of the scene target). */
  setColorScale(k) {
    if (!(Number.isFinite(k) && k >= 0)) throw RangeError('SSR color scale must be a finite number >= 0');
    this.uniforms.saltSsrShade.value.x = k;
    return this;
  }

  /** Drop the history on the next render (camera cut). */
  reset() { this._reset = true; return this; }

  _setMix(v) {
    this._mix = v;
    this.materialUniforms.saltSsrMix.value = this._suspended ? 0 : v;
  }

  /** Materials read confidence 0 (captures: planar, water, cube). Uniform write only. */
  suspend() { this._suspended = true; this.materialUniforms.saltSsrMix.value = 0; return this; }
  resume() { this._suspended = false; this.materialUniforms.saltSsrMix.value = this._mix; return this; }

  /**
   * Read the reflections in a MeshStandardMaterial or MeshPhysicalMaterial (1 texture unit under the strict
   * cap). Transparent materials are refused: the buffer describes the opaque surface behind them.
   */
  apply(material, options = {}) {
    if (this.disposed) throw Error('SSR was disposed');
    if (!material?.isMeshStandardMaterial) throw TypeError('SSR.apply expects a MeshStandardMaterial or MeshPhysicalMaterial');
    if (material.transparent || material.transmission > 0) throw TypeError('SSR.apply: transparent materials cannot read the opaque reflection buffer');
    const known = this._materials.get(material);
    if (known) return known;
    const owner = OWNERS.get(material);
    if (owner && owner !== this) throw Error('SSR.apply: the material already reads another SSR instance');
    const restore = snapshotUnits(material, UNIT_KEY);
    claimUnits(material, 1, UNIT_KEY, options);
    let hook;
    try {
      hook = hookMaterial(material, MAT_ID, patch => patch.uniforms(this.materialUniforms)
        .fragment('lights_physical_pars_fragment', MAT_PARS)
        .fragment('lights_fragment_end', MAT_MAIN, 'before'));
    } catch (error) { restore(); throw error; }
    const handle = {
      material, id: MAT_ID,
      get active() { return hook.active; },
      // Only the live handle gives its unit back: a stale or repeated remove() changes nothing.
      remove: () => {
        if (this._materials.get(material) !== handle) return false;
        this._materials.delete(material);
        OWNERS.delete(material);
        removeTextureUnits(material, UNIT_KEY);
        return hook.remove();
      }
    };
    this._materials.set(material, handle);
    OWNERS.set(material, this);
    return handle;
  }

  /**
   * Trace and resolve for the main camera, after the prepass and the pyramid update and before the main scene
   * draw. frame.color: the previous frame's HDR scene color (null: materials read confidence 0).
   * frame.prevViewProj: the previous projection x view matrix (null: the current one). frame.colorView: the
   * active full-resolution size of frame.color (default: the view of the previous render()). Returns false
   * when nothing was drawn.
   */
  render(camera, frame) {
    if (this.disposed) throw Error('SSR was disposed');
    const color = frame ? frame.color ?? null : null, prev = frame ? frame.prevViewProj ?? null : null;
    if (!this.enabled || !this._q.enabled || this.reason !== null || this.pyramid.enabled === false || !color ||
      this.renderer.getContext?.()?.isContextLost?.()) {
      this._setMix(0);
      this._reset = true;
      // The scene still draws at this view: next frame's color has this layout.
      this._pw = this._vw; this._ph = this._vh;
      return false;
    }
    if (!camera?.isCamera) throw TypeError('SSR.render expects a camera');
    const C = this._common, e = camera.projectionMatrix.elements, ortho = !!camera.isOrthographicCamera;
    if (ortho) C.saltSsrProj.value.set(1 / e[0], 1 / e[5], -e[12], -e[13]);
    else C.saltSsrProj.value.set(1 / e[0], 1 / e[5], e[8], e[9]);
    C.saltSsrCam.value.set(ortho ? 1 : 0, ssrSkyDepth(camera.far), camera.near, this.options.maxDistance);
    // Previous layout: frame.color's active subrect and the view the read history was written for.
    const cv = frame.colorView, cw = cv && cv.x > 0 ? Math.min(cv.x, this._w) : this._pw, ch = cv && cv.y > 0 ? Math.min(cv.y, this._h) : this._ph;
    C.saltSsrPrev.value.set(cw / this._w, ch / this._h, this._pw, this._ph);
    // View space of this frame to clip space of the previous one.
    if (prev) this._reproj.multiplyMatrices(prev, camera.matrixWorld);
    else this._reproj.copy(camera.projectionMatrix);
    const U = this.uniforms, R = this.resolveUniforms;
    U.saltSsrColor.value = color;
    U.saltSsrQ.value.z = this.pyramid.levels ?? 6;
    U.saltSsrQ.value.w = this.frames & 31;
    R.saltSsrTemporal.value.x = this._reset ? 0 : this.options.history;
    const read = this.history[this._cur], write = this.history[this._cur ^ 1];
    R.saltSsrHistory.value = read.texture;
    const r = this.renderer, quad = this.quad;
    const old = r.getRenderTarget(), face = r.getActiveCubeFace(), mip = r.getActiveMipmapLevel(), auto = r.autoClear;
    r.autoClear = false;
    try {
      r.setRenderTarget(this.trace); quad.material = this._trace; quad.render(r);
      r.setRenderTarget(write); quad.material = this._resolve; quad.render(r);
    } finally {
      r.autoClear = auto;
      r.setRenderTarget(old, face, mip);
    }
    this._cur ^= 1;
    this._pw = this._vw; this._ph = this._vh;
    this.materialUniforms.saltSsrMap.value = write.texture;
    this._reset = false;
    this.frames++;
    this._setMix(this.options.strength);
    return true;
  }

  report() {
    return {
      enabled: this.enabled, quality: this.quality, reason: this.reason, frames: this.frames,
      width: this._w, height: this._h, viewWidth: this._vw, viewHeight: this._vh,
      half: [this.trace.width, this.trace.height], materials: this._materials.size, bytes: this.bytes,
      draws: this.draws, suspended: this._suspended, mix: this.materialUniforms.saltSsrMix.value
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const handle of [...this._materials.values()]) handle.remove();
    this._unguard?.();
    this._unguard = null;
    this._canvas?.removeEventListener?.('webglcontextrestored', this._restored);
    this.trace.dispose(); this.history[0].dispose(); this.history[1].dispose();
    this._trace.dispose(); this._resolve.dispose();
    this._black.dispose();
    // FullScreenQuad shares one geometry across the process: never dispose it.
    this.quad.material = null;
  }
}

/** Build half-resolution temporal Hi-Z reflections from a prepass and a depth pyramid. */
export function createSSR(renderer, options) {
  return new SSR(renderer, options);
}
