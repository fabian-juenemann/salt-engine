import {
  Color,Matrix3,Matrix4,Mesh,Object3D,Plane,PlaneGeometry,Ray,ShaderMaterial,
  Vector3,Vector4,WebGLCoordinateSystem
} from 'three';
import {ViewTarget,clipProjection} from './planar.js';

// Adapted from Three.js r187 webgl_portal.renderPortal, MIT.
// Copyright (c) 2010-2026 three.js authors. See NOTICE.txt and docs/portal.md.
// https://github.com/mrdoob/three.js/blob/r187/examples/webgl_portal.html#L169-L189
// The same entrance-local X/Z turn maps the whole camera, object poses and rays.
const turn=new Matrix4().makeScale(-1,1,-1),active=new WeakSet();
const unitZ=new Vector3(0,0,1);
function scaleOf(m){
  const e=m.elements,x=e[0],y=e[1],z=e[2],a=e[4],b=e[5],c=e[6],u=e[8],v=e[9],w=e[10];
  const s=x*x+y*y+z*z,t=s*1e-6;
  if(!e.every(Number.isFinite)||!(s>1e-16)||Math.abs(a*a+b*b+c*c-s)>t||Math.abs(u*u+v*v+w*w-s)>t||
    Math.abs(x*a+y*b+z*c)>t||Math.abs(x*u+y*v+z*w)>t||Math.abs(a*u+b*v+c*w)>t||!(m.determinant()>0))return 0;
  return Math.sqrt(s)
}

// Clip in homogeneous coordinates before dividing by W. The projected door can
// cover the viewport even when every original corner is behind a clip plane.
function polygon(){return Array.from({length:12},()=>new Vector4())}
function clipQuad(src,dst,m,x,y,out){
  src[0].set(-x,-y,0,1).applyMatrix4(m);src[1].set(x,-y,0,1).applyMatrix4(m);
  src[2].set(x,y,0,1).applyMatrix4(m);src[3].set(-x,y,0,1).applyMatrix4(m);
  let count=4;
  for(let plane=0;plane<6;plane++){
    const axis=plane>>1,sign=plane&1?1:-1;
    let a=src[count-1],s=a.w+sign*a.getComponent(axis),n=0;
    for(let i=0;i<count;i++){
      const b=src[i],t=b.w+sign*b.getComponent(axis);
      if((s<0)!==(t<0))dst[n++].copy(a).lerp(b,s/(s-t));
      if(t>=0)dst[n++].copy(b);
      a=b;s=t
    }
    if(n<3)return 0;
    const tmp=src;src=dst;dst=tmp;count=n
  }
  let x0=1,y0=1,x1=-1,y1=-1,area=0;
  for(let i=0;i<count;i++){
    const a=src[i],b=src[i+1===count?0:i+1];
    if(a.w<=0)return 0;
    area+=(a.x*b.y-b.x*a.y)/(a.w*b.w);
    const u=a.x/a.w,v=a.y/a.w;
    x0=Math.min(u,x0);x1=Math.max(u,x1);y0=Math.min(v,y0);y1=Math.max(v,y1)
  }
  out.set(x0,y0,x1,y1);
  return Math.abs(area)*.5
}

