// Scheduled people on the XZ plane. No renderer, physics engine or wall clock required.
import {TAU,lerp,smooth} from './math.js';

const DAY=86400;
const positive=(n,zero=false)=>{
  if(!Number.isFinite(n)||(zero?n<0:n<=0))throw RangeError('Invalid distance, duration or speed');
  return n
};
function budget(n){
  if(!(n===Infinity||Number.isSafeInteger(n)&&n>=0))throw RangeError('Invalid activity budget');
  return n
}
function identifier(value){
  if(!(typeof value==='string'&&value.length||Number.isSafeInteger(value)))throw TypeError('Expected an ID');
  return value
}
function coordinate(n){
  if(!Number.isFinite(n)||Math.abs(n)>Number.MAX_SAFE_INTEGER)throw RangeError('Invalid coordinate');
  return n
}
function activity(s){
  if(typeof s!=='string'||!s.length)throw TypeError('Expected an activity name');
  return s
}
// Stable per ID, regardless of creation order, camera history and frame rate.
function hash(seed,key){
  let h=seed^2166136261;
  for(let i=0;i<key.length;i++)h=Math.imul(h^key.charCodeAt(i),16777619);
  h=Math.imul(h^(h>>>16),0x7feb352d);h=Math.imul(h^(h>>>15),0x846ca68b);
  return (h^(h>>>16))>>>0
}
const dist=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const point=(a,b,t)=>({x:lerp(a.x,b.x,t),z:lerp(a.z,b.z,t)});
function route(a,b,radius){
  if(!a.via?.length)return [a,b];
  const path=[a];
  for(const [x,z] of a.via){
    const p={x:coordinate(x),z:coordinate(z)};
    if(dist(path.at(-1),p)>1e-6)path.push(p)
  }
  if(dist(path.at(-1),b)>1e-6)path.push(b);
  if(!radius)return path;
  // Cut back each corner no farther than half of either adjacent edge.
  const out=[a];
  for(let i=1;i<path.length-1;i++){
    const p=path[i],left=dist(path[i-1],p),right=dist(path[i+1],p);
    const r=Math.min(radius,left/2,right/2);
    const u=point(p,path[i-1],r/left),v=point(p,path[i+1],r/right);
    for(let k=0;k<=4;k++){
      const t=k*.25;
      out.push(point(point(u,p,t),point(p,v,t),t))
    }
  }
  out.push(b);
  return out
}

function plan(person,{schedule,speed=1.35,phase=0,turnRadius=.75}){
  if(!Array.isArray(schedule)||!schedule.length)throw RangeError('Expected at least one stop');
  positive(speed);positive(turnRadius,true);coordinate(phase);
  const stops=schedule.slice().sort((a,b)=>a.at-b.at),segments=[];
  for(const a of stops){
    if(!(Number.isFinite(a.at)&&a.at>=0&&a.at<DAY))throw RangeError('Time outside day');
    coordinate(a.x);coordinate(a.z);coordinate(a.yaw??0);activity(a.activity??'idle');
    if(a.social!==undefined&&typeof a.social!=='boolean')throw TypeError('Expected a social flag')
  }
  function add(t,p,walking,a){
    // Binary-fraction times keep the last-to-first interval exact across midnight.
    t=Math.round((t+phase%DAY)*65536)/65536;
    segments.push({person,t:(t+DAY)%DAY,x:p.x,z:p.z,walking,yaw:a.yaw??0,
      activity:walking?'walk':a.activity??'idle',social:!walking&&(a.social??true)})
  }
  for(let i=0;i<stops.length;i++){
    const a=stops[i],b=stops[(i+1)%stops.length],arrival=b.at+(i===stops.length-1?DAY:0);
    if(arrival<=a.at)throw RangeError('Two stops at the same time');
    const points=route(a,b,turnRadius);
    let length=0;
    for(let j=1;j<points.length;j++)length+=dist(points[j-1],points[j]);
    const duration=Math.min(arrival-a.at,length/speed),departure=arrival-duration;
    if(departure>a.at)add(a.at,a,false,a);
    let along=0;
    for(let j=1;j<points.length;j++){
      const d=dist(points[j-1],points[j]);
      if(d>0)add(departure+duration*(along/length),points[j-1],true,a);
      along+=d
    }
  }
  segments.sort((a,b)=>a.t-b.t);
  for(let i=0;i<segments.length;i++){
    const s=segments[i],next=segments[(i+1)%segments.length];
    s.end=next.t+(i===segments.length-1?DAY:0);
    const duration=s.end-s.t;
    if(duration<=0)throw RangeError('Stops or waypoints too close in time');
    s.vx=(next.x-s.x)/duration;s.vz=(next.z-s.z)/duration;
    s.speed=Math.hypot(s.vx,s.vz);
    if(s.walking)s.yaw=Math.atan2(s.vx,s.vz)
  }
  return segments
}

