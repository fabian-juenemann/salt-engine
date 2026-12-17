// Conservative XZ occupancy. Distances are world units, grid dimensions are cell counts.
const none=Object.freeze([]),diagonal=Math.SQRT2-1;
function copy(p){
  if(!Number.isFinite(p?.x)||!Number.isFinite(p?.z))throw TypeError('Expected finite x and z');
  return {x:p.x,z:p.z}
}
function key(id){
  if(!Number.isSafeInteger(id)&&!(typeof id==='string'&&id.length))throw TypeError('Expected an obstacle ID')
}
function snap(n){
  const k=Math.round(n);
  return n>=0&&Math.abs(n-k)<1e-10?k:n
}
function span(lo,hi,n){
  // Use the same grid-line tolerance as queries, including decimal cell sizes.
  let a=Math.floor(snap(lo)),b=Math.ceil(snap(hi));
  if(a===b&&lo<n&&hi>0){
    // Rounding must never erase a thin obstacle straddling a grid line.
    a=Math.floor(lo);b=Math.ceil(hi);
    if(a===b){a--;b++}
  }
  return [Math.max(0,a),Math.min(n,b)]
}
function index(g,x,z){
  const w=g.width;
  if(!(x>=0&&z>=0&&x<w&&z<g.depth))return -1;
  const ix=Math.floor(x),iz=Math.floor(z),i=iz*w+ix,a=g._solid;
  const edgeX=ix>0&&x===ix,edgeZ=iz>0&&z===iz;
  return a[i]||edgeX&&a[i-1]||edgeZ&&a[i-w]||edgeX&&edgeZ&&a[i-w-1]?-1:i
}

// Supercover traversal. A corner touches both side cells. A segment running
// along an interior grid line has to keep both sides clear for its full length.
class Segment{
  constructor(grid){this.grid=grid}
  begin(a,b){
    const g=this.grid,s=g.cellSize;
    const x=snap((a.x-g.x)/s),z=snap((a.z-g.z)/s),u=snap((b.x-g.x)/s),v=snap((b.z-g.z)/s);
    this.i=index(g,x,z);this.end=index(g,u,v);
    if(this.i<0||this.end<0)return this.result=-1;
    if(this.i===this.end)return this.result=1;
    this.ix=Math.floor(x);this.iz=Math.floor(z);this.ex=Math.floor(u);this.ez=Math.floor(v);
    this.sx=Math.sign(u-x);this.sz=Math.sign(v-z);
    this.dx=this.sx?1/Math.abs(u-x):Infinity;this.dz=this.sz?1/Math.abs(v-z):Infinity;
    this.tx=this.ix===this.ex?Infinity:Math.abs(this.ix+Number(this.sx>0)-x)*this.dx;
    this.tz=this.iz===this.ez?Infinity:Math.abs(this.iz+Number(this.sz>0)-z)*this.dz;
    this.edgeX=!this.sx&&x===this.ix&&x>0;this.edgeZ=!this.sz&&z===this.iz&&z>0;
    return this.result=0
  }
  advance(){
    if(this.result)return this.result;
    const g=this.grid,w=g.width,a=g._solid,x=this.tx<=this.tz+1e-9,z=this.tz<=this.tx+1e-9;
    if(x&&z&&(a[this.i+this.sx]||a[this.i+this.sz*w]))return this.result=-1;
    if(x){this.ix+=this.sx;this.i+=this.sx;this.tx=this.ix===this.ex?Infinity:this.tx+this.dx}
    if(z){this.iz+=this.sz;this.i+=this.sz*w;this.tz=this.iz===this.ez?Infinity:this.tz+this.dz}
    if(a[this.i]||this.edgeX&&a[this.i-1]||this.edgeZ&&a[this.i-w])return this.result=-1;
    return this.result=this.i===this.end?1:0
  }
}

class Route{
  constructor(grid,a,b,smooth){this.grid=grid;this.smooth=smooth;this._reset(a,b)}
  _reset(a,b){
    const from=copy(a),goal=copy(b);
    this.from=from;this.goal=goal;this._state='pending';this._points=[];this._length=0;
    this.work=this.visited=0
  }
  get status(){
    if(this.grid.disposed)return 'cancelled';
    if(this._state==='pending'||this._state==='cancelled')return this._state;
    return this._version===this.grid.version?this._state:'stale'
  }
  get points(){return this.status==='ready'?this._points:none}
  get length(){return this.status==='ready'?this._length:0}
  replan(from=this.from,goal=this.goal){
    if(this.grid.disposed)throw Error('Disposed navigation grid');
    this._reset(from,goal);this.grid._forget(this);this.grid._pending.add(this);return this
  }
  cancel(){this.grid._forget(this);this._state='cancelled';this._points=[]}
}

