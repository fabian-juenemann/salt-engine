import {
  BufferAttribute,BufferGeometry,DynamicDrawUsage,InstancedInterleavedBuffer,
  InterleavedBuffer,InterleavedBufferAttribute,Mesh,Points,Sphere,Vector3
} from 'three';
import {particleBatch} from './particles.js';

function stripIndices(capacity){
  // The maximum 16-bit index is reserved for primitive restart in WebGL 2.
  const Index=capacity<16384?Uint16Array:Uint32Array;
  const a=new Index(6*capacity);
  for(let i=0,v=0;i<a.length;i+=6,v+=4){
    a[i]=v;a[i+1]=v+1;a[i+2]=a[i+4]=v+2;a[i+3]=v;a[i+5]=v+3
  }
  return new BufferAttribute(a,1)
}
function corner(d,k,x,y,z,t,strength,side){
  d[k]=x;d[k+1]=y;d[k+2]=z;d[k+3]=t;d[k+4]=strength;d[k+5]=side
}

// One ring for shader-aged particles or a compact prefix rebuilt from CPU
// simulation. The renderer can skip frames without losing unsubmitted writes.
export class WakePool{
  constructor({parent,material,mode='points',capacity=256,life=Infinity,padding=null,
    seed=197,ownMaterial=false}){
    if(!material?.isMaterial||parent!=null&&!parent.isObject3D)throw TypeError('Expected material and optional parent');
    if(!['points','ribbon','quads'].includes(mode))throw RangeError('Unknown wake layout');
    if(!Number.isInteger(capacity)||capacity<1||capacity>1000000)throw RangeError('Invalid wake capacity');
    if(typeof life!=='number'||!(life>0)||padding!==null&&!(Number.isFinite(padding)&&padding>=0))
      throw RangeError('Invalid wake lifetime or padding');
    const quads=mode==='quads',line=mode==='ribbon';
    const g=quads?particleBatch(capacity,seed):new BufferGeometry();
    this.mode=mode;this.capacity=capacity;this.life=life;this.ownMaterial=ownMaterial;
    this.stride=quads?16:line?24:7;
    const d=this.data=new Float32Array(capacity*this.stride);
    const b=this.buffer=quads?new InstancedInterleavedBuffer(d,16,1):new InterleavedBuffer(d,line?6:7);
    b.setUsage(DynamicDrawUsage);
    b.onUpload(()=>{this.pending=0;if(b.updateRanges.length)b.clearUpdateRanges()});
    this.bytes=d.byteLength;
    if(quads){
      const names=['trailA','trailB','trailC','trailD'];
      for(let i=0;i<4;i++)g.setAttribute(names[i],new InterleavedBufferAttribute(b,4,i*4));
      this.bytes+=g.attributes.seedA.data.array.byteLength+g.attributes.position.array.byteLength
    }else{
      g.setAttribute('position',new InterleavedBufferAttribute(b,3,0));
      g.setAttribute(line?'trace':'plume',new InterleavedBufferAttribute(b,line?3:4,3));
      if(line)g.setIndex(stripIndices(capacity))
    }
    this.bytes+=g.index?.array.byteLength??0;
    const object=this.object=mode==='points'?new Points(g,material):new Mesh(g,material);
    object.userData.noBake=true;object.frustumCulled=padding!==null;
    this.padding=padding;
    if(padding!==null){
      this._recent=new Sphere();this._past=new Sphere();this._point=new Vector3();
      g.boundingSphere=new Sphere()
    }
    this._a={start:0,count:0};this._b={start:0,count:0};
    this.disposed=false;this.reset();parent?.add(object)
  }

  _slot(x,y,z){
    if(this.disposed)throw Error('WakePool disposed');
    if(!Number.isFinite(x+y+z))throw RangeError('Expected finite wake coordinates');
    const id=this.head;
    if(this._recent)this._recent.expandByPoint(this._point.set(x,y,z));
    this.head=id+1===this.capacity?0:id+1;
    this._writes++;
    return id*this.stride
  }

  point(x,y,z,a=0,b=0,c=0,d=0){
    if(this.mode!=='points')throw TypeError('Expected points layout');
    const k=this._slot(x,y,z),data=this.data;
    data[k]=x;data[k+1]=y;data[k+2]=z;data[k+3]=a;data[k+4]=b;data[k+5]=c;data[k+6]=d
  }

