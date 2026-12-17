import {
  Box3,DepthTexture,DoubleSide,Frustum,Matrix4,Mesh,Plane,PlaneGeometry,ShaderMaterial,
  UnsignedIntType,Vector3,Vector4
} from 'three';
import {ViewTarget,clipProjection,mirrorTransform} from './planar.js';
import {WaterWaves} from './caustics.js';
import {outputGLSL} from './lighting.js';

const slot=value=>({value});
const waterMedium=`
uniform vec3 wetAbsorption,wetScatter;
vec3 waterPath(vec3 radiance,float pathLength,float gain){
  return mix(wetScatter*gain,radiance,exp(-wetAbsorption*pathLength));
}
`;
const direct=waterMedium+`
uniform vec3 directWater;
float submergedFraction(float y){
  float a=directWater.x,b=directWater.y-y;
  return clamp(max(a,b)/max(abs(a-b),.000001),0.,1.);
}
`;
const vertex=`
varying vec3 waterPoint;
varying vec4 waterWave;
void main(){
  waterPoint=(modelMatrix*vec4(position,1.)).xyz;
  waterWave=saltWave(waterPoint.xz);
  waterPoint.y+=waterWave.z;
  gl_Position=projectionMatrix*viewMatrix*vec4(waterPoint,1.);
}`;

