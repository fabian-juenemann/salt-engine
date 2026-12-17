// Optional object motion for LensPass. Two channels identify surfaces
// before and after a camera step. Rigid transforms stay in uniforms.
import {
  BackSide,BoxGeometry,Color,CustomBlending,DoubleSide,Frustum,InstancedMesh,Matrix4,Mesh,NearestFilter,
  OneFactor,OneMinusSrcAlphaFactor,RGFormat,Scene,ShaderMaterial,SkinnedMesh,WebGLRenderTarget
} from 'three';

const u=value=>({value});
const vertexShader=`
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
void main(){
  #include <morphinstance_vertex>
  #include <skinbase_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
}`;
const fragmentShader=`
uniform sampler2D opaqueDepth;
uniform float label;
#ifdef VOLUME
  uniform mat4 clipToBox;
#endif
void main(){
  float z=texelFetch(opaqueDepth,ivec2(gl_FragCoord.xy),0).r;
  bool visible=z<1.;
  #ifdef VOLUME
    vec2 uv=gl_FragCoord.xy/vec2(textureSize(opaqueDepth,0));
    vec4 p=clipToBox*vec4(uv*2.-1.,z*2.-1.,1.);
    visible=visible&&p.w>0.&&all(lessThanEqual(abs(p.xyz),vec3(.5*p.w)));
  #else
    visible=visible&&abs(z-gl_FragCoord.z)<=max(.000002,.0002*(1.-z));
  #endif
  // Only one channel is writable. Preserve a visible label when the
  // current marker is hidden behind it.
  gl_FragColor=visible?vec4(label,label,0.,1.):vec4(0.);
}`;
// Injected only when this optional module is attached to temporal AA.
const actorResolve=`
uniform sampler2D objectNow,objectBefore;
uniform int objectChannel;
uniform bool objectMoving;
uniform mat4 objectClip[OBJECT_SLOTS];
uniform float objectMode[OBJECT_SLOTS];

ivec4 labels(sampler2D t,vec2 uv,int channel){
  return ivec4(.5+255.*vec4(
    textureLodOffset(t,uv,0.,ivec2(-1,0))[channel],textureLodOffset(t,uv,0.,ivec2(1,0))[channel],
    textureLodOffset(t,uv,0.,ivec2(0,-1))[channel],textureLodOffset(t,uv,0.,ivec2(0,1))[channel]));
}
vec2 toward(ivec4 ids,int id){
  vec2 x=vec2(pixel.x,0.),y=vec2(0.,pixel.y);
  return ids.x==id?-x:ids.y==id?x:ids.z==id?-y:y;
}
bool coveredBefore(vec2 uv){
  // A moving foreground uncovers background even at nearly equal depth.
  int id=int(textureLod(objectBefore,uv,0.)[1-objectChannel]*255.+.5);
  if(id>OBJECT_SLOTS)return true;
  return id>0&&objectMode[id-1]>.5;
}
bool onSlope(float a,float b,float center,float difference){
  // A steep plane changes depth within a pixel. Test the local second
  // difference first so a large depth step cannot relax the rejection.
  return abs(a+b-2.*center)<Z_TOL*1.5&&difference<min(.01,Z_TOL+.75*abs(b-a));
}
bool compatibleDepth(vec2 p,int id,float expected){
  float z=storedZ(p),difference=abs(z-expected);
  if(difference<=Z_TOL*2.5)return true;
  ivec4 old=labels(objectBefore,p,1-objectChannel);
  vec2 x=vec2(pixel.x,0.),y=vec2(0.,pixel.y);
  if(old.x==id&&old.y==id&&onSlope(storedZ(p-x),storedZ(p+x),z,difference))return true;
  return old.z==id&&old.w==id&&onSlope(storedZ(p-y),storedZ(p+y),z,difference);
}
bool resolveActor(float z,vec3 c,vec3 a,vec3 b,vec3 d,vec3 e,vec3 lo,vec3 hi){
  int here=int(textureLod(objectNow,vUV,0.)[objectChannel]*255.+.5);
  ivec4 around=labels(objectNow,vUV,objectChannel);
  int id=here==0?max(max(around.x,around.y),max(around.z,around.w)):here;
  if(id==0)return false;
  if(id>OBJECT_SLOTS)return true;
  float mode=objectMode[id-1];
  if(mode<.5)return false;
  bool jitter=any(notEqual(jitterOffset,vec2(0.)));
  bool requireCenter=false;
  bool border=here==0||any(notEqual(around,ivec4(id)));
  if(here==0){
    // At a slanted edge, a neighboring label can still identify a pixel
    // when the jitter points sideways. Require direct evidence at its
    // previous center before borrowing any history in that case.
    if(!jitter||any(notEqual(around,min(around,ivec4(1))*id)))return true;
    vec2 shift=toward(around,id);
    requireCenter=dot(shift/pixel,jitterOffset)>-.25*length(jitterOffset);
    if(requireCenter&&mode>1.5)return true;
    float front=textureLod(sceneZ,vUV+shift,0.).r;
    if(front>z+.000002)return false;
    z=front;
  }
  vec3 center=c;
  if(jitter){
    if(border||mode>1.5)center=textureLod(currentImage,vUV-jitterOffset*pixel,0.).rgb;
    else{
      // Quadratic estimate of a centered square pixel from the existing
      // five samples. The second moment of a unit-width box is 1/12.
      vec2 l=.5*(jitterOffset*jitterOffset+vec2(.08333333));
      vec3 delta=-.5*((b-a)*jitterOffset.x+(e-d)*jitterOffset.y);
      center=clamp(c+delta+(a+b-2.*c)*l.x+(d+e-2.*c)*l.y,lo,hi);
    }
  }
  gl_FragColor.rgb=center;
  if(mode>1.5)return true;
  vec4 q=objectClip[id-1]*vec4(vUV*2.-1.,z*2.-1.,1.);
  if(q.w<=0.||abs(q.z)>q.w*1.00001)return true;
  vec3 prev=q.xyz/q.w*.5+.5;
  if(any(lessThan(prev.xy,pixel*.5))||any(greaterThan(prev.xy,1.-pixel*.5)))return true;
  int before=int(textureLod(objectBefore,prev.xy,0.)[1-objectChannel]*255.+.5);
  vec2 p=(floor(prev.xy/pixel)+.5)*pixel;
  if(before!=id){
    if(requireCenter){gl_FragColor.rgb=c;return true;}
    if(!border||!jitter||before!=0)return true;
    ivec4 old=labels(objectBefore,prev.xy,1-objectChannel);
    if(all(notEqual(old,ivec4(id))))return true;
    p+=toward(old,id);
  }
  if(!compatibleDepth(p,id,depthCode(clamp(prev.z,0.,1.),lastRange)))return true;
  vec2 v=(prev.xy-vUV)/pixel;
  float fraction=distance(v,round(v));
  vec3 history=fraction>.001?historyRGB(prev.xy):textureLod(lastImage,prev.xy,0.).rgb;
  // Repeated fractional resampling blurs moving textures. Favor the
  // centered current estimate more strongly as the pixel phase changes.
  float phase=smoothstep(.02,.24,fraction);
  float w=historyWeight/(1.+.065*length(v))*mix(1.,border?.82:.55,phase);
  if(!border)center=mix(c,center,phase);
  gl_FragColor.rgb=mix(center,clamp(history,lo,hi),w);
  #ifdef SPLIT_DEPTH
    gl_FragColor.rgb=roundPacked(gl_FragColor.rgb);
  #endif
  return true;
}
`;

