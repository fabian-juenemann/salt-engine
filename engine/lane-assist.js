import {Traffic} from './traffic.js';
import {ComfortTraffic} from './traffic-comfort.js';
import {clamp,lerp,smooth} from './math.js';

const reserveID=-1;
const signOfNormal=(dx,dz)=>Math.sign(Math.abs(dx)>=Math.abs(dz)?dx:-dz);
const axis=lane=>{
  const line=lane.line,p=line.sample(0);
  const end=line.sample(lane.length);
  if(Math.abs(p.dy)>1e-8||Math.hypot(end.x-p.x-p.dx*lane.length,end.y-p.y,end.z-p.z-p.dz*lane.length)>1e-6)
    throw RangeError('Lane changes require straight level lanes');
  return p
};

// The rear bumper follows the heading of the centre. Differentiate the
// quintic transition so the wheels are aligned at both ends of a merge.
// Capture the source direction first because p and out may be the same.
export function lanePose(p,lag=0,out={}){
  const ds=p.speed*lag,half=p.length*.5,d=p.distance+ds+half,dx=p.dx,dz=p.dz;
  out.indicator=p.merge?-p.merge.side:0;
  out.x=p.x+dx*ds;out.y=p.y+p.dy*ds;out.z=p.z+dz*ds;
  out.dx=dx;out.dz=dz;out.pitch=p.pitch;out.dy=p.dy;out.yaw=p.yaw;
  if(p.merge||p.lateral){
    let slope=p.lateral?.slope||0,slide=p.lateral?p.lateral.offset+ds*slope:0;
    if(p.merge){
      const {begin,span,shift}=p.merge,t=clamp((d-half-begin)/span);
      const f=t*t*t*(10+t*(-15+6*t)),v=30*t*t*(t-1)*(t-1)/span;
      slope=slope*(1-f)+(shift-slide)*v;
      slide+=(shift-slide)*f
    }
    const sign=signOfNormal(dx,dz),nx=-dz*sign,nz=dx*sign;
    const q=1/Math.sqrt(1+slope*slope);
    out.dx=(dx+nx*slope)*q;out.dz=(dz+nz*slope)*q;
    out.yaw=Math.atan2(out.dx,out.dz);
    out.x+=nx*slide+half*(dx-out.dx);
    out.z+=nz*slide+half*(dz-out.dz)
  }
  out.id=p.id;out.speed=p.speed;out.braking=p.braking;
  out.travelled=p.travelled+ds;out.length=p.length;
  return out
}

