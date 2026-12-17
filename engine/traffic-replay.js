import {FixedStep} from './time.js';

const within=(value,min,max)=>Number.isFinite(value)&&value>=min&&value<=max;
const tick=(value,max)=>Number.isSafeInteger(value)&&value>=0&&value<=max;
const whole=(value,max)=>Number.isSafeInteger(value)&&Math.abs(value)<=max;

// Commands live at the start of a tick. The last row may be waiting
// for the next tick, including immediately after loading the game.
export function validTrafficReplay(data,{vehicles,hz=30,maxTicks=Number.MAX_SAFE_INTEGER}={}){
  if(!data||!Number.isSafeInteger(vehicles)||vehicles<1||!(Number.isFinite(hz)&&hz>0&&Number.isFinite(1/hz))||
    !Number.isSafeInteger(maxTicks)||!tick(data.ticks,maxTicks)||!within(data.lag,0,1/hz)||data.lag===1/hz||
    !Number.isInteger(data.hash)||data.hash!==(data.hash>>>0)||
    data.version!==undefined&&(!Number.isSafeInteger(data.version)||data.version<1))return false;
  const {changes,drive}=data;
  if(!Array.isArray(changes)||changes.length>data.ticks+1)return false;
  for(let i=0;i<changes.length;i++)
    if(!tick(changes[i],data.ticks)||i&&changes[i]<=changes[i-1])return false;
  if(drive===undefined)return true;
  if(!Array.isArray(drive)||drive.length>data.ticks+1)return false;
  for(let i=0;i<drive.length;i++){
    const row=drive[i];
    if(!Array.isArray(row)||row.length!==4)return false;
    const [at,id,pedal,turn]=row;
    if(!tick(at,data.ticks)||i&&at<=drive[i-1][0]||!Number.isInteger(id)||id< -1||id>=vehicles||
      pedal!==null&&!whole(pedal,8)||!whole(turn,1)||id===-1&&(pedal!==null||turn!==0))return false
  }
  return true
}

function laneCode(id){
  if(typeof id==='number')return id;
  let h=2166136261;
  for(let i=0;i<id.length;i++)h=Math.imul(h^id.charCodeAt(i),16777619);
  return h
}
const same=(row,id,power,steer)=>row?row[1]===id&&row[2]===power&&row[3]===steer:id===-1;

