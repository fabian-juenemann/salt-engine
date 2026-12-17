// Half-size ambient occlusion and contact shadows for LensPass. Salt's own code.
// The obscurance estimator follows the published Alchemy and Scalable Ambient
// Obscurance papers (McGuire et al. 2011 and 2012). Normals from depth, the
// depth-aware blur and the 2x2 upsample follow ideas of N8AO (CC0) and XeGTAO
// (MIT); no code was copied from either.
import {VIEW_GLSL,viewTarget} from './view-rect.js';
import {WebGLRenderTarget,NearestFilter,FloatType,HalfFloatType,RedFormat,RGBAFormat,Vector2,Vector3,Vector4} from 'three';

const u=value=>({value});
export const AO_DEFAULTS=Object.freeze({radius:.6,intensity:1,bias:.08});
export const CONTACT_DEFAULTS=Object.freeze({strength:.7,length:.3});

// Half-size linear depth along the view axis: the nearest of each 2x2 block,
// so thin foreground objects survive. Zero marks the sky.
const depth=`
varying vec2 vUV;
${VIEW_GLSL}
uniform sampler2D sceneZ;
uniform vec4 lens;
void main(){
  ivec2 size=SV_SIZE(sceneZ),p=min(ivec2(gl_FragCoord.xy)*2,size-1),q=min(p+1,size-1);
  float raw=min(min(texelFetch(sceneZ,p,0).r,texelFetch(sceneZ,ivec2(q.x,p.y),0).r),
    min(texelFetch(sceneZ,ivec2(p.x,q.y),0).r,texelFetch(sceneZ,q,0).r));
  gl_FragColor=vec4(raw<1.?1./max(1.e-7,mix(lens.z,lens.w,raw)):0.,0.,0.,1.);
}`;

// One pass for both terms. Red: ambient visibility. Green: contact shadow
// visibility towards the sun. Blue: linear depth for the blur and upsample.
const occlusion=`
varying vec2 vUV;
${VIEW_GLSL}
uniform sampler2D aoDepth;
uniform vec2 aoPixel;
uniform vec4 aoView,aoShape,aoContact;
uniform vec3 aoSun;
float depthAt(ivec2 p){return texelFetch(aoDepth,clamp(p,ivec2(0),SV_SIZE(aoDepth)-1),0).r;}
float solid(float d){return d>0.?d:1.e6;}
// View-space point from NDC and distance. aoView holds 1/P00, 1/P11, P02, P12
// of the projection that drew the depth, including the temporal jitter.
vec3 viewAt(vec2 ndc,float d){return vec3((ndc+aoView.zw)*aoView.xy*d,-d);}
vec2 ndcOf(vec3 p){return p.xy/(-p.z*aoView.xy)-aoView.zw;}
vec3 pointAt(ivec2 p,float d){return viewAt((vec2(p)+.5)*aoPixel*2.-1.,d);}
void main(){
  ivec2 ij=ivec2(gl_FragCoord.xy);
  float d=depthAt(ij);
  if(d<=0.){gl_FragColor=vec4(1.,1.,0.,1.);return;}
  vec3 P=pointAt(ij,d);
  // Normal from the flatter one-sided difference on each axis.
  float l=solid(depthAt(ij-ivec2(1,0))),r=solid(depthAt(ij+ivec2(1,0)));
  float b=solid(depthAt(ij-ivec2(0,1))),t=solid(depthAt(ij+ivec2(0,1)));
  vec3 dx=abs(r-d)<abs(l-d)?pointAt(ij+ivec2(1,0),r)-P:P-pointAt(ij-ivec2(1,0),l);
  vec3 dy=abs(t-d)<abs(b-d)?pointAt(ij+ivec2(0,1),t)-P:P-pointAt(ij-ivec2(0,1),b);
  vec3 n=cross(dx,dy);
  n=dot(n,n)>1.e-20?normalize(n):-normalize(P);
  // A 4x4 interleaved pattern. The 5x5 tent of the blur pass weighs every
  // one of its 16 phases equally, so flat regions come out free of noise.
  int cell=(ij.x&3)*4+(ij.y&3);
  float spin=fract(float(cell)*.4375);
  float jitter=fract(float(cell)*.618034+.5);
  float ao=1.;
  if(aoShape.w>0.){
    float radius=aoShape.x,r2=radius*radius;
    // Projected radius in half-size pixels, capped to keep the taps in cache.
    float px=min(48.,.5*radius/(d*aoView.y*aoPixel.y));
    if(px>=1.){
      float sum=0.;
      for(int i=0;i<AO_SAMPLES;i++){
        float a=6.2831853*spin+2.3999632*float(i);
        vec2 off=vec2(cos(a),sin(a))*(px*(float(i)+jitter)/float(AO_SAMPLES));
        ivec2 q=ij+ivec2(floor(off+.5));
        float dq=depthAt(q);
        if(q==ij||dq<=0.)continue;
        vec3 v=pointAt(q,dq)-P;
        float vv=dot(v,v);
        // Cosine to the surface above the bias, faded out at the radius.
        sum+=max(0.,1.-vv/r2)*max(0.,dot(v,n)*inversesqrt(vv+1.e-8*r2)-aoShape.z);
      }
      ao=clamp(1.-1.5*aoShape.y*sum/float(AO_SAMPLES),0.,1.);
    }
  }
  float contact=1.;
  float facing=dot(n,aoSun);
  if(aoContact.z>0.&&facing>0.){
    // March a short ray towards the sun through the half-size depth. A hit
    // lies behind the stored surface by less than an assumed thickness.
    vec3 stride=aoSun*(aoContact.y/float(CONTACT_STEPS));
    vec3 ray=P+n*(.004*d)+stride*jitter;
    float thick=.6*aoContact.y+.015*d,hit=0.;
    for(int i=0;i<CONTACT_STEPS;i++){
      ray+=stride;
      if(ray.z>-1.e-4)break;
      vec2 uv=ndcOf(ray)*.5+.5;
      if(uv.x<0.||uv.y<0.||uv.x>=1.||uv.y>=1.)break;
      float ds=depthAt(ivec2(uv/aoPixel));
      float behind=-ray.z-ds;
      if(ds>0.&&behind>.002*d+.01&&behind<thick){hit=1.-.5*float(i)/float(CONTACT_STEPS);break;}
    }
    contact=1.-aoContact.x*hit*smoothstep(0.,.15,facing);
  }
  gl_FragColor=vec4(ao,contact,d,1.);
}`;