// One arena per running planner. Epoch tags avoid clearing every cell between jobs.
// The heap is also the backwards parent chain after the final expansion.
class Planner{
  constructor(grid){this.grid=grid;this.line=new Segment(grid);this.active=null;this.epoch=0;this.probe={}}
  _start(job){
    this.active=job;job._version=this.grid.version;job.visited=0;job._points=[];job._length=0;
    const state=this.line.begin(job.from,job.goal);
    if(state<0){job._state='blocked';return}
    this.start=this.line.i;this.goal=this.line.end;
    job._points.push(job.from);
    if(state>0){this._emit(job,job.goal);job._state='ready';return}
    if(job.smooth)this.phase=0;
    else this._seed()
  }
  _emit(job,p){
    const last=job._points[job._points.length-1];
    if(p.x===last.x&&p.z===last.z)return;
    job._length+=Math.hypot(p.x-last.x,p.z-last.z);
    job._points.push(p)
  }
  _seed(){
    const g=this.grid,n=g.width*g.depth;
    if(!this.seen){
      this.seen=new Int32Array(n);this.heap=new Int32Array(n);this.slot=new Int32Array(n);
      this.parent=new Int32Array(n);this.cost=new Float64Array(n);this.rank=new Float64Array(n)
    }
    if(++this.epoch===2147483647){this.seen.fill(0);this.epoch=1}
    this.gx=this.goal%g.width;this.gz=Math.floor(this.goal/g.width);
    this.size=0;this._offer(this.start,-1,0);this.phase=1
  }
  _less(a,b){
    return this.rank[a]<this.rank[b]||this.rank[a]===this.rank[b]&&
      (this.cost[a]>this.cost[b]||this.cost[a]===this.cost[b]&&a<b)
  }
  _offer(i,parent,cost){
    const w=this.grid.width,dx=Math.abs(i%w-this.gx),dz=Math.abs(Math.floor(i/w)-this.gz);
    this.cost[i]=cost;this.parent[i]=parent;
    this.rank[i]=cost+Math.max(dx,dz)+diagonal*Math.min(dx,dz);
    let at=this.seen[i]===this.epoch?this.slot[i]:this.size++;
    this.seen[i]=this.epoch;
    while(at>0){
      const k=(at-1)>>1,p=this.heap[k];
      if(!this._less(i,p))break;
      this.heap[at]=p;this.slot[p]=at;at=k
    }
    this.heap[at]=i;this.slot[i]=at
  }
  _pop(){
    const heap=this.heap,i=heap[0],last=heap[--this.size];
    let at=0;
    while(at*2+1<this.size){
      let j=at*2+1;
      if(j+1<this.size&&this._less(heap[j+1],heap[j]))j++;
      if(!this._less(heap[j],last))break;
      heap[at]=heap[j];this.slot[heap[j]]=at;at=j
    }
    heap[at]=last;this.slot[last]=at;this.seen[i]=-this.epoch;
    return i
  }
  _expand(job){
    const i=this._pop();job.visited++;
    if(i===this.goal){this.trace=i;this.count=0;this.phase=2;return}
    const g=this.grid,w=g.width,x=i%w,z=Math.floor(i/w),solid=g._solid;
    for(let dz=-1;dz<=1;dz++){
      if(z+dz<0||z+dz>=g.depth)continue;
      for(let dx=-1;dx<=1;dx++){
        if(x+dx<0||x+dx>=w||(!dx&&!dz))continue;
        const j=i+dz*w+dx;
        if(solid[j]||this.seen[j]===-this.epoch)continue;
        if(dx&&dz&&(solid[i+dx]||solid[i+dz*w]))continue;
        const cost=this.cost[i]+(dx&&dz?Math.SQRT2:1);
        if(this.seen[j]!==this.epoch||cost<this.cost[j])this._offer(j,i,cost)
      }
    }
    if(!this.size)job._state='blocked'
  }
  _point(at,out={}){
    if(!at)return this.active.goal;
    const g=this.grid,i=this.heap[at],s=g.cellSize;
    out.x=g.x+(i%g.width+.5)*s;out.z=g.z+(Math.floor(i/g.width)+.5)*s;
    return out
  }
  _anchor(i){this.anchor=i;this.good=i-1;this.bad=-1;this.phase=3}
  // Double the lookahead while visible, then refine within the last bracket.
  // An adjacent legal A* edge is always available, even in a blind hairpin.
  _probe(job){
    if(!job.smooth||this.good===0||this.bad===this.good-1){
      this._emit(job,this._point(this.good));
      if(this.good===0)job._state='ready';else this._anchor(this.good);
      return
    }
    this.candidate=this.bad<0?Math.max(0,2*this.good-this.anchor):((this.bad+this.good)>>1);
    this.line.begin(job._points[job._points.length-1],this._point(this.candidate,this.probe));this.phase=4
  }
  tick(job){
    job.work++;
    if(this.active!==job||job._version!==this.grid.version)this._start(job);
    else switch(this.phase){
      case 0:{
        const result=this.line.advance();
        if(result>0){this._emit(job,job.goal);job._state='ready'}
        else if(result<0)this._seed();
        break
      }
      case 1:this._expand(job);break;
      case 2:
        this.heap[this.count++]=this.trace;
        if(this.trace===this.start)this._anchor(this.count-1);
        else this.trace=this.parent[this.trace];
        break;
      case 3:this._probe(job);break;
      case 4:{
        const result=this.line.advance();
        if(result>0)this.good=this.candidate;else if(result<0)this.bad=this.candidate;
        if(result)this.phase=3;
        break
      }
    }
    if(job._state!=='pending')this.active=null
  }
}

