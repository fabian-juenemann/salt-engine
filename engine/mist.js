import {Vector2,Vector4} from 'three';
import {cloudMap} from './clouds.js';
import {VIEW_GLSL} from './view-rect.js';

// LensPass provides the opaque scene depth, the inverse view-projection
// including the current temporal sample, and the camera's world position.
// Intersect the actual ray with the slab before marching so a long view
// over water and a steep glance at the ground spend the same sample budget.
const shader=`
${VIEW_GLSL}
uniform sampler2D sceneZ,mistTile;
uniform mat4 invViewProj;
uniform vec3 eyePos,saltSun,saltEnergy,saltAir,saltHorizon;
uniform vec4 mistBox,mistOptics;
uniform vec2 mistOffset;
uniform float rayBudget;
#ifdef MIST_SHADOWS
uniform mat4 saltShadowVP;
precision highp sampler2DShadow;
uniform sampler2DShadow saltDepth;
uniform float saltShadowPower;
#endif
varying vec2 vUV;

void main(){
  gl_FragColor=vec4(0.,0.,0.,1.);
  // Subrect resolution: the depth of this frame fills only the lower left corner of sceneZ.
  float z=textureLod(sceneZ,SV_CLAMP(sceneZ,vUV),0.).r;
  vec4 h=invViewProj*vec4(vUV*2.-1.,z*2.-1.,1.);
  vec3 ray=h.xyz/max(.000001,h.w)-eyePos;
  float reach=length(ray);
  if(reach<=mistBox.z)return;
  ray/=reach;
  float invY=abs(ray.y)<.00001?(ray.y<0.?-100000.:100000.):1./ray.y;
  vec2 hit=(vec2(mistBox.x,mistBox.x+mistBox.y)-eyePos.y)*invY;
  float begin=max(mistBox.z,min(hit.x,hit.y));
  float end=min(min(reach,mistBox.w),max(hit.x,hit.y));
  if(begin>=end)return;

  float stride=(end-begin)/float(MIST_STEPS);
  float mu=max(0.,dot(ray,saltSun));
  float phase=1./(1.+23.*(1.-mu));
  float heightScale=1./mistBox.y;
  float scatter=0.,sun=0.,shafts=mistOptics.y*rayBudget;
  float inverseSunY=1./max(.095,saltSun.y);
  vec2 lean=saltSun.xz*inverseSunY;
  // Midpoints, with a small stationary offset to suppress coherent bands.
  float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
  float distanceAlong=begin+(.35+.3*jitter)*stride;
  for(int i=0;i<MIST_STEPS;i++){
    vec3 p=eyePos+ray*distanceAlong;
    float height=(p.y-mistBox.x)*heightScale;
    vec2 uv=p.xz*mistOptics.z-mistOffset;
    vec3 bank=textureLod(mistTile,uv+vec2(.006,-.013)*height,0.).rgb;
    // The thin turbulent cap and the denser ground layer blow together.
    float falloff=max(0.,1.-height);
    float billow=bank.r+.25*bank.g+.13*bank.b;
    float layer=smoothstep(.35,.91,billow-height*.5);
    float cloud=(.077+1.24*layer)*falloff*falloff;
    float edge=smoothstep(0.,.19,(distanceAlong-mistBox.z)/(mistBox.w-mistBox.z));
    float density=cloud*edge;
    float lit=1.;
    if(shafts>0.){
      // Project the same drifting field along the solar direction so every
      // point on a light ray samples the same break in the overlying haze.
      vec2 at=(p.xz-(p.y-mistBox.x)*lean)*mistOptics.z;
      vec2 bands=textureLod(mistTile,at*.73-mistOffset,0.).rg;
      lit=smoothstep(.38,.66,bands.x+.19*(bands.y-.5));
      #ifdef MIST_SHADOWS
        vec3 q=(saltShadowVP*vec4(p,1.)).xyz*.5+.5;
        vec3 edge3=abs(q-.5);
        float extent=max(max(edge3.x,edge3.y),edge3.z);
        // Read every step with explicit zero gradients. A derivative inside a
        // branch of this loop is undefined, and D3D compilers warn about it.
        float shade=textureGrad(saltDepth,vec3(clamp(q.xy,0.,1.),clamp(q.z-.0005,0.,1.)),vec2(0.),vec2(0.));
        lit*=mix(1.,shade,(1.-smoothstep(.42,.5,extent))*saltShadowPower);
      #endif
    }
    scatter+=density;
    sun+=density*lit;
    distanceAlong+=stride;
  }
  float depth=scatter*stride*mistOptics.x;
  float opacity=1.-exp(-depth);
  float visibility=sun/max(scatter,.00001);
  vec3 cold=mix(saltAir,saltHorizon,.24)*mistOptics.w;
  vec3 warm=saltEnergy*(.035+.39*phase+.61*phase*phase);
  vec3 radiance=cold+warm*mix(1.,.11+1.55*visibility,shafts);
  gl_FragColor=vec4(radiance*(opacity*HDR_ENCODE),1.-opacity);
}`;

const slot=value=>({value});
const wrap=x=>x-Math.floor(x);
const finite=v=>Number.isFinite(v);

/** A wind-driven layer of low mist for LensPass. Distances are in metres. */
export class MistLayer{
  constructor({lighting,map,steps=10,floor=0,height=3,start=.4,range=48,density=.071,
    shafts=.68,tile=48,ambient=1,shadow=true}={}){
    const u=lighting?.uniforms;
    if(!u?.saltSun||!u.saltAir||!u.saltEnergy||!u.saltHorizon)throw TypeError('Expected Lighting');
    if(!Number.isInteger(steps)||steps<2||steps>48)throw RangeError('Mist samples must be 2..48');
    if(![floor,height,start,range,density,shafts,tile,ambient].every(finite)||height<=0||
      start<0||start>=range||density<0||shafts<0||shafts>1||tile<=0||ambient<0)
      throw RangeError('Invalid mist bounds or optics');
    this.shader=shader;
    this.defines={MIST_STEPS:steps};
    this.box=new Vector4(floor,height,start,range);
    this.optics=new Vector4(density,shafts,1/tile,ambient);
    this.offset=new Vector2();
    this.map=map??cloudMap(128);
    this.ownsMap=map==null;
    this.enabled=true;
    this.disposed=false;
    const uniforms=this.uniforms={mistBox:slot(this.box),mistOptics:slot(this.optics),mistOffset:slot(this.offset),rayBudget:slot(1),
      mistTile:slot(this.map),saltSun:u.saltSun,saltAir:u.saltAir,saltHorizon:u.saltHorizon,saltEnergy:u.saltEnergy};
    if(shadow&&u.saltDepth&&u.saltShadowVP&&u.saltShadowPower){
      this.defines.MIST_SHADOWS=1;
      uniforms.saltDepth=u.saltDepth;uniforms.saltShadowVP=u.saltShadowVP;uniforms.saltShadowPower=u.saltShadowPower
    }
  }
  get active(){return this.enabled&&!this.disposed&&this.optics.x>0}
  update(dt,wind){
    if(this.disposed)return this;
    const d=dt*this.optics.z,x=d*(wind?.x??0),y=d*(wind?.z??0);
    if(!(dt>=0&&finite(x)&&finite(y)))throw RangeError('Invalid mist step');
    this.offset.set(wrap(this.offset.x+x),wrap(this.offset.y+y));
    return this
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    if(this.ownsMap)this.map.dispose()
  }
}