// Each cell stores half-open visits. A balanced interval tree skips expired
// visits on jumps. Reuse the same list until the next arrival or departure.
class Cell{
  constructor(x,z){this.x=x;this.z=z}
  visits=[];present=[];ready=false;from=Infinity;until=0;
  add(s,a,b){
    if(b>a){this.visits.push({s,a,b,max:b});this.ready=false;this.from=Infinity}
  }
  build(lo,hi){
    if(lo>=hi)return 0;
    const i=(lo+hi)>>>1,e=this.visits[i];
    return e.max=Math.max(e.b,this.build(lo,i),this.build(i+1,hi))
  }
  prepare(){
    if(!this.ready){
      this.visits.sort((a,b)=>a.a-b.a);
      this.build(0,this.visits.length);this.ready=true
    }
  }
  scan(lo,hi,t){
    if(lo>=hi)return;
    const i=(lo+hi)>>>1,e=this.visits[i];
    if(e.max<=t)return;
    this.scan(lo,i,t);
    if(e.a>t){this.until=Math.min(this.until,e.a);return}
    if(e.b>t){this.present.push(e.s);this.until=Math.min(this.until,e.b)}
    this.scan(i+1,hi,t)
  }
  at(t){
    if(t<this.from||t>=this.until){
      this.prepare();this.present.length=0;this.from=t;this.until=DAY;
      this.scan(0,this.visits.length,t)
    }
    return this.present
  }
}

function locate(s,t,state){
  const elapsed=t>=s.t?t-s.t:t+DAY-s.t;
  state.x=s.x+s.vx*elapsed;state.z=s.z+s.vz*elapsed
}
function describe(s,time,state){
  const p=s.person,e=p.event;
  const reacting=!!e&&time>=e.at&&time<e.until;
  state.id=p.id;state.seed=p.seed;state.group=p.group;
  state.speed=s.speed;state.yaw=s.yaw;state.walking=s.walking;
  state.scheduled=s.activity;state.reacting=reacting;
  state.activity=reacting?e.activity:p.activity??s.activity;
  state.gaze=reacting?Math.atan2(e.x-state.x,e.z-state.z):s.yaw;
  state.partner=null;state.speaking=false;
  return state
}
function order(a,b){
  return a.state.distance-b.state.distance||a.seed-b.seed||(a.key<b.key?-1:a.key>b.key?1:0)
}
// Bounded max heap: keep the nearest K without sorting the discarded crowd.
function select(list,p,limit){
  if(limit===Infinity){list.push(p);return}
  let i=list.length;
  if(i<limit){
    while(i>0){
      const parent=(i-1)>>>1;
      if(order(list[parent],p)>=0)break;
      list[i]=list[parent];i=parent
    }
  }else{
    if(!limit||order(p,list[0])>=0)return;
    i=0;
    while(2*i+1<limit){
      let j=2*i+1;
      if(j+1<limit&&order(list[j+1],list[j])>0)j++;
      if(order(p,list[j])>=0)break;
      list[i]=list[j];i=j
    }
  }
  list[i]=p
}