  // A pair of centres and their independent, possibly banked half-widths.
  segment(x,y,z,u,v,w,ax,ay,az,bx,by,bz,start,strength,duration=this.life,phase=0){
    if(!Number.isFinite(u+v+w+ax+ay+az+bx+by+bz+start+strength))throw RangeError('Invalid strip');
    if(this.mode==='quads'){
      if(!(strength>0&&Number.isFinite(phase)))throw RangeError('A mixed strip needs positive strength');
      this.quad(x,y,z,start,u,v,w,duration,ax,ay,az,-strength,bx,by,bz,phase);
      if(this._recent)this._recent.expandByPoint(this._point.set(u,v,w));
      return
    }
    if(this.mode!=='ribbon')throw TypeError('Expected ribbon or quads layout');
    const k=this._slot(x,y,z),d=this.data;
    if(this._recent)this._recent.expandByPoint(this._point.set(u,v,w));
    corner(d,k,x+ax,y+ay,z+az,start,strength,1);
    corner(d,k+6,x-ax,y-ay,z-az,start,strength,-1);
    corner(d,k+12,u-bx,v-by,w-bz,start,strength,-1);
    corner(d,k+18,u+bx,v+by,w+bz,start,strength,1)
  }

  quad(x,y,z,start,vx,vy,vz,duration,r,g,b,alpha,kind,size,drag,stretch){
    if(this.mode!=='quads')throw TypeError('Expected quads layout');
    const end=start+duration;
    if(!(duration>0&&Number.isFinite(end)))throw RangeError('Expected finite birth and positive lifetime');
    const k=this._slot(x,y,z),d=this.data;
    this.until=Math.max(this.until,end);
    d[k]=x;d[k+1]=y;d[k+2]=z;d[k+3]=start;
    d[k+4]=vx;d[k+5]=vy;d[k+6]=vz;d[k+7]=duration;
    d[k+8]=r;d[k+9]=g;d[k+10]=b;d[k+11]=alpha;
    d[k+12]=kind;d[k+13]=size;d[k+14]=drag;d[k+15]=stretch
  }

  flush(time=0,prefix){
    if(!Number.isFinite(time))throw RangeError('Expected simulation seconds');
    if(this.disposed)return false;
    const n=this.capacity,s=this.stride,b=this.buffer,g=this.object.geometry;
    // A CPU solver can write its compact point array directly. Every
    // consumed row is new, so skip individual slot claims and old ranges.
    if(prefix!==undefined){
      if(this.mode!=='points'||!Number.isInteger(prefix)||prefix<0||prefix>n)
        throw RangeError('Expected an active point count within capacity');
      if(!prefix){this.clear();return false}
      this.pending=this.count=0;this._writes=prefix;this.head=prefix===n?0:prefix;
      if(this._recent){
        this._recent.makeEmpty();this._past.makeEmpty();
        for(let i=0;i<prefix;i++)this._recent.expandByPoint(this._point.fromArray(this.data,i*s))
      }
    }
    const writes=this._writes;
    this.lastUploadBytes=0;
    if(!writes){
      if(this.count&&time>=this.until)this.clear();
      return this.object.visible
    }
    this.count=Math.min(n,this.count+writes);
    this.emitted+=writes;this._writes=0;
    this.lastUploadBytes=Math.min(n,writes)*s*4;
    this.uploadBytes+=this.lastUploadBytes;
    this.pending=Math.min(n,this.pending+writes);
    // A completely overwritten ring takes the renderer's full-upload path.
    // Otherwise prepare the runs in physical order without allocating ranges.
    const ranges=b.updateRanges;
    if(this.pending===n)ranges.length=0;
    else{
      const end=this.head||n,start=end-this.pending,a=this._a;
      a.start=s*Math.max(0,start);a.count=s*end-a.start;ranges[0]=a;
      if(start<0){
        const c=this._b;
        c.start=s*(n+start);c.count=-s*start;ranges[1]=c
      }else if(ranges.length>1)ranges.length=1
    }
    b.needsUpdate=true;
    if(this.mode==='quads')g.instanceCount=this.count;
    else{
      this.until=time+this.life;
      g.setDrawRange(0,this.mode==='ribbon'?6*this.count:this.count)
    }
    if(this._recent){
      // Drop an old group of origins only when its latest possible member
      // expires. No scan through the ring, even on a long moving path.
      if(time>=this._rotateAt){
        this._past.copy(this._recent);this._recent.makeEmpty();this._rotateAt=this.until
      }
      g.boundingSphere.copy(this._recent).union(this._past);
      g.boundingSphere.radius+=this.padding
    }
    if(time>=this.until)this.clear();else this.object.visible=true;
    return this.object.visible
  }

