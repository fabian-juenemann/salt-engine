import {
  Color,DepthTexture,DoubleSide,Frustum,HalfFloatType,LinearFilter,Matrix4,Mesh,NearestFilter,PerspectiveCamera,Scene,
  ShaderMaterial,Sphere,UnsignedByteType,UnsignedIntType,Vector2,Vector3,Vector4,
  WebGLCoordinateSystem,WebGLRenderTarget
} from 'three';
import {lightGLSL,outputGLSL} from './lighting.js';

const slot=value=>({value});
const maxFaces=32;
const validVec=p=>Number.isFinite(p.x+p.y+p.z);
const worldNormal=(v,m)=>v.transformDirection(m);
const bounded=(value,lo,hi)=>Number.isFinite(value)&&value>=lo&&value<=hi;

// The local coordinate system is normalized to the mesh's bounding sphere.
// Bake one plane per face of a *closed, convex* outward-oriented polyhedron.
// Weld duplicated positions for the edge test without touching the source.
function describe(mesh,shape){
  if(!mesh?.isMesh||mesh.isInstancedMesh||mesh.isSkinnedMesh||mesh.morphTargetInfluences?.length||
    !mesh.geometry?.attributes.position||(!['sphere','convex'].includes(shape)))
    throw TypeError('Expected a rigid sphere or convex mesh');
  const g=mesh.geometry,p=g.attributes.position,index=g.index;
  const count=index?.count??p.count;
  if(!p.count||p.itemSize!==3||p.count>1e6||count<12||count>6e6||count%3||g.drawRange.start||g.drawRange.count<count)
    throw RangeError('Expected complete glass geometry');
  const center=new Vector3(),lo=new Vector3(Infinity,Infinity,Infinity),hi=lo.clone().negate(),q=new Vector3();
  for(let i=0;i<p.count;i++){
    q.fromBufferAttribute(p,i);
    if(!validVec(q))throw RangeError('Nonfinite glass position');
    lo.min(q);hi.max(q)
  }
  center.addVectors(lo,hi).multiplyScalar(.5);
  let min=Infinity,max=0;
  for(let i=0;i<p.count;i++){
    const d=q.fromBufferAttribute(p,i).distanceToSquared(center);
    max=Math.max(max,d);min=Math.min(min,d)
  }
  const radius=Math.sqrt(max);
  if(!bounded(radius,1e-7,1e9))throw RangeError('Degenerate glass bounds');
  const sphere=new Sphere(center,radius);
  const get=i=>index?index.getX(i):i;
  if(shape==='sphere'){
    if(min<max*.94)throw RangeError('Expected a spherical mesh. Apply ellipsoid scaling to the object');
    // Equal corner radii alone also describe a cube. Check orientation and
    // signed volume relative to the analytic sphere before attaching it.
    const a=new Vector3(),b=new Vector3();
    let volume=0;
    for(let i=0;i<count;i+=3){
      a.fromBufferAttribute(p,get(i)).sub(center);
      b.fromBufferAttribute(p,get(i+1)).sub(center);
      q.fromBufferAttribute(p,get(i+2)).sub(center);
      const piece=a.dot(b.cross(q));
      if(piece < -1e-8*radius*max)throw RangeError('Expected outward winding on sphere');
      volume+=piece
    }
    if(!bounded(volume/(radius*max),18,26)||g.type==='SphereGeometry'&&
      (g.parameters.phiLength<2*Math.PI||g.parameters.thetaLength<Math.PI))
      throw RangeError('Expected a complete sphere');
    return {sphere,planes:null}
  }
  if(count>12288||p.count>12288)throw RangeError('Expected a small convex polyhedron');
  const points=[],unique=new Map(),vertices=[],middle=new Vector3();
  for(let i=0;i<p.count;i++){
    const v=new Vector3().fromBufferAttribute(p,i).sub(center).divideScalar(radius);
    middle.add(v);
    const key=Math.round(v.x*1e5)+','+Math.round(v.y*1e5)+','+Math.round(v.z*1e5);
    if(!unique.has(key))unique.set(key,unique.size);
    vertices.push(unique.get(key));points.push(v)
  }
  middle.divideScalar(p.count);
  const planes=[],edges=new Map();
  function edge(a,b){
    if(a===b||edges.has(a*16384+b))throw RangeError('Repeated glass edge');
    edges.set(a*16384+b,b*16384+a)
  }
  const normal=new Vector3(),ab=new Vector3();
  for(let i=0;i<count;i+=3){
    const a=get(i),b=get(i+1),c=get(i+2);
    if(!points[a]||!points[b]||!points[c])throw RangeError('Bad glass index');
    normal.subVectors(points[b],points[a]).cross(ab.subVectors(points[c],points[a]));
    if(normal.lengthSq()<1e-16)continue;
    normal.normalize();
    edge(vertices[a],vertices[b]);edge(vertices[b],vertices[c]);edge(vertices[c],vertices[a]);
    const d=normal.dot(points[a]);
    if(normal.dot(middle)>=d-1e-7)throw RangeError('Expected outward winding on closed glass');
    if(planes.some(o=>o.x*normal.x+o.y*normal.y+o.z*normal.z>.9999999&&Math.abs(o.w-d)<1e-5))continue;
    if(planes.length>=maxFaces)throw RangeError('Glass has more than 32 planes');
    if(points.some(v=>normal.dot(v)>d+1e-5))throw RangeError('Glass is not convex');
    planes.push(new Vector4(normal.x,normal.y,normal.z,d))
  }
  if(planes.length<4||[...edges.values()].some(e=>!edges.has(e)))throw RangeError('Open glass geometry');
  return {sphere,planes}
}