export class NavGrid{
  constructor({width,depth,cellSize=1,x=0,z=0,radius=0}){
    if(!Number.isInteger(width)||!Number.isInteger(depth)||width<1||depth<1||width*depth>1048576)
      throw RangeError('Expected positive dimensions and at most 1048576 cells');
    const extent=Math.max(Math.abs(x),Math.abs(z),Math.abs(x+width*cellSize),Math.abs(z+depth*cellSize));
    if(![cellSize,x,z,radius,extent].every(Number.isFinite)||cellSize*.5<=0||radius<0||
        cellSize<2*Number.EPSILON*extent)throw RangeError('Invalid or imprecise navigation extent');
    this.width=width;this.depth=depth;this.cellSize=cellSize;this.x=x;this.z=z;this.radius=radius;
    const a=this._solid=new Uint32Array(width*depth),pad=radius?Math.max(1,Math.ceil(snap(radius/cellSize))):0;
    if(2*pad>=Math.min(width,depth))a.fill(1);
    else if(pad){
      a.fill(1,0,width*pad);a.fill(1,width*(depth-pad));
      for(let j=pad;j<depth-pad;j++){
        a.fill(1,j*width,j*width+pad);a.fill(1,(j+1)*width-pad,(j+1)*width)
      }
    }
    this.version=0;this.disposed=false;this._boxes=new Map();this._pending=new Set();
    this._cursor=this._pending.values();
    this._planner=new Planner(this);this._line=new Segment(this)
  }
  get pending(){return this._pending.size}
  get bytes(){
    if(this.disposed)return 0;
    return this._solid.byteLength*(this._planner.seen?9:1)
  }
  _check(){if(this.disposed)throw Error('Disposed navigation grid')}
  _paint(box,delta){
    const solid=this._solid,w=this.width;
    const {x0,x1,z0,z1}=box;
    for(let z=z0;z<z1;z++){
      const end=z*w+x1;
      for(let i=z*w+x0;i<end;i++)solid[i]+=delta
    }
  }
  block(id,{minX,minZ,maxX,maxZ}){
    this._check();key(id);
    if(![minX,minZ,maxX,maxZ].every(Number.isFinite)||minX>=maxX||minZ>=maxZ)
      throw RangeError('Invalid obstacle bounds');
    const s=this.cellSize,r=this.radius;
    const [x0,x1]=span((minX-r-this.x)/s,(maxX+r-this.x)/s,this.width);
    const [z0,z1]=span((minZ-r-this.z)/s,(maxZ+r-this.z)/s,this.depth);
    if(x1<=x0||z1<=z0){this.remove(id);return this}
    const old=this._boxes.get(id);
    if(old&&old.x0===x0&&old.x1===x1&&old.z0===z0&&old.z1===z1)return this;
    const box={x0,x1,z0,z1};
    if(old)this._paint(old,-1);
    this._paint(box,1);this._boxes.set(id,box);this.version++;return this
  }
  remove(id){
    this._check();key(id);
    const box=this._boxes.get(id);
    if(!box)return false;
    this._paint(box,-1);this._boxes.delete(id);this.version++;return true
  }
  walkable(p){
    this._check();
    return index(this,snap((p.x-this.x)/this.cellSize),snap((p.z-this.z)/this.cellSize))>=0
  }
  visible(a,b){
    this._check();
    const ray=this._line;
    ray.begin(a,b);
    while(!ray.result)ray.advance();
    return ray.result>0
  }
  request(a,b,{smooth=true}={}){
    this._check();
    const route=new Route(this,a,b,smooth);
    this._pending.add(route);return route
  }
  find(a,b,{smooth=true}={}){
    this._check();
    const job=new Route(this,a,b,smooth),p=this._planner.active?new Planner(this):this._planner;
    while(job._state==='pending')p.tick(job);
    return job
  }
  _forget(route){
    if(this._planner?.active===route)this._planner.active=null;
    this._pending.delete(route)
  }
  update(work=256){
    if(!Number.isSafeInteger(work)||work<0)throw RangeError('Expected a nonnegative work budget');
    const p=this._planner;
    let used=0;
    while(used<work&&this._pending.size){
      const job=p.active??this._cursor.next().value;
      p.tick(job);used++;
      if(!p.active)this._pending.delete(job)
    }
    return used
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this._pending.clear();this._boxes.clear();
    this._solid=this._planner=this._line=this._cursor=null
  }
}