// One depth-aware 5x5 tent: weights .5,1,1,1,.5 per axis.
const blur=`
varying vec2 vUV;
${VIEW_GLSL}
uniform sampler2D aoRaw;
void main(){
  ivec2 ij=ivec2(gl_FragCoord.xy),size=SV_SIZE(aoRaw);
  float d=texelFetch(aoRaw,ij,0).b;
  if(d<=0.){gl_FragColor=vec4(1.,1.,0.,1.);return;}
  vec2 sum=vec2(0.);float weights=0.;
  for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){
    vec4 s=texelFetch(aoRaw,clamp(ij+ivec2(x,y),ivec2(0),size-1),0);
    float w=(abs(x)==2?.5:1.)*(abs(y)==2?.5:1.)*max(0.,1.-abs(s.b-d)/(.04*d));
    sum+=s.rg*w;weights+=w;
  }
  gl_FragColor=vec4(sum/max(weights,1.e-4),d,1.);
}`;

/** GLSL for the final pass: depth-aware 2x2 upsample, returns (ambient, contact) visibility. */
export const OCCLUSION_GLSL=`
${VIEW_GLSL}
uniform sampler2D lensOcclusion;
uniform vec2 lensOcclusionMix;
uniform float lensAoProtect;
vec2 occlusionAt(vec2 uv,float z){
  ivec2 size=SV_SIZE(lensOcclusion);
  vec2 pos=uv*vec2(size)-.5,f=fract(pos);
  ivec2 base=ivec2(floor(pos));
  vec2 sum=vec2(0.),nearest=vec2(1.);float weights=0.,best=1.e9;
  for(int j=0;j<2;j++)for(int i=0;i<2;i++){
    ivec2 k=ivec2(i,j);
    vec4 s=texelFetch(lensOcclusion,clamp(base+k,ivec2(0),size-1),0);
    vec2 w=mix(1.-f,f,vec2(k));
    float gap=abs(s.b-z);
    if(gap<best){best=gap;nearest=s.rg;}
    float weight=w.x*w.y*max(0.,1.-gap/(.03*z));
    sum+=s.rg*weight;weights+=weight;
  }
  return weights>.001?sum/weights:nearest;
}
`;

