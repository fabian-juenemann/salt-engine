import {DataTexture,LinearFilter,RGBAFormat,UnsignedByteType,Vector4} from 'three';
import {clamp,smooth} from './math.js';

const unit=32767;
// Empty cells touch active ones through the bilinear filter. A zero RG
// would pull blades diagonally at every edge. Derive a native-endian word
// so the fast fill works on every platform.
const neutral=new Uint32Array(Uint8Array.of(128,128,0,0).buffer)[0];
const header=`
uniform sampler2D saltTrailMap;
uniform vec4 saltTrailRect;
uniform float saltErosion,saltTrailDepth,saltTrailCell;
vec3 saltTrail(vec2 xz){
  vec2 q=(xz-saltTrailRect.xy)*saltTrailRect.zw;
  if(saltErosion>=2.||any(lessThan(q,vec2(0.)))||any(greaterThan(q,vec2(1.))))return vec3(0.);
  vec4 a=textureLod(saltTrailMap,q,0.);
  float strength=clamp(dot(a.ba,vec2(65280.,255.)/32767.)-saltErosion,0.,1.);
  return vec3(a.rg*2.-1.,strength);
}
float saltTrailHeight(vec2 p){
  if(saltErosion>=2.)return 0.;
  vec2 h=vec2(1.6*saltTrailCell,0.);
  float core=saltTrail(p).z;
  float edge=max(max(saltTrail(p-h.xy).z,saltTrail(p+h.xy).z),
                 max(saltTrail(p-h.yx).z,saltTrail(p+h.yx).z));
  return saltTrailDepth*(.18*max(0.,edge-core)-core);
}
`;
const mark=`
  vec3 track=saltTrail(P.xz);
  if(track.z>0.){
    float mass=track.z*smoothstep(.15,.83,geometricNormal.y);
    base*=1.-mass*.54;
    rough=mix(rough,.65-.34*saltWet,mass);
    vec2 h=vec2(saltTrailCell,0.);
    vec2 slope=vec2(saltTrail(P.xz+h.xy).z-saltTrail(P.xz-h.xy).z,
                    saltTrail(P.xz+h.yx).z-saltTrail(P.xz-h.yx).z);
    vec3 fold=vec3(slope.x,0.,slope.y)*(.5*saltTrailDepth/saltTrailCell);
    N=normalize(mix(N,geometricNormal,.72*mass)+fold*smoothstep(.0,.06,mass));
  }
`;
const depress=`
  worldPos.y+=saltTrailHeight(worldPos.xz)*smoothstep(.15,.83,worldNormal.y);
`;
function finite(...values){
  if(!values.every(Number.isFinite))throw RangeError('Expected finite trail parameters')
}