export class Population{
  #people=new Map();#grid=new Map();#changed=new Set();#groups=new Map();
  #local=[];#selected=[];#query={};#frame=0;#size;#near;#far;#cos;#limit;#talk2;
  constructor({seed=1,cellSize=24,near=18,far=72,fov=Math.PI*.6,maxActive=160,talkRadius=2.4}={}){
    if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw RangeError('Expected a uint32 seed');
    if(positive(near,true)>positive(far)||positive(fov)>TAU)throw RangeError('Invalid interest range');
    this.seed=seed;this.#size=positive(cellSize);this.#near=near;this.#far=far;
    this.#cos=Math.cos(fov*.5);this.#limit=budget(maxActive);this.#talk2=positive(talkRadius,true)**2;
    this.active=[];this.stats={cells:0,examined:0,candidates:0,near:0,mid:0,dropped:0,pairs:0};
    this.#clock(0)
  }
  get size(){return this.#people.size}
  #clock(time){
    this.time=positive(time,true);this.day=Math.floor(time/DAY);this.second=time%DAY;
    this.daylight=smooth(19800,23400,this.second)*(1-smooth(63000,66600,this.second));
    this.night=this.second<21600||this.second>=64800
  }
  #person(id){
    const p=this.#people.get(id);
    if(!p)throw RangeError('Unknown person '+id);
    return p
  }
  add(def){
    const id=identifier(def.id),group=def.group??null,key=typeof id+':'+id;
    if(group!==null)identifier(group);
    if(this.#people.has(id))throw Error('Duplicate person '+id);
    const p={id,group,key,seed:hash(this.seed,key),state:{},activity:null,hidden:false,event:null};
    p.segments=plan(p,def);
    for(const s of p.segments){coordinate(s.x/this.#size);coordinate(s.z/this.#size)}
    this.#people.set(id,p);
    if(group!==null&&!this.#groups.has(group))this.#groups.set(group,{frame:0,pending:[]});
    for(const s of p.segments)this.#index(s);
    return id
  }
  #visit(s,ix,iz,a,b){
    let row=this.#grid.get(ix);
    if(!row)this.#grid.set(ix,row=new Map());
    let cell=row.get(iz);
    if(!cell)row.set(iz,cell=new Cell((ix+.5)*this.#size,(iz+.5)*this.#size));
    if(a<DAY)cell.add(s,a,Math.min(b,DAY));
    if(b>DAY)cell.add(s,Math.max(a-DAY,0),b-DAY)
  }
  // Rasterize each route segment once, at insertion, using its grid crossings.
  #index(s){
    const w=this.#size,sx=Math.sign(s.vx),sz=Math.sign(s.vz);
    let ix=Math.floor(s.x/w),iz=Math.floor(s.z/w);
    if(!s.speed){this.#visit(s,ix,iz,s.t,s.end);return}
    const stepX=sx?Math.abs(w/s.vx):Infinity,stepZ=sz?Math.abs(w/s.vz):Infinity;
    let x=sx?s.t+((ix+(sx>0?1:0))*w-s.x)/s.vx:Infinity;
    let z=sz?s.t+((iz+(sz>0?1:0))*w-s.z)/s.vz:Infinity;
    let t=s.t;
    while(t<s.end){
      const next=Math.min(x,z,s.end);
      if(next>t)this.#visit(s,ix,iz,t,next);
      if(next===x){ix+=sx;x+=stepX}
      if(next===z){iz+=sz;z+=stepZ}
      t=next
    }
  }
  prepare(){
    for(const row of this.#grid.values())for(const cell of row.values())cell.prepare();
    return this
  }
  #collect(cell){
    const q=this.#query,u=cell.x-q.x,v=cell.z-q.z,d2=u*u+v*v;
    if(d2>q.outer2)return 0;
    // Conservative cone rejection for the whole cell. The dot product and
    // distance each vary by at most the cell's circumradius.
    if(q.view&&d2>q.inner2&&u*q.dx+v*q.dz<this.#cos*Math.sqrt(d2)-q.pad)return 0;
    const present=cell.at(this.second);
    for(let i=0;i<present.length;i++)this.#local.push(present[i]);
    return 1
  }
  #row(row,z0,z1){
    let n=0;
    if(z1-z0>row.size*2||!Number.isSafeInteger(z1)){
      for(const [iz,cell] of row)if(iz>=z0&&iz<=z1)n+=this.#collect(cell)
    }else{
      for(let iz=z0;iz<=z1;iz++){
        const cell=row.get(iz);
        if(cell)n+=this.#collect(cell)
      }
    }
    return n
  }
  #gather(x,z,radius,dx=0,dz=0){
    const w=this.#size,r=w*Math.SQRT1_2+1e-8,q=this.#query;
    q.x=x;q.z=z;q.dx=dx;q.dz=dz;q.view=dx!==0||dz!==0;
    q.outer2=(radius+r)**2;q.inner2=(this.#near+r)**2;q.pad=r*(1+Math.abs(this.#cos));
    this.#local.length=0;
    // At an exact crossing a negative-going walker already belongs to the lower cell.
    const x0=Math.floor((x-radius)/w-1e-9),x1=Math.floor((x+radius)/w+1e-9);
    const z0=Math.floor((z-radius)/w-1e-9),z1=Math.floor((z+radius)/w+1e-9);
    let cells=0;
    if(x1-x0>this.#grid.size*2||!Number.isSafeInteger(x1)){
      for(const [ix,row] of this.#grid)if(ix>=x0&&ix<=x1)cells+=this.#row(row,z0,z1)
    }else{
      for(let ix=x0;ix<=x1;ix++){
        const row=this.#grid.get(ix);
        if(row)cells+=this.#row(row,z0,z1)
      }
    }
    return cells
  }
  sample(id,time=this.time,out={}){
    const p=this.#person(id),t=positive(time,true)%DAY,segs=p.segments;
    if(p.hidden)return null;
    let lo=0,hi=segs.length;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(segs[mid].t<=t)lo=mid+1;else hi=mid
    }
    const s=segs[lo?lo-1:segs.length-1];
    locate(s,t,out);out.lod='off';out.distance=Infinity;out.inView=false;
    return describe(s,time,out)
  }
  update(time,{x,z,dx=0,dz=-1,maxActive=this.#limit}){
    budget(maxActive);
    coordinate(x);coordinate(z);coordinate(dx);coordinate(dz);
    const norm=Math.hypot(dx,dz);
    if(!norm)throw RangeError('Expected a nonzero viewing direction');
    dx/=norm;dz/=norm;this.#clock(time);this.#frame++;
    const stats=this.stats,list=this.#selected,active=this.active;
    stats.cells=this.#gather(x,z,this.#far,dx,dz);
    stats.examined=this.#local.length;stats.candidates=stats.near=stats.pairs=0;
    list.length=active.length=0;
    for(const s of this.#local){
      const p=s.person,state=p.state;
      if(p.hidden)continue;
      locate(s,this.second,state);
      const u=state.x-x,v=state.z-z,d2=u*u+v*v;
      if(d2>this.#far*this.#far)continue;
      const d=Math.sqrt(d2),inView=u*dx+v*dz>=this.#cos*d-1e-9;
      if(d>this.#near&&!inView)continue;
      stats.candidates++;
      p.current=s;state.distance=d;state.inView=inView;
      select(list,p,maxActive)
    }
    list.sort(order);
    for(const p of list){
      const state=describe(p.current,time,p.state);
      active.push(state);
      if(state.distance>this.#near){state.lod='mid';continue}
      state.lod='near';stats.near++;
      if(p.group!==null&&p.current.social&&!p.activity&&!state.reacting&&this.#talk2)this.#pair(p)
    }
    stats.mid=list.length-stats.near;stats.dropped=stats.candidates-list.length;
    return active
  }
  #pair(p){
    const group=this.#groups.get(p.group),pending=group.pending,a=p.state;
    if(group.frame!==this.#frame){group.frame=this.#frame;pending.length=0}
    let best=-1,min=this.#talk2;
    // A bounded scan keeps a large shared group from becoming quadratic.
    for(let i=Math.max(0,pending.length-12);i<pending.length;i++){
      const b=pending[i],r=(b.x-a.x)**2+(b.z-a.z)**2;
      if(r<=min){best=i;min=r}
    }
    if(best<0){pending.push(a);return}
    const b=pending[best];
    pending[best]=pending.at(-1);pending.pop();
    a.partner=b.id;b.partner=a.id;
    a.gaze=Math.atan2(b.x-a.x,b.z-a.z);b.gaze=Math.atan2(a.x-b.x,a.z-b.z);
    const turn=(Math.floor(this.time/4)^(a.seed^b.seed))&1;
    a.speaking=turn===Number(a.seed<b.seed);b.speaking=!a.speaking;
    a.activity=a.speaking?'talk':'listen';b.activity=b.speaking?'talk':'listen';
    this.stats.pairs++
  }
  change(id,{hidden,activity:name}){
    const p=this.#person(id);
    if(hidden!==undefined&&typeof hidden!=='boolean')throw TypeError('Expected a visibility flag');
    if(name!==undefined)p.activity=name===null?null:activity(name);
    if(hidden!==undefined)p.hidden=hidden;
    this.#changed.add(p);
    return this
  }
  react({x,z,radius,activity:name,duration=8,group}){
    coordinate(x);coordinate(z);positive(radius,true);positive(duration);activity(name);
    if(group!==undefined)identifier(group);
    this.#gather(x,z,radius);
    const event={x,z,at:this.time,until:this.time+duration,activity:name},point={};
    let count=0;
    for(const s of this.#local){
      const p=s.person;
      if(p.hidden||group!==undefined&&group!==p.group)continue;
      locate(s,this.second,point);
      if((point.x-x)**2+(point.z-z)**2>radius*radius)continue;
      p.event=event;this.#changed.add(p);count++
    }
    return count
  }
  save(){
    const changes=[];
    const ordered=[...this.#changed].sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
    for(const p of ordered){
      const event=p.event&&p.event.until>this.time?{...p.event}:null;
      if(p.hidden||p.activity||event)changes.push({id:p.id,hidden:p.hidden,activity:p.activity,event})
    }
    return {version:1,seed:this.seed,time:this.time,changes}
  }
  restore(snapshot){
    if(snapshot.version!==1||snapshot.seed!==this.seed||!Array.isArray(snapshot.changes))
      throw Error('Incompatible population save');
    positive(snapshot.time,true);
    const records=new Map();
    for(const item of snapshot.changes){
      const p=this.#person(item.id),e=item.event;
      if(records.has(p)||typeof item.hidden!=='boolean')throw Error('Invalid population change');
      if(item.activity!==null)activity(item.activity);
      if(e!==null){
        coordinate(e.x);coordinate(e.z);activity(e.activity);positive(e.at,true);positive(e.until);
        if(e.until<=e.at)throw RangeError('Invalid event interval')
      }
      records.set(p,item)
    }
    for(const p of this.#changed){p.hidden=false;p.activity=null;p.event=null}
    this.#changed.clear();
    for(const [p,item] of records){
      p.hidden=item.hidden;p.activity=item.activity;p.event=item.event?{...item.event}:null;
      this.#changed.add(p)
    }
    this.#clock(snapshot.time);this.active.length=this.#selected.length=0;
    for(const key of Object.keys(this.stats))this.stats[key]=0;
    return this
  }
  dispose(){
    this.#people.clear();this.#grid.clear();this.#groups.clear();this.#changed.clear();
    this.active.length=this.#selected.length=this.#local.length=0
  }
}