function half(type,format){
  const t=new WebGLRenderTarget(1,1,{depthBuffer:false,stencilBuffer:false,type,format,
    minFilter:NearestFilter,magFilter:NearestFilter,generateMipmaps:false});
  return t
}

/**
 * Three half-size passes owned by a LensPass: depth, occlusion with contact
 * shadows, blur. Materials exist from the start so warmup can compile them.
 * Targets appear on the first render and stay until dispose.
 */
export class AmbientOcclusion{
  constructor(lens,shader){
    const L=lens.uniforms;
    this.lens=lens;
    this.uniforms={aoDepth:u(null),aoRaw:u(null),aoPixel:u(new Vector2(1,1)),aoView:u(new Vector4(1,1,0,0)),
      aoShape:u(new Vector4()),aoContact:u(new Vector4()),aoSun:u(new Vector3(0,1,0))};
    if(L.saltView)this.uniforms.saltView=L.saltView;
    this.depthMaterial=shader('Salt occlusion depth',depth,L.saltView?{sceneZ:L.sceneZ,lens:L.lens,saltView:L.saltView}:{sceneZ:L.sceneZ,lens:L.lens},{});
    this.material=shader('Salt occlusion',occlusion,this.uniforms,{AO_SAMPLES:8,CONTACT_STEPS:7});
    this.blurMaterial=shader('Salt occlusion blur',blur,this.uniforms,{});
    this.targets=null;this.width=1;this.height=1;this.view=null
  }
  get materials(){return [this.depthMaterial,this.material,this.blurMaterial]}
  /** Image storage of the three half-size targets. Zero before the first render. */
  get bytes(){
    if(!this.targets)return 0;
    const {width:w,height:h}=this.targets[0];
    return w*h*(4+8+8)
  }
  resize(w,h){
    this.width=w;this.height=h;
    this.uniforms.aoPixel.value.set(2/w,2/h);
    if(this.targets)for(const t of this.targets)t.setSize(Math.ceil(w/2),Math.ceil(h/2));
    if(this.view)this.setView(this.view)
  }
  // Subrect view {x, y, kx, ky}: active size and active/allocated scale. null restores the full targets.
  setView(view){
    this.view=view;
    const w=view?view.x:this.width,h=view?view.y:this.height;
    this.uniforms.aoPixel.value.set(2/w,2/h);
    if(this.targets)for(const t of this.targets)viewTarget(t,view?view.kx:1,view?view.ky:1)
  }
  /** Draw the three passes and return the half-size (ambient, contact, depth) texture. */
  render(screen,{projection,view,sun,ao,contact}){
    if(!this.targets){
      this.targets=[half(FloatType,RedFormat),half(HalfFloatType,RGBAFormat),half(HalfFloatType,RGBAFormat)];
      this.targets[0].texture.name='Salt half-size depth';
      this.targets[1].texture.name='Salt raw occlusion';
      this.targets[2].texture.name='Salt occlusion';
      this.resize(this.width,this.height)
    }
    const [low,raw,soft]=this.targets,U=this.uniforms,e=projection.elements;
    U.aoView.value.set(1/e[0],1/e[5],e[8],e[9]);
    U.aoShape.value.set(ao.radius,ao.intensity,ao.bias,ao.enabled?1:0);
    U.aoContact.value.set(contact.strength,contact.length,contact.enabled?1:0,0);
    U.aoSun.value.copy(sun).transformDirection(view);
    screen(this.depthMaterial,low);
    U.aoDepth.value=low.texture;
    screen(this.material,raw);
    U.aoRaw.value=raw.texture;
    screen(this.blurMaterial,soft);
    return soft.texture
  }
  dispose(){
    for(const t of this.targets??[])t.dispose();
    this.targets=null;
    for(const m of this.materials)m.dispose()
  }
}
