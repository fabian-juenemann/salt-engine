import {DynamicDrawUsage,InstancedBufferAttribute} from 'three';

import {View} from './visibility.js';
import {smooth} from './math.js';

const ranges=new WeakMap();
const dirty=Symbol('changed instance rows'),queued=Symbol('queued instance range');

// Three consumes the ranges after rendering. Multiple simulation ticks before
// one draw must preserve earlier writes, including across context restoration.
export function uploadInstances(attribute,count,start=0){
  if(!attribute?.isBufferAttribute || attribute.isInterleavedBufferAttribute)
    throw TypeError('Expected a non-interleaved BufferAttribute');
  if(!Number.isInteger(start)||!Number.isInteger(count)||start<0||count<0||start+count>attribute.count)
    throw RangeError('Instance upload outside the attribute');
  if(!count)return;
  const list=attribute.updateRanges,width=attribute.itemSize;
  let lo=start*width,hi=(start+count)*width;
  for(let i=0;i<list.length;i++){
    const r=list[i];
    lo=Math.min(lo,r.start);hi=Math.max(hi,r.count<0?attribute.array.length:r.start+r.count)
  }
  let range=ranges.get(attribute);
  if(!range){range={start:lo,count:hi-lo};ranges.set(attribute,range)}
  range.start=lo;range.count=hi-lo;
  list.length=1;list[0]=range;
  attribute.needsUpdate=true
}

// One immutable source snapshot, one display order and one scratch order.
// Shrinking a prefix only changes the draw count. A subsequent expansion can
// reuse entries still resident past the last visible row.
export function compactInstances(attributes,{stable=false}={}){
  const list=[...new Set(attributes)],capacity=list[0]?.count;
  if(!Number.isInteger(capacity)||capacity<0||list.some(a=>
    !a?.isInstancedBufferAttribute||a.meshPerAttribute!==1||a.count!==capacity||
    !Number.isInteger(a.itemSize)||a.itemSize<1))
    throw TypeError('Expected equally sized InstancedBufferAttributes with one row per instance');
  const source=list.map(a=>a.array.slice());
  const Type=capacity<=256?Uint8Array:capacity<=65536?Uint16Array:Uint32Array;
  const shown=Type.from({length:capacity},(_,i)=>i),selected=new Type(capacity);
  // Opaque draws may preserve the previous slot order. Ownership in
  // reverse disambiguates stale rows beyond the current draw count.
  const reverse=stable?Uint32Array.from(shown):null,seen=stable?new Uint8Array(capacity):null;
  const spans=stable?new Uint32Array(16):null;
  const cached=stable?list.map(()=>[]):null;
  let length=0,groups=0;
  function changed(i){
    if(groups&&i===spans[groups-1])spans[groups-1]++;
    else if(groups<16){spans[groups++]=i;spans[groups++]=i+1}
    else spans[15]=i+1
  }
  function sparse(attribute,cache){
    const pending=attribute.updateRanges,w=attribute.itemSize;
    if(pending.length+groups/2>8)return uploadInstances(attribute,spans[groups-1]-spans[0],spans[0]);
    for(const r of pending)if(r.count<0)r.count=attribute.array.length-r.start;
    for(let i=0;i<groups;i+=2){
      const r=cache[pending.length]??={start:0,count:0};
      r.start=spans[i]*w;r.count=(spans[i+1]-spans[i])*w;pending.push(r)
    }
    attribute.needsUpdate=true
  }
  return {capacity,
    reset(){length=0;seen?.fill(0)},
    push(id){
      if(!Number.isInteger(id)||id<0||id>=capacity||length===capacity)
        throw RangeError('Invalid source instance or exhausted capacity');
      if(stable){
        if(seen[id])throw RangeError('Stable compaction requires unique IDs');
        seen[id]=1
      }
      selected[length++]=id
    },
    commit(){
      let lo=length,hi=0,cursor=0;
      groups=0;
      for(let i=0;i<length;i++){
        let id=selected[i];
        if(stable){
          const old=shown[i];
          if(seen[old]&&reverse[old]===i)continue;
          while(reverse[selected[cursor]]<length)cursor++;
          id=selected[cursor++];
          if(reverse[old]===i)reverse[old]=capacity;
          reverse[id]=i;changed(i)
        }else if(shown[i]===id)continue;
        shown[i]=id;
        lo=Math.min(lo,i);hi=i+1;
        for(let k=0;k<list.length;k++){
          const {array,itemSize:w}=list[k],src=source[k];
          for(let j=0;j<w;j++)array[i*w+j]=src[id*w+j]
        }
      }
      if(hi>lo){
        if(stable)for(let k=0;k<list.length;k++)sparse(list[k],cached[k]);
        else for(const a of list)uploadInstances(a,hi-lo,lo)
      }
      return length
    }
  }
}

