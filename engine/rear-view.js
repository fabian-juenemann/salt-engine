import {
  BackSide,Color,DoubleSide,FrontSide,Frustum,Matrix4,Mesh,Object3D,PerspectiveCamera,
  PlaneGeometry,ShaderMaterial,UnsignedByteType,Vector2,Vector3,Vector4,WebGLCoordinateSystem
} from 'three';
import {ViewTarget} from './planar.js';
import {compileForTarget} from './context.js';

// One camera, one color/depth pair and any number of cropped displays.
// A vehicle points along local +Z, with the driver's left along local +X.
// A rear camera facing -Z therefore finds the left lane at high texture U.
const regions={
  full:[0,0,1,1],center:[.224,.094,.552,.812],
  left:[.606,.012,.39,.976],right:[.004,.012,.39,.976]
};
const identity=new Matrix4(),active=new WeakSet(),captureEvent={capture:true};
const unit=v=>Number.isFinite(v)&&v>=0&&v<=1;
const dimension=v=>Number.isInteger(v)&&v>=1&&v<=8192;
function validateCamera(c){
  if(!(c?.isPerspectiveCamera||c?.isOrthographicCamera)||c.isArrayCamera||
      c.coordinateSystem!==WebGLCoordinateSystem||c.reversedDepth)
    throw TypeError('Expected a standard WebGL perspective or orthographic camera')
}
function rectangle(crop){
  const r=typeof crop==='string'&&Object.hasOwn(regions,crop)?regions[crop]:crop;
  if(!Array.isArray(r)||r.length!==4||!r.every(unit)||!(r[2]>0&&r[3]>0)||
      !(r[0]+r[2]<=1&&r[1]+r[3]<=1))throw RangeError('Expected a normalized UV rectangle');
  return Object.freeze([...r])
}
function display(panel,tint,fallback,side){
  return new ShaderMaterial({
    name:'Rear view display',side,
    uniforms:{
      rearSource:panel.source,rearLive:panel.live,rearRect:{value:panel.transform},
      rearTint:{value:new Color(tint)},rearFallback:{value:new Color(fallback)}
    },
    vertexShader:`
      varying vec2 feedUV;
      uniform vec4 rearRect;
      void main(){
        feedUV=rearRect.xy+uv*rearRect.zw;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec2 feedUV;
      uniform sampler2D rearSource;
      uniform vec3 rearTint,rearFallback;
      uniform float rearLive;
      void main(){
        vec3 c=rearFallback;
        if(rearLive>.5)c=texture2D(rearSource,feedUV).rgb*rearTint;
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
}

// Clip the aperture before division by W. Testing a centre or even four
// corner points misses a narrow sliver or a display covering the whole view.
// A quad clipped by six planes has at most ten vertices.
function polygon(){return Array.from({length:12},()=>new Vector4())}
function projected(view,panel,layers,root){
  const o=panel.object;
  if(!panel.enabled||!layers.test(o.layers))return 0;
  for(let n=o;;n=n.parent){
    if(!n?.visible)return 0;
    if(n===root)break
  }
  const mat=o.material;
  if(mat?.visible===false||Array.isArray(mat)&&!mat.some(m=>m.visible))return 0;
  o.updateWorldMatrix(true,false);
  const m=view._matrix.multiplyMatrices(view._clip,o.matrixWorld);
  const x=panel.width*.5,y=panel.height*.5;
  let a=view._a,b=view._b,n=4;
  // w +/- axis is affine on the aperture. Its extrema are the centre
  // plus/minus projected half extents. Only straddled planes need clipping.
  const e=m.elements;
  let planes=0;
  for(let k=0;k<6;k++){
    const i=k>>1,s=k&1?1:-1,d=e[15]+s*e[12+i];
    const radius=x*Math.abs(e[3]+s*e[i])+y*Math.abs(e[7]+s*e[4+i]);
    if(d< -radius)return 0;
    if(d<radius)planes|=1<<k
  }
  for(let i=0;i<4;i++)a[i].set(i===1||i===2?x:-x,i<2?-y:y,0,1).applyMatrix4(m);
  for(let k=0;planes;k++,planes>>=1){
    if(!(planes&1))continue;
    const axis=k>>1,sign=k&1?1:-1;
    let u=a[n-1],du=u.w+sign*u.getComponent(axis),count=0;
    for(let i=0;i<n;i++){
      const v=a[i],dv=v.w+sign*v.getComponent(axis);
      if(du*dv<0)b[count++].copy(u).lerp(v,du/(du-dv));
      if(dv>=0)b[count++].copy(v);
      u=v;du=dv
    }
    if(count<3)return 0;
    const tmp=a;a=b;b=tmp;n=count
  }
  let area=0;
  for(let i=0,j=n-1;i<n;j=i++){
    const p=a[j],q=a[i];
    if(!(p.w>0))return 0;
    area+=(p.x*q.y-p.y*q.x)/(p.w*q.w)
  }
  const side=panel._side??mat?.side??FrontSide;
  if(side!==DoubleSide){
    const back=(area<0)!==(o.matrixWorld.determinant()<0);
    if(back!==(side===BackSide))return 0
  }
  return Math.abs(area)*view._viewport.z*view._viewport.w*.125
}

class Panel{
  constructor(owner,{object,parent,size,crop='full',flipX,flipY,tint=0xffffff,fallback=0x111921,doubleSided}){
    if(object!==undefined&&(!object?.isObject3D||parent!==undefined)||
       parent!==undefined&&!parent?.isObject3D)throw TypeError('Expected an object or parent');
    this._owner=owner;this._own=!object;this._enabled=true;
    this.visible=false;this.pixels=0;
    this.source={value:null};this.live={value:0};this.transform=new Vector4();
    this.setCrop(crop,flipX,flipY);
    if(object&&!size)throw TypeError('An existing aperture needs a panel size');
    const aspect=owner.width*this.crop[2]/(owner.height*this.crop[3]);
    size??=[aspect,1];
    if(!Array.isArray(size)||size.length!==2||![size[0],size[1]].every(v=>Number.isFinite(v)&&v>0))
      throw RangeError('Expected a positive panel size');
    this.width=size[0];this.height=size[1];
    this._side=doubleSided===undefined?undefined:doubleSided?DoubleSide:FrontSide;
    if(this._own){
      this._material=display(this,tint,fallback,this._side??FrontSide);
      this._geometry=new PlaneGeometry(this.width,this.height);
      object=new Mesh(this._geometry,this._material);
      object.name='Rear view panel';parent?.add(object)
    }
    this.object=object
  }
  get ready(){return this.live.value===1}
  get enabled(){return this._enabled}
  enable(flag=true){
    if(!this._owner||this._enabled===!!flag)return this;
    this._enabled=!!flag;
    if(!flag&&this.visible){
      this._owner.pixels-=this.pixels;this._owner.visible--;
      this.visible=false;this.pixels=0;this._show(null);
      if(!this._owner.visible)this._owner.invalidate()
    }
    return this
  }
  setCrop(crop,flipX=typeof crop==='string'&&crop!=='full',flipY=false){
    const r=this.crop=rectangle(crop);
    this.flipX=!!flipX;this.flipY=!!flipY;
    this.transform.set(r[0]+(flipX?r[2]:0),r[1]+(flipY?r[3]:0),flipX?-r[2]:r[2],flipY?-r[3]:r[3]);
    if(this._receiver)this._syncCrop();
    return this
  }
  _syncCrop(){
    const r=this.crop;
    this._receiver.setViewport(r[0],r[1]+(this.flipY?r[3]:0),r[2],this.flipY?-r[3]:r[3]);
    this._receiver.setTexture(this.source.value,this.flipX)
  }
  mapUV(u,v,out=new Vector2()){
    const s=this.transform;
    return out.set(s.x+s.z*u,s.y+s.w*v)
  }
  _show(texture){
    const changed=this.source.value!==texture;
    this.source.value=texture;
    this.live.value=texture?1:0;
    if(changed&&this._receiver)this._receiver.setTexture(texture,this.flipX)
  }
  _release(){
    this._owner=null;this._enabled=this.visible=false;this.pixels=0;this._show(null);
    if(this._receiver){this._receiver=null;this.object.removeFromParent()}
    if(this._own){
      const o=this.object;
      o.removeFromParent();this._geometry.dispose();this._material.dispose()
    }
  }
}

export class RearView{
  constructor({camera,scene,width=416,height=84,maxBytes=524288,hz=20,minPixels=16,
    hdr=false,layers,exclude=[]}={}){
    if(camera!==undefined)validateCamera(camera);
    if(scene!==undefined&&!scene?.isScene)throw TypeError('Expected a capture scene');
    if(layers!==undefined&&(!Number.isInteger(layers)||layers< -2147483648||layers>4294967295))
      throw RangeError('Expected a camera layer mask');
    if(!(Number.isFinite(minPixels)&&minPixels>=0))throw RangeError('Expected a minimum projected area');
    this.minPixels=minPixels;this._bpp=hdr?12:8;
    this._excluded=new Set(exclude);
    for(const o of this._excluded)if(!o?.isObject3D)throw TypeError('Expected an excluded object');
    this._panels=new Set();this._owned=new Set();this._own=!camera;
    this.scene=scene;this.camera=camera??new PerspectiveCamera(15.2,1,.1,180);
    this.frustum=new Frustum();this._clip=new Matrix4();this._matrix=new Matrix4();
    this._a=polygon();this._b=polygon();
    this._viewport=new Vector4();this._logical=new Vector4();this._box=new Vector4();this._check=new Vector4();
    this._limit=8192;this._checkDriver=true;this._last=this._next=null;
    this._epoch=this.count=this.warmups=this.visible=this.pixels=0;
    this.ready=this.disposed=this.lost=this._warming=false;
    this._onLost=()=>{this.lost=true;this.invalidate()};
    this._onRestore=()=>{this.lost=false;this._checkDriver=true;this.invalidate()};
    this._pass=new ViewTarget({width:1,height:1,hdr,mips:false,exclude:this._excluded,layers});
    // A direct field lets Stage release the old driver's disposal listeners
    // even when a hidden display isn't attached to the current scene.
    this.target=this._pass.target;this.texture=this.target.texture;
    this.texture.name='Salt rear view';
    this.setRate(hz);this.setSize(width,height,maxBytes)
  }
  get enabled(){return this._pass.enabled}
  get hdr(){return !!this._pass.hdr}
  get bytes(){return this.disposed?0:this._pass.bytes}
  get pending(){return !!this._pending}
  get busy(){return this._warming||this._pass.busy}
  get captureCamera(){return this._pass.camera}
  add(options={}){
    if(this.disposed||this.busy)throw Error('Rear view is not editable');
    for(const p of this._panels)if(p.object===options.object)throw Error('Panel already registered');
    const panel=new Panel(this,options);
    this._panels.add(panel);this._pass.exclude(panel.object);
    if(panel._own)this._owned.add(panel.object);
    this.invalidate();return panel
  }
  // A batched display has no independent mesh for visibility testing.
  // Mount only its aperture and publish actual texture transitions.
  bindPanel(parent,receiver,{crop='full',flipX,flipY,doubleSided=true}={}){
    const {center,normal,up,width,height}=receiver??{};
    if(!parent?.isObject3D||!center?.isVector3||!normal?.isVector3||!up?.isVector3||
      typeof receiver.setTexture!=='function'||typeof receiver.setViewport!=='function')
      throw TypeError('Expected a parent and a display receiver');
    if(this.disposed||this.busy)throw Error('Rear view is not editable');
    for(const p of this._panels)if(p._receiver===receiver)throw Error('Display already registered');
    const n=normal.clone().normalize(),side=new Vector3().crossVectors(up,n).normalize();
    if(!(side.lengthSq()>.99)||!Number.isFinite(center.lengthSq()))
      throw RangeError('Expected a finite centre and independent display axes');
    const object=new Object3D();
    object.name='Rear view aperture';
    object.position.copy(center);
    object.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(side,new Vector3().crossVectors(n,side),n));
    const panel=this.add({object,size:[width,height],crop,flipX,flipY,doubleSided});
    panel._receiver=receiver;
    try{panel._syncCrop();parent.add(object)}
    catch(error){this.remove(panel);throw error}
    return panel
  }
  remove(panel){
    if(this.disposed||this.busy||!this._panels.delete(panel))return false;
    if(!this._excluded.has(panel.object))this._pass.ignored.delete(panel.object);
    this._owned.delete(panel.object);panel._release();this.invalidate();return true
  }
  exclude(...objects){return this._filter(objects,true)}
  include(...objects){return this._filter(objects,false)}
  _filter(objects,hide){
    if(this.disposed||this.busy)throw Error('Rear view is not editable');
    for(const o of objects)if(!o?.isObject3D)throw TypeError('Expected an excluded object');
    let changed=false;
    for(const o of objects){
      if(this._excluded.has(o)===hide)continue;
      changed=true;
      if(hide){this._excluded.add(o);this._pass.ignored.add(o)}
      else{
        this._excluded.delete(o);this._pass.ignored.delete(o);
        // A registered receiver is always excluded to avoid feedback.
        for(const p of this._panels)if(p.object===o)this._pass.ignored.add(o)
      }
    }
    return changed?this.invalidate():this
  }
  setRate(hz){
    if(!(Number.isFinite(hz)&&hz>=0&&hz<=1000))throw RangeError('Expected a capture rate from 0 to 1000 Hz');
    if(this.hz!==hz){
      this.hz=hz;this._period=hz?1/hz:Infinity;
      this._next=this._last===null?null:this._last+this._period
    }
    return this
  }
  _fit(){
    const w=this.width,h=this.height,n=Math.floor(this.maxBytes/this._bpp);
    const scale=Math.min(1,this._limit/Math.max(w,h),Math.sqrt(n/(w*h)));
    const x=Math.min(n,Math.max(1,Math.floor(w*scale)));
    const y=Math.min(Math.floor(n/x),Math.max(1,Math.floor(h*scale)));
    this._pass.setSize(x,y);this._trimmed=false
  }
  setSize(width,height,maxBytes=this.maxBytes){
    if(!dimension(width)||!dimension(height)||!Number.isSafeInteger(maxBytes)||maxBytes<this._bpp)
      throw RangeError('Expected positive target dimensions and a usable byte limit');
    if(this.disposed||this.busy||this._renderer?.getRenderTarget()===this.target)
      throw Error('Cannot resize an active or disposed rear view');
    if(this.width===width&&this.height===height&&this.maxBytes===maxBytes)return this;
    this.width=width;this.height=height;this.maxBytes=maxBytes;
    if(this._own){this.camera.aspect=width/height;this.camera.updateProjectionMatrix()}
    this.invalidate();this._fit();return this
  }
  trim(){
    if(this.disposed||this.busy||this._renderer?.getRenderTarget()===this.target||
       this.target.width===1&&this.target.height===1)return false;
    this.invalidate();this._pass.setSize(1,1);this._trimmed=true;return true
  }
  enable(flag=true){
    if(!this.disposed&&this.enabled!==!!flag){this._pass.enable(!!flag);this.invalidate()}
    return this
  }
  _publish(ready){
    this.ready=ready;
    for(const p of this._panels)p._show(ready&&p.visible?this.texture:null)
  }
  invalidate(){
    this._cancel?.();this._epoch++;this._last=this._next=this._pending=this._scene=null;
    this.visible=this.pixels=0;
    for(const p of this._panels){p.visible=false;p.pixels=0}
    this._publish(false);this._pass.invalidate();return this
  }
  _bind(stage){
    const r=stage.renderer;
    if(this.disposed||!this.enabled||this.busy||active.has(r)||r.getRenderTarget()===this.target)return false;
    if(this.lost||stage.lost||stage.disposed){this.invalidate();return false}
    if(this._renderer&&r!==this._renderer)throw Error('Use one renderer per rear view');
    if(this._checkDriver){
      if(r.capabilities?.reversedDepthBuffer)throw TypeError('Expected a standard WebGL depth buffer');
      this._limit=Math.min(8192,r.capabilities?.maxTextureSize??8192);
      if(this.hdr&&r.extensions&&!r.extensions.has('EXT_color_buffer_float')&&!r.extensions.has('EXT_color_buffer_half_float')){
        this.texture.type=UnsignedByteType;this._pass.hdr=false;this._bpp=8
      }
      if(!this._trimmed)this._fit();
      this._checkDriver=false
    }
    if(!this._renderer){
      this._renderer=r;
      // Invalidate before Stage.onContext, so a restoration handler may
      // warm this feed immediately. Neither listener issues a GL command.
      r.domElement?.addEventListener('webglcontextlost',this._onLost,captureEvent);
      r.domElement?.addEventListener('webglcontextrestored',this._onRestore,captureEvent)
    }
    const scene=this.scene??stage.scene;
    if(!scene?.isScene||!stage.scene?.isScene)throw TypeError('Expected a source and a display scene');
    if(this._scene!==scene){this.invalidate();this._scene=scene}
    return true
  }
  _camera(){
    const c=this.camera;
    validateCamera(c);c.updateWorldMatrix(true,false);
    if(this._trimmed)this._fit();
    const rear=this._pass.prepare(c,identity);
    rear.view=c.view?Object.assign(rear.view??{},c.view):null;
    if(c.isPerspectiveCamera){
      rear.fov=c.fov;rear.aspect=c.aspect;rear.focus=c.focus;
      rear.filmGauge=c.filmGauge;rear.filmOffset=c.filmOffset
    }else{rear.top=c.top;rear.bottom=c.bottom;rear.left=c.left;rear.right=c.right}
    this.frustum.setFromProjectionMatrix(this._matrix.multiplyMatrices(rear.projectionMatrix,rear.matrixWorldInverse));
    return rear
  }
  prepare(stage){
    if(!this._bind(stage))return null;
    const c=stage.camera,t=stage.time;
    this._pending=null;
    validateCamera(c);
    if(!Number.isFinite(t))throw RangeError('Expected frame time in seconds');
    c.updateWorldMatrix(true,false);
    this._clip.multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse);
    const v=stage.renderer.getCurrentViewport(this._viewport);
    this.visible=this.pixels=0;
    const available=!stage.hidden&&!stage.outside&&v.z>0&&v.w>0;
    for(const p of this._panels){
      const size=p.pixels=available?projected(this,p,c.layers,stage.scene):0;
      p.visible=size>1e-8&&size>=this.minPixels;
      if(p.visible){this.visible++;this.pixels+=size}
    }
    if(!this.visible){this._publish(false);return null}
    if(this.ready&&t>=this._last&&t+1e-7<this._next){this._publish(true);return null}
    const rear=this._camera();
    this._pending=stage;this._time=t;this._frame=stage.frame;
    return rear
  }
  render(){
    const s=this._pending;
    if(!s||this.busy||active.has(this._renderer))return false;
    this._pending=null;
    if(s.time!==this._time||s.frame!==this._frame||s.hidden||s.outside||s.lost||s.disposed||
       s.renderer!==this._renderer||(this.scene??s.scene)!==this._scene||
       this._renderer.getRenderTarget()===this.target){
      this.invalidate();return false
    }
    return this._draw(false)
  }
  capture(stage){return !!this.prepare(stage)&&this.render()}

  _draw(warm){
    const r=this._renderer,pass=this._pass,epoch=this._epoch;
    const target=r.getRenderTarget(),test=r.getScissorTest(),color=r.autoClearColor,depth=r.autoClearDepth;
    const shadows=r.shadowMap.needsUpdate;
    r.getCurrentViewport(this._viewport);r.getViewport(this._logical);r.getScissor(this._box);
    const fresh=!this.ready||this._time<this._last||this._time-this._last>2*this._period+1e-7;
    this._publish(false);active.add(r);
    try{
      r.autoClearColor=r.autoClearDepth=true;r.shadowMap.needsUpdate=false;
      const ok=pass.render(r,this._scene,pass.camera,epoch);
      if(!ok||this.disposed||this._epoch!==epoch||r.getContext?.()?.isContextLost?.())return false;
      if(warm){this.warmups++;return true}
      // Keep fractional phase at 60/90/144 Hz. A suspended tab owes no
      // catch-up burst, even when its simulation clock skips a long way.
      const t=this._last=this._time,p=this._period;
      if(fresh||!this.hz)this._next=t+p;
      else this._next+=p*(1+Math.floor((t-this._next+1e-7)/p));
      this._publish(true);this.count++;return true
    }finally{
      active.delete(r);r.autoClearColor=color;r.autoClearDepth=depth;r.shadowMap.needsUpdate=shadows;
      // ViewTarget restores excluded visibility, shadow updates, XR,
      // autoClear, render target, cube face and mip, including on failure.
      const view=!r.getViewport(this._check).equals(this._logical),
        box=!r.getScissor(this._check).equals(this._box),scissor=r.getScissorTest()!==test;
      if(view)r.setViewport(this._logical);
      if(box)r.setScissor(this._box);
      if(scissor)r.setScissorTest(test);
      if(target&&(view||box||scissor))r.setRenderTarget(target,r.getActiveCubeFace(),r.getActiveMipmapLevel());
      if(!r.getCurrentViewport(this._check).equals(this._viewport))r.setViewport(this._logical);
      if(this.disposed&&!this._warming)this._release()
    }
  }
  async warmup(stage,{signal}={}){
    signal?.throwIfAborted();
    if(!this._bind(stage))return false;
    this._pending=null;
    const r=this._renderer,c=this._camera(),epoch=this._epoch;
    this._warming=true;
    let abort;
    try{
      // Compile against this output transform. This helper restores the
      // previous target synchronously, before waiting for parallel links.
      const cancelled=new Promise((resolve,reject)=>{
        this._cancel=()=>resolve(false);
        abort=()=>reject(signal.reason);
        signal?.addEventListener('abort',abort,{once:true})
      });
      let work;
      const hidden=[];
      active.add(r);
      try{
        // Three counts visible lights while choosing the shader. Hiding
        // the vehicle only on the real draw would miss its headlight variant.
        for(const o of this._pass.ignored)if(o.visible){hidden.push(o);o.visible=false}
        work=compileForTarget(r,this._scene,c,undefined,this.target)
      }finally{
        for(const o of hidden)o.visible=true;
        active.delete(r)
      }
      const done=await Promise.race([Promise.resolve(work).then(()=>true),cancelled]);
      signal?.throwIfAborted();
      if(!done||this.disposed||this.lost||epoch!==this._epoch||stage.disposed||stage.lost||
         r!==stage.renderer||this._scene!==(this.scene??stage.scene)||
         r.getRenderTarget()===this.target||active.has(r))return false;
      // Some drivers defer work until the first draw. Prime the actual
      // target once behind the loader. Never present this as a live frame.
      this._camera();
      const drawn=this._draw(true);
      signal?.throwIfAborted();return drawn
    }finally{
      signal?.removeEventListener('abort',abort);
      this._cancel=null;this._warming=false;
      if(this.disposed)this._release()
    }
  }
  report(){
    return {enabled:this.enabled,ready:this.ready,pending:this.pending,busy:this.busy,
      panels:this._panels.size,visible:this.visible,pixels:this.pixels,count:this.count,warmups:this.warmups,
      width:this.target.width,height:this.target.height,hdr:this.hdr,bytes:this.bytes,maxBytes:this.maxBytes,hz:this.hz,
      last:this._last,lost:this.lost,disposed:this.disposed}
  }
  _release(){
    const canvas=this._renderer?.domElement;
    canvas?.removeEventListener('webglcontextlost',this._onLost,captureEvent);
    canvas?.removeEventListener('webglcontextrestored',this._onRestore,captureEvent);
    for(const panel of this._panels)panel._release();
    this._panels.clear();this._owned.clear();this._excluded.clear();this._pass.dispose();
    if(this._own)this.camera.removeFromParent();
    this._renderer=this._scene=this.scene=null
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this._pass.enable(false);this.invalidate();
    if(!this.busy)this._release()
  }
}