// Ray split and bounded pool from Evan Wallace's WebGL Water renderer (MIT).
// Instead of procedural lookup walls, project both hit points into clipped
// captures. The depth at a nearer surface can shorten the optical path.
const fragment=waterMedium+`
varying vec3 waterPoint;
varying vec4 waterWave;
uniform vec3 waterMin,waterMax,roomMin,roomMax;
uniform mat4 wetVP,dryVP,wetInv,dryInv;
uniform sampler2D wetView,dryView,wetDepth,dryDepth;
uniform float waterIOR,saltExposure,airReady,subReady,mirrorMargin;

float exitLength(vec3 P,vec3 D,vec3 lo,vec3 hi){
  vec3 wall=mix(lo,hi,step(vec3(0.),D));
  vec3 d=(wall-P)*sign(D)/max(abs(D),vec3(.000001));
  // A boolean select avoids ANGLE rounding every metre-scale exit to 1/16 m.
  d=mix(d,vec3(1e6),lessThan(abs(D),vec3(.000001)));
  return max(.0,min(d.x,min(d.y,d.z)));
}
vec2 projected(vec4 entry,vec4 ray,float t){
  vec4 a=entry+ray*t;
  // A tilted crest can send a ray behind the capture. Fall back gradually
  // to the undisturbed planar projection instead of sampling a clamp streak.
  vec2 uv=a.xy/max(a.w,.00001);
  float e=max(abs(uv.x),abs(uv.y));
  if(e>.94||a.w<=0.){
    float k=smoothstep(.0,.012,a.w)*(1.-smoothstep(.94,1.12,e));
    uv=mix(entry.xy/max(entry.w,.00001),uv,k);
  }
  return .5+.5*clamp(uv,vec2(-.9999),vec2(.9999));
}
#ifdef SALT_DEPTH_RAY
bool refineHit(sampler2D depthTex,mat4 inv,vec4 start,vec4 ray,vec3 P,vec3 D,
               vec2 uv,inout float t,out vec2 trial){
  trial=uv;
  float z=textureLod(depthTex,uv,0.).x;
  if(z>=.999999)return false;
  vec4 h=inv*vec4(vec3(uv,z)*2.-1.,1.);
  if(h.w<.000001)return false;
  vec3 delta=h.xyz/h.w-P;
  float pitch=abs(D.y);
  float b=mix(dot(delta,D),delta.y*sign(D.y)/max(pitch,.00001),smoothstep(.32,.54,pitch));
  // The crossing has to be in the requested medium, in front of this wall.
  if(b<=.001||b>=t-.018||delta.y*D.y<-.00001)return false;
  vec2 hit=projected(start,ray,b);
  float z2=textureLod(depthTex,hit,0.).x;
  // A rejected foreground sample must not appear twice as the backdrop.
  // Only accept the substitute if it lies behind the obstruction.
  if(z2>z)trial=hit;
  if(z2>=.999999)return false;
  vec4 h2=inv*vec4(vec3(hit,z2)*2.-1.,1.);
  if(h2.w<.000001)return false;
  vec3 r=h2.xyz/h2.w-P-D*b;
  if(dot(r,r)>.0025+.0004*b*b)return false;
  t=b;trial=hit;return true;
}
#endif
vec3 readHit(sampler2D image,sampler2D depthTex,mat4 vp,mat4 inv,vec3 P,vec3 D,inout float t,bool search){
  vec4 start=vp*vec4(P,1.),ray=vp*vec4(D,0.);
  // Keep the mirror's bilinear footprint inside the oblique clip near grazing incidence.
  // Offset only the lookup, leaving optical path length and the refracted ray intact.
  if(mirrorMargin*D.y>0.){
    float s=sign(D.y);
    float inset=(start.w+ray.w*t)*abs(mirrorMargin);
    start+=vp[1]*(s*max(.0,inset-s*(P.y+D.y*t-waterMax.y)));
  }
  vec2 uv=projected(start,ray,t);
  #ifdef SALT_DEPTH_RAY
    vec2 hit=uv;
    // A small object suspended midway to the bottom can be completely
    // missed by the endpoint projection. Test the nearer crossing first.
    bool found=false;
    if(search){
      vec2 mid=projected(start,ray,.5*t);
      found=refineHit(depthTex,inv,start,ray,P,D,mid,t,hit);
    }
    if(!found)refineHit(depthTex,inv,start,ray,P,D,uv,t,hit);
    uv=hit;
  #endif
  return textureLod(image,uv,0.).rgb;
}
void main(){
  vec3 P=waterPoint,V=P-cameraPosition;
  float eyeDistance=length(V);
  V/=max(.000001,eyeDistance);
  bool submerged=!gl_FrontFacing;
  vec3 N=normalize(vec3(waterWave.x,1.,waterWave.y));
  N*=submerged?-1.:1.;
  float c=clamp(-dot(V,N),0.,1.);
  float eta=submerged?waterIOR:1./waterIOR;
  float k=1.-eta*eta*(1.-c*c);
  vec3 R=reflect(V,N);
  vec3 T=vec3(0.);
  float fresnel=1.;
  if(k>0.){
    float g=sqrt(k);
    T=eta*V+(eta*c-g)*N;
    // Unpolarised Fresnel power. No refraction lookup on the far side of
    // the critical angle, including exactly at the tangent.
    float s=(eta*c-g)/max(.000001,eta*c+g);
    float p=(eta*g-c)/max(.000001,eta*g+c);
    fresnel=.5*(s*s+p*p);
  }
  vec3 down=submerged?R:T,up=submerged?T:R;
  float skyMix=submerged?1.-fresnel:fresnel;
  vec3 L=vec3(0.);
  if(skyMix<1.&&subReady>.5){
    down.y=-max(.000001,abs(down.y));
    float t=exitLength(P,down,waterMin,waterMax);
    vec3 incoming=readHit(wetView,wetDepth,wetVP,wetInv,P,down,t,!submerged);
    L=(1.-skyMix)*waterPath(incoming,t,saltExposure);
  }
  if(skyMix>0.&&airReady>.5){
    up.y=max(.000001,abs(up.y));
    float t=exitLength(P,up,roomMin,roomMax);
    L+=skyMix*readHit(dryView,dryDepth,dryVP,dryInv,P,up,t,false);
  }
  if(submerged)L=waterPath(L,eyeDistance,saltExposure);
  gl_FragColor=vec4(max(L,vec3(0.)),1.);
  `+outputGLSL+`
}`;