function localMatrix(out,m,sphere){
  const d=m.determinant();
  if(!Number.isFinite(d)||!d)throw RangeError('Glass has a singular transform');
  out.copy(m).invert();
  const a=out.elements,c=sphere.center;
  a[12]-=c.x;a[13]-=c.y;a[14]-=c.z;
  for(let i=0;i<15;i++)a[i]/=sphere.radius;
  return out
}

// Extremes of (row.xyz * u + row.w) / (clipW.xyz * u + clipW.w)
// on the local unit sphere. Perspective projection of an ellipsoid is
// bounded exactly, including nested non-uniform transforms and shear.
function axis(m,i,w,x,y,z,a,out){
  const b=m[i]*x+m[i+4]*y+m[i+8]*z-m[12+i]*w;
  const c=m[12+i]**2-m[i]**2-m[i+4]**2-m[i+8]**2;
  const r=Math.sqrt(Math.max(0,b*b-a*c));
  out[i]=(-b-r)/a;out[i+2]=(-b+r)/a
}
function cropMatrix(out,source,b){
  const w=b[2]-b[0],h=b[3]-b[1];
  return out.set(2/w,0,0,-(b[2]+b[0])/w,0,2/h,0,-(b[3]+b[1])/h,0,0,1,0,0,0,0,1)
    .multiply(source.projectionMatrix)
}
function crop(c,source){
  const cam=c.camera,clip=c.projected;
  clip.multiplyMatrices(source.projectionMatrix,source.matrixWorldInverse);
  clip.multiply(c.toWorld.copy(c.inverse).invert());
  const m=clip.elements,x=m[3],y=m[7],z=m[11],w=m[15],r=Math.hypot(x,y,z);
  if(w+r<=source.near||w-r>=source.far||!c.frustum.setFromProjectionMatrix(clip).intersectsSphere(c.unit))return false;
  const b=c.rect;
  if(w-r<=source.near){
    b[0]=b[1]=-1;b[2]=b[3]=1;c.body.set(b)
  }else{
    const a=w*w-r*r;
    axis(m,0,w,x,y,z,a,b);axis(m,1,w,x,y,z,a,b);
    for(let i=0;i<2;i++){
      const span=b[i+2]-b[i],extra=span*c.margin;
      c.body[i]=Math.max(-1,b[i]-span*.01);c.body[i+2]=Math.min(1,b[i+2]+span*.01);
      b[i]=Math.max(-1,b[i]-extra);b[i+2]=Math.min(1,b[i+2]+extra)
    }
  }
  const width=b[2]-b[0],height=b[3]-b[1];
  if(!(width>1e-7&&height>1e-7))return false;
  // Keep the layer behind an occluder when it is entirely in front of
  // the glass. The main view still draws the occluder normally.
  cam.near=Math.max(source.near,w-1.002*r);cam.far=source.far;
  cam.layers.mask=source.layers.mask;
  cam.matrix.copy(source.matrixWorld);cam.matrixWorld.copy(source.matrixWorld);
  cam.matrix.decompose(cam.position,cam.quaternion,cam.scale);
  cam.matrixWorldInverse.copy(source.matrixWorldInverse);
  cropMatrix(cam.projectionMatrix,source,b);
  if(cam.near>source.near){
    const p=cam.projectionMatrix.elements,d=cam.far-cam.near;
    p[10]=-(cam.far+cam.near)/d;p[14]=-2*cam.near*cam.far/d
  }
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  c.uniforms.glassVP.value.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse);
  c.uniforms.glassClip.value.set(cam.near,cam.far);
  return true
}

// A CPU counterpart for picking and for independent optical checks. The
// transformed direction is deliberately left at its transported length.
// This keeps ray parameters in world units after nonuniform scaling.
function segment(planes,m,p,d){
  const q=p.clone().applyMatrix4(m),v=d.clone(),a=m.elements;
  v.set(d.x*a[0]+d.y*a[4]+d.z*a[8],d.x*a[1]+d.y*a[5]+d.z*a[9],d.x*a[2]+d.y*a[6]+d.z*a[10]);
  if(planes){
    let start=-Infinity,end=Infinity,front,back;
    for(const f of planes){
      const offset=f.w-f.x*q.x-f.y*q.y-f.z*q.z,speed=f.x*v.x+f.y*v.y+f.z*v.z;
      if(Math.abs(speed)<1e-14){if(offset<0)return null;continue}
      const t=offset/speed;
      if(speed>0){if(t<end){end=t;back=f}}
      else if(t>start){start=t;front=f}
    }
    if(start>=end||end<=0||!front||!back)return null;
    return {start,end,n0:new Vector3().copy(front),n1:new Vector3().copy(back)}
  }
  const len=v.lengthSq(),b=q.dot(v),disc=b*b-len*(q.lengthSq()-1);
  if(disc<=0)return null;
  const root=Math.sqrt(disc),start=(-b-root)/len,end=(-b+root)/len;
  return end<=0?null:{start,end,n0:q.clone().addScaledVector(v,start),n1:q.addScaledVector(v,end)}
}