// Each cell holds a direction (RG) and the erosion level at which the mark
// disappears (BA, big endian). Both bytes filter linearly before decoding.
// Advancing weather normally changes just one uniform, even under heavy rain.
export class TrailField{
  constructor({size=256,span=8,center=[0,0],life=55,rainLife=5,snowLife=11,depth=.027}={}){
    finite(span,center[0],center[1],life,rainLife,snowLife,depth);
    if(!(Number.isInteger(size)&&size>=8&&size<=2048&&span>0&&life>0&&rainLife>0&&snowLife>0&&depth>=0))
      throw RangeError('Bad trail grid or lifetime');
    this.size=size;this.span=span;this.cell=span/size;
    this.life=life;this.rainLife=rainLife;this.snowLife=snowLife;
    const rect=this.rect=new Vector4(center[0]-span*.5,center[1]-span*.5,1/span,1/span);
    const data=this.data=new Uint8Array(size*size*4);
    new Uint32Array(data.buffer).fill(neutral);
    const t=this.texture=new DataTexture(data,size,size,RGBAFormat,UnsignedByteType);
    t.name='Salt trail direction and expiry';t.minFilter=t.magFilter=LinearFilter;
    this.uniforms={saltTrailMap:{value:t},saltTrailRect:{value:rect},saltErosion:{value:2},
      saltTrailDepth:{value:depth},saltTrailCell:{value:this.cell}};
    this.header=header;this.expiry=this.loss=this.stamps=this.rebases=this.uploadBytes=0;
    this.pending=true;this.dirtyBytes=0;
    t.onUpdate=()=>{
      this.uploadBytes+=this.pending||!this.dirtyBytes?this.bytes:this.dirtyBytes;
      this.pending=false;this.dirtyBytes=0
    };
    t.needsUpdate=true
  }
  get active(){return this.loss<this.expiry}
  get bytes(){return this.data.byteLength}
  get runoffBytes(){return this._profile?.samples.byteLength||0}
  // A full upload supersedes all pending row ranges.
  _full(){
    this.texture.clearUpdateRanges();this.pending=true;this.texture.needsUpdate=true
  }
  /** Resubmit the complete texture after a WebGL context is restored. */
  invalidate(){this._full();return this}
  /** At startup, submit all marks then an identical texel through the row
   *  path. Three reads WebGL unpack state on the first partial transfer.
   *  Doing that here prevents a first footprint from waiting for a GPU frame. */
  prime(renderer){
    if(typeof renderer?.initTexture!=='function')throw TypeError('Expected a WebGL renderer');
    if(!this.pending)this._full();
    const tex=this.texture;
    renderer.initTexture(tex);
    if(this.pending)return this;
    tex.addUpdateRange(0,4);this.dirtyBytes=4;tex.needsUpdate=true;
    renderer.initTexture(tex);
    return this
  }
  clear(){
    if(this.expiry){new Uint32Array(this.data.buffer).fill(neutral);this._full()}
    this.expiry=this.loss=0;this.uniforms.saltErosion.value=2;return this
  }
  update(dt,rain=0,snow=0){
    finite(dt,rain,snow);
    if(dt<0)throw RangeError('Negative erosion time');
    if(!this.active||!dt)return this;
    rain=clamp(rain);snow=clamp(snow,0,1-rain);
    const rate=(1-rain-snow)/this.life+rain/this.rainLife+snow/this.snowLife;
    const next=this.loss+dt*rate;
    this.loss=next>=this.expiry-1e-12?this.expiry:next;
    this.uniforms.saltErosion.value=this.active?this.loss:2;
    return this
  }
  // Rebase only before a write that would overflow the two expiry bytes.
  _rebase(){
    if(!this.active){this.clear();return}
    const a=this.data,shift=Math.round(this.loss*unit);
    let next=0;
    for(let i=2;i<a.length;i+=4){
      const code=Math.max(0,a[i]*256+a[i+1]-shift);
      if(!code)a[i-2]=a[i-1]=128;
      a[i]=code>>>8;a[i+1]=code&255;next=Math.max(next,code)
    }
    this.expiry=next/unit;this.loss=0;this.rebases++;this._full();
    this.uniforms.saltErosion.value=this.active?0:2
  }
  /** An oriented sole print. Angle zero points towards negative Z. */
  stamp(x,z,{angle=0,length=.29,width=.119,strength=1}={}){
    finite(x,z,angle,length,width,strength);
    if(!(length>0&&width>0))throw RangeError('Bad sole size');
    return this._draw(x,z,x,z,Math.sin(angle),-Math.cos(angle),width*.5,length*.5,clamp(strength))
  }
  /** A continuous pressed strip with round ends. A single point makes a disc. */
  stroke(x0,z0,x1,z1,radius=.2,strength=1){
    finite(x0,z0,x1,z1,radius,strength);
    if(!(radius>0))throw RangeError('Bad stroke radius');
    const dx=x1-x0,dz=z1-z0,d=Math.hypot(dx,dz);
    return this._draw(x0,z0,x1,z1,d?dx/d:0,d?dz/d:-1,radius,0,clamp(strength))
  }
  /** One tire, with interrupted shoulder blocks and a central chevron tread.
   *  Pass cumulative distance as offset when chaining segments. */
  tire(x0,z0,x1,z1,{width=.24,pitch=.127,offset=0,strength=.9}={}){
    finite(x0,z0,x1,z1,width,pitch,offset,strength);
    if(!(width>0&&pitch>0))throw RangeError('Bad tire size');
    const dx=x1-x0,dz=z1-z0,d=Math.hypot(dx,dz);
    if(!d)return false;
    return this._draw(x0,z0,x1,z1,dx/d,dz/d,width*.5,0,clamp(strength),pitch,offset)
  }
  _draw(x,z,X,Z,dx,dz,r,h,power,pitch=0,offset=0){
    if(!power)return false;
    const {size:n,cell:c,rect:t,data:a,texture:tex}=this;
    const pad=r+h+c;
    const x0=Math.max(0,Math.floor((Math.min(x,X)-pad-t.x)/c)),x1=Math.min(n-1,Math.floor((Math.max(x,X)+pad-t.x)/c));
    const z0=Math.max(0,Math.floor((Math.min(z,Z)-pad-t.y)/c)),z1=Math.min(n-1,Math.floor((Math.max(z,Z)+pad-t.y)/c));
    if(x1<x0||z1<z0)return false;
    if(this.expiry&&(!this.active||this.loss>=1))this._rebase();
    const length=Math.hypot(X-x,Z-z),edge=Math.min(.48,c/r*.58),toe=Math.max(.035,c/r*.5);
    let changed=false;
    for(let j=z0;j<=z1;j++){
      const v=t.y+(j+.5)*c-z;
      let first=n,last=-1;
      for(let i=x0;i<=x1;i++){
        const u=t.x+(i+.5)*c-x,along=u*dx+v*dz,side=(u*dz-v*dx)/r;
        let strength;
        if(h){
          const y=along/h;
          if(Math.abs(y)>1+edge||Math.abs(side)>1+edge)continue;
          const toeDist=Math.hypot(side,(y-.40)/.6);
          const heelDist=Math.hypot(side/.82,(y+.62)/.38);
          const d=Math.min(toeDist,heelDist);
          const groove=1-.28*smooth(.0,toe,Math.cos(y*26-Math.abs(side)*2)-.48)*smooth(.0,.25,1-d);
          strength=(1-smooth(1-edge,1+edge,d))*groove
        }else if(pitch){
          const wall=Math.abs(side),end=along-clamp(along,0,length);
          if(wall>1+edge||Math.abs(end)>.43*r)continue;
          const run=(along+offset)/pitch+wall*.64+(side<0?.12:0);
          const tooth=Math.abs(run-Math.round(run));
          const land=1-smooth(.22,.31,tooth);
          const channel=1-smooth(.02,.11,Math.abs(wall-.61));
          const ridge=(.46+.54*land)*(1-.66*channel)*(.62+.38*smooth(0,.14,wall));
          strength=ridge*(1-smooth(.91-edge,1+edge,wall))*(1-smooth(.0,.43,Math.abs(end)/r))
        }else{
          const end=(along-clamp(along,0,length))/r;
          strength=1-smooth(.22,1,Math.hypot(side,end))
        }
        if(!(strength>0))continue;
        const k=(j*n+i)*4;
        const code=Math.round((this.loss+strength*power)*unit);
        if(code<=a[k+2]*256+a[k+3])continue;
        a[k]=Math.round((dx+1)*127.5);a[k+1]=Math.round((dz+1)*127.5);
        a[k+2]=code>>>8;a[k+3]=code&255;
        first=Math.min(first,i);last=i;this.expiry=Math.max(this.expiry,code/unit)
      }
      if(last>=first){
        changed=true;
        if(!this.pending){
          if(tex.updateRanges.length>=64)this._full();
          else{
            const count=(last-first+1)*4;
            tex.addUpdateRange((j*n+first)*4,count);this.dirtyBytes+=count
          }
        }
      }
    }
    if(changed){
      this.uniforms.saltErosion.value=this.loss;this.stamps++;tex.needsUpdate=true
    }
    return changed
  }
  /** Bilinear CPU readout of the current central pressure, in [0,1]. */
  sample(x,z,direction){
    finite(x,z);direction?.set(0,0);
    return this.active?this._sample(x,z,direction):0
  }
  _sample(x,z,direction,raw=false){
    const {rect:t,size:n,cell:c,data:a}=this;
    const u=(x-t.x)/c,v=(z-t.y)/c;
    if(u<0||u>n||v<0||v>n)return 0;
    const X=clamp(u-.5,0,n-1),Z=clamp(v-.5,0,n-1),i=Math.floor(X),j=Math.floor(Z);
    const k=(j*n+i)*4+2,l=i===n-1?k:k+4,step=j===n-1?0:4*n;
    const fx=X-i,fz=Z-j,p=(1-fx)*(1-fz),q=fx*(1-fz),r=(1-fx)*fz,s=fx*fz;
    const m=k+step,o=l+step;
    const code=(a[k]*256+a[k+1])*p+(a[l]*256+a[l+1])*q+(a[m]*256+a[m+1])*r+(a[o]*256+a[o+1])*s;
    if(raw)return code/unit;
    const strength=clamp(code/unit-this.loss);
    if(strength&&direction){
      const dx=a[k-2]*p+a[l-2]*q+a[m-2]*r+a[o-2]*s;
      const dz=a[k-1]*p+a[l-1]*q+a[m-1]*r+a[o-1]*s;
      direction.set(dx/127.5-1,dz/127.5-1).clampLength(0,1)
    }
    return strength
  }
  /** Signed vertical offset on a horizontal surface, including pushed-up edges. */
  displacement(x,z){
    finite(x,z);
    return this.active?this._offset(x,z):0
  }
  _edge(x,z,raw=false){
    const h=1.6*this.cell;
    return Math.max(this._sample(x-h,z,null,raw),this._sample(x+h,z,null,raw),
      this._sample(x,z-h,null,raw),this._sample(x,z+h,null,raw))
  }
  _offset(x,z){
    const core=this._sample(x,z);
    return this.uniforms.saltTrailDepth.value*(.18*Math.max(0,this._edge(x,z)-core)-core)
  }
  _bedSamples(x,z,s,x0,x1,z0,z1){
    const n=(x1-x0+1)*(z1-z0+1);
    // One small cache with no reference to the receiving solver. Erosion
    // subtracts the same amount from the central and highest edge samples,
    // so the spatial filter only runs after a stamp or grid change.
    if(!this.active||n>65536)return null;
    const prev=this._profile,t=this.rect,version=this.texture.version;
    if(prev&&prev.version===version&&prev.x===x&&prev.z===z&&prev.s===s&&
       prev.x0===x0&&prev.x1===x1&&prev.z0===z0&&prev.z1===z1&&prev.left===t.x&&prev.top===t.y)return prev;
    const samples=prev?.samples.length===2*n?prev.samples:new Float64Array(2*n);
    for(let j=z0,k=0;j<=z1;j++){
      const Z=z+(j+.5)*s;
      for(let i=x0;i<=x1;i++){
        const X=x+(i+.5)*s;
        samples[k++]=this._sample(X,Z,null,true);samples[k++]=this._edge(X,Z,true)
      }
    }
    return this._profile={x,z,s,x0,x1,z0,z1,left:t.x,top:t.y,samples,version}
  }
  /** Reconstruct the local runoff bed from an unchanged height reference.
   *  Each water column retains its volume. The next solver step responds to
   *  the new surface gradients. Calling again after erosion restores soil. */
  applyToRunoff(field,rest){
    const {width:w,height:h,x,z,cellSize:s,terrain:bed}=field||{};
    if(!Number.isInteger(w)||w<=0||!Number.isInteger(h)||h<=0||!(s>0)||
       !(bed instanceof Float64Array)||bed.length!==w*h||typeof field.invalidate!=='function')
      throw TypeError('Expected a runoff field');
    const buf=rest?.buffer;
    if(!rest||rest.length!==bed.length||buf&&(buf===bed.buffer||buf===field.depth?.buffer||
       buf===field.flowX?.buffer||buf===field.flowZ?.buffer))
      throw RangeError('Keep a separate copy of the original terrain');
    const t=this.rect,pad=this.cell*1.6,depth=this.uniforms.saltTrailDepth.value;
    finite(x,z,s,depth);
    if(depth<0||depth>1e8)throw RangeError('Bad soil depth');
    const x0=Math.max(0,Math.ceil((t.x-x-pad)/s-.5));
    const x1=Math.min(w-1,Math.floor((t.x+this.span-x+pad)/s-.5));
    const z0=Math.max(0,Math.ceil((t.y-z-pad)/s-.5));
    const z1=Math.min(h-1,Math.floor((t.y+this.span-z+pad)/s-.5));
    if(x1<x0||z1<z0)return 0;
    // Validate before writing so malformed input cannot leave a partial rut.
    for(let j=z0;j<=z1;j++)for(let i=x0;i<=x1;i++){
      const y=rest[i+j*w];
      if(!Number.isFinite(y)||Math.abs(y)+depth>1e8)throw RangeError('Bad reference height')
    }
    const active=this.active,profile=this._bedSamples(x,z,s,x0,x1,z0,z1);
    const erosion=this.loss;
    let changed=0,read=0;
    for(let j=z0;j<=z1;j++){
      const Z=z+(j+.5)*s;
      for(let i=x0;i<=x1;i++){
        const k=i+j*w;
        let y=rest[k];
        if(profile){
          const core=clamp(profile.samples[read++]-erosion);
          const edge=clamp(profile.samples[read++]-erosion);
          y+=depth*(.18*Math.max(0,edge-core)-core)
        }else if(active)y+=this._offset(x+(i+.5)*s,Z);
        if(bed[k]!==y){bed[k]=y;changed++}
      }
    }
    if(changed)field.invalidate();
    return changed
  }
  // Feed the result to Lighting.surface(). Custom painters may also call the
  // GLSL saltTrail(xz) function via this.header and this.uniforms.
  surface(o={}){
    return {...o,uniforms:{...o.uniforms,...this.uniforms},vertexHeader:header+(o.vertexHeader||''),
      world:(o.world||'')+depress,fragmentHeader:header+(o.fragmentHeader||''),paint:(o.paint||'')+mark}
  }
  dispose(){this._profile=null;this.texture.onUpdate=null;this.texture.clearUpdateRanges();this.texture.dispose()}
}