function rect(b){
  return b?.length===4&&b.every(Number.isFinite)&&b[0]<b[2]&&b[1]<b[3]
}
function positive(a){
  return a?.length===3&&a.every(k=>Number.isFinite(k)&&k>=0)
}
function target(o,depth){
  const v=new ViewTarget({...o,mips:false});
  if(depth)v.target.depthTexture=new DepthTexture(v.target.width,v.target.height,UnsignedIntType);
  v.inverse=new Matrix4();
  return v
}
const identity=new Matrix4();
export class WaterSurface{
  constructor(lighting,{waves=new WaterWaves(),level=0,bounds=[-4,-7.5,4,7.5],depth=2.35,
    room=bounds,ceiling=8,airClearance=0,ior=1.333,absorption=[.32,.095,.045],scatter=[.016,.138,.17],
    width=640,height=360,wetWidth=width,wetHeight=height,grid=152,overscan=1.14,
    hdr=false,depthCorrection=true,exclude=[],airLayers,subLayers,maxBytes=32*1024*1024}={}){
    if(!rect(bounds)||!rect(room)||room[0]>bounds[0]||room[1]>bounds[1]||room[2]<bounds[2]||room[3]<bounds[3]||
      !Number.isFinite(level+depth+ceiling+ior+overscan+airClearance)||airClearance<0||airClearance>=ceiling||!(depth>0&&ceiling>0&&ior>1&&ior<4&&overscan>=1&&overscan<=4)||
      !positive(absorption)||!positive(scatter)||!Number.isInteger(grid)||grid<1||grid>1024)
      throw RangeError('Bad water dimensions or optics');
    if(!lighting?.uniforms?.saltExposure||!waves?.uniforms)throw TypeError('Water needs Lighting and WaterWaves');
    const [x,z,r,b]=bounds,w=r-x,h=b-z,dx=Math.max(1,Math.round(grid*w/Math.max(w,h))),
      dz=Math.max(1,Math.round(grid*h/Math.max(w,h)));
    const n=(dx+1)*(dz+1),indices=dx*dz*6*(n>65535?4:2);
    this.bytes=(width*height+wetWidth*wetHeight)*(hdr?12:8)+n*12+indices;
    if(![width,height,wetWidth,wetHeight].every(v=>Number.isInteger(v)&&v>0&&v<=8192)||
      !(this.bytes<=maxBytes))throw RangeError('Bad water target size or exceeded memory budget');
    this.waves=waves;this.ior=ior;this.level=level;this.depth=depth;this.overscan=overscan;
    this.bounds=[...bounds];this.room=[...room];this.ceiling=ceiling;this.airClearance=airClearance;
    this.absorption=new Vector3(...absorption);this.scatter=new Vector3(...scatter);
    const dry=this.dry=target({width,height,hdr,layers:airLayers},depthCorrection);
    const wet=this.wet=target({width:wetWidth,height:wetHeight,hdr,layers:subLayers},depthCorrection);
    this.eye=new Vector3();this.sample=new Vector4();
    this.plane=new Plane(new Vector3(0,1,0),-level);this.transform=mirrorTransform(this.plane);
    this.clip=new Plane();this.mirror=new Matrix4();
    this.sceneUniforms={wetAbsorption:slot(this.absorption),wetScatter:slot(this.scatter),directWater:slot(new Vector3(0,level,0))};
    const uniforms=this.uniforms={...waves.uniforms,...this.sceneUniforms,waterIOR:slot(ior),
      saltExposure:lighting.uniforms.saltExposure,airReady:slot(0),subReady:slot(0),mirrorMargin:slot(0),
      wetView:slot(wet.target.texture),wetDepth:slot(wet.target.depthTexture),wetVP:slot(wet.vp),wetInv:slot(wet.inverse),
      dryView:slot(dry.target.texture),dryDepth:slot(dry.target.depthTexture),dryVP:slot(dry.vp),dryInv:slot(dry.inverse),
      waterMin:slot(new Vector3(x,level-depth,z)),waterMax:slot(new Vector3(r,level,b)),
      roomMin:slot(new Vector3(room[0],level,room[1])),roomMax:slot(new Vector3(room[2],level+ceiling,room[3]))};
    const material=new ShaderMaterial({name:'Salt two-sided water',uniforms,side:DoubleSide,
      defines:depthCorrection?{SALT_DEPTH_RAY:1}:{},vertexShader:waves.header+vertex,fragmentShader:fragment});
    const geo=new PlaneGeometry(w,h,dx,dz).rotateX(-Math.PI*.5);
    // Normals and UVs are reconstructed from the common wave field.
    geo.deleteAttribute('normal');geo.deleteAttribute('uv');
    geo.computeBoundingSphere();geo.boundingSphere.radius+=waves.amplitude+(waves.ripples?.heightRange||0);
    const band=waves.amplitude+(waves.ripples?.heightRange||0)+.002;
    this.aabb=new Box3(new Vector3(x,level-band,z),new Vector3(r,level+band,b));
    this.frustum=new Frustum();this.project=new Matrix4();
    this.mesh=new Mesh(geo,material);this.mesh.position.set(x+w*.5,level,z+h*.5);
    this.mesh.name='Salt water';this.mesh.renderOrder=2;
    this.exclude(this.mesh,...exclude);this.underwater=false;this.busy=false;this.closed=false
  }
  exclude(...objects){this.dry.exclude(...objects);this.wet.exclude(...objects);return this}
  invalidate(){this.dry.invalidate();this.wet.invalidate();return this}
  surface(options={}){
    return {...options,uniforms:{...options.uniforms,...this.sceneUniforms},
      fragmentHeader:direct+(options.fragmentHeader||''),
      medium:(options.medium||'')+'\nif(directWater.z>0.)color=waterPath(color,dist*submergedFraction(P.y),1.);\n'}
  }
  _reflect(view,camera,sign){
    const y=this.level,plane=this.clip;
    plane.normal.set(0,sign,0);plane.constant=-sign*y;
    // Keep an invertible oblique near plane even at the exact crossing.
    const m=this.mirror.copy(this.transform);
    m.elements[13]-=sign*Math.max(0,.004-sign*(this.eye.y-y));
    const a=view.prepare(camera,m,true),e=a.projectionMatrix.elements;
    const k=1/this.overscan;
    e[0]*=k;e[5]*=k;e[8]*=k;e[9]*=k;
    // Project the vertical texel footprint onto both image axes. A portrait
    // sub-camera can be the mirror after diving, even in a landscape window.
    const sx=Math.max(.1,Math.abs(e[0]))*view.target.width,sy=Math.max(.1,Math.abs(e[5]))*view.target.height;
    const basis=a.matrixWorld.elements,up=Math.hypot(basis[1],basis[5]);
    const pitch=up<1e-5?1/Math.min(sx,sy):Math.hypot(basis[1]/sx,basis[5]/sy)/up;
    this.uniforms.mirrorMargin.value=sign*3.2*pitch;
    return clipProjection(a,plane,0)
  }
  _transmit(view,camera,sign){
    const air=sign===1,[x,z,r,b]=air?this.room:this.bounds;
    const w=r-x,h=b-z,reach=air?this.ceiling:this.depth;
    // An off-axis frustum enclosing the opposite volume. Looking along the
    // normal keeps the bottom visible even at grazing incidence. The entrance
    // rectangle is also the near plane, so no dry foreground can leak in.
    const d=Math.max(Math.min(w,h)*.61,reach*1.35,.04);
    const ex=Math.max(x+w*.16,Math.min(r-w*.16,this.eye.x));
    const ez=Math.max(z+h*.16,Math.min(b-h*.16,this.eye.z));
    const rotated=(h>w)!==(view.target.height>view.target.width);
    const a=view.prepare(camera,identity),m=a.matrix;
    if(rotated)m.set(0,-1,0,ex,0,0,-sign,this.level-sign*d,sign,0,0,ez,0,0,0,1);
    else m.set(1,0,0,ex,0,0,-sign,this.level-sign*d,0,sign,0,ez,0,0,0,1);
    m.decompose(a.position,a.quaternion,a.scale);a.updateMatrixWorld(true);
    // A deep virtual eye can see the underside of coping across high windows.
    // Move the virtual near plane past it without changing projected XY.
    a.near=d+(air?this.airClearance:0);a.far=d+Math.max(reach*1.25,camera.far);
    const k=a.near/d,u0=(x-ex)*k,u1=(r-ex)*k,v0=sign*(air?z-ez:b-ez)*k,v1=v0+h*k;
    a.projectionMatrix.makePerspective(rotated?v0:u0,rotated?v1:u1,rotated?-u0:v1,rotated?-u1:v0,a.near,a.far);
    a.projectionMatrixInverse.copy(a.projectionMatrix).invert();
    return true
  }
  _update(view,r,scene,cam,epoch,sign,flag){
    const mirror=this.underwater===(sign===-1);
    if(mirror){
      if(!view.changed(cam,epoch))return false;
    }else if(view.ready&&!view.dirty&&view.lastEpoch===epoch&&view.sourceFar===cam.far&&
      view.camera.layers.mask===(view.layers??cam.layers.mask)){
      // The off-axis entrance rectangle is independent of head rotation,
      // zoom and height. Many orbit or swim frames share the same target.
      const [x,z,r,b]=sign===1?this.room:this.bounds;
      const ex=Math.max(x+(r-x)*.16,Math.min(r-(r-x)*.16,this.eye.x));
      const ez=Math.max(z+(b-z)*.16,Math.min(b-(b-z)*.16,this.eye.z));
      if(view.camera.position.x===ex&&view.camera.position.z===ez)return false
    }
    flag.value=0;view.ready=false;view.sourceFar=cam.far;
    if(!(mirror?this._reflect(view,cam,sign):this._transmit(view,cam,sign)))return false;
    const a=view.camera;
    view.vp.multiplyMatrices(a.projectionMatrix,a.matrixWorldInverse);
    if(view.target.depthTexture)view.inverse.copy(view.vp).invert();
    const ok=view.render(r,scene,cam,epoch);flag.value=+ok;
    return ok
  }
  capture(renderer,scene,camera,epoch=0,wetEpoch=epoch){
    if(this.closed||this.busy||!this.mesh.visible)return false;
    if(!camera?.isPerspectiveCamera)throw TypeError('Water needs a perspective camera');
    camera.updateWorldMatrix(true,false);
    const e=this.eye.setFromMatrixPosition(camera.matrixWorld),b=this.bounds;
    const inside=e.x>=b[0]&&e.x<=b[2]&&e.z>=b[1]&&e.z<=b[3]&&e.y>=this.level-this.depth;
    const eyeDepth=this.level-e.y+(inside?this.waves.sample(e.x,e.z,this.sample).z:0);
    const below=inside&&eyeDepth>0;
    if(below!==this.underwater){this.underwater=below;this.invalidate()}
    const u=this.uniforms;
    this.busy=true;u.directWater.value.z=0;
    try{
      // Keep direct attenuation current even with the opening out of view.
      if(!this.frustum.setFromProjectionMatrix(this.project.multiplyMatrices(camera.projectionMatrix,
        camera.matrixWorldInverse)).intersectsBox(this.aabb))return false;
      const changed=this._update(this.dry,renderer,scene,camera,epoch,1,u.airReady);
      return this._update(this.wet,renderer,scene,camera,wetEpoch,-1,u.subReady)||changed
    }finally{
      u.directWater.value.set(eyeDepth,this.level,inside?1:0);
      this.busy=false
    }
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;this.uniforms.directWater.value.z=0;
    this.dry.dispose();this.wet.dispose();
    this.mesh.removeFromParent();this.mesh.material.dispose();this.mesh.geometry.dispose()
  }
}