const formats={f32:Float32Array,snorm16:Int16Array,unorm8:Uint8Array};

// Shared vec4 columns for geometry, clothing, accessories and shadows.
export function instanceColumns(capacity,layout,{track=[]}={}){
  if(!Number.isSafeInteger(capacity)||capacity<0)throw RangeError('Invalid instance capacity');
  const result=Object.create(null);
  for(const [name,format] of Object.entries(layout)){
    if(!Object.hasOwn(formats,format))throw TypeError('Invalid instance format for '+name);
    const column=new InstancedBufferAttribute(new formats[format](capacity*4),4,format!=='f32');
    column[dirty]=null;column[queued]={start:0,count:0};
    result[name]=column.setUsage(DynamicDrawUsage)
  }
  for(const name of track){
    if(!result[name])throw TypeError('Unknown tracked column '+name);
    result[name][dirty]={lo:0,hi:capacity,float:layout[name]==='f32'}
  }
  return result
}

// Tracked columns remember the smallest dirty interval. Keep the suffix if
// a helper geometry draws only a prefix and later grows again.
export function flushInstances(attribute,count){
  const d=attribute[dirty];
  if(!Number.isInteger(count)||count<0||count>attribute.count)throw RangeError('Bad instance count');
  if(!count)return;
  const r=attribute[queued],start=d?d.lo:0,end=d?Math.min(count,d.hi):count;
  if(end<=start)return;
  if(r&&!attribute.updateRanges.length){
    r.start=start*4;r.count=(end-start)*4;attribute.updateRanges[0]=r;
    attribute.needsUpdate=true
  }else uploadInstances(attribute,end-start,start);
  if(d){
    if(end===d.hi){d.lo=attribute.count;d.hi=0}
    else d.lo=end
  }
}

// Store raw values. Normalized columns accept integer codes. Only columns
// explicitly selected at creation pay for equality checks.
export function putRaw4(attribute,row,x,y,z,w){
  const a=attribute.array,i=row*4,d=attribute[dirty];
  if(d){
    if(d.float){x=Math.fround(x);y=Math.fround(y);z=Math.fround(z);w=Math.fround(w)}
    if(a[i]===x&&a[i+1]===y&&a[i+2]===z&&a[i+3]===w)return;
    d.lo=Math.min(d.lo,row);d.hi=Math.max(d.hi,row+1)
  }
  a[i]=x;a[i+1]=y;a[i+2]=z;a[i+3]=w
}

// Keep packed copies and signed writes separate so the hot typed-array
// loops stay specialized without routing every value through putRaw4.
export function copyRaw4(dst,row,src,from){
  const b=src.array,j=from*4;
  const a=dst.array,i=row*4,d=dst[dirty];
  if(d){
    if(a[i]===b[j]&&a[i+1]===b[j+1]&&a[i+2]===b[j+2]&&a[i+3]===b[j+3])return;
    d.lo=Math.min(d.lo,row);d.hi=Math.max(d.hi,row+1)
  }
  a[i]=b[j];a[i+1]=b[j+1];a[i+2]=b[j+2];a[i+3]=b[j+3]
}

const snorm=x=>Math.round(Math.max(-1,Math.min(1,x))*32767);
export function packSigned4(attribute,row,x,y,z,w){
  const a=attribute.array,i=row*4,d=attribute[dirty],X=snorm(x),Y=snorm(y),Z=snorm(z),W=snorm(w);
  if(d){
    if(a[i]===X&&a[i+1]===Y&&a[i+2]===Z&&a[i+3]===W)return;
    d.lo=Math.min(d.lo,row);d.hi=Math.max(d.hi,row+1)
  }
  a[i]=X;a[i+1]=Y;a[i+2]=Z;a[i+3]=W
}

const flat=()=>0;

