import {
  WebGLRenderTarget,LinearMipmapLinearFilter,LinearFilter,HalfFloatType,UnsignedByteType,UnsignedInt101111Type,
  RGBFormat,RGBAFormat,Matrix4,Vector3,Vector4,Plane,OrthographicCamera,PerspectiveCamera,
  DepthTexture,UnsignedIntType,NearestFilter,ShaderMaterial
} from 'three';
import {FullScreenQuad} from 'three/addons/postprocessing/Pass.js';
import {beginCapture,endCapture} from './capture-scope.js';
import {AERIAL_GLSL} from './aerial.js';
const hdrType=v=>v==='half'||v===true?HalfFloatType:v==='r11g11b10f'?UnsignedInt101111Type:UnsignedByteType;
const u=value=>({value});
const v=a=>a?.isVector3?a.clone():new Vector3(...a);
const corner=new Vector4(),clip=new Vector4(),inverse=new Matrix4();
// Oblique projection after Eric Lengyel. Based on Three.js Reflector r187 (MIT,
// see NOTICE.txt). Using inverse projection also handles an off-axis ortho camera.
export function clipProjection(camera,plane,bias=0){
  const n=plane.normal,cw=camera.matrixWorld.elements,p=camera.projectionMatrix,e=p.elements;
  clip.set(n.x*cw[0]+n.y*cw[1]+n.z*cw[2],n.x*cw[4]+n.y*cw[5]+n.z*cw[6],
    n.x*cw[8]+n.y*cw[9]+n.z*cw[10],n.x*cw[12]+n.y*cw[13]+n.z*cw[14]+plane.constant+bias);
  inverse.copy(p).invert();
  corner.set(clip.x<0?-1:1,clip.y<0?-1:1,1,1).applyMatrix4(inverse);
  const d=corner.dot(clip);
  if(!(d>1e-6&&clip.w<-.00001))return false;
  clip.multiplyScalar(2/d);
  e[2]=clip.x-e[3];e[6]=clip.y-e[7];e[10]=clip.z-e[11];e[14]=clip.w-e[15];
  camera.projectionMatrixInverse.copy(p).invert();return true
}
export function mirrorTransform(plane,out=new Matrix4()){
  const {x,y,z}=plane.normal,c=-2*plane.constant;
  return out.set(1-2*x*x,-2*x*y,-2*x*z,c*x,-2*y*x,1-2*y*y,-2*y*z,c*y,-2*z*x,-2*z*y,1-2*z*z,c*z,0,0,0,1)
}
const header=`
uniform sampler2D planarView;
uniform mat4 planarVP;
uniform vec4 planarFlags;
vec3 planarReflection(vec3 P, vec3 R, float rough){
  vec3 radiance=vec3(0.);
  if(planarFlags.x<.5||rough>.68){
    radiance=environmentColor(R,rough);
  }else{
  // Reflected-ray projection adapted from PlayCanvas calcReflection (MIT).
  vec4 q=planarVP*vec4(P+R*planarFlags.z,1.);
  vec2 uv=q.xy/max(q.w,.0001)*.5+.5;
  vec2 fade=min(uv,1.-uv);
  float mask=step(.0001,q.w)*smoothstep(.0,.028,min(fade.x,fade.y))*(1.-smoothstep(.48,.68,rough));
  float lod=log2(max(1.,rough*rough*planarFlags.y));
  radiance=textureLod(planarView,clamp(uv,.001,.999),lod).rgb*planarFlags.w;
  if(mask<.999)radiance=mix(environmentColor(R,rough),radiance,mask);
  }
  return radiance;
}
`;
// RGB aerial perspective of a capture: the reflected path from the mirror plane to the surface.
// The capture camera is the virtual (mirrored) eye, so the plane segment is subtracted; the main
// view adds the eye-to-mirror part through the LensPass. Sky texels (depth 1) show the SkyLUT sky when the
// SkyLUT brings its lookup (lookupGLSL) and planarSky is on, so the mirror matches the main view's sky pass.
const aerialVertex=`
varying vec2 vUV;
void main(){vUV=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}`;
const aerialFragment=lookup=>`${lookup?'#define PLANAR_SKY\n'+lookup:''}
varying vec2 vUV;
uniform sampler2D planarColor,planarDepth;
uniform mat4 planarInvVP;
uniform vec3 planarEye;
uniform vec4 planarPlane;
uniform float planarSegment,planarOrtho,planarSky;
${AERIAL_GLSL}
void main(){
  vec3 c=textureLod(planarColor,vUV,0.).rgb;
  float raw=textureLod(planarDepth,vUV,0.).r;
  if(raw<1.){
    vec4 h=planarInvVP*vec4(vUV*2.-1.,raw*2.-1.,1.);
    // Orthographic rays start on the near plane under the pixel, perspective rays at the eye.
    vec4 n=planarInvVP*vec4(vUV*2.-1.,-1.,1.);
    vec3 origin=planarOrtho>.5?n.xyz/n.w:planarEye;
    vec3 ray=h.xyz/h.w-origin;
    float len=length(ray);
    vec3 dir=ray/max(len,1.e-6);
    float seg=0.;
    if(planarSegment>.5){
      // A grazing ray never leaves the mirror plane's near side: the whole segment is the main view's.
      float dn=dot(planarPlane.xyz,dir);
      seg=abs(dn)>1.e-6?clamp(-(dot(planarPlane.xyz,origin)+planarPlane.w)/dn,0.,len):len;
    }
    c=saltAerial(c,dir,len-seg);
  }
#ifdef PLANAR_SKY
  // Background (z >= 1.): the reflected ray from the near to the far point reads the SkyLUT sky.
  if(raw>=1.&&planarSky>.5){
    vec4 f=planarInvVP*vec4(vUV*2.-1.,1.,1.),b=planarInvVP*vec4(vUV*2.-1.,-1.,1.);
    // Homogeneous difference without division: right sign under the oblique clip (f.w < 0), no NaN at f.w = 0.
    vec3 ray=f.xyz*b.w-b.xyz*f.w;
    c=skyRadiance(ray/max(length(ray),1.e-6))*skyViewer.y;
  }
#endif
  gl_FragColor=vec4(c,1.);
}`;
// Common target and state restoration for planar surfaces and portals. Call
// before the main draw, never recursively from an onBeforeRender callback.
export class ViewTarget{
  constructor({width=480,height=270,hdr=false,mips=true,exclude=[],bias=.001,layers}={}){
    this.hdr=hdr;this.mips=mips;this.bias=bias;this.layers=layers;
    const type=hdrType(hdr);
    this.target=new WebGLRenderTarget(1,1,{minFilter:mips?LinearMipmapLinearFilter:LinearFilter,magFilter:LinearFilter,
      type,format:type===UnsignedInt101111Type?RGBFormat:RGBAFormat,generateMipmaps:mips,depthBuffer:true,stencilBuffer:false});
    this.camera=null;this.vp=new Matrix4();this.previous=new Matrix4();this.oldProjection=new Matrix4();this.lastEpoch=undefined;
    this.enabled=true;this.busy=false;this.count=0;this.ready=false;this.ignored=new Set(exclude);this.hidden=[];
    this.fogged=null;this._aerial=null;
    this.setSize(width,height)
  }
  setSize(width,height){
    if(![width,height].every(k=>Number.isInteger(k)&&k>0&&k<=8192))throw RangeError('Bad capture size');
    if(this.target.width!==width||this.target.height!==height){
      this.target.setSize(width,height);this.fogged?.setSize(width,height);this.ready=false;this.dirty=true
    }
    return this
  }
  /** The texture receivers read: the aerial-resolved image with setAerial(sky), else the capture. */
  get view(){return (this.fogged??this.target).texture}
  /**
   * RGB aerial perspective inside the capture (aerial.js, shared uniforms of a SkyLUT), or null to
   * turn it off. Adds a depth texture and one resolve pass per refresh. Call before warmup.
   */
  setAerial(sky,{background=true}={}){
    if(sky!==null&&!sky?.aerialUniforms?.saltAerialLUT)throw TypeError('Expected a SkyLUT or null');
    if(typeof background!=='boolean')throw TypeError('Expected boolean background');
    const lookup=typeof sky?.lookupGLSL==='string'&&sky.uniforms?.skyViewLUT?sky.lookupGLSL:null;
    if(sky===(this._aerial?.sky??null)){
      if(this._aerial?.material.uniforms.planarSky)this._aerial.material.uniforms.planarSky.value=background?1:0;
      return this
    }
    this._dropAerial();
    if(!sky)return this;
    const t=this.target;
    // A depth texture can only be attached before allocation: release, then let the next draw allocate.
    t.dispose();
    t.depthTexture=new DepthTexture(t.width,t.height,UnsignedIntType);
    t.depthTexture.minFilter=t.depthTexture.magFilter=NearestFilter;
    t.texture.generateMipmaps=false;t.texture.minFilter=LinearFilter;
    const f=this.fogged=new WebGLRenderTarget(t.width,t.height,{minFilter:this.mips?LinearMipmapLinearFilter:LinearFilter,
      magFilter:LinearFilter,type:t.texture.type,format:t.texture.format,generateMipmaps:this.mips,depthBuffer:false,stencilBuffer:false});
    f.texture.name='Salt planar aerial';
    const material=new ShaderMaterial({name:'Salt planar aerial',vertexShader:aerialVertex,fragmentShader:aerialFragment(lookup),
      uniforms:{...(lookup?sky.uniforms:{}),planarColor:u(t.texture),planarDepth:u(t.depthTexture),planarInvVP:u(new Matrix4()),
        planarEye:u(new Vector3()),planarPlane:u(new Vector4()),planarSegment:u(0),planarOrtho:u(0),
        planarSky:u(lookup&&background?1:0),...sky.aerialUniforms},
      defines:{...sky.defines},depthTest:false,depthWrite:false,toneMapped:false});
    this._aerial={sky,material,quad:new FullScreenQuad(material)};
    if(this.uniforms?.planarView&&this.uniforms.planarView.value!==null)this.uniforms.planarView.value=f.texture;
    this.ready=false;this.dirty=true;
    return this
  }
  get aerialMaterial(){return this._aerial?.material??null}
  _dropAerial(){
    const a=this._aerial;
    if(!a)return;
    this._aerial=null;
    a.material.dispose();a.quad.material=null;
    this.fogged.dispose();this.fogged=null;
    const t=this.target;
    t.dispose();t.depthTexture.dispose();t.depthTexture=null;
    t.texture.generateMipmaps=this.mips;t.texture.minFilter=this.mips?LinearMipmapLinearFilter:LinearFilter;
    if(this.uniforms?.planarView&&this.uniforms.planarView.value!==null)this.uniforms.planarView.value=t.texture;
    this.ready=false;this.dirty=true
  }
  _resolveAerial(r){
    const a=this._aerial,U=a.material.uniforms,c=this.camera,e=c.matrixWorld.elements;
    U.planarInvVP.value.multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse).invert();
    U.planarEye.value.set(e[12],e[13],e[14]);
    U.planarOrtho.value=c.isOrthographicCamera?1:0;
    const p=this.plane;
    if(p){U.planarPlane.value.set(p.normal.x,p.normal.y,p.normal.z,p.constant);U.planarSegment.value=1}
    else U.planarSegment.value=0;
    r.setRenderTarget(this.fogged);a.quad.render(r)
  }
  get bytes(){
    const t=this.target,bpp=t.texture.type===HalfFloatType?8:4,w=t.width,h=t.height;
    // Depth, the capture (mip-mapped only without aerial) and the aerial resolve with the mips.
    let size=w*h*4+this.bytesOf(w,h,bpp,t.texture.generateMipmaps);
    if(this.fogged)size+=this.bytesOf(w,h,bpp,this.mips);
    return size
  }
  bytesOf(w,h,bpp,mips=this.mips){
    let size=0;
    for(;;){
      size+=w*h*bpp;
      if(!mips||w===1&&h===1)return size;
      w=Math.max(w>>1,1);h=Math.max(h>>1,1)
    }
  }
  exclude(...objects){for(const o of objects)this.ignored.add(o);return this.invalidate()}
  invalidate(){this.dirty=true;return this}
  enable(flag=true){this.enabled=flag;if(!flag)this.ready=false;return this}
  changed(cam,epoch){
    return this.dirty||!this.ready||this.lastEpoch!==epoch||!this.previous.equals(cam.matrixWorld)||
      !this.oldProjection.equals(cam.projectionMatrix)||this.camera.layers.mask!==(this.layers??cam.layers.mask)
  }
  prepare(cam,transform,mirror=false){
    if(!cam.isPerspectiveCamera&&!cam.isOrthographicCamera)throw TypeError('Perspective or orthographic camera required');
    if(!this.camera||this.camera.type!==cam.type){
      this.camera=cam.isPerspectiveCamera?new PerspectiveCamera():new OrthographicCamera();
      this.camera.matrixAutoUpdate=false
    }
    const a=this.camera;
    a.layers.mask=this.layers??cam.layers.mask;
    a.near=cam.near;a.far=cam.far;a.zoom=cam.zoom;a.projectionMatrix.copy(cam.projectionMatrix);
    a.matrix.multiplyMatrices(transform,cam.matrixWorld);
    if(mirror){
      const e=a.matrix.elements;
      e[0]*=-1;e[1]*=-1;e[2]*=-1;
      const p=a.projectionMatrix.elements;
      p[8]*=-1;p[12]*=-1
    }
    a.matrix.decompose(a.position,a.quaternion,a.scale);a.updateMatrixWorld(true);
    a.projectionMatrixInverse.copy(a.projectionMatrix).invert();return a
  }
  render(renderer,scene,camera,epoch){
    if(this.busy||!this.enabled||renderer.getContext?.()?.isContextLost?.())return false;
    const r=renderer,prev=r.getRenderTarget(),face=r.getActiveCubeFace(),mip=r.getActiveMipmapLevel(),
      auto=r.autoClear,xr=r.xr.enabled,shadows=r.shadowMap.autoUpdate,pending=r.shadowMap.needsUpdate,h=this.hidden;
    this.busy=true;beginCapture();
    try{
      for(const o of this.ignored)if(o?.visible){h.push(o);o.visible=false}
      // A requested shadow map belongs to the main view. Drawn here, it would
      // contain only the objects of this capture.
      r.xr.enabled=false;r.shadowMap.autoUpdate=r.shadowMap.needsUpdate=false;r.autoClear=true;
      r.setRenderTarget(this.target);
      r.render(scene,this.camera);
      if(this._aerial)this._resolveAerial(r);
      this.previous.copy(camera.matrixWorld);this.oldProjection.copy(camera.projectionMatrix);
      this.lastEpoch=epoch;this.ready=true;this.dirty=false;this.count++;
      return true
    }finally{
      try{
        for(const o of h)o.visible=true;h.length=0;
        r.setRenderTarget(prev,face,mip);r.autoClear=auto;r.xr.enabled=xr;r.shadowMap.autoUpdate=shadows;
        if(pending)r.shadowMap.needsUpdate=true
      }finally{this.busy=false;endCapture()}
    }
  }
  dispose(){
    this.enable(false);this.ignored.clear();this._dropAerial();this.target.dispose();
    if(this.uniforms?.planarView)this.uniforms.planarView.value=null
  }
}

