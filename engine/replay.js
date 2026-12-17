import {Matrix4,Quaternion,Vector3} from 'three';

const other=new Quaternion();
const float=x=>Number.isFinite(x)&&Math.abs(x)<=3.4028234663852886e38;

// One staged pose per object, then a ring of immutable samples. A state
// change holds the old pose until the cut, e.g. a support disappearing.
export class PoseTrack{
  constructor(items,{seconds=6,hz=30,maxBytes=4*1024**2}={}){
    if(!(Number.isSafeInteger(items)&&items>0&&Number.isFinite(seconds)&&seconds>0&&
      Number.isFinite(hz)&&hz>0&&Number.isSafeInteger(maxBytes)&&maxBytes>0))throw RangeError('Invalid pose budget');
    const stage=29*items,frame=stage+8;
    this.capacity=Math.min(Math.ceil(seconds*hz)+1,Math.floor((maxBytes-stage)/frame));
    if(this.capacity<2)throw RangeError('Pose budget needs room for two samples and staging');
    this.items=items;this.seconds=seconds;this.hz=hz;
    this.bytes=stage+this.capacity*frame;
    this._poses=new Float32Array(this.capacity*items*7);
    this._states=new Uint8Array(this.capacity*items);
    this._times=new Float64Array(this.capacity);
    this._live=new Float32Array(items*7);
    this._flags=new Uint8Array(items);
    this.clear()
  }
  clear(){
    if(!this.bytes)throw Error('Disposed pose track');
    this.count=this._head=this.time=0;
    this._live.fill(0);this._flags.fill(1);
    for(let i=6;i<this._live.length;i+=7)this._live[i]=1;
    return this
  }
  get start(){return this.count?this._times[this._head]:0}
  get end(){return this.count?this._times[(this._head+this.count-1)%this.capacity]:0}
  write(i,p,q,state=1){
    if(!this.bytes||!Number.isInteger(i)||i<0||i>=this.items||!Number.isInteger(state)||state<0||state>255)
      throw RangeError('Invalid pose index or state');
    if(!(float(p.x)&&float(p.y)&&float(p.z)&&float(q.x)&&float(q.y)&&float(q.z)&&float(q.w)&&
      q.x*q.x+q.y*q.y+q.z*q.z+q.w*q.w>1e-24))throw RangeError('Invalid pose');
    const a=this._live,k=i*7;
    a[k]=p.x;a[k+1]=p.y;a[k+2]=p.z;
    a[k+3]=q.x;a[k+4]=q.y;a[k+5]=q.z;a[k+6]=q.w;
    this._flags[i]=state;return this
  }
  capture(t){
    if(!this.bytes||!Number.isFinite(t)||this.count&&t<this.end)throw RangeError('Capture time must be finite and monotone');
    if(this.count&&t===this.end)this.count--;
    while(this.count&&(this.count===this.capacity||t-this.start>this.seconds+1e-9)){
      this._head=(this._head+1)%this.capacity;this.count--
    }
    const slot=(this._head+this.count++)%this.capacity;
    this._times[slot]=t;this._poses.set(this._live,slot*this.items*7);this._states.set(this._flags,slot*this.items);
    this._a=this._b=slot*this.items;this._mix=0;this.time=t;
    return this
  }
  sample(t){
    if(!this.count||!Number.isFinite(t))throw RangeError('Expected a recorded pose and finite time');
    this.time=Math.max(this.start,Math.min(this.end,t));
    let lo=0,hi=this.count;
    while(lo+1<hi){
      const mid=Math.floor((lo+hi)*.5);
      if(this._times[(this._head+mid)%this.capacity]<=this.time)lo=mid;
      else hi=mid
    }
    let a=(this._head+lo)%this.capacity;
    const b=hi===this.count?a:(a+1)%this.capacity;
    // Repeated subtraction of 1/30 can land a few ulps before a cut.
    // Snap only numerical residue, bounded by a millionth of the interval.
    if(a!==b&&this._times[b]-this.time<=Math.min(1e-9,(this._times[b]-this._times[a])*1e-6)){
      this.time=this._times[b];a=b
    }
    this._a=a*this.items;this._b=b*this.items;
    this._mix=a===b?0:(this.time-this._times[a])/(this._times[b]-this._times[a]);
    return this
  }
  read(i,p,q){
    if(!this.count||!Number.isInteger(i)||i<0||i>=this.items)throw RangeError('Invalid pose read');
    const a=this._a+i,b=this._b+i,state=this._states[a];
    const t=state===this._states[b]?this._mix:0;
    const d=this._poses,k=7*a,j=7*b;
    p.set(d[k]+t*(d[j]-d[k]),d[k+1]+t*(d[j+1]-d[k+1]),d[k+2]+t*(d[j+2]-d[k+2]));
    q.set(d[k+3],d[k+4],d[k+5],d[k+6]).normalize();
    if(t)q.slerp(other.set(d[j+3],d[j+4],d[j+5],d[j+6]).normalize(),t);
    return state
  }
  dispose(){
    this._poses=this._states=this._times=this._live=this._flags=null;
    this.count=this.time=this.bytes=0
  }
}

