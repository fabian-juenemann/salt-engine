import {FixedStep} from './time.js';

function positive(n,zero=false){
  if(!Number.isFinite(n)||(zero?n<0:n<=0))throw RangeError('Invalid distance, speed or duration');
  return n
}
function identifier(id){
  if(!(Number.isSafeInteger(id)||typeof id==='string'&&id.length))throw TypeError('Expected an ID');
  return id
}
function hash(seed,key){
  let h=seed^2166136261;
  for(let i=0;i<key.length;i++)h=Math.imul(h^key.charCodeAt(i),16777619);
  h=Math.imul(h^(h>>>16),0x7feb352d);h=Math.imul(h^(h>>>15),0x846ca68b);
  return (h^(h>>>16))>>>0
}

// Per vertex: XYZ, cumulative distance, outgoing unit tangent, yaw and pitch.
const stride=9;
export class Lane{
  constructor(points){
    if(!Array.isArray(points)||points.length<2)throw RangeError('A lane needs at least two points');
    const data=this._data=new Float64Array(stride*points.length);
    let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity,total=0;
    for(let i=0;i<points.length;i++){
      const p=points[i],j=i*stride,k=j-stride;
      const x=p.x??p[0],y=p.y??p[1],z=p.z??p[2];
      if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))throw TypeError('Expected finite XYZ coordinates');
      x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1);z0=Math.min(z,z0);z1=Math.max(z,z1);
      data[j]=x;data[j+1]=y;data[j+2]=z;
      if(j){
        const dx=x-data[k],dy=y-data[k+1],dz=z-data[k+2],d=Math.hypot(dx,dy,dz);
        if(!Number.isFinite(total+d)||!(total+d>total))throw RangeError('Invalid or repeated lane point');
        total+=d;data[j+3]=total;
        data[k+4]=dx/d;data[k+5]=dy/d;data[k+6]=dz/d;
        data[k+7]=Math.atan2(dx,dz);data[k+8]=Math.atan2(dy,Math.hypot(dx,dz))
      }
    }
    const last=data.length-stride;
    for(let j=4;j<stride;j++)data[last+j]=data[last-stride+j];
    this.length=total;this._minX=x0;this._minY=y0;this._minZ=z0;this._maxX=x1;this._maxY=y1;this._maxZ=z1
  }
  _distance2(x,y,z){
    const u=Math.max(this._minX-x,x-this._maxX,0),v=Math.max(this._minY-y,y-this._maxY,0),w=Math.max(this._minZ-z,z-this._maxZ,0);
    return u*u+v*v+w*w
  }
  _joins(other){
    const a=this._data,b=other._data,i=a.length-stride;
    return Math.hypot(a[i]-b[0],a[i+1]-b[1],a[i+2]-b[2])<=1e-6
  }
  sample(distance,out={}){
    if(!Number.isFinite(distance))throw RangeError('Invalid lane distance');
    const data=this._data,s=Math.min(this.length,Math.max(0,distance));
    let lo=0,hi=data.length/stride;
    while(lo+1<hi){
      const mid=(lo+hi)>>1;
      if(data[mid*stride+3]<=s)lo=mid;else hi=mid
    }
    const i=lo*stride,d=s-data[i+3];
    out.dx=data[i+4];out.dy=data[i+5];out.dz=data[i+6];
    out.x=data[i]+out.dx*d;out.y=data[i+1]+out.dy*d;out.z=data[i+2]+out.dz*d;
    out.yaw=data[i+7];out.pitch=data[i+8];return out
  }
}

