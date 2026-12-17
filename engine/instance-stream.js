import {DynamicDrawUsage,InstancedMesh} from 'three';
import {instanceColumns,putRaw4,uploadInstances} from './crowd-stream.js';

// Ordered, CPU-culled instances. Store transforms and arbitrary vec4 data
// separately so changing a lamp does not resend a model matrix.
export class InstanceStream {
  constructor(geometry,material,{capacity,columns=[],name='',order=0}={}){
    const vertices=geometry?.attributes?.position?.count,points=geometry?.index?.count??vertices;
    if(!geometry?.isBufferGeometry||!vertices||!points||points%3||geometry.isInstancedBufferGeometry||
      !material?.isMaterial||Object.values(geometry.attributes).some(a=>a.isInstancedBufferAttribute))
      throw TypeError('Expected an exclusive triangle geometry and a single material');
    if(!Number.isSafeInteger(capacity)||capacity<1||capacity>1048576)
      throw RangeError('Expected a positive instance capacity up to 1048576');
    if(!Array.isArray(columns)||columns.length+4+Object.keys(geometry.attributes).length>16||
      new Set(columns).size!==columns.length||
      [...columns].some(k=>typeof k!=='string'||!/^[_a-zA-Z]\w*$/.test(k)||k in geometry.attributes||
        k==='instanceMatrix'||k==='instanceColor'||k.startsWith('gl_')))
      throw RangeError('Expected distinct available attribute names');
    const mesh=this.mesh=new InstancedMesh(geometry,material,capacity);
    mesh.name=name;mesh.matrixAutoUpdate=false;mesh.frustumCulled=false;
    mesh.count=0;mesh.visible=false;mesh.renderOrder=order;
    this.capacity=capacity;this.triangles=points/3;
    this.staticBytes=geometry.index?.array.byteLength??0;
    const arrays=new Set(Object.values(geometry.attributes).map(a=>a.array));
    for(const a of arrays)this.staticBytes+=a.byteLength;
    const attrs=instanceColumns(capacity,Object.fromEntries(columns.map(k=>[k,'f32'])));
    const streams=this._streams=[mesh.instanceMatrix.setUsage(DynamicDrawUsage)];
    for(const k of columns){geometry.setAttribute(k,attrs[k]);streams.push(attrs[k])}
    this.instanceBytes=0;
    for(const a of streams){
      a.onUpload(()=>a.clearUpdateRanges());
      this.instanceBytes+=a.array.byteLength
    }
    this._lo=new Int32Array(streams.length).fill(capacity);
    this._hi=new Int32Array(streams.length);
    this.disposed=false;this._active=false
  }
  begin(){
    if(this.disposed||this._active)throw Error('Disposed stream or unfinished frame');
    this.mesh.count=0;this._active=true;
    return this
  }
  _mark(slot,row){
    this._lo[slot]=Math.min(this._lo[slot],row);
    this._hi[slot]=row+1
  }
  place(matrix){
    const row=this.mesh.count;
    if(!this._active||row>=this.capacity)throw RangeError('Inactive stream or capacity reached');
    const dst=this._streams[0].array,src=matrix.elements;
    let changed=false;
    for(let n=0,j=row*16;n<16;n++,j++){
      const v=Math.fround(src[n]);
      if(dst[j]!==v){dst[j]=v;changed=true}
    }
    if(changed)this._mark(0,row);
    this.mesh.count++;
    return this
  }
  write(slot,x,y,z,w){
    const row=this.mesh.count-1,a=this._streams[slot];
    if(!this._active||row<0||!Number.isInteger(slot)||slot<1||!a)
      throw RangeError('Place a matrix first and use a 1-based data column');
    const i=4*row,dst=a.array;
    x=Math.fround(x);y=Math.fround(y);z=Math.fround(z);w=Math.fround(w);
    if(dst[i]!==x||dst[i+1]!==y||dst[i+2]!==z||dst[i+3]!==w){
      putRaw4(a,row,x,y,z,w);this._mark(slot,row)
    }
    return this
  }
  commit(stats){
    if(!this._active)throw Error('Start a stream frame before committing');
    this._active=false;
    const {mesh,_lo:lo,_hi:hi,_streams:streams}=this;
    mesh.visible=mesh.count>0;
    if(!mesh.visible)return 0;
    let bytes=0;
    for(let i=0;i<streams.length;i++)if(hi[i]>lo[i]){
      const a=streams[i],n=hi[i]-lo[i];
      // Retain pending ranges across a skipped draw or smaller list.
      uploadInstances(a,n,lo[i]);bytes+=4*n*a.itemSize;
      lo[i]=this.capacity;hi[i]=0
    }
    if(stats){
      stats.draws++;stats.triangles+=this.triangles*mesh.count;stats.uploadBytes+=bytes
    }
    return bytes
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this._active=false;
    this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.dispose()
  }
}

