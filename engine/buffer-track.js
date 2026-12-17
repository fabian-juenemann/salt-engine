import {clamp,lerp,smooth} from './math.js';
import {audioRamp as glide} from './audio-controls.js';

const {min,max}=Math;
function number(x,label,low=0,high=86400){
  if(!Number.isFinite(x)||x<low||x>high)throw RangeError('Invalid '+label);
  return x
}
const lookup=(map,key)=>map instanceof Map?map.get(key):map&&Object.hasOwn(map,key)?map[key]:undefined;
function compile(event,clips,routes,i,context){
  const {key,bus,start=0,pitch=1,offset=0,gain=1,loop=false,pan=0,shape=[.02,.75]}=event;
  const label='events['+i+']',buffer=lookup(clips,key);
  if(typeof key!=='string'||!key||!buffer?.getChannelData||!Number.isFinite(buffer.duration)||buffer.duration<=0)throw TypeError(label+'.key needs a decoded buffer');
  if(typeof loop!=='boolean'||!loop&&offset>=buffer.duration)throw RangeError(label+' has an invalid loop or offset');
  number(start,label+'.start');number(pitch,label+'.pitch',.001,64);
  number(gain,label+'.gain',0,4);number(offset,label+'.offset');
  const duration=number(event.duration??(buffer.duration-offset)/pitch,label+'.duration',1e-6);
  if(!Array.isArray(shape)||shape.length!==2)throw TypeError(label+'.shape needs two fractions');
  const a=number(shape[0],label+'.shape[0]',0,1),b=number(shape[1],label+'.shape[1]',a,1);
  if(Array.isArray(pan)&&pan.length!==2)throw TypeError(label+'.pan needs a number or pair');
  const from=number(Array.isArray(pan)?pan[0]:pan,label+'.pan',-1,1);
  const to=number(Array.isArray(pan)?pan[1]:pan,label+'.pan',-1,1);
  const route=lookup(routes,bus);
  if(routes&&(typeof bus!=='string'||!bus||route?.context!==context||!route.connect))throw TypeError(label+'.bus needs a route in this context');
  return {buffer,route,endBefore:0,start,duration,pitch,offset,loop,level:gain,a,b,from,to}
}

function envelope(param,event,origin,length,when){
  const {a,b,level}=event;
  const age=(when-origin)/length;
  const gain=q=>level*(q<a?smooth(0,a,q):q>b?1-smooth(b,1,q):1);
  param.setValueAtTime(gain(age),when);
  function point(q){
    if(q>age)param.linearRampToValueAtTime(gain(q),origin+length*q)
  }
  point(.24*a);point(.73*a);point(a);
  if(b>a)point(b);
  point(b+(1-b)*.26);point(b+(1-b)*.71);point(1)
}
function free(voices,v){
  if(!voices.delete(v))return;
  v.source.onended=null;v.source.disconnect();v.gain.disconnect();v.pan?.disconnect()
}
function place(rig,event,now){
  const {clock,song,rate}=rig.anchor,c=rig.context;
  const buffer=event.buffer;
  const origin=clock+(event.start-song)/rate,length=event.duration/rate;
  const when=max(clock,now,origin),until=origin+length,age=when-origin;
  if(until<=when+.002)return;
  let offset=event.offset+age*event.pitch;
  if(event.loop)offset%=buffer.duration;
  else if(offset>=buffer.duration-.002)return;
  const source=c.createBufferSource(),gain=c.createGain(),voices=rig.voices;
  const v={source,gain,pan:null,when,until:until+.002};
  voices.add(v);
  try{
    source.buffer=buffer;source.loop=event.loop;source.playbackRate.value=event.pitch;
    gain.gain.value=0;
    source.connect(gain);envelope(gain.gain,event,origin,length,when);
    if((event.from||event.to)&&c.createStereoPanner){
      const pan=v.pan=c.createStereoPanner(),spread=rig.spread;
      pan.pan.setValueAtTime(lerp(event.from,event.to,age/length)*spread,when);
      if(event.to!==event.from)pan.pan.linearRampToValueAtTime(event.to*spread,until);
      gain.connect(pan)
    }
    (v.pan||gain).connect(event.route);
    source.onended=()=>free(voices,v);
    source.start(when,offset);source.stop(v.until);rig.scheduled++
  }catch(error){
    free(voices,v);throw error
  }
}