  clear(){
    if(this.disposed)return;
    const g=this.object.geometry;
    this.head=this.pending=this.count=this._writes=this.lastUploadBytes=0;
    this.until=this._rotateAt=-Infinity;
    this.buffer.clearUpdateRanges();this.object.visible=false;
    if(this.mode==='quads')g.instanceCount=0;else g.setDrawRange(0,0);
    if(this._recent){this._recent.makeEmpty();this._past.makeEmpty();g.boundingSphere.makeEmpty()}
  }
  reset(){
    this.emitted=this.uploadBytes=0;this.clear()
  }
  dispose(){
    if(this.disposed)return;
    this.clear();this.disposed=true;
    this.object.removeFromParent();this.object.geometry.dispose();
    if(this.ownMaterial)this.object.material.dispose();
    this.bytes=0;this.object=this.buffer=this.data=null
  }
}

// Vertex helpers shared by mixed strips and camera-facing particles.
// The caller chooses classification, profile frequency, style and fragment shader.
export const wakeVertexGLSL=`
attribute vec4 seedA,seedB,trailA,trailB,trailC,trailD;
uniform float trailTime;
varying vec4 vInk,vShape;
bool wakeAlive(out float t,out float life){
  gl_Position=vec4(2.,2.,2.,1.);
  t=trailTime-trailA.w;life=0.;
  if(t<0.||t>=trailB.w)return false;
  life=t/trailB.w;
  return true;
}
void wakeRibbon(float life,float cycles,float style,vec3 ink){
  vec2 q=position.xy*2.;
  float f=position.y+.5;
  vec3 p=mix(trailA.xyz,trailB.xyz,f)+q.x*mix(trailC.xyz,trailD.xyz,f);
  vec4 eye=modelViewMatrix*vec4(p,1.);
  float fade=(1.-smoothstep(.35,1.,life))*(1.-smoothstep(15.,38.,-eye.z));
  float turns=trailD.w+f*length(trailB.xyz-trailA.xyz)*cycles;
  vShape=vec4(q.x,turns,-1.,style);
  vInk=vec4(ink,-trailC.w*fade);
  gl_Position=projectionMatrix*eye;
}
void wakeSprite(float t,float life,bool foggy,bool tumbling){
  vec2 q=position.xy*2.;
  float kind=trailD.x;
  vec3 velocity=trailB.xyz;
  // Analytic drag. Dust rises and unwinds, droplets and chips fall through
  // the depth-tested road instead of accumulating at a fictitious plane.
  float drag=1./(1.+trailD.z*t);
  vec3 p=trailA.xyz+velocity*(t*drag);
  velocity*=drag*drag;
  float size=trailD.y;
  if(foggy){
    p.xz+=(seedB.xy-.5)*t*(.9+.68*life);
    p.y+=t*(.18+.36*seedA.y);
    size*=.50+1.85*life;
  }else{
    p.y-=4.905*t*t;
    velocity.y-=9.81*t;
  }
  vec4 eye=modelViewMatrix*vec4(p,1.);
  if(eye.z>-.075||eye.z< -82.)return;
  float fade=(1.-smoothstep(.28,1.,life))*(1.-smoothstep(45.,82.,-eye.z));
  vec2 axis;
  float stretch=0.;
  if(foggy||tumbling){
    float angle=6.2831853*seedB.w+t*(seedA.z-.5)*(foggy?2.2:72.);
    axis=vec2(cos(angle),sin(angle));
    fade*=smoothstep(0.,.115,life)*smoothstep(.36,1.65,-eye.z);
    // Keep an orbit camera clipping a plume from rasterizing giant sprites.
    if(foggy)size=min(size,-eye.z*.59/projectionMatrix[1][1]);
    if(!foggy)stretch=.75*size;
  }else{
    vec3 v=mat3(modelViewMatrix)*velocity;
    vec2 projected=v.xy-v.z*eye.xy/eye.z;
    float speed=length(projected);
    axis=speed>.0001?projected/speed:vec2(0.,1.);
    stretch=min(.32,trailD.w*speed);
  }
  float width=max(size,-eye.z*.0025/projectionMatrix[1][1]);
  eye.xy+=vec2(axis.y,-axis.x)*(position.x*width)+axis*(position.y*(width+stretch));
  vInk=vec4(trailC.rgb*(.77+.47*seedA.x),trailC.w*fade*size/width);
  vShape=vec4(q,kind,seedB.z);
  gl_Position=projectionMatrix*eye;
}`;