function transmit(d,n,eta){
  const cos=Math.min(1,Math.max(0,-d.dot(n)));
  const k=1-eta*eta*(1-cos*cos);
  if(k<=0)return 0;
  const ct=Math.sqrt(k);
  const a=(eta*cos-ct)/(eta*cos+ct),b=(cos-eta*ct)/(cos+eta*ct);
  d.multiplyScalar(eta).addScaledVector(n,eta*cos-ct).normalize();
  return 1-.5*(a*a+b*b)
}

function trace(c,origin,direction){
  if(!origin?.isVector3||!direction?.isVector3||!validVec(origin)||!validVec(direction)||!direction.lengthSq())
    throw TypeError('Expected a finite ray with nonzero direction');
  c.mesh.updateWorldMatrix(true,false);
  const m=localMatrix(new Matrix4(),c.mesh.matrixWorld,c.sphere);
  const transpose=m.clone().transpose(),ray=direction.clone().normalize();
  if(c._trace)return c._trace(c,origin,ray,m,transpose,transmit);
  let hit=segment(c.planes,m,origin,ray);
  if(!hit)return null;
  const inside=hit.start<0,entry=origin.clone().addScaledVector(ray,Math.max(0,hit.start));
  const exit=entry.clone();
  let distance=0,bounces=0,weight=1;
  if(!inside){
    weight=transmit(ray,worldNormal(hit.n0,transpose),1/c.ior);
    hit=segment(c.planes,m,entry,ray)
  }
  while(hit){
    distance+=hit.end;exit.addScaledVector(ray,hit.end);
    const n=worldNormal(hit.n1,transpose).negate();
    const t=transmit(ray,n,c.ior);
    if(t>0){
      const a=c.absorption;
      const transmission=new Vector3(Math.exp(-distance*a.x),Math.exp(-distance*a.y),Math.exp(-distance*a.z));
      transmission.multiplyScalar(weight*t);
      return {entry,exit,direction:ray,distance,inside,bounces,transmission}
    }
    if(bounces>=c.internalBounces)break;
    ray.reflect(n);bounces++;
    hit=segment(c.planes,m,exit,ray)
  }
  return {entry,exit,direction:null,distance,inside,bounces,transmission:new Vector3()}
}