// search() and getPath() adapted from Yuka Dijkstra by Mugen87, MIT.
// https://github.com/Mugen87/yuka/blob/10591304811222d6856020d5de129b39ef43b58d/src/graph/search/Dijkstra.js
// Copyright (c) 2023 Yuka authors. Full license and pinned source in docs/navigation.md.
// Lane-specific costs, one indexed queue slot per lane, epoch tags and linear backtrace.
// The binary heap here is local, independent of Yuka's queue dependency.
class LaneSearch{
  constructor(){
    this.epoch=0;this.stats={pushes:0,decreases:0,peak:0,settled:0,cost:Infinity}
  }
  _prepare(size){
    if(!this._cost||this._cost.length<size){
      this._cost=new Float64Array(size);this._searchFrontier=new Int32Array(size);
      this._state=new Int32Array(size);this._slot=new Int32Array(size);this._heap=new Int32Array(size)
    }
    if(++this.epoch===2147483647){this._state.fill(0);this.epoch=1}
    const s=this.stats;
    this.length=s.pushes=s.decreases=s.peak=s.settled=0;s.cost=Infinity
  }
  _less(a,b){return this._cost[a]<this._cost[b]||this._cost[a]===this._cost[b]&&a<b}
  _offer(i){
    let k;
    if(this._state[i]===this.epoch){k=this._slot[i];this.stats.decreases++}
    else{
      this._state[i]=this.epoch;k=this.length++;this.stats.pushes++;
      if(this.length>this.stats.peak)this.stats.peak=this.length
    }
    while(k>0){
      const p=(k-1)>>1,parent=this._heap[p];
      if(!this._less(i,parent))break;
      this._heap[k]=parent;this._slot[parent]=k;k=p
    }
    this._heap[k]=i;this._slot[i]=k
  }
  _pop(){
    const a=this._heap,i=a[0],last=a[--this.length];
    let k=0;
    while(2*k+1<this.length){
      let j=k*2+1;
      if(j+1<this.length&&this._less(a[j+1],a[j]))j++;
      if(!this._less(a[j],last))break;
      a[k]=a[j];this._slot[a[j]]=k;k=j
    }
    a[k]=last;this._slot[last]=k;return i
  }
  search(roads,source,target,space,cruise){
    this._prepare(roads.length);
    if(roads[source].length<space)return [];
    this._cost[source]=0;this._offer(source);
    while(this.length>0){
      const nextNodeIndex=this._pop();
      // A settled entry's frontier edge now belongs to the shortest path tree.
      this._state[nextNodeIndex]=-this.epoch;this.stats.settled++;
      if(nextNodeIndex===target){
        this.stats.cost=this._cost[target];
        return this.getPath(roads,source,target)
      }
      const outgoingEdges=roads[nextNodeIndex].out;
      for(let i=0,l=outgoingEdges.length;i<l;i++){
        const edge=outgoingEdges[i],to=edge.to,index=to.index;
        if(to.closed||to.length<space||this._state[index]===-this.epoch)continue;
        const newCost=this._cost[nextNodeIndex]+edge.penalty+to.length/Math.min(to.limit,cruise);
        if(this._state[index]!==this.epoch||newCost<this._cost[index]){
          this._cost[index]=newCost;
          this._searchFrontier[index]=nextNodeIndex;
          this._offer(index)
        }
      }
    }
    return []
  }
  getPath(roads,source,target){
    let currentNode=target;
    const path=[roads[currentNode].id];
    while(currentNode!==source){
      currentNode=this._searchFrontier[currentNode];
      path.push(roads[currentNode].id)
    }
    return path.reverse()
  }
}

// Vehicles are kept in descending rear-bumper distance on each road.
function insert(c,lane,ahead,behind){
  c.lane=lane;c.ahead=ahead;c.behind=behind;
  if(ahead)ahead.behind=c;else lane.head=c;
  if(behind)behind.ahead=c;else lane.tail=c
}
function unlink(c){
  if(c.ahead)c.ahead.behind=c.behind;else c.lane.head=c.behind;
  if(c.behind)c.behind.ahead=c.ahead;else c.lane.tail=c.ahead
}
function outranks(a,b){
  const u=a.choice.priority+Math.floor(a.wait/4),v=b.choice.priority+Math.floor(b.wait/4);
  return u>v||u===v&&(a.eta<b.eta||a.eta===b.eta&&a.key<b.key)
}
function describe(c,out){
  c.lane.line.sample(c.distance,out);
  out.id=c.id;out.lane=c.lane.id;out.distance=c.distance;out.travelled=c.travelled;
  out.length=c.length;out.speed=c.speed;out.braking=c.braking;out.wait=c.wait;
  out.committed=c.claim!==null;return out
}

// Keep just the nearest K in a reusable max heap, then drain in ascending order.
function nearer(a,b){return a.range2<b.range2||a.range2===b.range2&&a.key<b.key}
function sink(heap,n,c){
  let k=0;
  while(k*2+1<n){
    let j=k*2+1;
    if(j+1<n&&nearer(heap[j],heap[j+1]))j++;
    if(!nearer(c,heap[j]))break;
    heap[k]=heap[j];k=j
  }
  heap[k]=c
}
function select(heap,n,limit,c){
  if(n===limit){
    if(nearer(c,heap[0]))sink(heap,n,c);
    return n
  }
  let k=n;
  while(k>0){
    const j=(k-1)>>1;
    if(!nearer(heap[j],c))break;
    heap[k]=heap[j];k=j
  }
  heap[k]=c;return n+1
}