// A checkpoint costs one row per actual input change, even for long
// traffic jams. Rebuild on a separate network so a failed load is atomic
// from the live world's point of view.
export class TrafficReplay{
  constructor(traffic,{ids,version=1,maxSteps=8}={}){
    if(!traffic?.size||traffic.stats.ticks||!Number.isSafeInteger(version)||version<1)
      throw RangeError('Expected a populated, unstarted LaneAssist and positive replay version');
    if(ids===undefined)ids=Array.from({length:traffic.size},(_,i)=>i);
    if(!Array.isArray(ids)||ids.length!==traffic.size||new Set(ids).size!==ids.length)
      throw RangeError('Expected one unique ID per vehicle');
    this.traffic=traffic;this.version=version;
    this._ids=ids.slice();this._slot=new Map();this._pose={};
    for(let i=0;i<ids.length;i++){
      if(!traffic.sample(ids[i],this._pose))throw RangeError('Unknown vehicle at replay slot '+i);
      this._slot.set(ids[i],i)
    }
    this.clock=new FixedStep({hz:traffic.hz,maxSteps});this._run=()=>this._tick();
    this.toggles=[];this.orders=[];this.signal=traffic.signal;this.wanted=false;
    this.ticks=this.hardBrakes=this.transfers=0
  }
  drive(vehicle=-1,pedal=null,turn=0){
    const id=vehicle===-1||vehicle===null?-1:this._slot.get(vehicle);
    if(id===undefined||pedal!==null&&!within(pedal,-1,1)||!within(turn,-1,1)||
      id===-1&&(pedal!==null||turn!==0))return false;
    const power=pedal===null?null:Math.round(8*pedal)||0,steer=Math.round(turn)||0;
    const a=this.orders,prev=a[a.length-1];
    if(same(prev,id,power,steer))return true;
    if(prev?.[0]===this.ticks){
      a.pop();
      if(same(a[a.length-1],id,power,steer))return true
    }
    a.push([this.ticks,id,power,steer]);return true
  }
  request(red=true){
    if(!this.traffic.hasCrossing||typeof red!=='boolean')return false;
    if(red===this.wanted)return true;
    const a=this.toggles;
    if(a[a.length-1]===this.ticks)a.pop();
    else a.push(this.ticks);
    this.wanted=red;return true
  }
  _tick(){
    const t=this.traffic,order=this.orders.at(-1);
    if(this.toggles.at(-1)===this.ticks)t.request(this.wanted);
    if(order?.[0]===this.ticks)t.drive(order[1]===-1?null:this._ids[order[1]],order[2]===null?null:order[2]/8,order[3]);
    t.advance(this.clock.step);this.signal=t.signal;
    this.hardBrakes+=t.stats.hardBrakes;this.transfers+=t.stats.transfers;this.ticks++
  }
  advance(dt){
    if(!Number.isFinite(dt)||dt<0||dt/this.clock.step>Number.MAX_SAFE_INTEGER||this.traffic.disposed)
      throw RangeError('Expected finite elapsed seconds on an active traffic replay');
    return this.clock.advance(dt,this._run)*this.clock.step
  }
  read(){
    let stopped=0,braking=0,speed=0,hash=2166136261;
    const ids=this._ids,count=ids.length;
    if(this.traffic.disposed||this.traffic.size!==count)throw Error('Replay requires the original fleet');
    for(let i=0;i<count;i++){
      const p=this.traffic.sample(ids[i],this._pose);
      if(!p)throw Error('Replay requires the original fleet');
      if(p.speed<.05)stopped++;
      if(p.braking)braking++;
      speed+=p.speed;
      hash=Math.imul(hash^laneCode(p.lane),16777619);
      hash=Math.imul(hash^Math.round(p.distance*10000),16777619);
      hash=Math.imul(hash^Math.round(p.speed*10000),16777619);
      if(p.merge)hash=Math.imul(hash^Math.round(p.merge.begin*10000)^laneCode(p.merge.to),16777619);
      if(p.lateral){
        hash=Math.imul(hash^Math.round(p.lateral.offset*100000),16777619);
        hash=Math.imul(hash^Math.round(p.lateral.slope*100000),16777619)
      }
    }
    const last=this.orders[this.orders.length-1];
    if(last)hash=Math.imul(hash^last[1]^((last[2]??10)<<8)^(last[3]<<16),16777619);
    return {ticks:this.ticks,vehicles:count,stopped,braking,speed:speed*3.6/count,transfers:this.transfers,
      dropped:this.clock.dropped,hardBrakes:this.hardBrakes,hash:hash>>>0}
  }
  snapshot(){
    return {version:this.version,ticks:this.ticks,changes:this.toggles.slice(),lag:this.clock.lag,hash:this.read().hash,
      ...(this.orders.length?{drive:this.orders.map(row=>row.slice())}:{})}
  }
  async replay(data,signal,{maxTicks=Number.MAX_SAFE_INTEGER}={}){
    signal?.throwIfAborted();
    if(this.traffic.disposed||this.ticks||this.orders.length||this.toggles.length||this.clock.lag)
      throw Error('Restore on a fresh replay candidate');
    if(!validTrafficReplay(data,{vehicles:this._ids.length,hz:this.traffic.hz,maxTicks})||
      (data.version??1)!==this.version||!this.traffic.hasCrossing&&data.changes.length)return false;
    const ticks=data.ticks,lag=data.lag,hash=data.hash;
    const changes=data.changes.slice(),drive=data.drive?.map(row=>row.slice())||[];
    let i=0,j=0,start=performance.now();
    while(true){
      if(changes[j]===this.ticks){this.request(!this.wanted);j++}
      if(drive[i]?.[0]===this.ticks)this.orders.push(drive[i++]);
      if(this.ticks>=ticks)break;
      this.clock.advance(this.clock.step,this._run);
      if(!(this.ticks%128)&&performance.now()-start>6){
        await new Promise(resolve=>setTimeout(resolve,0));
        signal?.throwIfAborted();
        if(this.traffic.disposed)return false;
        start=performance.now()
      }
    }
    // A valid lag just below step can lie inside FixedStep's rounding
    // tolerance. Restoring it must never advance an extra command.
    this.clock.lag=lag;this.clock.alpha=lag/this.clock.step;
    return this.read().hash===hash
  }
  dispose(){
    this.orders.length=this.toggles.length=0;this._slot.clear();this._ids.length=0;
    this._pose=null;this.traffic.dispose()
  }
}
