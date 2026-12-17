import {Tempest} from './tempest.js';

// One weather clock for precipitation, the storm front, terrain and sound.
// Scene content and renderer ownership stay with the caller.
const keys=['wind','snow','rain','thunder','cloud','mist'];
const calm={wind:.08,snow:0,rain:0,thunder:0,cloud:.06,mist:.08};
const presets={
  calm,
  flurry:{wind:.22,snow:.33,rain:0,thunder:0,cloud:.19,mist:.16},
  blizzard:{wind:1,snow:1,rain:0,thunder:0,cloud:.94,mist:1},
  thunderstorm:{wind:.85,snow:0,rain:1,thunder:1,cloud:1,mist:.72}
};
export const stormPresets=Object.freeze(Object.fromEntries(Object.entries(presets).map(([k,v])=>[k,Object.freeze(v)])));

export class StormFront {
  constructor({initial='calm',reducedMotion=false,windScale=1, ...options}={}){
    this.tempest=new Tempest(reducedMotion?{...options,flashScale:0}:options);
    this.time=0;this.windScale=windScale;
    this.from={...calm};this.to={...calm};
    this.frame={...this.tempest.state,...calm,speed:0};
    this.elapsed=0;this.duration=0;this.electric=0;
    this.set(initial,0)
  }
  set windScale(v){
    if(!Number.isFinite(v)||v<0||v>3)throw RangeError('Expected wind scale 0..3');
    this._wind=v
  }
  get windScale(){return this._wind}
  set(target,duration=2){
    const patch=typeof target==='string'&&Object.hasOwn(stormPresets,target)?stormPresets[target]:target;
    if(!patch||typeof patch!=='object'||Array.isArray(patch)||!Number.isFinite(duration)||duration<0)
      throw RangeError('Invalid storm transition');
    for(const k of Object.keys(patch))if(!keys.includes(k)||!Number.isFinite(patch[k])||patch[k]<0||patch[k]>1)
      throw RangeError('Invalid storm key '+k);
    for(const k of keys){this.from[k]=this.frame[k];this.to[k]=patch[k]??this.to[k]}
    this.duration=duration;this.elapsed=0;
    this.step(0);return this
  }
  step(dt){
    if(!Number.isFinite(dt)||dt<0||this.time+dt>1e9)throw RangeError('Invalid storm delta');
    this.time+=dt;
    const f=this.frame;
    const prev=f.thunder;
    this.elapsed=Math.min(this.duration,this.elapsed+dt);
    const t=this.duration?this.elapsed/this.duration:1;
    const a=t*t*(3-2*t);
    for(const k of keys)f[k]=t===1?this.to[k]:this.from[k]+(this.to[k]-this.from[k])*a;
    // Keep wind continuous and start a fresh bolt cycle when thunder is enabled.
    const state=this.tempest.sample(this.time,f.wind);
    f.windX=state.windX*this._wind;f.windZ=state.windZ*this._wind;
    f.gust=this._wind?state.gust:0;f.speed=Math.hypot(f.windX,f.windZ);
    f.pressure=state.pressure;
    f.intensity=Math.max(f.rain,f.snow,f.wind,f.thunder);
    this.electric=f.thunder>0?(prev>0?this.electric:0)+dt:0;
    const bolt=this.tempest.sample(this.electric,f.thunder);
    f.flash=bolt.flash;f.strike=bolt.strike;f.age=bolt.age;f.rumble=bolt.rumble;
    f.distance=bolt.distance;f.thunderDelay=bolt.thunderDelay;
    f.strikeX=bolt.strikeX;f.strikeZ=bolt.strikeZ;
    return f
  }
}
