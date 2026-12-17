import {clamp} from './math.js';

function positive(n){if(!(n>=0&&Number.isFinite(n)))throw RangeError('Expected a finite nonnegative number');return n}
// Antiderivative of cubic smoothstep. Integrate the entire interval, even if a
// frame straddles the attack, hold, and release of a time envelope.
function integral(x){return x*x*x*(1-.5*x)}
export class TimeChannel{
  constructor(scale=1){this.base=positive(scale);this.reset()}
  reset(time=0,scale=this.base){
    positive(time);positive(scale);
    this.time=time;this.delta=0;this.scale=this.target=scale;
    this.elapsed=this.length=0;this.hold=-1;return this
  }
  to(scale,seconds=0){
    positive(scale);positive(seconds);
    this.from=this.scale;this.target=scale;this.length=seconds;this.elapsed=0;this.hold=-1;
    if(!seconds)this.scale=scale;
    return this
  }
  pulse(scale,hold=1,attack=.16,release=.32,back=this.base){
    positive(hold);positive(release);positive(back);
    this.to(scale,attack);this.hold=hold;this.release=release;this.back=back;
    if(!attack&&!hold)this.to(back,release);
    return this
  }
  advance(seconds){
    let rest=positive(seconds),d=0;
    while(rest>0){
      if(this.length>0){
        const left=this.length-this.elapsed,step=Math.min(rest,left);
        const a=this.elapsed/this.length,b=step===left?1:(this.elapsed+step)/this.length;
        d+=this.from*step+(this.target-this.from)*this.length*(integral(b)-integral(a));
        this.elapsed+=step;rest-=step;
        if(step===left){this.scale=this.target;this.length=0;if(!this.hold)this.to(this.back,this.release)}
        else this.scale=this.from+(this.target-this.from)*b*b*(3-2*b);
        continue
      }
      if(this.hold>=0){
        const step=Math.min(this.hold,rest);this.hold-=step;rest-=step;d+=this.scale*step;
        if(!this.hold)this.to(this.back,this.release);
        continue
      }
      d+=rest*this.scale;break
    }
    this.delta=Math.max(0,d);this.time+=this.delta;return this.delta
  }
}

export class TimeDomains{
  constructor({world=1,camera=1,environment=1,sound=1}={}){
    this.world=new TimeChannel(world);this.camera=new TimeChannel(camera);
    this.environment=new TimeChannel(environment);this.sound=new TimeChannel(sound);
    this.real=0;this.dt=0;this.paused=false;
  }
  bullet({scale=.05,hold=2,attack=.14,release=.45,sound=Math.max(.35,Math.sqrt(scale)),weather=true}={}){
    positive(sound);
    this.world.pulse(scale,hold,attack,release);this.sound.pulse(sound,hold,attack,release);
    if(weather)this.environment.pulse(scale,hold,attack,release);return this
  }
  lapse(scale=3600,hold=6,ramp=.5){this.environment.pulse(scale,hold,ramp,ramp);return this}
  advance(dt){
    positive(dt);this.dt=this.paused?0:dt;this.real+=this.dt;
    this.world.advance(this.dt);this.camera.advance(this.dt);this.environment.advance(this.dt);this.sound.advance(this.dt);
    return this
  }
  reset(){
    this.dt=this.real=0;this.paused=false;
    this.world.reset();this.camera.reset();this.environment.reset();this.sound.reset();return this
  }
}

// Random access to the same smooth changes as TimeChannel.to(). Store the
// integral at each key, including any interrupted ramp, so seeking never
// requires replaying earlier frames or advancing a physics solver backwards.
const channels=['world','camera','environment','sound'];
function rate(key,t){
  if(t>=key.end)return key.to;
  const u=(t-key.at)/key.ramp;
  return key.from+(key.to-key.from)*u*u*(3-2*u)
}
function position(key,t){
  if(t>=key.end)return key.final+(t-key.end)*key.to;
  const dt=t-key.at;
  return key.start+key.from*dt+(key.to-key.from)*key.ramp*integral(dt/key.ramp)
}
function keyAt(list,t){
  let a=0,b=list.length;
  while(a+1<b){
    const m=(a+b)>>>1;
    if(list[m].at<=t)a=m;else b=m
  }
  return list[a]
}
export class TimeTrack{
  constructor(keys=[],initial={}){
    const events=[...keys].sort((a,b)=>a.at-b.at);
    this.tracks={};this.frame={};
    for(const name of channels){
      const base=positive(initial[name]??1);
      const list=this.tracks[name]=[{at:0,end:0,final:0,to:base}];
      this.frame[name]={time:0,scale:base,delta:0};
      for(const event of events){
        const at=positive(event.at),ramp=positive(event.ramp??0);
        if(event[name]===undefined)continue;
        const to=positive(event[name]),prev=list[list.length-1];
        const from=rate(prev,at),start=position(prev,at);
        list.push({at,end:at+ramp,from,to,start,ramp,final:start+.5*(from+to)*ramp})
      }
    }
  }
  // The return value is borrowed until the next sample. Omit previous when
  // scrubbing, so no accumulated step is submitted on a discontinuity.
  sample(seconds,previous=seconds){
    positive(seconds);positive(previous);
    if(previous>seconds)throw RangeError('Omit previous on a backwards seek');
    const frame=this.frame;
    frame.real=seconds;frame.dt=seconds-previous;
    for(let i=0;i<channels.length;i++){
      const name=channels[i],list=this.tracks[name],key=keyAt(list,seconds),out=frame[name];
      out.time=position(key,seconds);out.scale=rate(key,seconds);
      out.delta=frame.dt?Math.max(0,out.time-position(previous>=key.at?key:keyAt(list,previous),previous)):0
    }
    return frame
  }
}

// Bounded substeps avoid a catch-up spiral. Discard only *whole* surplus steps,
// keeping the interpolation phase aligned to the requested simulation time.
export class FixedStep{
  constructor({hz=60,maxSteps=5}={}){
    if(!(Number.isFinite(hz)&&hz>0&&Number.isInteger(maxSteps)&&maxSteps>0))throw RangeError('Invalid fixed step');
    this.step=1/hz;this.limit=maxSteps;this.reset()
  }
  reset(){this.alpha=this.time=this.lag=this.dropped=this.count=this.ticks=0;return this}
  advance(dt,step){
    this.lag+=positive(dt);const h=this.step,n=Math.floor(this.lag/h+1e-10);
    this.count=Math.min(this.limit,n);this.dropped+=(n-this.count)*h;
    this.lag=Math.max(0,this.lag-n*h);this.alpha=clamp(this.lag/h);
    for(let i=0;i<this.count;i++){this.time=++this.ticks*h;step(h,this.time,this.ticks)}
    return this.alpha
  }
}
