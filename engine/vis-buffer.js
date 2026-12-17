// Shared half-resolution visibility buffer of photoreal30. Salt's own code.
//
// One RGBA8 texel per 2 x 2 pixels, computed from the prepass normal image and the depth pyramid:
//   R   ambient visibility from GTAO (ground-truth ambient occlusion, Jimenez et al. 2016): 2 slices of
//       3 steps per side on a 4 x 4 interleaved rotation. Readers apply the multi-bounce fit of the same
//       paper with their own albedo (saltVisMultiBounce), so crevices keep the light their walls bounce.
//   G   sun visibility: min(static, dynamic) PCSS-lite shadow (sun-shadows.js) x a 3-step screen-space
//       contact shadow towards the sun x the capsule term x an optional cloud shadow (one extra tap in the
//       same pass, no extra draw). Thin classes (foliage) skip the contact march, and the march needs a hit
//       that is both behind the depth and within a thickness, so no halo detaches from its caster.
//   BA  bent normal in view space, hemi-octahedral. Readers derive Lagarde specular occlusion from R, the
//       bent normal, the roughness and the reflection vector (saltVisSpecular).
// Four draws: the visibility pass (half), a depth-aware separable 5 x 5 tent blur (horizontal, then vertical,
// both half) that removes the interleaved pattern, and an edge-preserving bilateral resolve to full resolution, so a material reads exactly one
// texel of one texture (1 unit). The ladder can drop the resolve: materials then sample the half buffer
// bilinearly through the same code, with no recompile.
// Subrect views: every target sits in its lower left corner (viewport, scissor, scissorTest), every read
// clamps to the active texels (SV_SIZE, SV_CLAMP of view-rect.js, and the pyramid's active rects).
// AO applies to indirect diffuse only, specular occlusion to indirect specular only, G to the sun's
// direct light only: direct sunlight is never darkened by AO.
// Formats are RGBA8 only (ANGLE D3D11 safe). Nothing allocates per frame.

