import {Box3,Vector3,Quaternion,Matrix4,Sphere} from 'three';

const lp=new Vector3(),wp=new Vector3(),rot=new Quaternion(),tmp=new Quaternion(),mat=new Matrix4();
const lower=new Vector3(),upper=new Vector3(),center=new Vector3(),half=new Vector3();
const matrix=new Float32Array(16);matrix[15]=1;
const standing=0,falling=1,rest=2,gone=3;
const vector=a=>a?.length===3&&a.every(Number.isFinite);
const dimensions=a=>vector(a)&&a.every(x=>x>0);
function boxPart(b,center){
  return {size:b.size,offset:b.position.map((x,j)=>x-center[j])}
}
function averagePosition(blocks,ids){
  const center=[0,0,0];let m=0;
  for(const id of ids){const b=blocks[id];m+=b.mass;for(let j=0;j<3;j++)center[j]+=b.mass*b.position[j]}
  for(let j=0;j<3;j++)center[j]/=m;
  return {center,mass:m}
}
function support(top,base,gap){
  const a=top.position,b=base.position,h=top.size,k=base.size;
  if(a[1]<=b[1]||Math.abs(a[1]-b[1]-(h[1]+k[1])*.5)>gap+1e-8)return 0;
  const x=Math.min(h[0],k[0],(h[0]+k[0])*.5-Math.abs(a[0]-b[0]));
  const z=Math.min(h[2],k[2],(h[2]+k[2])*.5-Math.abs(a[2]-b[2]));
  return x>0&&z>0?x*z:0
}


// Dirty support and load queues run in opposite topological orders. A block
// can be reached through several neighbours but is queued just once per pass.
class Work{
  constructor(order,direction){
    this.order=order;this.direction=direction;this.heap=[];this.queued=new Uint8Array(order.length)
  }
  add(b){
    if(this.queued[b.id])return;
    this.queued[b.id]=1;
    const h=this.heap,v=b.rank*this.direction;
    let i=h.length;
    while(i>0){
      const p=(i-1)>>1;if(h[p]<=v)break;
      h[i]=h[p];i=p
    }
    h[i]=v
  }
  take(){
    const h=this.heap,b=this.order[h[0]*this.direction],v=h.pop();
    if(h.length){
      let i=0;
      while(i*2+1<h.length){
        let j=i*2+1;
        if(j+1<h.length&&h[j+1]<h[j])j++;
        if(h[j]>=v)break;
        h[i]=h[j];i=j
      }
      h[i]=v
    }
    this.queued[b.id]=0;return b
  }
}

function connect(order,gap){
  const bins=new Map(),res=Math.max(gap+1e-8,1e-4);
  let width=0;
  for(const b of order)width=Math.max(width,b.size[0]);
  for(let i=0;i<order.length;i++){
    const b=order[i],x=Math.floor(b.position[0]/width),y=b.position[1],h=b.size[1]*.5;
    b.rank=i;
    const start=Math.floor((y-h)/res),end=Math.floor((y+h)/res);
    if(!Number.isSafeInteger(x)||!Number.isSafeInteger(start)||!Number.isSafeInteger(end))
      throw RangeError('Structure needs finite local coordinates');
    for(let k=-1;k<=1;k++){
      const row=bins.get(start+k);if(!row)continue;
      for(let j=-1;j<=1;j++)for(const g of row.get(x+j)||[]){
        const area=support(b,g,gap);
        if(area>0){b.below.push({block:g,area});g.above.push(b);g.upperAreas.push(area)}
      }
    }
    if(b.below.length>1)b.below.sort((a,c)=>a.block.rank-c.block.rank);
    let row=bins.get(end);if(!row)bins.set(end,row=new Map());
    if(!row.has(x))row.set(x,[]);
    row.get(x).push(b)
  }
}