// Control a predecoded score from a visual clock. No per-block mixing,
// requestAnimationFrame, timer or decode belongs to this transport.
export class BufferTrack{
  constructor(context,events,{clips,routes,gate,output,duration,
    interval=.047,lookahead=.51,timeout=.73,seekDelay=.074,fadeOut=.12,offlineRelease=fadeOut,
    onTick,onReset}){
    if(!context?.createBufferSource||!Array.isArray(events))throw TypeError('Expected an audio context and events');
    if(!routes)output??=context.destination;
    if(routes?(output!==undefined||!gate?.setValueAtTime):gate||output?.context!==context||!output.connect)
      throw TypeError('Supply an output, or routes with a common downstream gain parameter');
    if(onTick!==undefined&&typeof onTick!=='function'||onReset!==undefined&&typeof onReset!=='function')
      throw TypeError('Expected audio clock callbacks');
    this.interval=number(interval,'interval',0,10);
    this.lookahead=number(lookahead,'lookahead',max(.005,interval),30);
    this.timeout=number(timeout,'timeout',lookahead,60);
    this.seekDelay=number(seekDelay,'seekDelay',0,10);
    this.fadeOut=number(fadeOut,'fadeOut',0,60);
    this.offlineRelease=number(offlineRelease,'offlineRelease',0,60);
    this.events=events.map((e,i)=>compile(e,clips,routes,i,context)).sort((a,b)=>a.start-b.start);
    // Prefix maxima make random seeks skip already expired ranges, while
    // retaining any long loops that began before the new playhead.
    let end=0;
    for(const e of this.events)e.endBefore=end=max(end,e.start+e.duration);
    this.duration=number(duration??end,'duration');
    if(end>this.duration+1e-7)throw RangeError('Event extends beyond track duration');
    this.context=context;this.offline=typeof context.startRendering==='function';
    this.onTick=onTick;this.onReset=onReset;
    if(!routes){
      const bus=this.output=context.createGain();
      gate=bus.gain;gate.value=0;bus.connect(output);
      for(const event of this.events)event.route=bus
    }
    this.gate=gate;this.voices=new Set();
    this.time=this.motionAt=this.notBefore=this.nextTick=0;
    this.scheduled=this.ticks=this.seeks=this.peakVoices=0;
    this.rate=this.spread=1;
    this.reset=this.closed=this.paused=this.muted=this.still=false;
    this.anchor=null
  }
  get active(){
    return !this.closed&&!this.paused&&!this.muted&&!this.still&&this.rate>0&&this.time<this.duration
  }
  update(time,{rate=this.rate,paused=this.paused,muted=this.muted,spread=this.spread,force=false}={}){
    if(this.closed)return this;
    number(rate,'rate',0,Number.MAX_VALUE);number(spread,'spread',0,1);
    if(!Number.isFinite(time)||rate>0&&!Number.isFinite(this.duration/rate))
      throw RangeError('Invalid track time or rate');
    const old=this.time,stopped=this.paused||!this.rate,now=this.context.currentTime;
    this.time=clamp(time,0,this.duration);
    const changed=this.paused!==!!paused||this.muted!==!!muted;
    this.rate=rate;this.paused=!!paused;this.muted=!!muted;this.spread=spread;
    if(this.time!==old||stopped||force||changed||!this.ticks){
      this.motionAt=now;this.still=false
    }else if(!this.offline&&now-this.motionAt>.29)this.still=true;
    if(this.time<old-.008||!this.anchor&&now<this.notBefore&&this.time-old>max(.35,.38*rate))this.cut();
    if(!this.offline&&this.context.state!=='running')this.#hush(0);
    else try{this.#pump(now,force||changed)}catch(error){this.#hush(0);throw error}
    return this
  }
  seek(time){
    if(!Number.isFinite(time))throw RangeError('Invalid track time');
    this.cut();return this.update(time)
  }
  cut(){
    if(this.closed)return;
    const now=this.context.currentTime;
    if(this.anchor)this.seeks++;
    this.#hush(.032);
    this.notBefore=this.offline?now:max(this.notBefore,now+this.seekDelay);
    this.still=false;this.motionAt=now
  }
  #hush(seconds){
    if(!this.anchor)return;
    const now=this.context.currentTime,d=this.offline?0:seconds;
    this.notBefore=max(this.notBefore,now+d);
    glide(this.gate,now,0,d);
    for(const v of this.voices){
      if(!d||v.when>=now||v.until<=now){
        v.source.stop(now);free(this.voices,v)
      }else{
        glide(v.gain.gain,now,0,d);
        v.until=min(v.until,now+d+.002);v.source.stop(v.until)
      }
    }
    this.anchor=null;this.reset=true
  }
  #pump(now,force){
    if(!this.active){this.#hush(this.paused?.131:.064);return}
    if(now<this.notBefore)return;
    if(this.anchor){
      const a=this.anchor,expected=a.song+(now-a.clock)*a.rate;
      if(Math.abs(this.time-expected)>max(.185,.24*this.rate)||Math.abs(a.rate-this.rate)>.03*a.rate){
        this.cut();return
      }
    }
    const initial=!this.anchor;
    if(!initial&&!force&&now<this.nextTick)return;
    this.ticks++;this.nextTick=now+this.interval;
    for(const v of this.voices)if(v.until<=now)free(this.voices,v);
    if(initial){
      if(this.reset){this.onReset?.();this.reset=false;if(this.closed)return}
      this.anchor={clock:now+.004,song:this.time,rate:this.rate};
      let lo=0,hi=this.events.length;
      while(lo<hi){
        const mid=(hi+lo)>>>1;
        if(this.events[mid].endBefore<=this.time)lo=mid+1;else hi=mid
      }
      this.cursor=lo
    }
    this.onTick?.(now,initial);
    if(!this.anchor)return;
    const a=this.anchor,remaining=(this.duration-this.time)/a.rate;
    const horizon=this.offline?min(remaining,this.context.length/this.context.sampleRate):this.lookahead;
    const until=a.song+(now+horizon-a.clock)*a.rate;
    while(this.cursor<this.events.length&&this.events[this.cursor].start<=until){
      const e=this.events[this.cursor++];
      if(e.start+e.duration>this.time)place(this,e,now)
    }
    if(!this.offline)this.peakVoices=max(this.peakVoices,this.voices.size);
    // Refresh a short gate on the audio clock. It closes even if the
    // renderer stops calling update while the source is still playing.
    const gate=this.gate,tail=this.offline?remaining:min(this.timeout,remaining);
    const level=this.fadeOut?smooth(0,this.fadeOut,this.duration-this.time):1;
    glide(gate,now,level,min(tail*.2,initial?.077:.046));
    gate.setValueAtTime(level,now+max(tail*.4,tail-(this.offline?this.offlineRelease:.23)));
    gate.linearRampToValueAtTime(0,now+tail)
  }
  report(){
    return {active:this.active,time:this.time,rate:this.rate,still:this.still,voices:this.voices.size,
      peakVoices:this.peakVoices,ticks:this.ticks,scheduled:this.scheduled,seeks:this.seeks}
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;
    for(const v of this.voices){v.source.stop();free(this.voices,v)}
    if(this.ticks&&!this.output&&this.context.state!=='closed')glide(this.gate,this.context.currentTime,0,0);
    this.output?.disconnect();
    this.events.length=0;this.context=this.output=this.anchor=this.gate=this.onTick=this.onReset=null
  }
}