function dimension(want,current,limit){
  const size=Math.min(limit,Math.max(1,Math.ceil(want/32)*32));
  return current<=limit&&size<current&&size>current*.66?current:size
}
function material(map,projector,fallback){
  return new ShaderMaterial({
    uniforms:{through:{value:map},projector:{value:projector},available:{value:0},closed:{value:new Color(fallback)}},
    vertexShader:`
      uniform mat4 projector;
      varying vec3 gate;
      void main(){
        vec4 p=vec4(position,1.);
        gate=(projector*p).xyw;
        gl_Position=projectionMatrix*modelViewMatrix*p;
      }`,
    fragmentShader:`
      uniform sampler2D through;
      uniform vec3 closed;
      uniform float available;
      varying vec3 gate;
      void main(){
        vec3 color=closed;
        if(available>.5&&gate.z>0.)color=texture2D(through,gate.xy/gate.z*.5+.5).rgb;
        gl_FragColor=vec4(color,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
}

export class Portal{
  constructor({entry=new Object3D(),exit,size=[2,3],width=512,height=512,resolution=1,
    minPixels=16,bias=.001,fallback=0x141820,exclude=[],layers,hdr=false,overscan=1}={}){
    if(!entry?.isObject3D||!exit?.isObject3D||entry===exit)throw TypeError('Expected two distinct portal frames');
    if(!Array.isArray(size)||size.length!==2||!size.every(v=>Number.isFinite(v)&&v>0)||
       ![width,height].every(v=>Number.isInteger(v)&&v>0&&v<=8192)||
       ![minPixels,bias,resolution].every(v=>Number.isFinite(v)&&v>=0)||!resolution||!(overscan>=1&&overscan<=2))throw RangeError('Bad portal dimensions');
    this.overscan=overscan;
    this.entry=entry;this.exit=exit;this.width=width;this.height=height;
    this._x=size[0]/2;this._y=size[1]/2;this._density=resolution;this._minimum=minPixels;
    const pass=this._pass=new ViewTarget({width:1,height:1,hdr,mips:false,exclude,layers,bias});
    pass.target.texture.name='Salt portal';
    this._projector=new Matrix4();this._crop=new Matrix4();
    this.mesh=new Mesh(new PlaneGeometry(...size),material(pass.target.texture,this._projector,fallback));
    this.mesh.name='Portal surface';this._available=this.mesh.material.uniforms.available;
    entry.add(this.mesh);pass.exclude(this.mesh);
    this._source=new Matrix4();this._inverse=new Matrix4();this._dest=new Matrix4();
    this._map=new Matrix4();this._linear=new Matrix3();this._plane=new Plane();
    this._a=new Vector3();this._b=new Vector3();this._origin=new Vector3();
    this._src=polygon();this._dst=polygon();this.crop=new Vector4();
    this._viewport=new Vector4();this._logical=new Vector4();this._scissor=new Vector4();this._check=new Vector4();
    this.epoch=this.pixels=0;this.disposed=false
  }
  get target(){return this._pass.target}
  get bytes(){return this.disposed?0:this._pass.bytes}
  get camera(){return this._pass.camera}
  get ready(){return this._pass.ready}
  get count(){return this._pass.count}
  get enabled(){return this._pass.enabled}
  get transform(){
    if(!this._sync())throw Error('Portal requires live frames with positive uniform world scale');
    return this._map
  }
  get scale(){return this._sync()?this._ratio:0}
  _hide(){this._pass.ready=false;this._available.value=this.pixels=0;return false}
  invalidate(){this.epoch++;this._pass.invalidate();this._hide();return this}
  // Free an inactive framebuffer without replacing the material's texture.
  trim(){
    const pass=this._pass,t=pass.target;
    if(this.disposed||pass.busy||t.width===1&&t.height===1||this._renderer?.getRenderTarget()===t)return false;
    this.invalidate();pass.setSize(1,1);return true
  }
  enable(flag=true){
    if(!this.disposed&&this.enabled!==flag){this._pass.enable(flag);this.invalidate()}
    return this
  }
  exclude(...objects){this._pass.exclude(...objects);return this.invalidate()}
  _sync(){
    if(this.disposed)return false;
    const from=this.entry,to=this.exit;
    from.updateWorldMatrix(true,false);to.updateWorldMatrix(true,false);
    if(this._valid&&this._source.equals(from.matrixWorld)&&this._dest.equals(to.matrixWorld))return true;
    const a=scaleOf(from.matrixWorld),b=scaleOf(to.matrixWorld);
    if(!a||!b){this._valid=false;return this._hide()}
    this._source.copy(from.matrixWorld);this._dest.copy(to.matrixWorld);
    this._inverse.copy(this._source).invert();this._ratio=b/a;this._entryScale=a;
    this._map.multiplyMatrices(this._dest,turn).multiply(this._inverse);
    this._linear.setFromMatrix4(this._map);
    const normal=this._plane.normal.copy(unitZ).transformDirection(this._dest);
    this._plane.setFromNormalAndCoplanarPoint(normal,this._origin.setFromMatrixPosition(this._dest));
    this._valid=true;this.invalidate();return true
  }
  point(p,out=new Vector3()){return out.copy(p).applyMatrix4(this.transform)}
  vector(v,out=new Vector3()){
    if(!this._sync())throw Error('Invalid portal transform');
    return out.copy(v).applyMatrix3(this._linear)
  }
  matrix(world,out=new Matrix4()){return out.multiplyMatrices(this.transform,world)}
  _inside(x,y,margin){
    const d=margin/this._entryScale;
    return Math.abs(x)<=this._x-d+1e-10&&Math.abs(y)<=this._y-d+1e-10
  }
  crosses(from,to,margin=0){
    if(!Number.isFinite(margin)||margin<0)throw RangeError('Invalid crossing margin');
    if(!this.enabled||!this._sync())return false;
    const a=this._a.copy(from).applyMatrix4(this._inverse),b=this._b.copy(to).applyMatrix4(this._inverse);
    if(a.z<=1e-10||b.z>1e-10)return false;
    if(b.z>0)b.z=0;
    a.lerp(b,a.z/(a.z-b.z));return this._inside(a.x,a.y,margin)
  }
  // Start the remote ray just past the exit clip plane. maxDistance can be the
  // nearest opaque hit in the source world, measured from the incoming origin.
  ray(ray,out=new Ray(),maxDistance=Infinity){
    if(typeof maxDistance!=='number'||!(maxDistance>=0))throw RangeError('Invalid ray distance');
    if(!this.enabled||!this._sync())return null;
    const p=this._a.copy(ray.origin).applyMatrix4(this._inverse);
    const d=this._b.copy(ray.direction).transformDirection(this._inverse);
    if(!(p.z>0&&d.z<-1e-8))return null;
    const t=-p.z/d.z;
    if(t*this._entryScale>maxDistance+1e-8)return null;
    p.addScaledVector(d,t);
    if(!this._inside(p.x,p.y,0))return null;
    out.direction.copy(ray.direction).transformDirection(this._map);
    out.origin.set(-p.x,p.y,0).applyMatrix4(this._dest).addScaledVector(out.direction,(this._pass.bias+1e-6)/-d.z);
    return out
  }
  _frame(cam,width,height,limit){
    const p=this._projector.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse).multiply(this._source);
    // Overscan clips the door against a wider view, so the part just outside
    // the screen is already captured when the camera turns before a refresh.
    const o=this.overscan,e0=p.elements;
    if(o>1)for(let i=0;i<16;i+=4){e0[i]/=o;e0[i+1]/=o}
    const area=clipQuad(this._src,this._dst,p,this._x,this._y,this.crop)*o*o;
    if(o>1)for(let i=0;i<16;i+=4){e0[i]*=o;e0[i+1]*=o}
    this.pixels=area*width*height*.25;
    if(!(area>1e-12&&this.pixels>=this._minimum))return false;
    const c=this.crop;
    if(o>1)c.multiplyScalar(o);
    // Keep one source pixel for bilinear filtering on exposed portal edges.
    c.x=Math.max(-o,c.x-2/width);c.y=Math.max(-o,c.y-2/height);
    c.z=Math.min(o,c.z+2/width);c.w=Math.min(o,c.w+2/height);
    const sx=2/(c.z-c.x),sy=2/(c.w-c.y),w=width/sx,h=height/sy;
    const mx=Math.min(limit,this.width),my=Math.min(limit,this.height);
    const density=Math.min(this._density,mx/w,my/h);
    this._pass.setSize(dimension(w*density,this.target.width,mx),dimension(h*density,this.target.height,my));
    this._crop.set(sx,0,0,-.5*(c.x+c.z)*sx, 0,sy,0,-.5*(c.y+c.w)*sy, 0,0,1,0, 0,0,0,1);
    p.premultiply(this._crop);
    const a=this._pass.prepare(cam,this._map),scale=this._ratio;
    // A Three.js camera drops scale from its inverse. Keep the basis rigid and
    // express the change of world units in the projection and depth range.
    a.matrix.compose(a.position,a.quaternion,a.scale.set(1,1,1));a.updateMatrixWorld(true);
    a.near*=scale;a.far*=scale;
    const e=a.projectionMatrix.elements;
    if(a.isPerspectiveCamera){for(let i=12;i<16;i++)e[i]*=scale}
    else for(let i=0;i<12;i++)e[i]/=scale;
    a.projectionMatrix.premultiply(this._crop);
    return clipProjection(a,this._plane,-this._pass.bias)
  }
  capture(renderer,scene,camera,epoch=0){
    const pass=this._pass;
    if(!this.enabled||pass.busy||active.has(renderer)||renderer.getRenderTarget()===this.target)return false;
    if(!(camera?.isPerspectiveCamera||camera?.isOrthographicCamera)||camera.isArrayCamera||
       camera.coordinateSystem!==WebGLCoordinateSystem||camera.reversedDepth||renderer.capabilities?.reversedDepthBuffer)
      throw TypeError('Expected a standard WebGL perspective or orthographic camera');
    if(!scene?.isScene)throw TypeError('Expected a destination scene');
    if(!this._sync()||!this.mesh.material.visible||!camera.layers.test(this.mesh.layers))return this._hide();
    for(let o=this.mesh;o;o=o.parent)if(!o.visible)return this._hide();
    camera.updateWorldMatrix(true,false);
    const v=renderer.getCurrentViewport(this._viewport);
    if(!pass.changed(camera,epoch)&&this._width===v.z&&this._height===v.w&&scene===this._scene&&renderer===this._renderer)return false;
    this._hide();
    const eye=this._a.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(this._inverse);
    if(eye.z<=0||v.z<=0||v.w<=0)return false;
    if(camera.isOrthographicCamera&&camera.getWorldDirection(this._b).transformDirection(this._inverse).z>=0)return false;
    if(!this._frame(camera,v.z,v.w,renderer.capabilities?.maxTextureSize??8192))return false;
    const token=this.epoch,r=renderer,previous=r.getRenderTarget();
    const color=r.autoClearColor,depth=r.autoClearDepth,test=r.getScissorTest();
    r.getScissor(this._scissor);r.getViewport(this._logical);
    active.add(r);
    try{
      r.autoClearColor=r.autoClearDepth=true;
      const ok=pass.render(r,scene,camera,epoch);
      if(!ok||this.disposed||this.epoch!==token)return this._hide();
      this._scene=scene;this._renderer=r;this._width=v.z;this._height=v.w;
      this._available.value=1;return true
    }finally{
      active.delete(r);r.autoClearColor=color;r.autoClearDepth=depth;
      // ViewTarget restores render target, face, mip, auto-clear, XR, shadows and exclusions.
      if(!r.getViewport(this._check).equals(this._logical))r.setViewport(this._logical);
      if(!r.getScissor(this._check).equals(this._scissor))r.setScissor(this._scissor);
      if(r.getScissorTest()!==test)r.setScissorTest(test);
      if(previous&&!r.getCurrentViewport(this._check).equals(v))r.setViewport(v);
      if(this.disposed)this._release()
    }
  }
  _release(){
    this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose();
    this._pass.dispose();this._scene=this._renderer=null
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this._pass.enable(false);this._hide();
    if(!this._pass.busy)this._release()
  }
}
