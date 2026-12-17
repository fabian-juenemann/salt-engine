import {skyModel} from './lighting.js';
import {Color,CubeCamera,WebGLCubeRenderTarget,LinearMipmapLinearFilter,LinearFilter,HalfFloatType,UnsignedByteType,Vector3,Box3} from 'three';
import {beginCapture,endCapture} from './capture-scope.js';
const u=value=>({value});
const v=a=>a?.isVector3?a.clone():new Vector3(...a);
const probeHeader=`
uniform samplerCube saltLocal;
uniform vec3 saltLocalMin,saltLocalMax,saltLocalEye;
uniform float saltLocalReady,saltLocalPower,saltLocalSize;
vec3 localReflection(vec3 p,vec3 d,float r){
  vec3 result=vec3(0.);
  if(saltLocalReady<.5){
    result=environmentColor(d,r);
  }else{
  vec3 ray=d;
  #ifdef SALT_BOX
    // Intersect a world-space reflected ray with the room's outgoing faces.
    // Signed distances: a point outside the box gets no false exit in front of it.
    vec3 side=mix(saltLocalMin,saltLocalMax,step(vec3(0.),d));
    vec3 tiny=mix(vec3(-.000001),vec3(.000001),step(vec3(0.),d));
    vec3 dist=(side-p)/mix(tiny,d,step(vec3(.000001),abs(d)));
    float t=min(dist.x,min(dist.y,dist.z));
    if(t>0.)ray=p+d*t-saltLocalEye;
  #endif
  float lod=max(0.,log2(max(.0001,r*r*saltLocalSize)));
  vec4 sampleRoom=textureLod(saltLocal,ray,lod);
  vec3 color=sampleRoom.rgb*saltLocalPower;
  #ifdef SALT_LIVE_SKY
    // Mips contain premultiplied local radiance and fractional room coverage.
    if(sampleRoom.a<.999)color+=saltVisibleSky(d,r)*(1.-sampleRoom.a);
  #endif
  result=mix(color,saltAbyss*(.2+.65*max(d.y,0.)),saltDeep);
  }
  return result;
}
`;
// Local reflections capture static geometry with ordinary depth occlusion.
// Eye movement changes the sample direction, not the capture.
export class ReflectionProbe{
  constructor({position=[0,1,0],min,max,box,size=128,near=.025,far=120,hdr=false,power=1,exclude=[],liveSky=false}={}){
    if(!(Number.isInteger(size)&&size>=16&&size<=2048&&near>0&&far>near))throw RangeError('Bad capture dimensions');
    this.size=size;this.hdr=hdr;this.liveSky=!!liveSky;this._clear=new Color();
    this.target=new WebGLCubeRenderTarget(size,{type:hdr?HalfFloatType:UnsignedByteType,minFilter:LinearMipmapLinearFilter,
      magFilter:LinearFilter,generateMipmaps:true,stencilBuffer:false,depthBuffer:true});
    this.target.texture.name='Salt room radiance';
    this.camera=new CubeCamera(near,far,this.target);this.position=this.camera.position.copy(v(position));
    this.box=box?.clone()||(min&&max?new Box3(v(min),v(max)):null);
    if(this.box&&!this.box.containsPoint(this.position))throw RangeError('Reflection probe outside box');
    this.ignore=new Set(exclude);this.hidden=[];
    this.uniforms={saltLocal:u(this.target.texture),saltLocalEye:u(this.position),saltLocalReady:u(0),
      saltLocalSize:u(size),saltLocalPower:u(power),saltLocalMin:u(this.box?.min),saltLocalMax:u(this.box?.max)};
    this.header=(this.box?'#define SALT_BOX\n':'')+(liveSky?'#define SALT_LIVE_SKY\n'+skyModel():'' )+probeHeader;
    this.sample='localReflection(P,R,rough)';
    this.count=0;this.dirty=true;this.busy=false;this.enabled=true
  }
  get bytes(){return Math.ceil(this.size*this.size*6*((this.hdr?8:4)*4/3+4))}
  exclude(...objects){for(const o of objects)this.ignore.add(o);return this.invalidate()}
  invalidate(){this.dirty=true;return this}
  enable(flag=true){this.enabled=flag;this.uniforms.saltLocalReady.value=+(flag&&this.count>0);return this}
  capture(renderer,scene,force=false){
    if(this.busy||!this.enabled||!this.dirty&&!force||renderer.getContext?.()?.isContextLost?.())return false;
    const r=renderer,previous=r.getRenderTarget(),face=r.getActiveCubeFace(),mip=r.getActiveMipmapLevel(),
      auto=r.autoClear,xr=r.xr.enabled,old=this.target.texture.mipmapsAutoUpdate,
      shadows=r.shadowMap.autoUpdate,pending=r.shadowMap.needsUpdate;
    const h=this.hidden,uniforms=this.uniforms,live=this.liveSky;
    const bg=scene.background,acc=r.autoClearColor,alpha=live?r.getClearAlpha():1;
    if(live)r.getClearColor(this._clear);
    this.busy=true;beginCapture();
    try{
      for(const o of this.ignore)if(o?.visible){h.push(o);o.visible=false}
      if(live){scene.background=null;r.autoClearColor=true;r.setClearColor(0,0)}
      // A requested shadow map belongs to the main view: six cube faces must not redraw it.
      r.xr.enabled=false;r.shadowMap.autoUpdate=r.shadowMap.needsUpdate=false;r.autoClear=true;
      uniforms.saltLocalReady.value=0;uniforms.saltLocal.value=null;
      this.camera.update(r,scene);
      this.dirty=false;this.count++;return true
    }finally{
      try{
        for(const o of h)o.visible=true;h.length=0;
        if(live){r.setClearColor(this._clear,alpha);scene.background=bg;r.autoClearColor=acc}
        r.autoClear=auto;r.xr.enabled=xr;r.setRenderTarget(previous,face,mip);
        r.shadowMap.autoUpdate=shadows;if(pending)r.shadowMap.needsUpdate=true;
        this.target.texture.mipmapsAutoUpdate=old;
        uniforms.saltLocal.value=this.target.texture;
        uniforms.saltLocalReady.value=+(this.enabled&&this.count>0)
      }finally{this.busy=false;endCapture()}
    }
  }
  dispose(){this.enable(false);this.ignore.clear();this.uniforms.saltLocal.value=null;this.target.dispose()}
}