export class PlanarReflection extends ViewTarget{
  constructor({point=[0,0,0],normal=[0,1,0],distortion=.44,power=1,blur=.43,overscan=1,...o}={}){
    super(o);
    if(!(overscan>=1&&overscan<=2))throw RangeError('Reflection overscan must be 1..2');
    this.overscan=overscan;this.plane=new Plane();this.transform=new Matrix4();this.eye=new Vector3();this.blur=blur;
    this.setPlane(point,normal);
    this.uniforms={planarView:u(this.target.texture),planarVP:u(this.vp),planarFlags:u(new Vector4(0,0,distortion,power))};
    this.target.texture.name='Salt planar reflection';this.header=header;
    this.sample='planarReflection(P,R,rough)'
  }
  setPlane(point,normal){
    const n=v(normal);
    if(n.lengthSq()<1.e-12)throw RangeError('Mirror normal required');
    this.plane.setFromNormalAndCoplanarPoint(n.normalize(),v(point));mirrorTransform(this.plane,this.transform);return this.invalidate()
  }
  enable(flag=true){super.enable(flag);this.uniforms.planarFlags.value.x=+(flag&&this.ready);return this}
  capture(renderer,scene,cam,epoch=0){
    if(this.busy||!this.enabled)return false;
    const state=this.uniforms.planarFlags.value;
    cam.updateWorldMatrix(true,false);
    if(!this.changed(cam,epoch))return false;
    state.x=0;this.ready=false;
    if(this.plane.distanceToPoint(this.eye.setFromMatrixPosition(cam.matrixWorld))<=Math.max(.0001,this.bias))return false;
    const a=this.prepare(cam,this.transform,true);
    if(this.overscan>1){
      // A wider capture keeps valid texels at the screen edge while the camera
      // turns between two refreshes. planarVP carries the same scale.
      const e=a.projectionMatrix.elements,k=1/this.overscan;
      for(let i=0;i<16;i+=4){e[i]*=k;e[i+1]*=k}
      a.projectionMatrixInverse.copy(a.projectionMatrix).invert()
    }
    if(!clipProjection(a,this.plane,this.bias))return false;
    this.vp.multiplyMatrices(a.projectionMatrix,a.matrixWorldInverse);
    // All receivers share this uniform cell. Disable both the shader path
    // and its attachment during capture, even for an unlisted second mesh.
    const source=this.uniforms.planarView;source.value=null;
    try{
      const ok=this.render(renderer,scene,cam,epoch);state.x=+ok;
      state.y=Math.min(this.target.width,this.target.height)*this.blur;
      return ok
    }finally{source.value=this.view}
  }
}