// Generates axis-aligned blocks, numbered in row-major order, from the ground up.
export function wallGrid({cols=16,rows=8,size=[.5,.24,.3],gap=.008,origin=[0,0,0],mass=1,stagger=false}={}){
  if(!(Number.isSafeInteger(cols)&&cols>0&&Number.isSafeInteger(rows)&&rows>0&&cols*rows<=0x7fffffff&&dimensions(size)&&
    vector(origin)&&Number.isFinite(gap)&&gap>=0&&Number.isFinite(mass)&&mass>0))throw RangeError('Invalid grid');
  const out=[],[w,h]=size;
  for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
    out.push({size,mass,position:[origin[0]+(x-(cols-1)*.5+(stagger&&y%2?.5:0))*(w+gap),origin[1]+y*(h+gap)+h*.5,origin[2]],anchor:y===0})
  }
  return out
}

// Axis-aligned load path graph. Editing support is monotonic until reset.
// Fixed chunks have stable membership, independently of moving groups.
export class Structure{
  constructor(physics,blocks,{mesh,write,maxBodies=48,chunk=32,gap=.02,floor=0,minSupport=.01,
    sleepSpeed=.24,sleepAfter=.45,onRelease}={}){
    const n=blocks.length;
    if(!n||!Number.isSafeInteger(maxBodies)||maxBodies<1||!Number.isSafeInteger(chunk)||chunk<1||
      !Number.isFinite(gap)||gap<0||!Number.isFinite(floor)||!Number.isFinite(minSupport)||minSupport<0||minSupport>1||
      !Number.isFinite(sleepSpeed)||sleepSpeed<0||!Number.isFinite(sleepAfter)||sleepAfter<0)
      throw RangeError('Invalid structure');
    if(mesh&&(!mesh.isInstancedMesh||mesh.count!==n||mesh.instanceMatrix.count<n))
      throw RangeError('Expected a dedicated mesh with one instance per block');
    this.physics=physics;this.mesh=mesh;this.write=write;this.max=maxBodies;this.onRelease=onRelease;
    this.sleepSpeed=sleepSpeed;this.sleepAfter=sleepAfter;
    this.stats={supportVisits:0,loadVisits:0,chunkEdits:0,chunkBuilds:0,boundsChunks:0,boundsBlocks:0,matrixWrites:0,flushes:0};
    this.minSupport=minSupport;this.fixed=[];this.live=new Map();this.settled=[];this.pending=[];
    this.blocks=blocks.map(({size,position,mass=1,anchor,capacity=Infinity},id)=>{
      if(!(mass>0&&Number.isFinite(mass)&&dimensions(size)&&vector(position)&&typeof capacity==='number'&&capacity>=0))
        throw TypeError('Invalid block '+id);
      return {id,size:[...size],position:[...position],mass,capacity,anchor:anchor??position[1]-size[1]*.5<=floor+gap,
        below:[],above:[],upperAreas:[],rank:0,area:0,segment:null,launch:undefined}
    });
    this.order=this.blocks.slice().sort((a,b)=>a.position[1]-b.position[1]||a.id-b.id);
    connect(this.order,gap);
    this._up=new Work(this.order,1);this._down=new Work(this.order,-1);
    this.state=new Uint8Array(n);this.load=new Float64Array(n);this.extra=new Float64Array(n);
    this.supported=new Uint8Array(n);this.queue=new Int32Array(n);this.visited=new Uint8Array(n);
    this._parent=new Int32Array(n);this._size=new Int32Array(n);
    this.chunk=chunk;this.spatial=this.blocks.slice().sort((a,b)=>a.position[0]-b.position[0]||a.position[2]-b.position[2]||a.position[1]-b.position[1]);
    this._segments=[];
    for(let i=0;i<n;i+=chunk){
      const members=this.spatial.slice(i,i+chunk);
      const segment={members,body:null,lost:new Box3(),box:mesh?new Box3():null};
      for(const b of members)b.segment=segment;
      this._segments.push(segment)
    }
    this._colliders=new Set(this._segments);this._bounds=new Set(mesh?this._segments:[]);
    this._dirty=mesh?new Uint8Array(n):null;this._min=n;this._max=-1;
    this._retry=()=>{this._release();this._rebuild()};
    this.reset()
  }
  _draw(id,p,r,basis){
    const state=this.state[id];
    if(this.mesh)this._present(id,p,r,state,basis);
    if(state===gone)this._record?._removed(id);
    this.write?.(id,p,r,state,this.blocks[id])
  }
  // One rotation basis per compound. Instance slots never move, so colors,
  // picking IDs and any custom attributes stay aligned with the block IDs.
  _present(id,p,r,state,basis,u=0){
    const e=basis||mat.makeRotationFromQuaternion(r).elements,s=this.blocks[id].size;
    const x=state===gone?0:s[0],y=state===gone?0:s[1],z=state===gone?0:s[2];
    matrix[0]=e[u]*x;matrix[1]=e[u+1]*x;matrix[2]=e[u+2]*x;
    matrix[4]=e[u+4]*y;matrix[5]=e[u+5]*y;matrix[6]=e[u+6]*y;
    matrix[8]=e[u+8]*z;matrix[9]=e[u+9]*z;matrix[10]=e[u+10]*z;
    matrix[12]=p.x;matrix[13]=p.y;matrix[14]=p.z;
    this._copyMatrix(id,matrix)
  }
  _copyMatrix(id,source,offset=0){
    const dest=this.mesh.instanceMatrix.array,k=id*16;
    let j=0;
    while(j<16&&dest[k+j]===source[offset+j])j++;
    if(j===16)return;
    for(;j<16;j++)dest[k+j]=source[offset+j];
    this._dirty[id]=1;this._min=Math.min(this._min,id);this._max=Math.max(this._max,id);
    this._bounds.add(this.blocks[id].segment);this.stats.matrixWrites++
  }
  _updateBounds(){
    const mesh=this.mesh,geometry=mesh.geometry,a=mesh.instanceMatrix.array;
    if(!geometry.boundingBox)geometry.computeBoundingBox();
    geometry.boundingBox.getCenter(center);geometry.boundingBox.getSize(half).multiplyScalar(.5);
    for(const segment of this._bounds){
      const box=segment.box.makeEmpty();
      this.stats.boundsChunks++;this.stats.boundsBlocks+=segment.members.length;
      for(const b of segment.members){
        const i=b.id*16;
        if(!a[i]&&!a[i+1]&&!a[i+2])continue;
        // Project a local AABB using the absolute linear transform. Works
        // for translated local geometry as well as centered unit blocks.
        for(let j=0;j<3;j++){
          const x=a[i+j],y=a[i+j+4],z=a[i+j+8];
          const c=a[i+j+12]+center.x*x+center.y*y+center.z*z;
          const h=half.x*Math.abs(x)+half.y*Math.abs(y)+half.z*Math.abs(z);
          lower.setComponent(j,c-h);upper.setComponent(j,c+h)
        }
        box.expandByPoint(lower);box.expandByPoint(upper)
      }
    }
    this._bounds.clear();
    const box=mesh.boundingBox??=new Box3();
    box.makeEmpty();
    for(const segment of this._segments)box.union(segment.box);
    box.getBoundingSphere(mesh.boundingSphere??=new Sphere())
  }
  flush(){
    if(this._bounds.size)this._updateBounds();
    if(this._max<0)return false;
    const attr=this.mesh.instanceMatrix,flags=this._dirty;
    let lo=this._min,hi=this._max;
    // Three consumes ranges only on upload. Keep unrendered writes across
    // camera cuts and off-screen time, without retaining unbounded ranges.
    for(const r of attr.updateRanges){
      const start=r.start/16,end=(r.start+r.count)/16;
      flags.fill(1,start,end);lo=Math.min(lo,start);hi=Math.max(hi,end-1)
    }
    attr.clearUpdateRanges();
    for(let i=lo;i<=hi;){
      if(!flags[i]){i++;continue}
      const start=i;
      while(i<=hi&&flags[i])i++;
      if(attr.updateRanges.length===48){
        attr.clearUpdateRanges();attr.addUpdateRange(lo*16,(hi-lo+1)*16);break
      }
      attr.addUpdateRange(start*16,(i-start)*16)
    }
    flags.fill(0,lo,hi+1);
    this._min=flags.length;this._max=-1;this.stats.flushes++;
    attr.needsUpdate=true;return true
  }
  _lost(b){
    const {position:p,size:s,segment}=b;
    segment.lost.expandByPoint(lower.set(p[0]-s[0]*.5,p[1]-s[1]*.5,p[2]-s[2]*.5));
    segment.lost.expandByPoint(upper.set(p[0]+s[0]*.5,p[1]+s[1]*.5,p[2]+s[2]*.5));
    this._colliders.add(segment)
  }
  _rebuild(){
    for(const segment of this._colliders){
      this.stats.chunkEdits++;
      const {body,lost}=segment;
      if(!lost.isEmpty()){
        this.physics.wakeBounds(lost.min,lost.max);lost.makeEmpty()
      }
      const slot=body?this.fixed.indexOf(body):-1;
      if(body)this.physics.remove(body,false);
      const ids=[];
      for(const b of segment.members)if(this.state[b.id]===standing)ids.push(b.id);
      if(ids.length){
        const {center}=averagePosition(this.blocks,ids);
        const parts=ids.map(id=>boxPart(this.blocks[id],center));
        segment.body=this.physics.add({position:center,parts});this.stats.chunkBuilds++;
        if(slot>=0)this.fixed[slot]=segment.body;
        else this.fixed.push(segment.body)
      }else{
        segment.body=null;
        if(slot>=0)this.fixed.splice(slot,1)
      }
    }
    this._colliders.clear()
  }
  _fail(b,drop){
    const id=b.id;
    if(!this.supported[id])return;
    this.supported[id]=0;this.load[id]=b.mass+this.extra[id];
    if(this.state[id]===standing)drop.push(id);
    for(const top of b.above)if(!top.anchor&&this.supported[top.id])this._up.add(top);
    if(!b.anchor)for(const e of b.below)if(this.supported[e.block.id])this._down.add(e.block)
  }
  _resolve(drop){
    const {supported:ok,load,extra,_up:up,_down:down}=this;
    do{
      while(up.heap.length){
        const b=up.take();if(!ok[b.id]||b.anchor)continue;
        this.stats.supportVisits++;
        let area=0;
        for(const e of b.below)if(ok[e.block.id])area+=e.area;
        if(!area||area<b.size[0]*b.size[2]*this.minSupport){this._fail(b,drop);continue}
        if(b.area!==area){
          b.area=area;
          for(const e of b.below)if(ok[e.block.id])down.add(e.block)
        }
      }
      let carry=null;
      while(carry||down.heap.length){
        const b=carry||down.take(),id=b.id;carry=null;
        if(!ok[id])continue;
        this.stats.loadVisits++;
        // Sum in the original high-to-low order, avoiding cancellation
        // drift from a long sequence of subtractions and incremental edits.
        let sum=b.mass+extra[id];
        for(let i=b.above.length-1;i>=0;i--){
          const top=b.above[i];
          if(ok[top.id]&&!top.anchor)sum+=load[top.id]*b.upperAreas[i]/top.area
        }
        if(sum>b.capacity){this._fail(b,drop);continue}
        if(sum===load[id])continue;
        load[id]=sum;
        if(!b.anchor){
          // On a single load path no competing work can change the next
          // lower block. Continue directly, retaining exactly the same sum.
          if(!down.heap.length&&b.below.length===1)carry=b.below[0].block;
          else for(const e of b.below)if(ok[e.block.id])down.add(e.block)
        }
      }
    }while(up.heap.length);
    drop.sort((a,b)=>this.blocks[a].rank-this.blocks[b].rank)
  }
  _emit(group){
    const {center,mass}=averagePosition(this.blocks,group);
    const velocity=this.blocks[group[0]].launch;
    const parts=group.map(id=>{
      const b=this.blocks[id];
      this.state[id]=falling;b.launch=undefined;this._lost(b);return boxPart(b,center)
    });
    const object=(body,a)=>{
      lp.lerpVectors(body.previousPosition,body.position,a);
      rot.copy(body.previousQuaternion).slerp(tmp.copy(body.quaternion),a);
      const e=mat.makeRotationFromQuaternion(rot).elements;
      this._record?._group(body,group,lp,rot,this.state[group[0]]);
      for(let i=0;i<group.length;i++){
        const o=body.shapeOffsets[i];
        wp.set(lp.x+e[0]*o.x+e[4]*o.y+e[8]*o.z,
          lp.y+e[1]*o.x+e[5]*o.y+e[9]*o.z,
          lp.z+e[2]*o.x+e[6]*o.y+e[10]*o.z);
        this._draw(group[i],wp,rot,e)
      }
    };
    const body=this.physics.add({parts,position:center,mass,velocity,object,angularDamping:.32,
      sleepSpeed:this.sleepSpeed,sleepAfter:this.sleepAfter});
    this.live.set(body,group);this.onRelease?.(body,group)
  }
  // Split a spanning tree by cutting complete subtrees. Each remaining
  // group stays connected, including when a fork carries several branches.
  _split(nodes,slots){
    if(slots===1){this._emit(nodes);return}
    if(slots===nodes.length){for(const id of nodes)this._emit([id]);return}
    const parent=this._parent,size=this._size,groups=[];
    for(const id of nodes)size[id]=1;
    for(let i=nodes.length-1;i>0;i--)size[parent[nodes[i]]]+=size[nodes[i]];
    let left=nodes.length;
    for(let k=slots;k>1;k--){
      const target=Math.floor(left/k),limit=left-k+1;
      let root=-1,error=Infinity;
      for(let i=1;i<nodes.length;i++){
        const id=nodes[i],n=size[id];if(!n||n>limit)continue;
        const d=Math.abs(n-target);
        if(d<error){root=id;error=d;if(!d)break}
      }
      const n=size[root];left-=n;
      for(let i=parent[root];i>=0;i=parent[i])size[i]-=n;
      const group=[];
      for(const id of nodes)if(size[id]&&(id===root||size[parent[id]]===0)){
        group.push(id);size[id]=0
      }
      groups.push(group)
    }
    this._emit(nodes.filter(id=>size[id]));
    for(let i=groups.length-1;i>=0;i--)this._emit(groups[i])
  }
  _group(slots){
    const {pending,visited,queue:q,blocks,_parent:parent}=this,clusters=[];
    for(const id of pending)visited[id]=1;
    for(const root of pending){
      if(!visited[root])continue;
      q[0]=root;parent[root]=-1;visited[root]=0;
      let t=1;
      for(let h=0;h<t;h++){
        const b=blocks[q[h]];
        for(const e of b.above)if(visited[e.id]&&e.launch===b.launch){
          parent[e.id]=b.id;q[t++]=e.id;visited[e.id]=0
        }
        for(const {block:e} of b.below)if(visited[e.id]&&e.launch===b.launch){
          parent[e.id]=b.id;q[t++]=e.id;visited[e.id]=0
        }
      }
      clusters.push({nodes:Array.from(q.subarray(0,t)),slots:1})
    }
    // Reserve one body per disconnected region before splitting any region.
    pending.length=0;
    for(let i=slots;i<clusters.length;i++)for(const id of clusters[i].nodes)pending.push(id);
    for(let i=clusters.length;i<slots;i++){
      let best=clusters[0];
      for(const c of clusters)if(c.nodes.length*best.slots>best.nodes.length*c.slots)best=c;
      best.slots++
    }
    for(let i=0;i<Math.min(slots,clusters.length);i++){
      const c=clusters[i];this._split(c.nodes,c.slots)
    }
  }
  _release(){
    const {pending,physics}=this;
    if(pending.length){
      if(this.live.size+pending.length>this.max)for(const [b,ids] of this.live)if(b.sleepState===2){
        for(const id of ids)this.state[id]=rest;
        physics.views.get(b)?.(b,1);this.live.delete(b);
        physics._freeze(b);this.settled.push(b);
        if(this.live.size+pending.length<=this.max)break
      }
      const slots=this.max-this.live.size;
      if(pending.length<=slots){
        for(const id of pending)this._emit([id]);
        pending.length=0
      }else if(slots)this._group(slots)
    }
    if(pending.length)physics.slept.add(this._retry);
    else physics.slept.delete(this._retry)
  }
  _finish(drop,velocity){
    this._resolve(drop);
    for(const id of drop){this.blocks[id].launch=velocity;this.pending.push(id)}
    this._release();this._rebuild();this.flush();
    return drop.length
  }
  edit({remove=[],release=[],velocity,loads=[]}={}){
    for(const id of [...remove,...release,...loads.map(x=>x[0])])if(!Number.isInteger(id)||!this.blocks[id])throw RangeError('Invalid block id');
    for(const [,mass] of loads)if(!(mass>=0&&Number.isFinite(mass)))throw RangeError('Invalid load');
    if(velocity!==undefined){
      if(velocity?.x!==undefined)velocity=[velocity.x,velocity.y,velocity.z];
      if(!vector(velocity))throw RangeError('Invalid velocity');
      velocity=[...velocity]
    }
    this._record?.resume();
    const drop=[];
    for(const [id,mass] of loads)if(this.extra[id]!==mass){
      this.extra[id]=mass;
      if(this.supported[id])this._down.add(this.blocks[id]);
      else this.load[id]=this.blocks[id].mass+mass
    }
    for(const id of remove)if(this.state[id]===standing){
      const b=this.blocks[id];
      const at=this.pending.indexOf(id);if(at>=0)this.pending.splice(at,1);
      this.state[id]=gone;b.launch=undefined;this._lost(b);this._fail(b,drop);
      this._draw(id,lp.fromArray(b.position),rot.identity())
    }
    for(const id of release)this._fail(this.blocks[id],drop);
    return this._finish(drop,velocity)
  }
  _clearDynamic(){
    this.physics.slept.delete(this._retry);
    // A second object can be resting on the debris. Skip all neighbour
    // searches when this structure owns every sleeping dynamic body.
    const wake=this.physics.world.bodies.some(b=>b.mass>0&&b.sleepState===2&&!this.live.has(b));
    for(const b of this.live.keys())this.physics.remove(b,wake);
    for(const b of this.settled)this.physics.remove(b,wake);
    this.live.clear();this.settled.length=this.pending.length=0;
    return wake
  }
  reset(){
    this._record?.clear();
    const wake=this._clearDynamic();
    this.supported.fill(1);this.load.fill(0);this.extra.fill(0);
    // Three's initial bufferData path leaves update ranges intact. Chain
    // any owner's upload callback once and release it again on disposal.
    if(this.mesh&&!this._upload){
      const attr=this.mesh.instanceMatrix,previous=attr.onUploadCallback;
      this._previousUpload=previous;
      this._upload=function(){this.clearUpdateRanges();previous.call(this)};
      attr.onUpload(this._upload)
    }
    for(const b of this.blocks){
      if(this.state[b.id]!==standing){
        if(wake)this._lost(b);else this._colliders.add(b.segment)
      }
      this.state[b.id]=standing;b.area=0;b.launch=undefined;
      this._draw(b.id,lp.fromArray(b.position),rot.identity());
      if(!b.anchor)this._up.add(b);this._down.add(b)
    }
    this._finish([]);return this
  }
  dispose(){
    this._record?.clear();
    const wake=this._clearDynamic();
    for(const b of this.fixed)this.physics.remove(b,wake);
    this.fixed.length=0;
    if(this.mesh&&this.mesh.instanceMatrix.onUploadCallback===this._upload)this.mesh.instanceMatrix.onUpload(this._previousUpload);
    this._upload=this._previousUpload=null;
    for(const s of this._segments){s.body=null;this._colliders.add(s)}
  }
}