export class Traffic{
  constructor({hz=30,maxSteps=5,gap=2,headway=.65,acceleration=2.5,braking=5,near=40,far=220,maxActive=128,seed=1}={}){
    if(!Number.isFinite(1/hz)||!Number.isSafeInteger(maxSteps))throw RangeError('Invalid traffic time step');
    this._clock=new FixedStep({hz,maxSteps});
    if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw RangeError('Expected uint32 seed');
    if(!Number.isSafeInteger(maxActive)||maxActive<0||positive(near,true)>positive(far))throw RangeError('Invalid traffic view');
    this._gap=positive(gap,true);this._timeGap=positive(headway,true);
    this._accel=positive(acceleration);this._brake=positive(braking);this._seed=seed;
    this._near2=near*near;this._far2=far*far;this._limit=maxActive;
    this._roads=[];this._lanes=new Map();this._fleet=[];this._cars=new Map();this._visible=[];
    this._version=0;this._search=new LaneSearch();this.routeStats=this._search.stats;
    this.stats={steps:0,ticks:0,droppedTime:0,transfers:0,hardBrakes:0,examined:0,candidates:0,near:0,mid:0};
    this.activeCount=0;this._run=h=>this._step(h);this.disposed=false
  }
  get size(){return this._fleet.length}
  _lane(id){
    const node=this._lanes.get(id);
    if(!node)throw RangeError('Unknown lane '+id);
    return node
  }
  addLane(id,points,{limit=14}={}){
    identifier(id);positive(limit);
    if(this.disposed)throw Error('Disposed traffic');
    if(this._lanes.has(id))throw Error('Duplicate lane '+id);
    const line=points instanceof Lane?points:new Lane(points);
    const lane={id,index:this._roads.length,line,length:line.length,limit,out:[],incoming:0,closed:false,stop:Infinity,
      head:null,tail:null,owner:null,winner:null};
    this._roads.push(lane);this._lanes.set(id,lane);return line
  }
  connect(from,to,{weight=1,priority=0,penalty=0}={}){
    const a=this._lane(from),b=this._lane(to);
    if(!a.line._joins(b.line))throw RangeError('Lane endpoints do not meet');
    if(a.out.some(e=>e.to===b))throw Error('Duplicate connection');
    if(!Number.isSafeInteger(priority))throw RangeError('Invalid priority');
    a.out.push({to:b,weight:positive(weight),priority,penalty:positive(penalty,true)});
    b.incoming++;
    this._version++;return this
  }
  close(id,closed=true){
    if(typeof closed!=='boolean')throw TypeError('Expected a closure flag');
    const lane=this._lane(id);
    if(lane.closed!==closed){lane.closed=closed;this._version++}
    return this
  }
  // Reject a new stop line inside occupied or committed space. Vehicles beyond it continue.
  barrier(id,distance=null){
    const lane=this._lane(id);
    if(distance===null){lane.stop=Infinity;return true}
    if(positive(distance,true)>lane.length)throw RangeError('Stop line outside lane');
    for(let c=lane.head;c;c=c.behind)if(c.distance<=distance&&c.distance+c.space>distance+1e-9)return false;
    const c=lane.owner;
    if(c&&c.distance+c.space>c.lane.length+distance+1e-9)return false;
    if(lane.head?.claim&&lane.head.distance<distance){
      lane.head.claim.to.owner=null;lane.head.claim=null
    }
    lane.stop=distance;return true
  }
  route(from,to,{length=4,cruise=14}={}){
    return this._search.search(this._roads,this._lane(from).index,this._lane(to).index,
      positive(length)+this._gap,positive(cruise))
  }
  _plan(lane,route,space){
    if(route==null)return null;
    if(!Array.isArray(route)||route[0]!==lane.id)throw RangeError('Route must start on the current lane');
    const plan=[];
    for(let i=1;i<route.length;i++){
      const edge=lane.out.find(e=>e.to.id===route[i]);
      if(!edge||edge.to.length<space)throw RangeError('Disconnected or too short route');
      plan.push(edge);lane=edge.to
    }
    return plan
  }
  setRoute(id,route){
    const c=this._cars.get(id);
    if(!c)throw RangeError('Unknown vehicle');
    if(c.claim)return false;
    c.plan=this._plan(c.lane,route,c.space);c.turn=0;c.version=-1;return true
  }
  add({id,lane,route,distance=0,speed=0,length=4,cruise=14}){
    identifier(id);positive(distance,true);positive(speed,true);positive(cruise);
    if(this._cars.has(id))throw Error('Duplicate vehicle '+id);
    const road=this._lane(lane??route?.[0]),space=positive(length)+this._gap,plan=this._plan(road,route,space);
    if(road.closed||distance+space>road.length||distance<=road.stop&&distance+space>road.stop)return false;
    if(road.head?.claim&&distance>road.head.distance)return false;
    const owner=road.owner;
    if(owner&&distance+owner.lane.length<owner.distance+owner.space)return false;
    let ahead=null,behind=road.head;
    while(behind&&behind.distance>distance){ahead=behind;behind=behind.behind}
    if(ahead&&ahead.distance-distance<space||behind&&distance-behind.distance<behind.space)return false;
    const key=typeof id+':'+id,c={id,key,index:this._fleet.length,lane:null,distance,
      speed:Math.min(speed,cruise,road.limit),length,space,cruise,plan,turn:0,roll:hash(this._seed,key),
      choice:null,version:-1,claim:null,grant:null,eta:0,wait:0,travelled:0,delta:0,proposed:0,braking:false,
      ahead:null,behind:null,range2:0,view:{range:Infinity,lod:'off'}};
    insert(c,road,ahead,behind);describe(c,c.view);
    this._fleet.push(c);this._cars.set(id,c);
    if(this._visible.length<this._limit)this._visible.push(null);
    this.activeCount=0;return true
  }
  remove(id){
    const c=this._cars.get(id);
    if(!c)return false;
    if(c.claim)c.claim.to.owner=null;
    unlink(c);this._cars.delete(id);
    const last=this._fleet.pop();
    if(last!==c){last.index=c.index;this._fleet[last.index]=last}
    this._visible.fill(null);this.activeCount=0;return true
  }
  _choose(c){
    if(c.claim)return c.claim;
    if(c.version===this._version)return c.choice;
    c.version=this._version;
    if(c.plan){
      const edge=c.plan[c.turn];
      return c.choice=edge&&!edge.to.closed?edge:null
    }
    const links=c.lane.out;
    let sum=0;
    for(let i=0;i<links.length;i++){
      const e=links[i];
      if(!e.to.closed&&e.to.length>=c.space)sum+=e.weight
    }
    let roll=c.roll/4294967296*sum;
    c.choice=null;
    for(let i=0;i<links.length;i++){
      const e=links[i];
      if(e.to.closed||e.to.length<c.space)continue;
      c.choice=e;roll-=e.weight;
      if(roll<0)break
    }
    return c.choice
  }
  _approach(c,h){
    const road=c.lane,ahead=c.ahead,left=road.length-c.distance,bh=this._brake*h;
    let room=left-c.space,leadSpeed=0,following=false,limit=Math.min(road.limit,c.cruise);
    c.grant=null;
    if(ahead){
      // A follower approaching a merge must be able to yield when it becomes head.
      const exit=road.out.length===1?road.out[0].to:null;
      if(!exit||exit.incoming!==1||exit.closed||exit.stop!==Infinity||exit.length<c.space||c.plan&&c.turn===c.plan.length)
        limit=Math.min(limit,Math.sqrt(2*this._brake*Math.max(0,room)+bh*bh)-bh);
      // Front-to-back on this lane: the leader has already chosen its movement.
      const distance=ahead.distance+ahead.delta-c.distance-c.space;
      if(distance<=room){room=distance;leadSpeed=ahead.proposed;following=true}
    }else if(c.choice&&c.choice.to.winner===c){
      const edge=c.grant=c.choice,next=edge.to,tail=next.tail;
      // Across lanes only use the original snapshot, independent of lane order.
      let available=Math.min(next.length,next.stop);
      if(tail&&tail!==c&&tail.distance<available){
        // A fast tail may turn off. Still leave enough room for the next stop line.
        limit=Math.min(limit,Math.sqrt(2*this._brake*Math.max(0,room+available)+bh*bh)-bh);
        available=tail.distance;leadSpeed=tail.speed;following=true
      }
      room+=available;
      if(next.limit<limit)limit=Math.min(limit,Math.sqrt(next.limit*next.limit+2*this._brake*left+bh*bh)-bh)
    }
    const stop=road.stop-c.distance;
    if(stop>0&&stop-c.space<room){room=stop-c.space;leadSpeed=0;following=false}
    room=Math.max(0,room);
    // Reserve distance for this tick, desired headway and relative braking distance.
    const reaction=bh+(following?this._brake*this._timeGap:0);
    const safe=Math.sqrt(leadSpeed*leadSpeed+2*this._brake*room+reaction*reaction)-reaction;
    const target=Math.max(0,Math.min(limit,safe));
    let speed=Math.min(c.speed+this._accel*h,Math.max(c.speed-bh,target)),delta=speed*h;
    // A suddenly placed barrier or a close spawn may require emergency braking.
    if(delta>room||room<1e-9){delta=room;speed=Math.min(speed,leadSpeed)}
    if(c.grant&&c.distance+delta>=road.length)speed=Math.min(speed,c.grant.to.limit);
    if(c.speed-speed>bh+1e-6)this.stats.hardBrakes++;
    c.proposed=speed;c.delta=delta;c.braking=speed<c.speed-1e-6;
    c.wait=!ahead&&c.choice&&!c.claim&&speed<.01?c.wait+h:0
  }
  _step(h){
    const roads=this._roads,cars=this._fleet;
    for(let i=0;i<roads.length;i++)roads[i].winner=roads[i].owner;
    // Only approaching heads bid. Never revoke a grant inside braking distance.
    for(let i=0;i<roads.length;i++){
      const road=roads[i],c=road.head;
      if(!c||c.claim)continue;
      const edge=this._choose(c);
      if(!edge||edge.to.owner||road.stop>c.distance&&road.stop<=road.length)continue;
      const left=road.length-c.distance-c.space;
      if(left>1+c.speed*(h+c.speed/(2*this._brake)))continue;
      c.eta=left/Math.max(.5,c.speed);
      if(!edge.to.winner||outranks(c,edge.to.winner))edge.to.winner=c
    }
    for(let i=0;i<roads.length;i++)for(let c=roads[i].head;c;c=c.behind)this._approach(c,h);
    // No ordering, array creation or routing search in the fixed-step loop.
    for(let i=0;i<cars.length;i++){
      const c=cars[i],road=c.lane,edge=c.grant;
      c.speed=c.proposed;c.distance+=c.delta;c.travelled+=c.delta;
      if(!edge)continue;
      const next=edge.to;
      if(c.distance>=road.length){
        c.distance-=road.length;
        unlink(c);insert(c,next,next.tail,null);
        next.owner=c.claim=c.choice=null;c.version=-1;c.wait=0;
        if(c.plan)c.turn++;
        c.roll=(Math.imul(c.roll,1664525)+1013904223)>>>0;
        this.stats.transfers++
      }else if(c.distance+c.space>road.length||c.distance+c.space+c.speed*c.speed/(2*this._brake)>road.length+1e-8){
        c.claim=edge;next.owner=c
      }
    }
  }
  advance(dt){
    if(this.disposed)return 0;
    if(!Number.isFinite(dt)||dt<0||dt/this._clock.step>Number.MAX_SAFE_INTEGER)throw RangeError('Invalid elapsed seconds');
    const stats=this.stats,clock=this._clock;
    stats.hardBrakes=stats.transfers=this.activeCount=0;
    clock.advance(dt,this._run);
    stats.droppedTime=clock.dropped;stats.steps=clock.count;stats.ticks=clock.ticks;
    return clock.count
  }
  sample(id,out={}){
    const c=this._cars.get(id);
    if(!c)return null;
    out.range=Infinity;out.lod='off';return describe(c,out)
  }
  view({x,y=0,z}){
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))throw TypeError('Expected observer coordinates');
    const roads=this._roads,stats=this.stats,heap=this._visible,limit=this._limit;
    stats.near=stats.mid=stats.candidates=stats.examined=this.activeCount=0;
    if(!limit)return 0;
    let n=0;
    for(let i=0;i<roads.length;i++){
      const road=roads[i];
      if(!road.head||road.line._distance2(x,y,z)>this._far2)continue;
      for(let c=road.head;c;c=c.behind){
        stats.examined++;
        const p=describe(c,c.view),u=p.x-x,v=p.y-y,w=p.z-z;
        c.range2=u*u+v*v+w*w;
        if(c.range2>this._far2)continue;
        stats.candidates++;n=select(heap,n,limit,c)
      }
    }
    for(let i=n-1;i>0;i--){
      const root=heap[0];sink(heap,i,heap[i]);heap[i]=root
    }
    for(let i=0;i<n;i++){
      const c=heap[i],v=c.view;
      v.range=Math.sqrt(c.range2);
      if(c.range2<=this._near2){v.lod='near';stats.near++}
      else{v.lod='mid';stats.mid++}
    }
    this.activeCount=n;return n
  }
  at(i){return Number.isInteger(i)&&i>=0&&i<this.activeCount?this._visible[i].view:null}
  update(dt,observer){this.advance(dt);return this.view(observer)}
  dispose(){
    this.disposed=true;this.activeCount=0;this._lanes.clear();this._cars.clear();
    this._roads.length=this._fleet.length=this._visible.length=0;this._search=null
  }
}