// One assisted driver in an ordinary Traffic network. The hidden slot is
// a real queue entry in the adjacent lane, so cars behind it also yield.
export class LaneAssist extends ComfortTraffic{
  constructor({span=22.4,trim=.312,minMergeSpeed=8/3.6,maxActive=128,legacy=false,...options}={}){
    if(!(Number.isFinite(span)&&span>0&&Number.isFinite(trim)&&trim>=0&&
      Number.isFinite(minMergeSpeed)&&minMergeSpeed>0&&
      Number.isSafeInteger(maxActive)&&maxActive>=0&&typeof legacy==='boolean'))
      throw RangeError('Bad lane assist options');
    super({...options,maxActive});
    this.hz=options.hz??30;this._span=span;this._trim=trim;this._minMergeSpeed=minMergeSpeed;
    this._baseApproach=legacy?Traffic.prototype._approach:ComfortTraffic.prototype._approach;
    this._pairs=new Map();this._drift=new Map();
    this._driver=null;this._turn=0;this._pedal=null;this.merge=null;
    this.signal='green';this._wanted=false;this._crossing=null
  }
  pair(a,b,{sections,fade}={}){
    const from=this._lane(a),to=this._lane(b),length=from.length;
    const p=axis(from),q=axis(to),dx=q.x-p.x,dz=q.z-p.z;
    const forward=signOfNormal(p.dx,p.dz),shift=forward*(p.dx*dz-p.dz*dx),side=Math.sign(shift*forward);
    if(this._pairs.has(a)||this._pairs.has(b)||a===b||Math.abs(length-to.length)>1e-6||
      Math.hypot(p.dx-q.dx,p.dz-q.dz,p.y-q.y)>1e-6||Math.abs(dx*p.dx+dz*p.dz)>1e-6||
      Math.abs(shift)<=2*this._trim)
      throw RangeError('Expected two unpaired parallel lanes with matching endpoints along travel');
    sections??=[[0,length]];
    fade??=[0,Math.min(14,.2*length),length-Math.min(36,.35*length),length-Math.min(20,.2*length)];
    if(!Array.isArray(sections)||!sections.length||
      !Array.from(sections).every(r=>Array.isArray(r)&&r.length===2&&Number.isFinite(r[0])&&
        Number.isFinite(r[1])&&r[0]>=0&&r[0]<=r[1]&&r[1]<=length)||
      !Array.isArray(fade)||fade.length!==4||!Array.from(fade).every(Number.isFinite)||
      fade[0]<0||fade[0]>=fade[1]||fade[1]>fade[2]||fade[2]>=fade[3]||fade[3]>length)
      throw RangeError('Invalid lane change intervals or steering fade');
    const config={forward,sections:sections.map(r=>[r[0],r[1]]),fade:fade.slice()};
    this._pairs.set(a,{...config,to,shift,side});
    this._pairs.set(b,{...config,to:from,shift:-shift,side:-side});
    return this
  }
  crossing(ids,{at,width=5,stop=at-width*.5-.35,clear=at+width*.5+.65,amber=.8}={}){
    if(this._crossing||!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||
      ![at,width,stop,clear,amber].every(Number.isFinite)||width<=0||stop<0||stop>at-width*.5||
      clear<at+width*.5||amber<0)throw RangeError('Invalid pedestrian crossing');
    const lanes=ids.map(id=>this._lane(id));
    if(lanes.some(l=>clear>l.length||l.stop!==Infinity))
      throw RangeError('Crossing needs a free stop line inside every lane');
    this._crossing={lanes,stop,clear,at,half:width*.5,amber:Math.ceil(amber/this._clock.step),
      elapsed:0,armed:new Uint8Array(lanes.length)};
    return this
  }
  request(red=true){
    if(!this._crossing||typeof red!=='boolean')throw TypeError('Expected a crossing and a boolean request');
    this._wanted=red;return this
  }
  _signal(h){
    const zone=this._crossing;
    if(!zone)return;
    const {lanes,armed,stop,at,half}=zone;
    if(!this._wanted){
      if(this.signal!=='green'){
        for(const lane of lanes)this.barrier(lane.id);
        this.signal='green';zone.elapsed=0;armed.fill(0)
      }
      return
    }
    if(this.signal==='red')return;
    let clear=true;
    for(let i=0;i<lanes.length;i++){
      const lane=lanes[i];let room=Infinity;
      for(let c=lane.head;c;c=c.behind){
        if(c.distance<=stop){
          const free=stop-c.distance-c.length-this._gap;
          room=Math.min(room,free-c.speed*(h+c.speed/(2*this._brake)))
        }
        const rear=c.distance-at;
        if(rear<half&&rear+c.length>-half)clear=false
      }
      // A late request lets committed vehicles go before closing that lane.
      if(!armed[i]&&Math.fround(room)>.12&&this.barrier(lane.id,stop))armed[i]=1;
      if(!armed[i])clear=false
    }
    this.signal=clear&&++zone.elapsed>=zone.amber?'red':'amber'
  }
  drive(id=null,pedal=null,steer=0){
    if(id!==null&&(id===reserveID||!this._cars.has(id))||id===null&&(pedal!==null||steer!==0)||
      pedal!==null&&(!Number.isFinite(pedal)||Math.abs(pedal)>1)||!Number.isFinite(steer)||Math.abs(steer)>1)
      throw RangeError('Unknown driver or input outside [-1,1]');
    this._driver=id;this._pedal=pedal;this._turn=steer;return this
  }
  _reserve(h){
    const id=this._driver,c=this._cars.get(id);
    if(!c||c.speed<this._minMergeSpeed||c.braking||c.claim||c.plan)return;
    const lane=c.lane,d=c.distance,pair=this._pairs.get(lane.id);
    if(!pair||pair.side*this._turn<=0)return;
    const {to,sections}=pair;
    // Finish while both slots are still clear of end-of-lane reservations.
    const limit=Math.max(lane.limit,to.limit);
    if(to.closed||c.speed>to.limit||d+this._span+c.space+limit*(h+limit/(2*this._brake))>=lane.length)return;
    let inside=false;
    for(let i=0;i<sections.length;i++)if(d>=sections[i][0]&&d<=sections[i][1]){inside=true;break}
    if(!inside)return;
    for(let other=to.head;other;other=other.behind){
      const ahead=other.distance>d;
      const v=ahead?c.speed:other.speed,u=ahead?other.speed:c.speed;
      const gap=Math.abs(other.distance-d)-(ahead?c.space:other.space);
      const braking=(v*v-u*u)/(2*this._brake);
      if(gap<Math.max(.46*v+.45,1.08*v+braking+.2))return
    }
    if(!super.add({id:reserveID,lane:to.id,distance:d,speed:c.speed,
      length:c.length,cruise:Math.max(c.cruise,c.speed)}))return;
    const twin=this._cars.get(reserveID);
    twin.cruise=c.cruise;twin.comfort=c.comfort;twin.travelled=c.travelled;
    this.merge={id,begin:d,span:this._span,shift:pair.shift,to:to.id,side:pair.side}
  }
  _approach(c,h){
    const merge=this.merge;
    if(!merge||c.id!==reserveID&&c.ahead?.id!==reserveID)return this._drive(c,h);
    const normal=this._timeGap;
    const d=(c.id===reserveID?c:c.ahead).distance-merge.begin;
    this._timeGap=lerp(1.02,normal,smooth(0,merge.span,d));
    try{this._drive(c,h)}finally{this._timeGap=normal}
  }
  _drive(c,h){
    if(this._pedal===null||this._driver!==(c.id===reserveID?this.merge.id:c.id))
      return this._baseApproach(c,h);
    const cruise=c.cruise,pedal=this._pedal,zone=this._crossing;
    let clear=false;
    if(this.signal==='amber'&&zone.lanes.includes(c.lane)&&c.distance>zone.stop-c.space+1e-6){
      let tail=c;
      while(tail&&tail.distance>=zone.clear)tail=tail.behind;
      clear=tail&&tail.distance>zone.stop-tail.space+1e-6
    }
    if(pedal>=0&&c.comfort<0)c.comfort=0;
    const change=pedal>0?1.52*pedal:(pedal?this._brake*pedal:-.56)*h;
    c.cruise=Math.max(clear?3.5:0,c.speed+change);
    try{this._baseApproach(c,h)}finally{c.cruise=cruise}
  }
  _steering(){
    const id=this._driver,turn=this._turn;
    if(turn&&!this._drift.has(id))this._drift.set(id,{offset:0,slope:0});
    for(const [which,t] of this._drift){
      const c=this._cars.get(which),pair=this._pairs.get(c.lane.id),s=c.distance;
      if(!pair){this._drift.delete(which);continue}
      const f=pair.fade;
      const aim=this.merge?.id===which?t.offset:id===which?
        pair.forward*this._trim*turn*smooth(f[0],f[1],s)*(1-smooth(f[2],f[3],s)):0;
      // Integrate over travelled metres. Holding at a red light cannot slide.
      const k=.48,d=c.delta,x=t.offset-aim,b=t.slope+k*x,m=Math.exp(-k*d);
      t.offset=aim+(x+b*d)*m;
      t.slope=(t.slope-k*b*d)*m;
      if(!aim&&Math.abs(t.offset)+Math.abs(t.slope)<.00001)this._drift.delete(which)
    }
  }
  _step(h){
    this._signal(h);
    if(this._turn&&!this.merge&&this.signal!=='amber')this._reserve(h);
    super._step(h);
    if(this._turn||this._drift.size)this._steering();
    const m=this.merge;
    if(!m)return;
    const a=this._cars.get(m.id),b=this._cars.get(reserveID);
    const lead=a.delta<=b.delta?a:b,follow=lead===a?b:a;
    follow.distance=lead.distance;follow.travelled=lead.travelled;
    follow.proposed=follow.speed=lead.speed;follow.delta=lead.delta;
    follow.comfort=lead.comfort;follow.braking=lead.braking;
    // A sudden obstacle on either lane can reduce an already computed
    // movement. Propagate only genuine overlap to following bumpers.
    for(let car=follow.behind;car;car=car.behind){
      const excess=car.distance+car.space-car.ahead.distance;
      if(excess<=1e-9)break;
      car.delta=Math.max(0,car.delta-excess);
      car.distance-=excess;car.travelled-=excess;
      car.proposed=car.speed=Math.min(car.speed,car.ahead.speed);
      car.braking=true
    }
    if(lead.distance-m.begin<m.span)return;
    // Promote the exact occupied slot, retaining both neighbour links.
    super.remove(m.id);this._cars.delete(reserveID);this._cars.set(m.id,b);
    b.id=m.id;b.key=a.key;b.roll=a.roll;
    b.version=-1;b.choice=null
    this._drift.delete(m.id);this.merge=null
  }
  get hasCrossing(){return !!this._crossing}
  get size(){return super.size-(this.merge?1:0)}
  add(vehicle){
    if(vehicle.id===reserveID)throw RangeError('ID -1 is reserved for lane changes');
    return super.add(vehicle)
  }
  remove(id){
    if(id===reserveID)return false;
    if(this.merge?.id===id){super.remove(reserveID);this.merge=null}
    if(this._driver===id)this.drive();
    this._drift.delete(id);return super.remove(id)
  }
  setRoute(id,route){
    if(id===reserveID||this.merge?.id===id)return false;
    return super.setRoute(id,route)
  }
  view(eye){
    if(!this.merge)return super.view(eye);
    // Skip one linked-list node so the proxy cannot consume a visible
    // slot, even when the nearest-K budget is smaller than the fleet.
    const twin=this._cars.get(reserveID),front=twin.ahead;
    if(front)front.behind=twin.behind;
    else twin.lane.head=twin.behind;
    try{return super.view(eye)}finally{
      if(front)front.behind=twin;
      else twin.lane.head=twin
    }
  }
  _decorate(p){
    if(p){p.merge=this.merge?.id===p.id?this.merge:null;p.lateral=this._drift.get(p.id)}
    return p
  }
  sample(id,out){return id===reserveID?null:this._decorate(super.sample(id,out))}
  at(i){return this._decorate(super.at(i))}
  dispose(){
    this.merge=this._crossing=this._driver=null;
    this._drift.clear();this._pairs.clear();super.dispose()
  }
}