// Pair adjacent detail levels, but keep the listener's population independent
// of the frustum. Caller owns the rows and advances their routes before track.
export class CrowdView{
  constructor({range=Infinity,radius=1,center=0,depthCenter=center,focal=2,band=2}={}){
    if(!(Number.isFinite(range)||range===Infinity)||range<0||!Number.isFinite(radius)||radius<0||!Number.isFinite(center)||
      !Number.isFinite(depthCenter)||!Number.isFinite(focal)||focal<=0||!Number.isFinite(band)||band<=0)
      throw RangeError('Invalid crowd view dimensions');
    this.view=new View();this.eye=this.view.eye;this.active=[];
    this._range2=range*range;this._radius=radius;this._center=center;this._depth=depthCenter;
    this._focal=focal;this._band=band;this._version=-1;this._scale=0;this._height=flat;this.timeChanged=true
  }
  invalidate(){this._version=-1}
  begin(camera,time,state,height=flat){
    if(!Number.isFinite(time)||typeof height!=='function')throw TypeError('Expected a finite clock and terrain sampler');
    const view=this.view.update(camera,1);
    this._height=height;this.timeChanged=this._version<0||this._time!==time;
    if(!this.timeChanged&&this._version===view.version&&this._state===state){
      let same=true;
      for(const row of this.active)if(height(row.x,row.z)!==row.y){same=false;break}
      if(same)return false
    }
    this._time=time;this._state=state;this._version=view.version;
    this._scale=camera.isPerspectiveCamera?1/Math.max(1,camera.projectionMatrix.elements[5]/this._focal):0;
    this.active.length=0;
    return true
  }
  track(row,transition,base=0){
    const {x,z}=row,dx=x-this.eye.x,dz=z-this.eye.z;
    row.layer=-1;row.blend=0;
    if(dx*dx+dz*dz>this._range2)return false;
    this.active.push(row);
    const y=row.y=this._height(x,z),limit=-this._radius;
    if(this.view.coverage(x,y+this._center,z,limit)<limit)return false;
    const depth=this.view.distance(x,y+this._depth,z)*this._scale;
    const fade=Math.round(32767*smooth(transition,transition+this._band,depth))/32767;
    row.layer=base+(fade===1?1:0);row.blend=fade===1?0:fade;
    return true
  }
  nearest(x,z,range=Infinity){
    let best=range*range,hit=null;
    for(const row of this.active){
      const dx=x-row.x,dz=z-row.z,d=dx*dx+dz*dz;
      if(d<best){best=d;hit=row}
    }
    return hit
  }
}

// Reserve mandatory geometry first. Exhausting the remaining allowance only
// suppresses a second draw. Never drop the base representation to fit a fade.
export function crowdBudget(levels,triangles){
  if(!Number.isSafeInteger(triangles)||triangles<0||!levels.length||levels.length%2||
    levels.some(l=>!Number.isSafeInteger(l.triangles)||l.triangles<0))
    throw RangeError('Expected paired levels and a triangle budget');
  let left=triangles;
  return {
    reset(){left=triangles},
    reserve(level,extra=0){
      if(!levels[level]||!Number.isSafeInteger(extra)||extra<0)throw RangeError('Invalid level or overhead');
      left-=levels[level].triangles+extra
    },
    blend(level,fade){
      if(!fade||level%2!==0||!levels[level+1]||left<levels[level+1].triangles)return 0;
      left-=levels[level+1].triangles;return fade
    },
    get remaining(){return left}
  }
}

export const crowdTransformGLSL=`
  attribute vec4 crowdRoot,crowdScale;
  vec3 crowdPoint(vec3 p){
    vec2 h=crowdScale.xy;
    p*=crowdScale.wzz;
    return vec3(p.x*h.y+p.z*h.x,p.y,p.z*h.y-p.x*h.x)+crowdRoot.xyz;
  }
  vec3 crowdNormal(vec3 n){
    vec2 h=crowdScale.xy;
    n.x*=crowdScale.z/crowdScale.w;
    return vec3(n.x*h.y+n.z*h.x,n.y,n.z*h.y-n.x*h.x);
  }
`;

export const crowdMaskGLSL=`
  bool crowdDiscard(float fade){
    if(fade==0.)return false;
    float pixel=fract(52.982*fract(dot(floor(gl_FragCoord.xy),vec2(.06711,.00584))));
    return (pixel<abs(fade))==(fade>0.);
  }
`;