// A bounded set of persistent items with three authored detail levels.
// Keep the lowest silhouette for everyone. Spend the remaining triangle
// budget in projected order, retaining the previous tier around boundaries.
export class LodQueue {
  constructor(costs,{near=12,mid=35,limit=149000,cooldown=6}={}){
    if(!Array.isArray(costs)||!costs.length||[...costs].some(row=>!Array.isArray(row)||row.length!==3||
      [...row].some((n,i)=>!Number.isSafeInteger(n)||n<=0||i>0&&n>row[i-1])))
      throw RangeError('Expected three non-increasing triangle costs per model');
    if(!(near>0&&near<mid&&Number.isFinite(mid)&&Number.isSafeInteger(limit)&&limit>0&&
      Number.isSafeInteger(cooldown)&&cooldown>=0))throw RangeError('Invalid detail thresholds');
    this._costs=costs.map(r=>r.slice());this._seen=new WeakMap();
    this.near=near;this.mid=mid;this.limit=limit;this.cooldown=cooldown;
    this.entries=[];this.frame=0;this.secondary=0;this.triangles=0;this._active=false
  }
  begin(){
    this.frame++;this.entries.length=0;this._base=0;this._active=true;
    return this
  }
  add(item,model,range,priority=false){
    const costs=this._costs[model];
    if(!this._active||!Number.isInteger(model)||!costs||typeof range!=='number'||!(range>=0))
      throw RangeError('Expected an active queue, known model and non-negative range');
    if(!item||typeof item!=='object')throw TypeError('Expected a persistent item object');
    let e=this._seen.get(item);
    if(!e){e={item,lod:2,until:0};this._seen.set(item,e)}
    if(e.frame===this.frame)throw Error('Duplicate item in one frame');
    e.frame=this.frame;e.range=range;e.priority=priority;e.costs=costs;
    const rank=e.rank=priority?-1:range*(e.lod===0?.89:e.lod===1?.96:1);
    const list=this.entries;
    let slot=list.length;
    while(slot&&list[slot-1].rank>rank){list[slot]=list[slot-1];slot--}
    list[slot]=e;
    this._base+=costs[2];
    return costs[2]
  }
  resolve(extras=0,secondary=0){
    // A null reserve means the secondary camera skipped this frame.
    // Charge its prior share until the next real capture or explicit reset.
    if(!Number.isSafeInteger(extras)||extras<0||secondary!==null&&
      (!Number.isSafeInteger(secondary)||secondary<0))throw RangeError('Invalid extra geometry cost');
    if(!this._active)throw Error('Start a queue frame before resolving');
    this._active=false;
    let cost=this._base+extras;
    if(secondary===null)cost+=this.secondary;
    else this.secondary=secondary;
    const {near,mid,limit,frame}=this;
    for(let i=0;i<this.entries.length;i++){
      const e=this.entries[i],{range,priority,costs}=e;
      let lod=range<near*(e.lod===0?1.12:.94)?0:range<mid*(e.lod<=1?1.12:.95)?1:2;
      if(priority&&range<near*1.47)lod=0;
      if(e.until>frame&&range>near*.65&&!priority)lod=Math.max(lod,e.lod);
      const wanted=lod;
      while(lod<2&&cost+costs[lod]-costs[2]>limit)lod++;
      if(lod>wanted)e.until=frame+this.cooldown;
      e.lod=lod;cost+=costs[lod]-costs[2]
    }
    this.triangles=cost;
    return this.entries
  }
  resetSecondary(){this.secondary=0}
}