function target(){
  const t=new WebGLRenderTarget(1,1,{depthBuffer:false,format:RGFormat,
    minFilter:NearestFilter,magFilter:NearestFilter,generateMipmaps:false});
  t.texture.name='Salt object IDs';return t
}
const writesDepth=m=>!!m&&m.visible!==false&&m.depthWrite!==false;
function visible(source,scene,camera,volume){
  if(!volume){
    const m=source.material;
    if(!source.layers.test(camera.layers)||!(Array.isArray(m)?m.some(writesDepth):writesDepth(m)))return false
  }
  for(let p=source;p;p=p.parent){
    if(!p.visible)return false;
    if(p===scene)return true
  }
  return false
}
function deforms(mesh){
  return !!(mesh?.isSkinnedMesh||mesh?.isInstancedMesh||mesh?.morphTargetInfluences?.length)
}

export class ObjectMotion{
  constructor({capacity=12}={}){
    if(!Number.isInteger(capacity)||capacity<1||capacity>32)throw RangeError('Bad motion capacity');
    this.capacity=capacity;this.slots=new Map();this.free=[];
    for(let i=capacity-1;i>=0;i--)this.free.push(i);
    this.scene=new Scene();this.scene.matrixWorldAutoUpdate=false;
    this.target=target();this.allocated=false;
    this.transforms=Array.from({length:capacity},()=>new Matrix4());
    this.states=new Float32Array(capacity);
    this.uniforms={objectNow:u(null),objectBefore:u(null),objectChannel:u(0),objectMoving:u(false),
      objectClip:u(this.transforms),objectMode:u(this.states)};
    this.projection=new Matrix4();this.inverse=new Matrix4();this.scratch=new Matrix4();this.savedColor=new Color();
    this.frustum=new Frustum();this.owner=null;this.disposed=false;this._reset()
  }
  get size(){return this.slots.size}
  get _shader(){return actorResolve}
  get _warmupMaterials(){
    if(this.slots.size>0)return[...this.slots.values()].map(e=>e.proxy.material);
    if(!this._dummyMat)this._dummyMat=new ShaderMaterial({name:'Salt object mask',vertexShader,fragmentShader,
      side:DoubleSide,toneMapped:false,depthTest:false,depthWrite:false,
      uniforms:{opaqueDepth:u(null),label:u(0),clipToBox:u(new Matrix4())}});
    return[this._dummyMat]
  }
  get bytes(){return this.allocated?2*this.target.width*this.target.height:0}
  track(mesh,{reactive=deforms(mesh)}={}){
    if(!mesh?.isMesh||mesh.isBatchedMesh)throw TypeError('Expected an opaque mesh');
    if(typeof reactive!=='boolean')throw TypeError('Expected a boolean reactive flag');
    if(!reactive&&deforms(mesh))throw TypeError('Deforming or instanced meshes require reactive tracking');
    return this._add(mesh,reactive,null)
  }
  cover(anchor,box){
    if(!anchor?.isObject3D)throw TypeError('Expected an Object3D anchor');
    const a=box?.min,b=box?.max;
    if(!a||!b||![a.x,a.y,a.z,b.x,b.y,b.z].every(Number.isFinite)||a.x>=b.x||a.y>=b.y||a.z>=b.z)
      throw RangeError('Expected a finite nonempty local box');
    const local=new Matrix4().makeScale(b.x-a.x,b.y-a.y,b.z-a.z)
      .setPosition((a.x+b.x)*.5,(a.y+b.y)*.5,(a.z+b.z)*.5);
    return this._add(anchor,true,local)
  }
  _add(source,reactive,box){
    if(this.disposed)throw Error('Motion tracking has been disposed');
    if(this.slots.has(source))throw Error('Object is already tracked');
    if(!this.free.length)throw RangeError('Motion capacity reached');
    const id=this.free.at(-1),geometry=box?(this.boxGeometry??=new BoxGeometry()):source.geometry;
    const material=new ShaderMaterial({name:'Salt object mask',vertexShader,fragmentShader,
      defines:box?{VOLUME:1}:{},side:DoubleSide,toneMapped:false,
      blending:CustomBlending,blendSrc:OneFactor,blendDst:OneMinusSrcAlphaFactor,
      depthTest:false,depthWrite:false,uniforms:{opaqueDepth:u(null),label:u((id+1)/255),clipToBox:u(new Matrix4())}});
    const proxy=box?new Mesh(geometry,material):source.isInstancedMesh?new InstancedMesh(geometry,material,0):
      source.isSkinnedMesh?new SkinnedMesh(geometry,material):new Mesh(geometry,material);
    proxy.matrixAutoUpdate=proxy.matrixWorldAutoUpdate=proxy.frustumCulled=false;
    proxy.renderOrder=reactive?1:0;
    this.free.pop();this.scene.add(proxy);
    this.slots.set(source,{id,source,proxy,empty:proxy.instanceMatrix,box,reactive,valid:false,
      previous:reactive?null:new Matrix4(),previousClip:reactive?null:new Matrix4()});
    return this
  }
  remove(source){
    const entry=this.slots.get(source);if(!entry)return false;
    const {id,proxy,empty}=entry;
    this.slots.delete(source);this.free.push(id);
    proxy.removeFromParent();proxy.material.dispose();
    // The marker borrows the rendered instance buffer and morph texture.
    // Restore its empty buffer before Three releases the marker's VAO.
    if(proxy.isInstancedMesh){proxy.instanceMatrix=empty;proxy.morphTexture=null}
    proxy.dispose();return true
  }
  clear(){for(const source of this.slots.keys())this.remove(source);return this}
  reset(){
    if(this.owner)this.owner.reset();else this._reset();
    return this
  }
  _reset(){
    this.channel=1;
    this.previousVisible=false;this.pending=false;this.draws=0;this.lastVisible=0;
    this.uniforms.objectMoving.value=false;
    this.uniforms.objectNow.value=this.uniforms.objectBefore.value=null;
    for(const entry of this.slots.values())entry.valid=false
  }
  _attach(owner){
    if(this.disposed||this.owner)throw Error('ObjectMotion needs one live lens');
    this.owner=owner;this._reset()
  }
  _resize(w,h){
    if(w===this.target.width&&h===this.target.height)return;
    this.target.setSize(w,h);this.allocated=false
  }
  _suspend(){
    this._reset();
    this.target.dispose();this.allocated=false
  }
  _detach(){
    this._suspend();this.owner=null;
    for(const entry of this.slots.values())entry.proxy.material.uniforms.opaqueDepth.value=null
  }
  // Called while the camera still carries exactly the projection used by
  // the scene draw. The history transform itself uses unshifted matrices.
  _capture(lens,r,scene,camera,projection){
    if(this.disposed||this.owner?.history===0)return;
    if(!this.size&&!this.previousVisible){
      if(this.allocated)this._suspend();
      return
    }
    let active=false,draws=0;
    this.projection.copy(projection);this.inverse.copy(projection).invert();
    this.frustum.setFromProjectionMatrix(this.scratch.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    this.states.fill(2);
    for(const entry of this.slots.values()){
      const {id,source,proxy,box,previous,valid,reactive}=entry;
      const p=proxy.material.uniforms;
      const sameGeometry=box||proxy.geometry===source.geometry;
      proxy.visible=visible(source,scene,camera,box);
      proxy.matrixWorld.copy(source.matrixWorld);
      if(box)proxy.matrixWorld.multiply(box);
      // Reuse bounds already computed by the scene render. Do not force
      // an extra skin or instance traversal to obtain missing bounds.
      if(proxy.visible){
        const bounds=source.boundingSphere===undefined?source.geometry?.boundingSphere:source.boundingSphere;
        if(box||source.frustumCulled&&bounds)
          proxy.visible=this.frustum.intersectsObject(box?proxy:source)
      }
      if(!proxy.visible){if(valid)active=true;continue}
      proxy.layers.mask=camera.layers.mask;
      // Form the model-view matrix in JS double precision before inversion.
      // This also supports nonuniform parent scales and large world offsets.
      const mv=proxy.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse,proxy.matrixWorld);
      p.opaqueDepth.value=lens.main.depthTexture;
      if(box){
        // A ray exits the box just once. Use both faces only when the
        // far clipping plane could remove its exit point.
        const e=mv.elements,far=-e[14]+.5*(Math.abs(e[2])+Math.abs(e[6])+Math.abs(e[10]));
        proxy.material.side=far<camera.far?BackSide:DoubleSide;
        p.clipToBox.value.multiplyMatrices(camera.projectionMatrix,mv).invert()
      }else{
        proxy.material.side=source.material.side??DoubleSide;
        proxy.geometry=source.geometry;
        proxy.morphTargetInfluences=source.morphTargetInfluences;
        if(proxy.isInstancedMesh){
          proxy.instanceMatrix=source.instanceMatrix;proxy.count=source.count;
          proxy.morphTexture=source.morphTexture
        }else if(proxy.isSkinnedMesh){
          proxy.skeleton=source.skeleton;
          proxy.bindMatrix.copy(source.bindMatrix);proxy.bindMatrixInverse.copy(source.bindMatrixInverse)
        }
      }
      entry.invertible=reactive||Math.abs(proxy.matrixWorld.determinant())>1e-12;
      if(valid&&sameGeometry&&!reactive&&entry.invertible){
        if(previous.equals(proxy.matrixWorld))this.states[id]=0;
        else{
          this.states[id]=1;
          this.transforms[id].multiplyMatrices(entry.previousClip,this.scratch.copy(mv).invert()).multiply(this.inverse)
        }
      }
      if(this.states[id])active=true;
      draws++
    }
    const u=this.uniforms;
    // Keep the last mask when both the camera and every rigid pose are
    // stationary. Reactive surfaces can change without moving their roots.
    active||=this.lastVisible!==draws;
    if(draws&&!active&&this.previousVisible&&lens.previous.equals(lens.viewProj)){
      this.draws=0;this.pending=false;
      u.objectMoving.value=false;u.objectNow.value=u.objectBefore.value=null;
      return
    }
    const channel=this.channel^1;
    if(draws){
      const old=r.getRenderTarget(),auto=r.autoClear,alpha=r.getClearAlpha();
      const gl=r.getContext();
      r.getClearColor(this.savedColor);
      try{
        // The scene draw leaves all channels writable. Narrow the write
        // mask only for the clear and marker draw. Sampling happens later
        // in a different framebuffer, with both channels available.
        r.setRenderTarget(this.target);r.autoClear=false;
        gl.colorMask(channel===0,channel===1,false,false);
        r.setClearColor(0,0);r.clear(true,false,false);r.render(this.scene,camera);
        this.allocated=true
      }finally{
        gl.colorMask(true,true,true,true);
        r.setClearColor(this.savedColor,alpha);r.autoClear=auto;r.setRenderTarget(old)
      }
    }
    u.objectChannel.value=channel;
    u.objectNow.value=draws?this.target.texture:null;
    u.objectBefore.value=this.previousVisible?this.target.texture:null;
    u.objectMoving.value=active;
    this.draws=draws;this.pending=true
  }
  _commit(){
    if(!this.pending)return;
    for(const entry of this.slots.values()){
      entry.valid=entry.proxy.visible&&entry.invertible;
      if(entry.valid&&!entry.reactive){
        entry.previous.copy(entry.proxy.matrixWorld);
        entry.previousClip.multiplyMatrices(this.projection,entry.proxy.modelViewMatrix)
      }
    }
    this.previousVisible=this.draws>0;
    this.lastVisible=this.draws;
    if(this.previousVisible)this.channel^=1;
    this.pending=false;
    if(!this.size&&this.allocated)this._suspend()
  }
  dispose(){
    if(this.disposed)return;
    this._detach();this.clear();this.boxGeometry?.dispose();this.disposed=true
  }
}