import {
  WebGLRenderTarget, UnsignedByteType, RGBAFormat, NearestFilter, LinearFilter, ShaderMaterial, DataTexture,
  Matrix4, Vector2, Vector3, Vector4
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { PREPASS_GLSL } from './prepass.js';
import { PYRAMID_GLSL } from './depth-pyramid.js';
import { VIEW_GLSL } from './view-rect.js';
import { SUN_SHADOW_GLSL } from './sun-shadows.js';
import { claimUnits, hookMaterial, removeTextureUnits, snapshotUnits } from './material-hooks.js';

export const VIS_DEFAULTS = Object.freeze({
  radius: 1.0,
  falloff: 0.6,
  slices: 2,
  steps: 3,
  aoStrength: 1,
  contactLength: 0.35,
  contactThickness: 0.25,
  contactSteps: 3,
  contactStrength: 1,
  specularStrength: 1,
  shadowStrength: 1,
  resolve: true
});

/** Quality rungs for the step-down ladder (K-S1-02). Only uniforms and the resolve switch change. */
export const VIS_QUALITY = Object.freeze({
  high: Object.freeze({ slices: 2, steps: 3, contactSteps: 3, blocker: 3, filter: 4, resolve: true }),
  medium: Object.freeze({ slices: 1, steps: 3, contactSteps: 3, blocker: 3, filter: 4, resolve: true }),
  low: Object.freeze({ slices: 1, steps: 2, contactSteps: 2, blocker: 2, filter: 3, resolve: false })
});

const VERTEX = `
void main(){gl_Position=vec4(position.xy,0.,1.);}
`;

// Shared by the passes: view-space points from half-resolution texels.
const COMMON = `
#define SALT_VIEW 1
${VIEW_GLSL}
${PREPASS_GLSL}
${PYRAMID_GLSL}
uniform vec4 saltVisProj;
uniform vec4 saltVisSize;
uniform vec4 saltVisCam;
uniform vec4 saltPyrClip;
// Linear depth of a raw full-resolution depth sample, in the pyramid's units.
float saltVisLinear(float raw){
  float v=(1.-raw)*saltPyrClip.x+raw*saltPyrClip.y;
  return saltPyrClip.z>.5?v:1./max(v,1.e-7);
}
// View-space point of normalised device xy at linear depth d (perspective or orthographic).
vec3 saltVisAt(vec2 ndc,float d){return vec3((ndc+saltVisProj.zw)*saltVisProj.xy*mix(d,1.,saltVisCam.x),-d);}
vec2 saltVisNdc(vec3 p){return p.xy/(saltVisProj.xy*mix(-p.z,1.,saltVisCam.x))-saltVisProj.zw;}
// Centre of half texel q in normalised device coordinates: it covers full pixels 2q and 2q + 1.
vec2 saltVisNdcOf(vec2 q){return (2.*q+1.)/saltVisSize.zw*2.-1.;}
float saltVisDepth(ivec2 q){return saltPyrMinMax(0,q).x;}
vec2 saltVisHemiOct(vec3 n){
  n.z=max(n.z,0.);
  vec2 p=n.xy/max(abs(n.x)+abs(n.y)+n.z,1.e-6);
  return vec2(p.x+p.y,p.x-p.y)*.5+.5;
}
`;

const VIS = `
${COMMON}
${SUN_SHADOW_GLSL}
uniform sampler2D saltVisNormal,saltVisCloud;
uniform highp sampler2D saltVisZ;
uniform mat4 saltVisWorld;
uniform vec3 saltVisSun;
uniform vec4 saltVisAO,saltVisContact,saltVisFlags,saltVisCloudMap,saltVisCloudInfo;
void main(){
  ivec2 ij=ivec2(gl_FragCoord.xy);
  vec2 mm=saltPyrMinMax(0,ij);
  float d=mm.x;
  if(d>=saltVisCam.y){gl_FragColor=vec4(1.,1.,.5,.5);return;}
  vec3 P=saltVisAt(saltVisNdcOf(vec2(ij)),d);
  // Of the 2 x 2 full pixels, the one whose depth the pyramid kept: depth, normal and class agree on silhouettes.
  // A flat quad (closest and farthest within the tolerance) has no silhouette: its first pixel, no depth reads.
  ivec2 fs=SV_SIZE(saltVisNormal),pick=min(ij*2,fs-1);
  if(mm.y-mm.x>=.03*d+1.e-4){
    float gap=1.e30;
    for(int k=0;k<4;k++){
      ivec2 f=min(ij*2+ivec2(k&1,k>>1),fs-1);
      float g=abs(saltVisLinear(texelFetch(saltVisZ,f,0).r)-d);
      if(g<gap){gap=g;pick=f;}
    }
  }
  vec4 texel=texelFetch(saltVisNormal,pick,0);
  float cls=saltClassOf(texel);
#ifdef SALT_VIS_PYR_NORMAL
  vec3 N=saltOctDecode(saltPyrOct(ij));
#else
  vec3 N=saltUnpackNormal(texel).xyz;
#endif
  vec3 V=saltVisCam.x>.5?vec3(0.,0.,1.):normalize(-P);
  if(dot(N,V)<0.)N=normalize(N-V*dot(N,V)*1.01);
  int cell=(ij.x&3)*4+(ij.y&3);
  float spin=fract(float(cell)*.4375+.0625);
  float jitter=fract(float(cell)*.618034+.5);
  // GTAO: horizons per slice in screen space, cosine-weighted visibility integral and bent normal.
  float ao=1.;
  vec3 bent=N;
  float radiusPx=saltVisAO.x/(mix(d,1.,saltVisCam.x)*saltVisProj.y)*.25*saltVisSize.w;
  radiusPx=min(radiusPx,48.);
  if(saltVisAO.w>0.&&radiusPx>=1.){
    float vis=0.;
    vec3 bsum=vec3(0.);
    float slices=saltVisAO.z,steps=saltVisFlags.w;
    float fall=saltVisAO.y*saltVisAO.x;
    ivec2 rect=ivec2(saltPyrRect[0].zw);
    for(int s=0;s<2;s++){
      if(float(s)>=slices)break;
      float phi=3.14159265*(float(s)+spin)/slices;
      vec3 dir=vec3(cos(phi),sin(phi),0.);
      vec3 ortho=normalize(dir-V*dot(dir,V));
      vec3 axis=normalize(cross(ortho,V));
      vec3 pn=N-axis*dot(N,axis);
      float pl=max(length(pn),1.e-4);
      float cn=clamp(dot(pn,V)/pl,-1.,1.);
      float n=sign(dot(ortho,pn))*acos(cn);
      float h0c=cos(n-1.5707963),h1c=cos(n+1.5707963);
      float lo0=h0c,lo1=h1c;
      for(int k=0;k<8;k++){
        if(float(k)>=steps)break;
        float t=(float(k)+jitter)/steps;
        vec2 off=dir.xy*max(1.,t*t*radiusPx);
        for(int side=0;side<2;side++){
          vec2 q=vec2(ij)+.5+(side==0?off:-off);
          ivec2 qi=ivec2(floor(q));
          // Off the view: no horizon sample (a clamped fetch would repeat the border as an occluder).
          if(any(lessThan(qi,ivec2(0)))||any(greaterThanEqual(qi,rect)))continue;
          float dq=saltVisDepth(qi);
          if(dq>=saltVisCam.y)continue;
          vec3 v=saltVisAt(saltVisNdcOf(floor(q)),dq)-P;
          float len=length(v);
          if(len<1.e-5)continue;
          float w=clamp((saltVisAO.x-len)/max(fall,1.e-4),0.,1.);
          float c=dot(v/len,V);
          if(side==0)h1c=max(h1c,mix(lo1,c,w));
          else h0c=max(h0c,mix(lo0,c,w));
        }
      }
      float h0=-acos(clamp(h0c,-1.,1.)),h1=acos(clamp(h1c,-1.,1.));
      h0=n+clamp(h0-n,-1.5707963,1.5707963);
      h1=n+clamp(h1-n,-1.5707963,1.5707963);
      float sn=sin(n);
      vis+=pl*.25*((cn+2.*h0*sn-cos(2.*h0-n))+(cn+2.*h1*sn-cos(2.*h1-n)));
      float t0=(6.*sin(h0-n)-sin(3.*h0-n)+6.*sin(h1-n)-sin(3.*h1-n)+16.*sn-3.*(sin(h0+n)+sin(h1+n)))/12.;
      float t1=(-cos(3.*h0-n)-cos(3.*h1-n)+8.*cn-3.*(cos(h0+n)+cos(h1+n)))/12.;
      bsum+=(ortho*t0+V*t1)*pl;
    }
    ao=clamp(vis/slices,0.,1.);
    ao=mix(1.,ao,saltVisAO.w);
    if(dot(bsum,bsum)>1.e-10){
      bent=normalize(bsum);
      if(dot(bent,N)<.2)bent=normalize(bent+N);
    }
  }
  // Sun visibility in world space, then the contact march in view space.
  float sun=1.;
  float facing=dot(N,saltVisSun);
  vec3 W=(saltVisWorld*vec4(P,1.)).xyz;
  vec3 WN=normalize(mat3(saltVisWorld)*N);
  float ign=fract(52.9829189*fract(dot(vec2(ij)+.5,vec2(.06711056,.00583715))));
  if(saltVisFlags.x>.5&&facing>0.)sun=saltSunVisibility(W,WN,fract(ign+jitter*.37),cls==3.?0.:1.);
  if(saltVisFlags.y>.5&&facing>0.&&cls!=2.&&sun>.01){
    float n=saltVisContact.z;
    vec3 stride=saltVisSun*(saltVisContact.x/n);
    // The first sample sits a quarter stride out at least; each sample is tested before the ray moves on.
    vec3 ray=P+N*(.003*d)+stride*(.25+.75*jitter);
    float thick=saltVisContact.y+.01*d,hit=0.;
    for(int i=0;i<8;i++){
      if(float(i)>=n)break;
      if(ray.z>-1.e-4)break;
      vec2 uv=saltVisNdc(ray)*.5+.5;
      if(any(lessThan(uv,vec2(0.)))||any(greaterThanEqual(uv,vec2(1.))))break;
      float ds=saltVisDepth(ivec2(uv*saltVisSize.zw*.5));
      float behind=-ray.z-ds;
      if(ds<saltVisCam.y&&behind>.002*d+.01&&behind<thick){hit=1.-.5*float(i)/n;break;}
      ray+=stride;
    }
    sun*=1.-saltVisContact.w*hit*smoothstep(0.,.15,facing);
  }
  if(saltVisFlags.z>0.&&facing>0.){
    vec3 L=saltVisCloudInfo.xyz;
    vec3 top=W+L*((saltVisCloudInfo.w-W.y)/max(L.y,.05));
    float c=texture(saltVisCloud,top.xz*saltVisCloudMap.xy+saltVisCloudMap.zw).r;
    sun*=mix(1.,c,saltVisFlags.z);
  }
  gl_FragColor=vec4(ao,sun,saltVisHemiOct(bent));
}
`;

// Depth-aware tent [.5 1 1 1 .5] over the interleaved pattern, separable: one horizontal and one vertical
// 5-tap pass (SALT_VIS_AXIS) give the same centred 5 x 5 footprint (no shift, every rotation phase of the
// 4 x 4 pattern weighted alike) with 20 instead of 50 reads per texel.
const BLUR = `
${COMMON}
uniform sampler2D saltVisRaw;
void main(){
  ivec2 ij=ivec2(gl_FragCoord.xy),top=ivec2(saltPyrRect[0].zw)-1;
  float d=saltVisDepth(ij);
  vec4 own=texelFetch(saltVisRaw,ij,0);
  if(d>=saltVisCam.y){gl_FragColor=own;return;}
  vec4 sum=own;float weights=1.;
  for(int k=-2;k<=2;k++){
    if(k==0)continue;
    ivec2 q=clamp(ij+SALT_VIS_AXIS*k,ivec2(0),top);
    float w=(abs(k)==2?.5:1.)*max(0.,1.-abs(saltVisDepth(q)-d)/(.05*d+1.e-4));
    sum+=texelFetch(saltVisRaw,q,0)*w;weights+=w;
  }
  gl_FragColor=sum/weights;
}
`;

// Bilateral 2 x 2 upsample to full resolution: bilinear weights times depth similarity of each half texel
// (its closest depth) to the full-resolution depth, falling back to the most similar texel at edges.
// Flat fast path: when the closest-farthest range of all four bilinear taps (pyramid level 0) lies within
// the tolerance and touches the pixel depth, there is no edge to respect, and one filtered fetch of the
// half buffer at the clamped subrect texel centres gives the plain bilinear result (5 fetches, not 8).
const RESOLVE = `
${COMMON}
uniform highp sampler2D saltVisZ;
uniform sampler2D saltVisHalf;
void main(){
  ivec2 ij=ivec2(gl_FragCoord.xy);
  ivec2 fs=SV_SIZE(saltVisZ);
  float z=saltVisLinear(texelFetch(saltVisZ,min(ij,fs-1),0).r);
  // Sky: nothing to resolve, neutral visibility.
  if(z>=saltVisCam.y){gl_FragColor=vec4(1.,1.,.5,.5);return;}
  vec2 pos=(vec2(ij)+.5)*.5-.5,f=fract(pos);
  ivec2 base=ivec2(floor(pos)),top=ivec2(saltPyrRect[0].zw)-1;
  float tol=.03*z+1.e-4;
  vec2 mm[4];
  for(int k=0;k<4;k++)mm[k]=saltPyrMinMax(0,clamp(base+ivec2(k&1,k>>1),ivec2(0),top));
  float lo=min(min(mm[0].x,mm[1].x),min(mm[2].x,mm[3].x)),hi=max(max(mm[0].y,mm[1].y),max(mm[2].y,mm[3].y));
  if(hi-lo<tol&&abs(z-lo)<tol){
    vec2 huv=clamp((vec2(ij)+.5)*.5,vec2(.5),vec2(top)+.5)/vec2(textureSize(saltVisHalf,0));
    gl_FragColor=texture(saltVisHalf,huv);
    return;
  }
  vec4 sum=vec4(0.),nearest=vec4(1.,1.,.5,.5);float weights=0.,best=1.e9;
  for(int j=0;j<2;j++)for(int i=0;i<2;i++){
    ivec2 k=ivec2(i,j),q=clamp(base+k,ivec2(0),top);
    vec4 s=texelFetch(saltVisHalf,q,0);
    vec2 w=mix(1.-f,f,vec2(k));
    float gap=abs(mm[j*2+i].x-z);
    if(gap<best){best=gap;nearest=s;}
    float weight=w.x*w.y*max(0.,1.-gap/tol);
    sum+=s*weight;weights+=weight;
  }
  gl_FragColor=weights>.001?sum/weights:nearest;
}
`;

const MAT_ID = 'salt-vis-v1';
const UNIT_KEY = 'salt-vis';
const DIRECT_ARGS = 'const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, ' +
  'const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight';
const TAIL = 'const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, ' +
  'const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight';
const CALL = 'geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight';

/**
 * GLSL helpers for readers of the buffer: hemi-octahedral decode, the multi-bounce fit (Jimenez et al. 2016)
 * and Lagarde's specular occlusion refined by the bent-normal visibility cone.
 */
export const VIS_GLSL = `
#ifndef SALT_VIS_GLSL
#define SALT_VIS_GLSL
vec3 saltVisBentOf(vec4 v){
  vec2 t=v.ba*2.-1.;
  vec2 p=vec2(t.x+t.y,t.x-t.y)*.5;
  return normalize(vec3(p,1.-abs(p.x)-abs(p.y)));
}
vec3 saltVisMultiBounce(float v,vec3 albedo){
  vec3 a=2.0404*albedo-.3324,b=-4.7951*albedo+.6417,c=2.7552*albedo+.6903;
  return max(vec3(v),((v*a+b)*v+c)*v);
}
float saltVisSpecular(float NoV,float ao,float rough,vec3 bent,vec3 R){
  float so=clamp(pow(NoV+ao,exp2(-16.*rough-1.))-1.+ao,0.,1.);
  float aperture=sqrt(clamp(1.-ao,0.,1.));
  float width=.25+.5*rough;
  float cone=clamp((dot(bent,R)-aperture+width)/(2.*width),0.,1.);
  return so*mix(cone,1.,ao*ao);
}
#endif
`;

const MAT_PARS = `${VIS_GLSL}
#define SALT_VIS 1
uniform sampler2D saltVisMap;
uniform vec4 saltVisRead,saltVisClip,saltVisSunDir,saltVisMix;
vec4 saltVis=vec4(1.,1.,.5,.5);
vec3 saltVisBentN=vec3(0.,0.,1.);
uniform vec3 saltVisSunView;
vec3 saltVisAoTerm=vec3(1.);
float saltVisSoTerm=1.;
void saltVisDirect( ${DIRECT_ARGS} ) {
  IncidentLight saltLight=directLight;
  if(dot(directLight.direction,saltVisSunView)>.99996)saltLight.color*=saltVis.g;
  RE_Direct( saltLight, ${CALL} );
}
#undef RE_Direct
#define RE_Direct saltVisDirect
void saltVisIndirectDiffuse( const in vec3 irradiance, ${TAIL} ) {
  vec3 saltBefore=reflectedLight.indirectDiffuse;
#ifdef USE_SHEEN
  vec3 saltSheenBefore=sheenSpecularIndirect;
#endif
  RE_IndirectDiffuse( irradiance, ${CALL} );
#ifdef USE_SHEEN
  // Three adds the sheen of the irradiance here too: occluded like the diffuse it rides on.
  sheenSpecularIndirect=saltSheenBefore+(sheenSpecularIndirect-saltSheenBefore)*saltVisAoTerm;
#endif
  reflectedLight.indirectDiffuse=saltBefore+(reflectedLight.indirectDiffuse-saltBefore)*saltVisAoTerm;
}
#undef RE_IndirectDiffuse
#define RE_IndirectDiffuse saltVisIndirectDiffuse
void saltVisIndirectSpecular( const in vec3 radiance, const in vec3 irradiance, const in vec3 clearcoatRadiance, ${TAIL} ) {
  ReflectedLight saltBefore=reflectedLight;
#ifdef USE_CLEARCOAT
  vec3 saltCoatBefore=clearcoatSpecularIndirect;
#endif
#ifdef USE_SHEEN
  vec3 saltSheenBefore=sheenSpecularIndirect;
#endif
  RE_IndirectSpecular( radiance, irradiance, clearcoatRadiance, ${CALL} );
#ifdef USE_CLEARCOAT
  clearcoatSpecularIndirect=saltCoatBefore+(clearcoatSpecularIndirect-saltCoatBefore)*saltVisSoTerm;
#endif
#ifdef USE_SHEEN
  sheenSpecularIndirect=saltSheenBefore+(sheenSpecularIndirect-saltSheenBefore)*saltVisAoTerm;
#endif
  reflectedLight.indirectDiffuse=saltBefore.indirectDiffuse+(reflectedLight.indirectDiffuse-saltBefore.indirectDiffuse)*saltVisAoTerm;
  reflectedLight.indirectSpecular=saltBefore.indirectSpecular+(reflectedLight.indirectSpecular-saltBefore.indirectSpecular)*saltVisSoTerm;
}
#undef RE_IndirectSpecular
#define RE_IndirectSpecular saltVisIndirectSpecular
`;

const MAT_MAIN = `{
  if(saltVisMix.x>.5)saltVis=textureLod(saltVisMap,clamp(gl_FragCoord.xy*saltVisRead.xy,saltVisClip.xy,saltVisClip.zw),0.);
  saltVis.g=mix(1.,saltVis.g,saltVisSunDir.w);
  // Suspended (a capture or a disabled buffer): the plain normal, never the default +z of an empty read.
  saltVisBentN=saltVisMix.x>.5?saltVisBentOf(saltVis):normal;
  float saltAo=mix(1.,saltVis.r,saltVisMix.y);
  saltVisAoTerm=saltVisMultiBounce(saltAo,material.diffuseContribution);
  vec3 saltV=isOrthographic?vec3(0.,0.,1.):normalize(vViewPosition);
  vec3 saltR=reflect(-saltV,normal);
  saltVisSoTerm=mix(1.,saltVisSpecular(clamp(dot(normal,saltV),0.,1.),saltAo,material.roughness,saltVisBentN,saltR),saltVisMix.z);
}`;

const half = n => Math.max(1, Math.ceil(n / 2));

function rgba8(width, height, name, filter) {
  const t = new WebGLRenderTarget(width, height, {
    type: UnsignedByteType, format: RGBAFormat, depthBuffer: false, stencilBuffer: false,
    minFilter: filter, magFilter: filter, generateMipmaps: false
  });
  t.texture.name = name;
  return t;
}

function corner(t, w, h) {
  t.viewport.set(0, 0, w, h); t.scissor.set(0, 0, w, h);
  t.scissorTest = w < t.width || h < t.height;
}

function white() {
  const t = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.name = 'Salt vis white';
  t.needsUpdate = true;
  return t;
}

/** Half-resolution visibility buffer. See the file header. */
export class VisBuffer {
  constructor(renderer, { prepass, pyramid, shadows = null, lens = null, ...options } = {}) {
    if (!renderer?.isWebGLRenderer && !renderer?.getContext) throw TypeError('VisBuffer expects a WebGLRenderer');
    if (!prepass?.normalTexture) throw TypeError('VisBuffer needs options.prepass with a normal image');
    if (!pyramid?.uniforms?.saltPyrLevel0) throw TypeError('VisBuffer needs options.pyramid (depth-pyramid.js)');
    const o = { ...VIS_DEFAULTS, ...options };
    this.renderer = renderer;
    this.prepass = prepass;
    this.pyramid = pyramid;
    this.shadows = shadows;
    this.options = o;
    this.enabled = true;
    this.quality = 'high';
    this.resolveEnabled = o.resolve !== false;
    this.raw = rgba8(1, 1, 'Salt vis raw', NearestFilter);
    // Horizontal blur result, read by the vertical pass.
    this._blurTmp = rgba8(1, 1, 'Salt vis blur', NearestFilter);
    this.half = rgba8(1, 1, 'Salt vis', LinearFilter);
    this.full = rgba8(1, 1, 'Salt vis resolved', NearestFilter);
    this.sun = new Vector3(0, 1, 0);
    // Until setSun() is called, render() follows shadows.direction.
    this._sunSet = false;
    // Per instance: dispose() releases it without touching another buffer.
    this._white = white();
    this._sunView = new Vector3(0, 1, 0);
    this._cloudLight = new Vector4(0, 1, 0, 1500);
    this.saltView = new Vector4(1, 1, 1, 1);
    const common = {
      ...pyramid.uniforms,
      saltView: { value: this.saltView },
      saltVisProj: { value: new Vector4(1, 1, 0, 0) },
      saltVisSize: { value: new Vector4(1, 1, 1, 1) },
      saltVisCam: { value: new Vector4(0, 1e30, 0, 0) }
    };
    this._common = common;
    const sun = shadows?.uniforms ?? null;
    this.uniforms = {
      ...common,
      ...(sun ?? {}),
      saltVisNormal: { value: prepass.normalTexture },
      saltVisZ: { value: prepass.depthTexture },
      saltVisCloud: { value: this._white },
      saltVisWorld: { value: new Matrix4() },
      saltVisSun: { value: this._sunView },
      saltVisAO: { value: new Vector4(o.radius, o.falloff, o.slices, o.aoStrength) },
      saltVisContact: { value: new Vector4(o.contactLength, o.contactThickness, o.contactSteps, o.contactStrength) },
      saltVisFlags: { value: new Vector4(sun ? 1 : 0, 1, 0, o.steps) },
      saltVisCloudMap: { value: new Vector4(1 / 4000, 1 / 4000, 0, 0) },
      saltVisCloudInfo: { value: this._cloudLight }
    };
    if (!sun) {
      // A shadow-free build still links: the shadow uniforms exist and say "no cascade".
      const zero = [new Vector4(), new Vector4(), new Vector4()];
      Object.assign(this.uniforms, {
        saltSunStatic: { value: this._white }, saltSunDynamic: { value: this._white },
        saltSunMatrix: { value: [new Matrix4(), new Matrix4(), new Matrix4()] }, saltSunCascade: { value: zero },
        saltSunParams: { value: new Vector4() }, saltSunTaps: { value: new Vector4(1, 1, 1, 1) },
        saltSunTexel: { value: new Vector4() }, saltSunDir: { value: this.sun },
        saltSunCapA: { value: Array.from({ length: 16 }, () => new Vector4()) },
        saltSunCapB: { value: Array.from({ length: 16 }, () => new Vector4()) }, saltSunCapInfo: { value: new Vector4() }
      });
    }
    const pyrNormal = pyramid.level0Texture?.format === RGBAFormat;
    const make = (name, fragmentShader, uniforms, defines = {}) => new ShaderMaterial({
      name, vertexShader: VERTEX, fragmentShader, uniforms, defines,
      depthTest: false, depthWrite: false, toneMapped: false
    });
    this._vis = make('Salt vis', VIS, this.uniforms, pyrNormal ? { SALT_VIS_PYR_NORMAL: 1 } : {});
    this._blurH = make('Salt vis blur h', BLUR, { ...common, saltVisRaw: { value: this.raw.texture } }, { SALT_VIS_AXIS: 'ivec2(1,0)' });
    this._blurV = make('Salt vis blur v', BLUR, { ...common, saltVisRaw: { value: this._blurTmp.texture } }, { SALT_VIS_AXIS: 'ivec2(0,1)' });
    this._resolve = make('Salt vis resolve', RESOLVE, { ...common, saltVisZ: { value: prepass.depthTexture }, saltVisHalf: { value: this.half.texture } });
    this.quad = new FullScreenQuad(null);
    // Uniforms of hooked materials: one shared set, so a ladder step or a view change is a uniform write.
    this.materialUniforms = {
      saltVisMap: { value: this.full.texture },
      saltVisRead: { value: new Vector4(1, 1, 0, 0) },
      saltVisClip: { value: new Vector4(0, 0, 1, 1) },
      saltVisSunDir: { value: new Vector4(0, 1, 0, o.shadowStrength) },
      saltVisSunView: { value: this._sunView },
      saltVisMix: { value: new Vector4(0, o.aoStrength, o.specularStrength, 0) }
    };
    this._materials = new Map();
    this._lens = lens;
    this._lensActive = null;
    this.frames = 0;
    this.disposed = false;
    this._w = this._h = 1;
    this._vw = this._vh = 1;
    this.resize(Math.max(1, prepass.width | 0), Math.max(1, prepass.height | 0));
    if (lens) this.attach(lens);
  }

  get texture() { return this.resolveEnabled ? this.full.texture : this.half.texture; }
  get halfTexture() { return this.half.texture; }
  get materials() { return [this._vis, this._blurH, this._blurV, this._resolve]; }
  get width() { return this._w; }
  get height() { return this._h; }
  get view() { return { x: this._vw, y: this._vh }; }
  /** Video memory of the four RGBA8 targets (raw, blur, half, full). */
  get bytes() { return (this.raw.width * this.raw.height * 3 + this.full.width * this.full.height) * 4; }

  /** Use the depth pyramid of a LensPass: sets lens.pyramidActive while attached. */
  attach(lens) {
    if (!lens || typeof lens !== 'object') throw TypeError('VisBuffer.attach expects a LensPass');
    if (this._lens && this._lens !== lens) this.detach();
    this._lens = lens;
    if (this._lensActive === null) this._lensActive = !!lens.pyramidActive;
    lens.pyramidActive = true;
    return this;
  }
  detach() {
    if (this._lens && this._lensActive !== null) this._lens.pyramidActive = this._lensActive;
    this._lensActive = null;
    this._lens = null;
    return this;
  }

  /** Allocate for a full-resolution size (the ceiling). Resets the view. */
  resize(w, h) {
    if (!(Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0)) throw RangeError('Bad vis buffer size');
    this._w = w; this._h = h;
    this.raw.setSize(half(w), half(h));
    this._blurTmp.setSize(half(w), half(h));
    this.half.setSize(half(w), half(h));
    this.full.setSize(w, h);
    return this.setView(w, h);
  }

  /** Use the lower left w x h of the full-resolution frame. Uniforms, viewports and scissors only. */
  setView(w, h) {
    w = Math.max(1, Math.min(this._w, w | 0));
    h = Math.max(1, Math.min(this._h, h | 0));
    this._vw = w; this._vh = h;
    const hw = half(w), hh = half(h);
    this.saltView.set(w / this._w, h / this._h, w, h);
    this._common.saltVisSize.value.set(hw, hh, w, h);
    corner(this.raw, hw, hh); corner(this._blurTmp, hw, hh); corner(this.half, hw, hh); corner(this.full, w, h);
    this._readUniforms();
    return this;
  }

  // Map gl_FragCoord of the main pass to the texture the materials read, clamped to its written texels.
  _readUniforms() {
    const U = this.materialUniforms, t = this.resolveEnabled ? this.full : this.half;
    const aw = this.resolveEnabled ? this._vw : half(this._vw), ah = this.resolveEnabled ? this._vh : half(this._vh);
    U.saltVisMap.value = t.texture;
    U.saltVisRead.value.set(aw / (this._vw * t.width), ah / (this._vh * t.height), 0, 0);
    U.saltVisClip.value.set(0.5 / t.width, 0.5 / t.height, (aw - 0.5) / t.width, (ah - 0.5) / t.height);
  }

  /** Step the quality ladder: 'high', 'medium' or 'low'. Uniform writes only, never a compile. */
  setQuality(name) {
    const q = VIS_QUALITY[name];
    if (!q) throw RangeError(`VisBuffer quality must be one of ${Object.keys(VIS_QUALITY).join(', ')}`);
    this.quality = name;
    this.uniforms.saltVisAO.value.z = q.slices;
    this.uniforms.saltVisFlags.value.w = q.steps;
    this.uniforms.saltVisContact.value.z = q.contactSteps;
    this.shadows?.setTaps?.(q.blocker, q.filter);
    this.resolveEnabled = q.resolve && this.options.resolve !== false;
    this._readUniforms();
    return this;
  }

  /**
   * Sun direction towards the sun, world space. Once called, the buffer keeps this direction instead of
   * following shadows.direction; setSun(null) goes back to following the shadows.
   */
  setSun(direction) {
    if (direction === null) { this._sunSet = false; return this; }
    if (!direction?.isVector3) throw TypeError('VisBuffer.setSun expects a Vector3');
    this._sunSet = true;
    const x = direction.x, y = direction.y, z = direction.z, l = Math.sqrt(x * x + y * y + z * z);
    if (!(l > 1e-6)) return this;
    // Unchanged directions write nothing; render() copies the direction into the material uniform.
    const s = this.sun;
    if (s.x !== x / l || s.y !== y / l || s.z !== z / l) s.set(x / l, y / l, z / l);
    return this;
  }

  /**
   * Cloud shadow folded into G: a single-channel texture over world xz at altitude (metres), uv = xz * scale +
   * offset, mixed by strength. null turns it off. No extra pass.
   */
  setCloud(texture, { scale = 1 / 4000, offset = [0, 0], altitude = 1500, strength = 1 } = {}) {
    const U = this.uniforms;
    U.saltVisCloud.value = texture ?? this._white;
    U.saltVisCloudMap.value.set(scale, scale, offset[0] ?? 0, offset[1] ?? 0);
    this._cloudLight.w = altitude;
    U.saltVisFlags.value.z = texture ? Math.max(0, Math.min(1, strength)) : 0;
    return this;
  }

  /** Contact shadows on or off (uniform). */
  setContact(on) { this.uniforms.saltVisFlags.value.y = on ? 1 : 0; return this; }

  /**
   * Read the buffer in a MeshStandardMaterial or MeshPhysicalMaterial (1 texture unit under the strict cap):
   * sun direct light x G, indirect diffuse x multi-bounce AO, indirect specular x specular occlusion.
   * Transparent materials are refused: the buffer describes the opaque surface behind them.
   */
  apply(material, options = {}) {
    if (this.disposed) throw Error('VisBuffer was disposed');
    if (!material?.isMeshStandardMaterial) throw TypeError('VisBuffer.apply expects a MeshStandardMaterial or MeshPhysicalMaterial');
    if (material.transparent || material.transmission > 0) throw TypeError('VisBuffer.apply: transparent materials cannot read the opaque visibility buffer');
    const known = this._materials.get(material);
    if (known) return known;
    const restore = snapshotUnits(material, UNIT_KEY);
    claimUnits(material, 1, UNIT_KEY, options);
    let hook;
    try {
      hook = hookMaterial(material, MAT_ID, patch => patch.uniforms(this.materialUniforms)
        .fragment('lights_physical_pars_fragment', MAT_PARS)
        .fragment('lights_physical_fragment', MAT_MAIN));
    } catch (error) { restore(); throw error; }
    const handle = {
      material, id: MAT_ID,
      get active() { return hook.active; },
      // Only the live handle gives its unit back: a stale or repeated remove() changes nothing.
      remove: () => {
        if (this._materials.get(material) !== handle) return false;
        this._materials.delete(material);
        removeTextureUnits(material, UNIT_KEY);
        return hook.remove();
      }
    };
    this._materials.set(material, handle);
    return handle;
  }
  /** Hooked materials. */
  get applied() { return [...this._materials.keys()]; }

  /**
   * Turn reading off in hooked materials (visibility 1) for draws whose pixels are not the main view, such
   * as planar reflections or cube captures, and back on. Uniform write only.
   */
  suspend() { this.materialUniforms.saltVisMix.value.x = 0; return this; }
  resume() { this.materialUniforms.saltVisMix.value.x = this.enabled && this.frames > 0 ? 1 : 0; return this; }

  /**
   * Draw the buffer for the main camera after the prepass and the pyramid update. Returns false while
   * disabled. The camera must be the one that drew the prepass, jitter included.
   */
  render(camera) {
    if (this.disposed) throw Error('VisBuffer was disposed');
    if (!this.enabled || this.pyramid.enabled === false || this.renderer.getContext?.()?.isContextLost?.()) {
      this.materialUniforms.saltVisMix.value.x = 0;
      return false;
    }
    if (!this._sunSet && this.shadows?.direction?.isVector3) this.sun.copy(this.shadows.direction);
    const U = this.uniforms, C = this._common, e = camera.projectionMatrix.elements, ortho = !!camera.isOrthographicCamera;
    if (ortho) C.saltVisProj.value.set(1 / e[0], 1 / e[5], -e[12], -e[13]);
    else C.saltVisProj.value.set(1 / e[0], 1 / e[5], e[8], e[9]);
    C.saltVisCam.value.set(ortho ? 1 : 0, camera.far * 0.999, 0, 0);
    U.saltVisWorld.value.copy(camera.matrixWorld);
    this._sunView.copy(this.sun).transformDirection(camera.matrixWorldInverse);
    this._cloudLight.x = this.sun.x; this._cloudLight.y = this.sun.y; this._cloudLight.z = this.sun.z;
    this.materialUniforms.saltVisSunDir.value.set(this.sun.x, this.sun.y, this.sun.z, this.materialUniforms.saltVisSunDir.value.w);
    const r = this.renderer, quad = this.quad;
    const old = r.getRenderTarget(), face = r.getActiveCubeFace(), mip = r.getActiveMipmapLevel(), auto = r.autoClear;
    r.autoClear = false;
    try {
      r.setRenderTarget(this.raw); quad.material = this._vis; quad.render(r);
      r.setRenderTarget(this._blurTmp); quad.material = this._blurH; quad.render(r);
      r.setRenderTarget(this.half); quad.material = this._blurV; quad.render(r);
      if (this.resolveEnabled) { r.setRenderTarget(this.full); quad.material = this._resolve; quad.render(r); }
    } finally {
      r.autoClear = auto;
      r.setRenderTarget(old, face, mip);
    }
    this.frames++;
    this.materialUniforms.saltVisMix.value.x = 1;
    return true;
  }

  report() {
    return {
      enabled: this.enabled, quality: this.quality, resolve: this.resolveEnabled, frames: this.frames,
      width: this._w, height: this._h, viewWidth: this._vw, viewHeight: this._vh,
      half: [this.half.width, this.half.height], materials: this._materials.size, bytes: this.bytes,
      pyramidActive: this._lens ? !!this._lens.pyramidActive : null
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const handle of [...this._materials.values()]) handle.remove();
    this.detach();
    this.raw.dispose(); this._blurTmp.dispose(); this.half.dispose(); this.full.dispose();
    for (const m of this.materials) m.dispose();
    this._white.dispose();
    this.quad.material = null;
  }
}

/** Build the half-resolution visibility buffer from a prepass and a depth pyramid. */
export function createVisBuffer(renderer, options) {
  return new VisBuffer(renderer, options);
}