// Inverse Snell projection for opaque inclusions in a uniform sphere.
// Work in the meridian plane through eye, center and vertex. The stationarity
// condition of |eye-surface| + ior * |surface-vertex| is a 1D equation.
// Bisection in tan(theta / 2) stays inside the visible spherical cap.
const lensVertex=`
uniform vec4 glassSphere;
uniform mat4 glassInsertVP;
uniform vec4 glassOpts;
varying float glassPath;
void main(){
  glassSource();
  vec3 eye=(cameraPosition-glassSphere.xyz)/glassSphere.w;
  float c=length(eye);
  vec3 axis=eye/c,q=(vWorld-glassSphere.xyz)/glassSphere.w;
  float z=dot(axis,q);
  vec3 radial=q-axis*z;
  float r=length(radial);
  float lo=0.,hi=sqrt(max(0.,(c-1.)/(c+1.)));
  vec2 n=vec2(0.,1.);
  for(int i=0;i<12;i++){
    float u=.5*(lo+hi);
    n=vec2(2.*u,1.-u*u)/(1.+u*u);
    vec2 gap=n-vec2(r,z);
    float fromEye=c*n.x*inversesqrt(max(.0000001,c*c+1.-2.*c*n.y));
    float toPoint=(r*n.y-z*n.x)*inversesqrt(max(.0000001,dot(gap,gap)));
    if(fromEye<glassOpts.x*toPoint)lo=u;else hi=u;
  }
  vec3 side=n.y*axis+n.x*radial/max(.0000001,r);
  glassPath=length(q-side)*glassSphere.w;
  vec4 projected=glassInsertVP*vec4(glassSphere.xyz+side*glassSphere.w,1.);
  projected.z=(glassPath/glassSphere.w-1.)*.999*projected.w;
  gl_Position=projected;
}
`;
const lensFragment=`
uniform vec3 glassAbsorb;
varying float glassPath;
void main(){
  glassSource();
  // Four linear units of headroom in an RGBA8 target. Alpha is coverage.
  vec3 c=gl_FragColor.rgb*exp(-glassAbsorb*glassPath);
  gl_FragColor=vec4(sqrt(clamp(c*.25,0.,1.)),1.);
}
`;
function replaceMain(shader){
  return shader.replace(/\bvoid\s+main\s*\(/,'void glassSource(')
}
function checkContents(objects,mesh,shape){
  if(!Array.isArray(objects)||!objects.length||objects.length>16||shape!=='sphere')
    throw TypeError('Expected 1 to 16 glass inserts in a sphere');
  for(const obj of objects){
    const m=obj?.material;
    if(!obj?.isMesh||obj===mesh||obj.isSkinnedMesh||obj.isInstancedMesh||obj.morphTargetInfluences?.length||
      !m?.isShaderMaterial||m.transparent||!m.uniforms?.saltFactors||!m.vertexShader.includes('vWorld'))
      throw TypeError('Glass inserts require rigid opaque Salt surfaces')
  }
}

class Inserts{
  constructor(c,objects,size){
    this.scene=new Scene();this.clear=new Color();
    this.target=new WebGLRenderTarget(size,size,{depthBuffer:true,stencilBuffer:false,
      minFilter:LinearFilter,magFilter:LinearFilter,generateMipmaps:false});
    this.target.texture.name='Salt glass inclusions';
    const u=c.uniforms;
    u.glassInsertVP=slot(new Matrix4());u.glassSphere=slot(new Vector4());
    u.glassInsert=slot(null);u.glassHasInsert=slot(0);
    this.entries=objects.map(obj=>{
      const src=obj.material;
      const m=new ShaderMaterial({
        name:'Salt enclosed surface',uniforms:{...src.uniforms,glassSphere:u.glassSphere,
          glassInsertVP:u.glassInsertVP,glassOpts:u.glassOpts,glassAbsorb:u.glassAbsorb},
        vertexShader:replaceMain(src.vertexShader)+lensVertex,
        fragmentShader:replaceMain(src.fragmentShader)+lensFragment,
        side:src.side,vertexColors:src.vertexColors,defines:{...src.defines},toneMapped:false
      });
      const proxy=new Mesh(obj.geometry,m);proxy.matrixAutoUpdate=false;proxy.frustumCulled=false;
      this.scene.add(proxy);return {obj,proxy}
    })
  }
  changed(camera){
    let changed=false;
    for(const entry of this.entries){
      const o=entry.obj;
      o.updateWorldMatrix(true,false);
      let visible=camera.layers.test(o.layers)&&o.material.visible;
      for(let node=o;node;node=node.parent)visible&&=node.visible;
      entry.visible=visible;
      if(visible!==entry.proxy.visible||!o.matrixWorld.equals(entry.proxy.matrix))changed=true
    }
    return changed
  }
  prepare(c,camera){
    // Keep the pose snapshot current even when the ordinary depth path
    // handles this view. A stationary fallback should hit the same cache.
    for(const {obj,proxy,visible} of this.entries){
      proxy.matrix.copy(obj.matrixWorld);proxy.matrixWorldNeedsUpdate=true;
      proxy.visible=visible;proxy.layers.mask=obj.layers.mask;proxy.renderOrder=obj.renderOrder
    }
    const e=c.toWorld.elements,u=c.uniforms;
    const r=Math.hypot(e[0],e[1],e[2]),tol=r*r*.0001;
    const dot=(i,j)=>e[i]*e[j]+e[i+1]*e[j+1]+e[i+2]*e[j+2];
    if(Math.abs(dot(0,4))+Math.abs(dot(4,8))+Math.abs(dot(8,0))>tol||
      Math.abs(dot(4,4)-r*r)>tol||Math.abs(dot(8,8)-r*r)>tol)return false;
    const w=camera.matrixWorld.elements;
    if(Math.hypot(w[12]-e[12],w[13]-e[13],w[14]-e[14])<=r*1.0001)return false;
    u.glassSphere.value.set(e[12],e[13],e[14],r);
    cropMatrix(u.glassInsertVP.value,camera,c.body).multiply(camera.matrixWorldInverse);
    for(const {obj} of this.entries){
      if(obj.visible){c.hidden.push(obj);obj.visible=false}
    }
    return true
  }
  draw(renderer,camera){
    const alpha=renderer.getClearAlpha();renderer.getClearColor(this.clear);
    try{
      renderer.setRenderTarget(this.target);renderer.setClearColor(0,0);renderer.clear(true,true,false);
      renderer.render(this.scene,camera)
    }finally{renderer.setClearColor(this.clear,alpha)}
  }
  dispose(){
    for(const {proxy} of this.entries)proxy.material.dispose();
    this.entries.length=0;this.scene.clear();this.target.dispose()
  }
}

const vertex=`
varying vec3 glassWorld;
uniform float glassReady;
void main(){
  vec4 p=modelMatrix*vec4(position,1.);
  glassWorld=p.xyz;
  gl_Position=projectionMatrix*viewMatrix*p;
  // Keep the entry face when the near plane begins to cut the glass.
  // Interpolation of the actual world position and the ray is unchanged.
  if(glassReady>.5)gl_Position.z=max(gl_Position.z,-gl_Position.w);
}
`;

function hull(n){
  return n?`
uniform vec4 glassFaces[${n}];
bool enclosed(vec3 p){
  for(int i=0;i<${n};i++){
    vec4 f=glassFaces[i];
    if(dot(f.xyz,p)>f.w+.0001)return false;
  }
  return true;
}
float leaveGlass(vec3 p,vec3 d,out vec3 normal){
  vec3 x=(glassLocal*vec4(p,1.)).xyz,v=mat3(glassLocal)*d;
  float t=1.e18;
  vec3 side=vec3(0.,1.,0.);
  for(int i=0;i<${n};i++){
    vec4 f=glassFaces[i];
    float slope=dot(f.xyz,v);
    if(slope>0.){
      float a=(f.w-dot(f.xyz,x))/slope;
      if(a<t){t=a;side=f.xyz;}
    }
  }
  normal=normalize(side*mat3(glassLocal));
  return max(0.,t);
}
vec3 glassNormal(inout vec3 p,vec3 ray,bool inside){
  vec3 n=normalize(cross(dFdx(p),dFdy(p)));
  return dot(ray,n)>0.?-n:n;
}
`:`
bool enclosed(vec3 p){return dot(p,p)<=1.0002;}
float sphereEnd(vec3 x,vec3 v,float side){
  float a=dot(v,v),b=dot(x,v);
  return (side*sqrt(max(0.,b*b-a*(dot(x,x)-1.)))-b)/a;
}
float leaveGlass(vec3 p,vec3 d,out vec3 normal){
  vec3 x=(glassLocal*vec4(p,1.)).xyz,v=mat3(glassLocal)*d;
  float t=max(0.,sphereEnd(x,v,1.));
  normal=normalize((x+v*t)*mat3(glassLocal));
  return t;
}
vec3 glassNormal(inout vec3 p,vec3 ray,bool inside){
  vec3 x=(glassLocal*vec4(p,1.)).xyz,v=mat3(glassLocal)*ray;
  float t=sphereEnd(x,v,inside?1.:-1.);
  p+=ray*t;
  vec3 n=normalize((x+v*t)*mat3(glassLocal));
  return inside?-n:n;
}
`
}

// Capture depth is linear along the screen projection of a ray. Estimate
// its intersection parameter from a few samples, then refine by projecting
// the scene depth back onto that line. One bounded gather resolves color.
function march(steps){
  return `
float viewZ(float z){
  return glassClip.x*glassClip.y/mix(glassClip.y,glassClip.x,z);
}
float glassZ(vec2 uv){return textureLod(glassDepth,uv,0.).x;}
vec4 readGlass(vec2 uv,float z,float tol,float floorZ){
  ivec2 size=textureSize(glassColor,0);
  vec2 p=uv*vec2(size)-.5,f=fract(p);
  vec4 sum=vec4(0.);
  for(int i=0;i<4;i++){
    ivec2 off=ivec2(i%2,i/2),pixel=clamp(ivec2(floor(p))+off,ivec2(0),size-1);
    float h=texelFetch(glassDepth,pixel,0).r;
    float d=viewZ(h);
    bool keep=h<1.&&d>=floorZ&&abs(d-z)<=tol;
    vec2 w=mix(1.-f,f,vec2(off));
    sum+=vec4(texelFetch(glassColor,pixel,0).rgb,1.)*(keep?w.x*w.y:0.);
  }
  vec2 edge=min(uv,1.-uv);
  float border=smoothstep(.002,.04,min(edge.x,edge.y));
  return vec4(sum.rgb/max(sum.a,.0001),border*smoothstep(0.,.08,sum.a));
}
vec4 castGlass(vec3 p,vec3 ray,float cap,bool interior,float front,out float traveled){
  traveled=cap;
  if(glassReady<.5||cap<=0.)return vec4(0.);
  vec4 a=glassVP*vec4(p,1.),d=glassVP*vec4(ray*cap,0.);
  float offset=0.;
  if(a.w<glassClip.x){
    if(a.w+d.w<=glassClip.x)return vec4(0.);
    float k=(glassClip.x-a.w)/d.w;
    a+=d*k;d*=1.-k;offset=cap*k;cap-=offset;
  }
  if(a.w+d.w<glassClip.x||a.w+d.w>glassClip.y){
    float k=(clamp(a.w+d.w,glassClip.x,glassClip.y)-a.w)/d.w;
    d*=k;cap*=k;
  }
  vec4 b=a+d;
  vec3 start=a.xyz*(.5/a.w)+.5,line=b.xyz*(.5/b.w)+.5-start;
  float inv=1./(line.z>=0.?max(.0000001,line.z):min(-.0000001,line.z));
  float s=.46,cost=20.;
  if(interior){
    for(int i=0;i<${steps};i++){
      float k=(float(i)+.5)/${steps}.;
      float z=glassZ(start.xy+k*line.xy);
      float t=(z-start.z)*inv;
      float error=abs(t-k)+.09*k;
      if(t>=0.&&t<=1.&&error<cost){s=t;cost=error;}
    }
    if(cost>1.)return vec4(0.);
  }
  // On an oblique plane the two depth functions are affine in screen
  // space. Intersect their secant using the same two initial lookups.
  // Stay inside the crop so clamped border texels cannot bias the slope.
  float span=1.;
  if(!interior){
    vec2 edge=mix(start.xy,1.-start.xy,step(vec2(0.),line.xy))/max(abs(line.xy),vec2(.000001));
    span=sat(min(edge.x,edge.y));s*=span;
  }
  float z0=glassZ(start.xy+s*line.xy),u=(z0-start.z)*inv;
  float nextS=min(span,sat(u));
  float z1=glassZ(start.xy+nextS*line.xy),v=(z1-start.z)*inv;
  float divisor=(nextS-s)-(v-u);
  if(!interior&&z0<1.&&z1<1.&&abs(divisor)>.0001&&abs(nextS-s)>.005){
    float root=nextS+(v-nextS)*(nextS-s)/divisor;
    if(root>=0.&&root<=1.)v=root;
  }
  s=sat(v);
  float z=glassZ(start.xy+s*line.xy);
  vec3 q=start+s*line;
  float now=viewZ(q.z),sampleZ=viewZ(z);
  float tol=max(glassOpts.w,now*.0025);
  float gap=abs(now-sampleZ),floorZ=min(front,now)-.01*tol;
  if(z>=1.||gap>tol||sampleZ<floorZ||any(greaterThan(abs(q.xy-.5),vec2(.5))))return vec4(0.);
  traveled=offset+cap*(s*a.w/mix(b.w,a.w,s));
  if(interior){
    vec3 surface=cameraPosition+(p+ray*traveled-cameraPosition)*(sampleZ/now);
    if(!enclosed((glassLocal*vec4(surface,1.)).xyz))return vec4(0.);
  }
  vec4 color=readGlass(q.xy,sampleZ,tol,floorZ);
  color.a*=1.-smoothstep(.42*tol,tol,gap);
  return color;
}
`
}
function fragment(c,model){
  const probe=c.probe;
  return lightGLSL+(probe?.header||'')+(c.panel?.header||'')+`
varying vec3 glassWorld;
uniform mat4 glassLocal,glassVP;
uniform highp sampler2D glassColor,glassDepth;
uniform vec3 glassAbsorb;
uniform vec4 glassOpts;
uniform vec2 glassClip;
uniform float glassReady;
${c.inserts?`
uniform sampler2D glassInsert;
uniform mat4 glassInsertVP;
uniform float glassHasInsert;`:''}
`+(model?.header??hull(c.planes?.length))+march(c.steps)+`
vec3 roomGlass(vec3 p,vec3 d){
  float r=glassOpts.y;
  vec3 room=${probe?'localReflection(p,d,r)':'environmentColor(d,r)'};
  float sun=pow(sat(dot(d,saltSun)),min(4096.,2./max(.0001,r*r)));
  room+=saltEnergy*(sun*1.6/(1.+r*r*160.));
  vec3 view=p-cameraPosition;
  return airPerspective(room,view/max(.000001,length(view)),length(view))*saltExposure;
}
// Unpolarized dielectric Fresnel for a relative index eta = n1 / n2.
// A nonpositive discriminant means total internal reflection. Never
// normalize the zero direction from a failed refraction.
float splitGlass(vec3 ray,vec3 n,float eta,out vec3 bent){
  float c=sat(-dot(ray,n)),k=1.-eta*eta*(1.-c*c);
  if(k<=0.){bent=reflect(ray,n);return 1.;}
  float t=sqrt(k);
  bent=eta*ray+(eta*c-t)*n;
  float rs=(eta*c-t)/(eta*c+t),rp=(c-eta*t)/(c+eta*t);
  return .5*(rs*rs+rp*rp);
}
`+(model?model.path(c):solidPath(c))
}
function solidPath(c){
  return `vec3 pathGlass(vec3 p,vec3 ray,vec3 n,bool inside){
  float front=(glassVP*vec4(p,1.)).w;
  vec3 sum=vec3(0.),weight=vec3(1.);
  vec3 bent=ray;
  if(!inside){
    float f=splitGlass(ray,n,1./glassOpts.x,bent);
    vec3 reflected=reflect(ray,n);
    sum=roomGlass(p,reflected)*f;
    ${c.panel?'if(lampPower>0.)sum+=panelResponse(p,n,reflected,vec3(f),vec3(0.),glassOpts.y,0.)*saltExposure;':''}
    weight*=1.-f;
    ray=bent;
  }else{
    weight=exp(-glassAbsorb*distance(p,cameraPosition));
    n=-n;
  }
  for(int bounce=0;bounce<=${c.internalBounces};bounce++){
    if(!inside||bounce>0){
      float cap=leaveGlass(p,ray,n);
      ${c.inserts?`
      if(glassHasInsert>.5&&bounce==0){
        vec4 coord=glassInsertVP*vec4(p,1.);
        vec4 insert=textureLod(glassInsert,coord.xy*(.5/coord.w)+.5,0.);
        sum+=weight*insert.rgb*insert.rgb*(4./max(insert.a,.0001));
        if(insert.a>.9999)break;
        weight*=1.-insert.a;
      } ${c.interior?'else':''}`:''}
      ${c.interior?`{
      float traveled=0.;
      vec4 embedded=castGlass(p,ray,cap,true,front,traveled);
      if(embedded.a>0.){
        sum+=weight*exp(-glassAbsorb*traveled)*embedded.rgb*embedded.a;
        if(embedded.a>.9999)break;
        weight*=1.-embedded.a;
      }}`:''}
      weight*=exp(-glassAbsorb*cap);
      p+=ray*cap;
    }
    float back=splitGlass(ray,-n,glassOpts.x,bent);
    if(back<1.){
      float traveled=0.;
      vec4 hit=castGlass(p,bent,glassOpts.z,false,front,traveled);
      vec3 transmitted=hit.rgb;
      if(hit.a<.9999)transmitted=mix(roomGlass(p,bent),hit.rgb,hit.a);
      vec3 internal=roomGlass(p,reflect(ray,n));
      sum+=weight*mix(transmitted,internal,back);
      break;
    }
    ray=bent;
    if(bounce==${c.internalBounces})sum+=weight*roomGlass(p,ray);
  }
  return sum;
}
void main(){
  vec3 p=glassWorld,ray=normalize(p-cameraPosition);
  bool inside=enclosed((glassLocal*vec4(cameraPosition,1.)).xyz);
  vec3 n=glassNormal(p,ray,inside);
  if(gl_FrontFacing==inside)discard;
  vec3 color=pathGlass(p,ray,n,inside);
  gl_FragColor=vec4(max(vec3(0.),color),1.);
  `+outputGLSL+`
}
`
}

// One cropped view per prop. Applications keep their original material,
// geometry, lighting rig and probe. Only the capture and replacement material
// belong to GlassVolume.
export class GlassVolume{
  constructor(light,mesh,{shape='sphere',size=384,hdr=false,ior=1.48,absorption=[.16,.045,.02],roughness=.07,
    probe=null,margin=.32,distance=24,tolerance=.09,steps=5,internalBounces=1,interior=true,
    exclude=[],contents=null,contentSize=size,panel=light?.lamp?.uniforms?.lampHalf?light.lamp:null,
    enabled=true,maxBytes=16*1024**2}={},model=null){
    if(!light?.uniforms?.saltSun||probe&&(!probe.uniforms?.saltLocal||!probe.header)||
      panel&&(!panel.uniforms?.lampHalf||!panel.header?.includes('panelResponse')))
      throw TypeError('Expected Lighting, an optional ReflectionProbe and an optional PanelLight');
    if(!Number.isInteger(size)||!bounded(size,32,2048)||!Number.isInteger(steps)||!bounded(steps,2,24)||
      !Number.isInteger(internalBounces)||!bounded(internalBounces,0,3)||
      !bounded(ior,1,3)||!bounded(roughness,0,1)||!bounded(distance,1e-5,1e6)||!bounded(margin,0,3)||
      !bounded(tolerance,.001,.5)||!Array.isArray(absorption)||absorption.length!==3||
      ![...absorption].every(v=>bounded(v,0,1e6)))throw RangeError('Bad glass options');
    if(contents!==null){
      checkContents(contents,mesh,shape);
      if(!Number.isInteger(contentSize)||!bounded(contentSize,32,2048))throw RangeError('Bad glass insert size')
    }
    this.contentBytes=contents?contentSize*contentSize*8:0;
    const bytes=size*size*(hdr?12:8)+this.contentBytes;
    if(!Number.isSafeInteger(maxBytes)||bytes>maxBytes)throw RangeError('Glass exceeds byte budget');
    // The optional vessel module supplies its own analytic boundary model.
    // Ordinary solid imports carry none of the vessel geometry or shaders.
    const {sphere,planes}=model??describe(mesh,shape);
    this.mesh=mesh;this.original=mesh.material;this.probe=probe;this.panel=panel;this.sphere=sphere;this.planes=planes;
    this.shape=model?.shape??shape;this._trace=model?.trace;
    this.size=size;this.bytes=bytes;this.hdr=!!hdr;this.ior=ior;this.roughness=roughness;
    this.steps=steps;this.internalBounces=internalBounces;this.margin=margin;this.tolerance=tolerance;
    this.interior=!!interior;
    this.absorption=new Vector3(...absorption);
    this.ignore=new Set(exclude);this.ignore.add(mesh);this.hidden=[];
    this.camera=new PerspectiveCamera();this.camera.matrixAutoUpdate=false;this.camera.matrixWorldAutoUpdate=false;
    this.projected=new Matrix4();this.inverse=new Matrix4();this.toWorld=new Matrix4();this.frustum=new Frustum();
    this.unit=new Sphere(new Vector3(),1);this.rect=new Float64Array(4);this.body=new Float64Array(4);
    this.world=new Matrix4();this.view=new Matrix4();this.projection=new Matrix4();
    this.links=new Set();this.count=0;this.closed=false;this.busy=false;this.ready=false;
    this.source=null;this.scene=null;this.renderer=null;
    const depthTexture=new DepthTexture(size,size,UnsignedIntType);
    depthTexture.minFilter=depthTexture.magFilter=NearestFilter;
    this.target=new WebGLRenderTarget(size,size,{depthTexture,depthBuffer:true,stencilBuffer:false,
      type:hdr?HalfFloatType:UnsignedByteType,generateMipmaps:false,minFilter:NearestFilter,magFilter:NearestFilter});
    this.target.texture.name='Salt glass color';depthTexture.name='Salt glass depth';
    this.uniforms={glassLocal:slot(new Matrix4()),glassVP:slot(new Matrix4()),glassReady:slot(0),
      glassColor:slot(null),glassDepth:slot(null),glassClip:slot(new Vector2(.1,100)),
      glassOpts:slot(new Vector4(ior,roughness,distance,tolerance)),glassAbsorb:slot(this.absorption)};
    if(planes)this.uniforms.glassFaces=slot(planes);
    if(model)Object.assign(this.uniforms,model.uniforms);
    this.inserts=contents?new Inserts(this,contents,contentSize):null;
    const mat=this.material=new ShaderMaterial({
      name:'Salt solid '+this.shape+' glass',uniforms:{...light.uniforms,...probe?.uniforms,...panel?.uniforms,...this.uniforms},
      vertexShader:model?.vertex??vertex,fragmentShader:fragment(this,model),side:DoubleSide,forceSinglePass:true,
      defines:light.environment?{SALT_ENV:1}:{}
    });
    mat.onBeforeRender=(renderer,scene,camera,geometry,obj)=>{
      const u=this.uniforms;
      localMatrix(u.glassLocal.value,obj.matrixWorld,this.sphere);
      u.glassOpts.value.w=this.tolerance*this.sphere.radius*obj.matrixWorld.getMaxScaleOnAxis();
      const active=this.ready&&!this.busy&&this.renderer===renderer&&renderer.getRenderTarget()!==this.target&&this.source===camera&&
        this.mesh===obj&&this.scene===scene&&this.mask===camera.layers.mask&&this.world.equals(obj.matrixWorld)&&
        this.projection.equals(camera.projectionMatrix)&&this.view.equals(camera.matrixWorldInverse);
      this._source(active);mat.uniformsNeedUpdate=true
    };
    this._enabled=false;this.enabled=enabled
  }
  get enabled(){return this._enabled}
  set enabled(v){
    if(this.closed)throw Error('Glass disposed');
    const flag=!!v;
    if(this._enabled===flag)return;
    this._enabled=flag;
    if(flag)this.mesh.material=this.material;
    else if(this.mesh.material===this.material)this.mesh.material=this.original;
    this.invalidate()
  }
  _source(flag){
    const u=this.uniforms;
    u.glassReady.value=+flag;
    u.glassColor.value=flag?this.target.texture:null;
    u.glassDepth.value=flag?this.target.depthTexture:null;
    if(this.inserts){
      const on=flag&&this.inserts.active;
      u.glassHasInsert.value=on?1:0;
      u.glassInsert.value=on?this.inserts.target.texture:null
    }
  }
  _publish(flag){
    this.ready=flag;this._source(flag);
    for(const pair of this.links){
      pair.color.value=flag?this.target.texture:null;
      pair.depth.value=flag?this.target.depthTexture:null
    }
  }
  // External consumers register both slots. Merely branching around the
  // texture read would still leave the active attachment bound as a sampler.
  bind(color,depth){
    if(this.closed||!color||!depth||color===depth||!('value' in color)||!('value' in depth))
      throw TypeError('Expected distinct color and depth uniform slots');
    const pair={color,depth};this.links.add(pair);
    color.value=this.ready?this.target.texture:null;
    depth.value=this.ready?this.target.depthTexture:null;
    return ()=>{this.links.delete(pair);color.value=depth.value=null}
  }
  invalidate(){this._publish(false);return this}
  trace(origin,direction){
    if(this.closed)throw Error('Glass disposed');
    return trace(this,origin,direction)
  }
  capture(renderer,scene,camera,epoch=0){
    if(this.closed)throw Error('Glass disposed');
    if(!this.enabled||this.busy)return false;
    if(!camera?.isPerspectiveCamera||camera.coordinateSystem!==WebGLCoordinateSystem||
      camera.reversedDepth||renderer.capabilities?.reversedDepthBuffer||renderer.capabilities?.logarithmicDepthBuffer||
      !(camera.near>0&&camera.far>camera.near&&Number.isFinite(camera.far)))
      throw TypeError('Glass needs a standard WebGL perspective depth buffer');
    const mesh=this.mesh;
    if(!this.material.visible||!camera.layers.test(mesh.layers)||mesh.material!==this.material)return false;
    for(let o=mesh;o;o=o.parent)if(!o.visible)return false;
    camera.updateWorldMatrix(true,false);mesh.updateWorldMatrix(true,false);
    const changed=this.inserts?.changed(camera);
    if(this.ready&&!changed&&this.renderer===renderer&&this.source===camera&&this.scene===scene&&Object.is(this.epoch,epoch)&&
      this.mask===camera.layers.mask&&this.view.equals(camera.matrixWorldInverse)&&
      this.projection.equals(camera.projectionMatrix)&&this.world.equals(mesh.matrixWorld))return false;
    localMatrix(this.inverse,mesh.matrixWorld,this.sphere);
    if(!crop(this,camera)){this.invalidate();return false}
    const r=renderer,old=r.getRenderTarget();
    if(old===this.target||this.inserts&&old===this.inserts.target)throw Error('Glass capture target already active');
    if(this.renderer!==r){
      if(this.hdr&&!r.extensions.has('EXT_color_buffer_float')&&!r.extensions.has('EXT_color_buffer_half_float')){
        this.target.texture.type=UnsignedByteType;this.hdr=false;this.bytes=this.size*this.size*8+this.contentBytes
      }
    }
    const face=r.getActiveCubeFace(),mip=r.getActiveMipmapLevel(),auto=r.autoClear,xr=r.xr.enabled;
    const sh=r.shadowMap,update=sh?.autoUpdate,pending=sh?.needsUpdate;
    this.busy=true;
    let ok=false;
    try{
      this._publish(false);
      if(this.inserts)this.inserts.active=this.inserts.prepare(this,camera);
      for(const o of this.ignore)if(o?.visible){o.visible=false;this.hidden.push(o)}
      if(sh){sh.autoUpdate=false;sh.needsUpdate=false}
      r.xr.enabled=false;r.autoClear=false;
      r.setRenderTarget(this.target);r.clear(true,true,false);r.render(scene,this.camera);
      if(this.inserts?.active)this.inserts.draw(renderer,this.camera);
      this.view.copy(camera.matrixWorldInverse);this.projection.copy(camera.projectionMatrix);
      this.world.copy(mesh.matrixWorld);this.mask=camera.layers.mask;
      this.epoch=epoch;this.source=camera;this.scene=scene;this.renderer=r;this.count++;ok=true;
      return true
    }finally{
      for(const o of this.hidden)o.visible=true;
      this.hidden.length=0;
      if(sh){sh.autoUpdate=update;sh.needsUpdate=pending}
      r.xr.enabled=xr;r.autoClear=auto;
      try{r.setRenderTarget(old,face,mip)}finally{this.busy=false;this._publish(ok)}
    }
  }
  dispose(){
    if(this.closed)return;
    this.enabled=false;this.closed=true;
    this._publish(false);this.links.clear();this.ignore.clear();
    this.source=this.scene=this.renderer=null;
    this.inserts?.dispose();this.material.dispose();this.target.dispose()
  }
}