const pos=new Vector3(),rot=new Quaternion(),matrix=new Matrix4();

// Each block leaves the support graph at most once per take. Keep its
// binding, local offset and transition times once, and sample the much
// smaller set of rigid body transforms. A sleeping group can later yield
// its channel to a new one without losing its final static matrix.
export class StructureReplay{
  constructor(wall,{seconds=6,hz=30,maxBytes=4*1024**2}={}){
    if(!wall?.mesh?.isInstancedMesh)throw TypeError('StructureReplay requires an instanced structure');
    const n=wall.blocks.length,k=Math.min(n,wall.max);
    const metadata=n*(64+1+4+24+8+8)+k*(4+1+128);
    this.wall=wall;this.channels=k;
    this._track=new PoseTrack(k,{seconds,hz,maxBytes:maxBytes-metadata});
    this._saved=new Float32Array(n*16);this._shown=new Uint8Array(n);
    this._binding=new Int32Array(n);this._offsets=new Float64Array(n*3);
    this._born=new Float64Array(n);this._until=new Float64Array(n);
    this._free=new Int32Array(k);this._seen=new Uint8Array(k);this._basis=new Float64Array(k*16);
    this._slots=new Map();this.bytes=this._track.bytes+metadata;
    this._version=wall.mesh.instanceMatrix.version;
    this.replaying=false;this.rate=0;this.take=0;
    this.span={id:0,from:0,to:0,rate:0};this.clear()
  }
  get recording(){return !this.replaying&&!!this.wall&&this.wall._record===this}
  get count(){return this._track.count}
  get capacity(){return this._track.capacity}
  get start(){return this._track.start}
  get end(){return this._track.end}
  get time(){return this._track.time}
  record(){
    const wall=this.wall;
    if(!wall||wall._record&&wall._record!==this)throw Error('Unavailable structure recorder');
    this.clear();this.take++;
    this.timeOrigin=wall.physics.clock.time+wall.physics.clock.lag;
    for(const b of wall.blocks){
      const s=wall.state[b.id];
      if(s===2||s===3)this._born[b.id]=0;
      if(s===2)this._until[b.id]=0
    }
    for(const [body,ids] of wall.live){
      const a=body.sleepState===2?1:wall.physics.clock.alpha;
      pos.lerpVectors(body.previousPosition,body.position,a);
      rot.copy(body.previousQuaternion).slerp(other.copy(body.quaternion),a);
      this._group(body,ids,pos,rot,1)
    }
    this._capture();wall._record=this;return this
  }
  _removed(id){
    this._born[id]=NaN;this._pending=this._transitions=true
  }
  _group(body,ids,p,q,state){
    const t=this._track;
    let slot=this._slots.get(body);
    if(slot===undefined){
      if(!this._available)throw RangeError('Too many live bodies for this replay');
      slot=this._free[--this._available];this._slots.set(body,slot);
      for(let j=0;j<ids.length;j++){
        const id=ids[j],o=body.shapeOffsets[j],offset=id*3;
        this._binding[id]=slot;this._born[id]=NaN;
        this._offsets[offset]=o.x;this._offsets[offset+1]=o.y;this._offsets[offset+2]=o.z
      }
      // Toggle relative to the last captured occupant. Never interpolate
      // between two unrelated bodies that reused a channel within one tick.
      t._flags[slot]=t.count?t._states[t._a+slot]^1:0;
      this._transitions=true
    }
    if(state===2){
      for(const id of ids)this._until[id]=NaN;
      this._slots.delete(body);this._free[this._available++]=slot;
      t._flags[slot]=t.count?t._states[t._a+slot]^1:0;
      this._transitions=true
    }
    t.write(slot,p,q,t._flags[slot]);this._pending=true
  }
  _capture(){
    if(this._transitions){
      for(let i=0;i<this._born.length;i++){
        if(Number.isNaN(this._born[i]))this._born[i]=this._elapsed;
        if(Number.isNaN(this._until[i]))this._until[i]=this._elapsed
      }
      this._transitions=false
    }
    this._track.capture(this._elapsed);this._pending=false;
    const hz=this._track.hz;
    this._next=(Math.floor(this._elapsed*hz+1e-8)+1)/hz
  }
  _enter(){
    if(this.replaying)return;
    if(this._pending&&this._elapsed>this.end)this._capture();
    this._saved.set(this.wall.mesh.instanceMatrix.array.subarray(0,this._saved.length));
    this._shown.set(this.wall.state);this.replaying=true
  }
  _display(t,rate=0){
    const span=this.span;
    span.id++;span.from=this.time;span.rate=rate;
    const track=this._track.sample(t),e=this._basis,o=this._offsets;
    span.to=track.time;
    this._seen.fill(0);
    for(let i=0;i<this._shown.length;i++){
      const slot=this._binding[i];
      const s=!(track.time>=this._born[i])?0:track.time>=this._until[i]?2:slot<0?3:1;
      if(s===1){
        const u=slot*16,k=i*3;
        if(!this._seen[slot]){
          track.read(slot,pos,rot);
          matrix.makeRotationFromQuaternion(rot).setPosition(pos).toArray(e,u);
          this._seen[slot]=1
        }
        pos.set(e[u+12]+e[u]*o[k]+e[u+4]*o[k+1]+e[u+8]*o[k+2],
          e[u+13]+e[u+1]*o[k]+e[u+5]*o[k+1]+e[u+9]*o[k+2],
          e[u+14]+e[u+2]*o[k]+e[u+6]*o[k+1]+e[u+10]*o[k+2]);
        this.wall._present(i,pos,rot,s,e,u)
      }else if(this._shown[i]!==s){
        if(!s)this.wall._present(i,pos.fromArray(this.wall.blocks[i].position),rot.identity(),s);
        else this.wall._copyMatrix(i,this._saved,i*16)
      }
      this._shown[i]=s
    }
    this.wall.flush()
  }
  seek(seconds){
    if(!Number.isFinite(seconds))throw RangeError('Invalid seek time');
    if(this.count){this._enter();this.rate=0;this._display(seconds)}
    return this
  }
  play(rate=1){
    if(!Number.isFinite(rate))throw RangeError('Invalid replay rate');
    if(!this.count)return this;
    this._enter();this.rate=this.count>1?rate:0;
    const from=rate<0&&this.time<=this.start?this.end:rate>0&&this.time>=this.end?this.start:this.time;
    this._display(from);return this
  }
  advance(dt){
    if(!this.wall||!(Number.isFinite(dt)&&dt>=0))throw RangeError('Invalid replay step');
    const {wall}=this;
    if(this.replaying){
      if(this.rate&&dt){
        const rate=this.rate;
        let t=this.time+dt*rate;
        if(t<=this.start+1e-9){t=this.start;this.rate=0}
        else if(t>=this.end-1e-9){t=this.end;this.rate=0}
        this._display(t,rate)
      }
    }else{
      const p=wall.physics,before=p.clock.dropped;
      p.advance(dt);wall.flush();
      if(this.recording&&this._pending&&dt){
        this._elapsed+=Math.max(0,dt-(p.clock.dropped-before));
        if(this._elapsed+1e-9>=this._next||!p.active.size)this._capture()
      }
      // Other physics consumers may keep the clock running while this
      // wall has no new pose. Conversely a static edit needs no solver.
      if(this.recording)this.timeOrigin=p.clock.time+p.clock.lag-this._elapsed
    }
    const version=wall.mesh.instanceMatrix.version;
    if(this._version===version)return false;
    this._version=version;return true
  }
  resume(){
    if(this.replaying){
      for(let i=0;i<this._shown.length;i++)this.wall._copyMatrix(i,this._saved,i*16);
      this.wall.flush();this._track.sample(this.end);this.replaying=false;this.rate=0
    }
    return this
  }
  clear(){
    this.resume();
    if(this.wall._record===this)this.wall._record=null;
    this._slots.clear();this._available=this.channels;
    for(let i=0;i<this.channels;i++)this._free[i]=this.channels-1-i;
    this._born.fill(Infinity);this._until.fill(Infinity);this._binding.fill(-1);
    this._elapsed=0;this._next=1/this._track.hz;this._pending=this._transitions=false;
    this.timeOrigin=0;this.span.id++;this.span.from=this.span.to=this.span.rate=0;
    this._track.clear();return this
  }
  dispose(){
    if(!this.wall)return;
    this.clear();this._track.dispose();this.bytes=0;
    this._saved=this._shown=this._binding=this._offsets=this._born=this._until=null;
    this._free=this._seen=this._basis=this._slots=this.wall=null
  }
}
